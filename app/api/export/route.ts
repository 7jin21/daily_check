import { NextRequest, NextResponse } from 'next/server'
import { createReadonlyServerClient } from '@/lib/supabase-server'
import { todayJST } from '@/lib/jst'
import { isMissingTableError } from '@/lib/events-query'

// 日記データのエクスポート（データ所有権はユーザーにある）。
// GET /api/export?format=json | csv — 日記の全件をファイルとしてダウンロードさせる。
// GET /api/export?format=events-json | events-csv — できごとの全件（日記とは別のファイル。日記の JSON の形は変えない）。

const EXPORT_COLUMNS = [
  'entry_date',
  'mood',
  'energy',
  'events',
  'challenges',
  'gratitude',
  'freeform',
  'ai_draft',
  'edited_draft',
  'tags',
  'summary',
  'dominant_emotion',
  'created_at',
] as const

type ExportRow = Record<(typeof EXPORT_COLUMNS)[number], unknown>

/** できごとの列（id・並び順はたどるためだけに読み、ファイルには出さない） */
const EVENT_EXPORT_COLUMNS = ['event_date', 'event_time', 'title', 'categories', 'note', 'starred', 'source', 'created_at'] as const

type EventExportRow = Record<(typeof EVENT_EXPORT_COLUMNS)[number], unknown>
type EventPageRow = EventExportRow & { id: string; ord: number }

/** 1 回に取る件数（サーバー側の上限がこれより小さくても、空になるまでたどる） */
const PAGE_SIZE = 1000

type Supabase = Awaited<ReturnType<typeof createReadonlyServerClient>>

function csvEscape(value: unknown): string {
  if (value == null) return ''
  const str = Array.isArray(value) ? value.join('|') : String(value)
  // ダブルクォート・カンマ・改行を含む場合はクォートで包む
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function toCsv(columns: readonly string[], rows: Record<string, unknown>[]): string {
  const header = columns.join(',')
  const body = rows.map((row) => columns.map((col) => csvEscape(row[col])).join(',')).join('\n')
  // BOM 付き UTF-8（Excel で文字化けさせない）
  return `\uFEFF${header}\n${body}`
}

function download(body: string, filename: string, contentType: string): NextResponse {
  return new NextResponse(body, {
    headers: {
      'Content-Type': `${contentType}; charset=utf-8`,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}

const cmp = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)

/** 画面と同じ並び: 日付 → 時刻（時刻なしは後ろ） → 作った順 → 並び順 */
function compareEvents(a: EventPageRow, b: EventPageRow): number {
  if (a.event_date !== b.event_date) return cmp(a.event_date, b.event_date)
  if (a.event_time !== b.event_time) {
    if (a.event_time == null) return 1
    if (b.event_time == null) return -1
    return cmp(a.event_time, b.event_time)
  }
  return cmp(a.created_at, b.created_at) || a.ord - b.ord || cmp(a.id, b.id)
}

/**
 * できごとを全件取る。同じ日に何件もあるので、日付と id の組でたどる（日付だけでたどると、ページの境目の日の残りを取りこぼす）。
 * 途中の失敗は不完全なバックアップにしない（null）。テーブルがまだ無い（マイグレーション前）なら、できごとは 1 件もない
 */
async function fetchAllEvents(supabase: Supabase, userId: string): Promise<EventExportRow[] | null> {
  const rows: EventPageRow[] = []
  let last: { date: string; id: string } | null = null
  while (true) {
    let query = supabase
      .from('day_events')
      .select(`id, ord, ${EVENT_EXPORT_COLUMNS.join(', ')}`)
      .eq('user_id', userId)
      .order('event_date', { ascending: true })
      .order('id', { ascending: true })
      .limit(PAGE_SIZE)
    if (last) query = query.or(`event_date.gt.${last.date},and(event_date.eq.${last.date},id.gt.${last.id})`)
    const { data, error } = await query
    if (error) return !last && isMissingTableError(error) ? [] : null
    const page = (data ?? []) as unknown as EventPageRow[]
    if (page.length === 0) break
    rows.push(...page)
    const tail = page[page.length - 1]
    last = { date: String(tail.event_date), id: tail.id }
  }
  rows.sort(compareEvents)
  return rows.map((row) => Object.fromEntries(EVENT_EXPORT_COLUMNS.map((col) => [col, row[col]])) as EventExportRow)
}

export async function GET(req: NextRequest) {
  const supabase = await createReadonlyServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const requested = req.nextUrl.searchParams.get('format')
  if (requested === 'events-json' || requested === 'events-csv') {
    const events = await fetchAllEvents(supabase, user.id)
    if (!events) return NextResponse.json({ error: 'データ取得に失敗しました' }, { status: 500 })
    const name = `inner-mirror-events-${todayJST()}`
    return requested === 'events-csv'
      ? download(toCsv(EVENT_EXPORT_COLUMNS, events), `${name}.csv`, 'text/csv')
      : download(JSON.stringify(events, null, 2), `${name}.json`, 'application/json')
  }

  const format = requested === 'csv' ? 'csv' : 'json'

  const rows: ExportRow[] = []
  let lastDate: string | null = null
  // 日付はユーザー内で一意。サーバー側の取得上限が要求件数より小さくても、
  // 短いページで打ち切らず空になるまで取得する。途中の失敗は不完全なバックアップにしない。
  while (true) {
    let query = supabase
      .from('diary_entries')
      .select(EXPORT_COLUMNS.join(', '))
      .eq('user_id', user.id)
      .order('entry_date', { ascending: true })
      .limit(PAGE_SIZE)
    if (lastDate) query = query.gt('entry_date', lastDate)
    const { data, error } = await query
    if (error) {
      return NextResponse.json({ error: 'データ取得に失敗しました' }, { status: 500 })
    }
    const page = (data ?? []) as unknown as ExportRow[]
    if (page.length === 0) break
    rows.push(...page)
    lastDate = page[page.length - 1].entry_date as string
  }
  const dateStamp = todayJST()

  if (format === 'csv') {
    return download(toCsv(EXPORT_COLUMNS, rows), `inner-mirror-export-${dateStamp}.csv`, 'text/csv')
  }
  return download(JSON.stringify(rows, null, 2), `inner-mirror-export-${dateStamp}.json`, 'application/json')
}
