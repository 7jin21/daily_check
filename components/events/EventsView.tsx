import EventsScreen, { type EventsLoadState } from './EventsScreen'
import type { createServerSupabaseClient } from '@/lib/supabase-server'
import {
  cutPageByDay,
  DAY_EVENT_COLUMNS,
  EVENTS_PAGE_SIZE,
  isMissingTableError,
  type DayEvent,
  type EventsParams,
} from '@/lib/events-query'
import { subtractDays } from '@/lib/jst'

// できごとの一覧（/entries?view=events）のデータを取って、画面に渡す（サーバーで動く）。
// ページ送りは日付で区切る（lib/events-query.ts の cutPageByDay）。

type ServerClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

/** 絞り込みの条件をつけた問い合わせ（並べ替えと件数の上限は呼び出し側でつける） */
function filteredEvents(supabase: ServerClient, userId: string, p: EventsParams, columns: string, countOnly = false) {
  let query = supabase
    .from('day_events')
    .select(columns, countOnly ? { count: 'exact', head: true } : undefined)
    .eq('user_id', userId)
  if (p.cat === 'none') query = query.eq('categories', '{}')
  else if (p.cat) query = query.contains('categories', [p.cat])
  if (p.star) query = query.eq('starred', true)
  if (p.q) query = query.or(`title.ilike.%${p.q}%,note.ilike.%${p.q}%`)
  return query
}

interface Props {
  supabase: ServerClient
  userId: string
  params: EventsParams
  today: string
}

export default async function EventsView({ supabase, userId, params, today }: Props) {
  const filtering = params.cat !== null || params.q !== '' || params.star
  const screen = (state: EventsLoadState, rows: DayEvent[] = [], extra: Partial<Parameters<typeof EventsScreen>[0]> = {}) => (
    <EventsScreen params={params} today={today} rows={rows} diaries={{}} total={null} nextTo={null} state={state} {...extra} />
  )

  // 新しい日から（時刻のあるものは時刻順に先、ないものは登録した順・本文に出てくる順）
  let page = filteredEvents(supabase, userId, params, DAY_EVENT_COLUMNS)
  if (params.to) page = page.lte('event_date', params.to)
  const [pageRes, countRes] = await Promise.all([
    page
      .order('event_date', { ascending: false })
      .order('event_time', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .order('ord', { ascending: true })
      .limit(EVENTS_PAGE_SIZE + 1),
    filtering ? filteredEvents(supabase, userId, params, 'id', true) : null,
  ])

  if (pageRes.error) {
    if (isMissingTableError(pageRes.error)) return screen('missing-table')
    console.error('Failed to fetch day events:', pageRes.error)
    return screen('error')
  }

  const cut = cutPageByDay((pageRes.data ?? []) as unknown as DayEvent[])
  let rows = cut.rows
  let nextTo = cut.nextTo
  if (cut.fullDay) {
    // 1 日だけで 1 ページを超えた: その日を丸ごと出し、もっと前の日があれば次のページにする
    const day = cut.fullDay
    const [dayRes, olderRes] = await Promise.all([
      filteredEvents(supabase, userId, params, DAY_EVENT_COLUMNS)
        .eq('event_date', day)
        .order('event_time', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true })
        .order('ord', { ascending: true })
        .limit(1000),
      filteredEvents(supabase, userId, params, 'id').lt('event_date', day).limit(1),
    ])
    if (dayRes.error || olderRes.error) {
      console.error('Failed to fetch a full day of events:', dayRes.error ?? olderRes.error)
      return screen('error')
    }
    rows = (dayRes.data ?? []) as unknown as DayEvent[]
    nextTo = (olderRes.data ?? []).length > 0 ? subtractDays(day, 1) : null
  }

  // 表示する日の気分（日記のある日だけ。1 回で取る）
  const dates = [...new Set(rows.map((r) => r.event_date))]
  const diaries: Record<string, number | null> = {}
  if (dates.length > 0) {
    const { data, error } = await supabase
      .from('diary_entries')
      .select('entry_date, mood')
      .eq('user_id', userId)
      .in('entry_date', dates)
    if (error) console.error('Failed to fetch moods for events:', error)
    for (const d of (data ?? []) as { entry_date: string; mood: number | null }[]) diaries[d.entry_date] = d.mood ?? null
  }

  return screen('ok', rows, { diaries, nextTo, total: countRes?.count ?? null })
}
