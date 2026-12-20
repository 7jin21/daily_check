// できごとの一覧（/entries?view=events）の、条件の読み取り・ページ送り・日ごとのまとめ（純粋関数）。
// ページ送りは日付で区切る: 1 ページに PAGE_SIZE 件まで取り、境目の日は丸ごと次のページへ回す（1 日のできごとがページで割れない）。
import { isEventCategory, type EventCategory } from '@/lib/event-categories'
import type { EventSource } from '@/lib/event-candidates'
import { sanitizeSearchQuery, SEARCH_QUERY_MAX } from '@/lib/search-query'

/** 1 ページに出すできごとの数（境目の日を次へ回すので、実際はこれ以下） */
export const EVENTS_PAGE_SIZE = 100

/** 一覧・詳細画面で読む列 */
export const DAY_EVENT_COLUMNS = 'id, event_date, event_time, title, categories, note, starred, source'

/** 画面に出す 1 件 */
export interface DayEvent {
  id: string
  event_date: string
  /** DB の time 型（"HH:MM:SS"）。なければ null */
  event_time: string | null
  title: string
  categories: string[]
  note: string | null
  starred: boolean
  source: EventSource
}

/** カテゴリの絞り込み（none = カテゴリなし） */
export type CategoryFilter = EventCategory | 'none'

export interface EventsParams {
  cat: CategoryFilter | null
  /** 入力されたままの検索語（画面の表示とリンク用） */
  rawQuery: string
  /** 検索条件に入れられる形の検索語 */
  q: string
  /** ★ のついたものだけ */
  star: boolean
  /** この日以前を出す（次のページ）。null なら新しい日から */
  to: string | null
}

/** 暦に実在する YYYY-MM-DD か（2026-02-30 のような日付を DB に渡してエラーにしない） */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** URL の値を読み取る。知らない値・壊れた値は「指定なし」として扱う（画面をエラーにしない） */
export function parseEventsParams(params: { cat?: string; q?: string; star?: string; to?: string }): EventsParams {
  const cat = params.cat === 'none' ? 'none' : isEventCategory(params.cat) ? params.cat : null
  const rawQuery = (params.q ?? '').trim().slice(0, SEARCH_QUERY_MAX)
  const to = params.to && isCalendarDate(params.to) ? params.to : null
  return { cat, rawQuery, q: sanitizeSearchQuery(rawQuery), star: params.star === '1', to }
}

/** 一覧の URL（指定のない条件は付けない） */
export function eventsHref(p: { cat?: CategoryFilter | null; q?: string; star?: boolean; to?: string | null }): string {
  const sp = new URLSearchParams({ view: 'events' })
  if (p.cat) sp.set('cat', p.cat)
  if (p.q) sp.set('q', p.q)
  if (p.star) sp.set('star', '1')
  if (p.to) sp.set('to', p.to)
  return `/entries?${sp}`
}

export interface PageCut<T> {
  /** このページに出す行（どの日も丸ごと入っている） */
  rows: T[]
  /** 次のページの to（この日以前）。次がなければ null */
  nextTo: string | null
  /**
   * 1 日だけで 1 ページを超えたときの、その日付。
   * 呼び出し側はその日を丸ごと取り直し、もっと前の日があれば subtractDays(fullDay, 1) を次のページにする
   */
  fullDay: string | null
}

/**
 * 日付の新しい順に pageSize + 1 件取った行を、日の途中で切れないように区切る。
 * pageSize + 1 件目の日は、このページで欠けているかもしれないので、まるごと次のページへ回す
 */
export function cutPageByDay<T extends { event_date: string }>(fetched: T[], pageSize: number = EVENTS_PAGE_SIZE): PageCut<T> {
  if (fetched.length <= pageSize) return { rows: fetched, nextTo: null, fullDay: null }
  const boundary = fetched[pageSize].event_date
  const end = fetched.findIndex((r) => r.event_date === boundary)
  if (end <= 0) return { rows: [], nextTo: null, fullDay: boundary }
  return { rows: fetched.slice(0, end), nextTo: boundary, fullDay: null }
}

export interface EventDay<T> {
  date: string
  events: T[]
}

export interface EventMonth<T> {
  /** YYYY-MM */
  month: string
  days: EventDay<T>[]
}

/** 並んだ行（日付の新しい順）を、月 → 日 にまとめる（並びはそのまま） */
export function groupEventsByDay<T extends { event_date: string }>(rows: T[]): EventMonth<T>[] {
  const months: EventMonth<T>[] = []
  for (const row of rows) {
    const month = row.event_date.slice(0, 7)
    let m = months[months.length - 1]
    if (!m || m.month !== month) {
      m = { month, days: [] }
      months.push(m)
    }
    let day = m.days[m.days.length - 1]
    if (!day || day.date !== row.event_date) {
      day = { date: row.event_date, events: [] }
      m.days.push(day)
    }
    day.events.push(row)
  }
  return months
}

/** DB の time（"09:30:00"）を "09:30" にする。形が違えば null */
export function formatEventTime(value: string | null | undefined): string | null {
  if (!value) return null
  const m = /^(\d{2}):(\d{2})/.exec(value)
  return m ? `${m[1]}:${m[2]}` : null
}

/**
 * できごとのテーブルがまだ無い（マイグレーションを適用する前の）エラーか。
 * 画面を落とさず「準備がまだ」と伝えるために使う（PostgREST: PGRST205 ／ Postgres: 42P01）
 */
export function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; message?: unknown }
  if (e.code === 'PGRST205' || e.code === '42P01') return true
  return typeof e.message === 'string' && /day_events/.test(e.message) && /does not exist|schema cache/i.test(e.message)
}
