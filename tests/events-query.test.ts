import { describe, expect, it } from 'vitest'
import {
  cutPageByDay,
  eventsHref,
  formatEventTime,
  groupEventsByDay,
  isCalendarDate,
  isMissingTableError,
  parseEventsParams,
} from '@/lib/events-query'
import { subtractDays } from '@/lib/jst'

describe('isCalendarDate', () => {
  it('暦に実在する YYYY-MM-DD だけ', () => {
    expect(isCalendarDate('2026-12-20')).toBe(true)
    expect(isCalendarDate('2024-02-29')).toBe(true)
    expect(isCalendarDate('2026-02-29')).toBe(false)
    expect(isCalendarDate('2026-02-30')).toBe(false)
    expect(isCalendarDate('2026-13-01')).toBe(false)
    expect(isCalendarDate('2026-1-1')).toBe(false)
    expect(isCalendarDate('2026-12-20T00:00')).toBe(false)
    expect(isCalendarDate('')).toBe(false)
  })
})

describe('parseEventsParams', () => {
  it('何も指定がなければ、新しい日からすべて', () => {
    expect(parseEventsParams({})).toEqual({ cat: null, rawQuery: '', q: '', star: false, to: null })
  })

  it('正しい値を読み取る', () => {
    expect(parseEventsParams({ cat: 'people', q: ' ランチ ', star: '1', to: '2026-12-01' })).toEqual({
      cat: 'people',
      rawQuery: 'ランチ',
      q: 'ランチ',
      star: true,
      to: '2026-12-01',
    })
    expect(parseEventsParams({ cat: 'none' }).cat).toBe('none')
  })

  it('壊れた値・知らない値は「指定なし」にする（画面をエラーにしない）', () => {
    expect(parseEventsParams({ cat: 'family', star: 'true', to: '2026-02-30' })).toEqual({
      cat: null,
      rawQuery: '',
      q: '',
      star: false,
      to: null,
    })
    expect(parseEventsParams({ to: "2026-12-01' or 1=1" }).to).toBeNull()
  })

  it('検索語は検索条件に入れられる形にする', () => {
    const p = parseEventsParams({ q: '50%off (sale), ok' })
    expect(p.rawQuery).toBe('50%off (sale), ok')
    expect(p.q).toBe('50\\%off  sale   ok')
  })
})

describe('eventsHref', () => {
  it('指定のない条件は付けない', () => {
    expect(eventsHref({})).toBe('/entries?view=events')
  })

  it('条件を URL に入れ、読み戻すと同じになる', () => {
    const href = eventsHref({ cat: 'people', q: 'ランチ & お茶', star: true, to: '2026-12-01' })
    const sp = new URL(href, 'https://example.test').searchParams
    expect(sp.get('view')).toBe('events')
    expect(parseEventsParams(Object.fromEntries(sp))).toEqual(
      parseEventsParams({ cat: 'people', q: 'ランチ & お茶', star: '1', to: '2026-12-01' })
    )
  })
})

describe('cutPageByDay', () => {
  const row = (date: string, id: string) => ({ event_date: date, id })

  it('1 ページに収まれば、そのまま・次のページなし', () => {
    const rows = [row('2026-12-20', 'a'), row('2026-12-19', 'b')]
    expect(cutPageByDay(rows, 3)).toEqual({ rows, nextTo: null, fullDay: null })
  })

  it('境目の日（ページの次の 1 件目の日）は、まるごと次のページへ回す', () => {
    const rows = [row('2026-12-20', 'a'), row('2026-12-20', 'b'), row('2026-12-19', 'c'), row('2026-12-19', 'd')]
    expect(cutPageByDay(rows, 3)).toEqual({ rows: rows.slice(0, 2), nextTo: '2026-12-19', fullDay: null })
  })

  it('日がちょうど区切れていても、次の 1 件目の日から次のページにする', () => {
    const rows = [row('2026-12-20', 'a'), row('2026-12-19', 'b'), row('2026-12-18', 'c'), row('2026-12-17', 'd')]
    expect(cutPageByDay(rows, 3)).toEqual({ rows: rows.slice(0, 3), nextTo: '2026-12-17', fullDay: null })
  })

  it('1 日だけで 1 ページを超えたら、その日を丸ごと取り直すよう伝える', () => {
    const rows = [row('2026-12-20', 'a'), row('2026-12-20', 'b'), row('2026-12-20', 'c'), row('2026-12-20', 'd')]
    expect(cutPageByDay(rows, 3)).toEqual({ rows: [], nextTo: null, fullDay: '2026-12-20' })
  })

  it('ページを順にたどると、どの日も割れずに、全件をちょうど 1 回ずつ出す', () => {
    // 日ごとの件数: 2, 1, 5（1 ページを超える日）, 3, 1, 2
    const counts: [string, number][] = [
      ['2026-12-20', 2],
      ['2026-12-19', 1],
      ['2026-12-15', 5],
      ['2026-12-14', 3],
      ['2026-11-30', 1],
      ['2026-11-02', 2],
    ]
    const all = counts.flatMap(([date, n]) => Array.from({ length: n }, (_, i) => row(date, `${date}#${i}`)))
    const pageSize = 4
    const seen: string[] = []
    const pages: string[][] = []
    let to: string | null = null
    for (let guard = 0; guard < 20; guard++) {
      const fetched = all.filter((r) => !to || r.event_date <= to).slice(0, pageSize + 1)
      const cut = cutPageByDay(fetched, pageSize)
      let rows = cut.rows
      let next = cut.nextTo
      if (cut.fullDay) {
        const day = cut.fullDay
        rows = all.filter((r) => r.event_date === day)
        next = all.some((r) => r.event_date < day) ? subtractDays(day, 1) : null
      }
      pages.push(rows.map((r) => r.event_date))
      seen.push(...rows.map((r) => r.id))
      if (!next) break
      to = next
    }
    expect(seen).toEqual(all.map((r) => r.id))
    // ある日が 2 つのページに分かれていない
    const pageOf = new Map<string, number>()
    pages.forEach((dates, i) =>
      dates.forEach((d) => {
        expect(pageOf.get(d) ?? i).toBe(i)
        pageOf.set(d, i)
      })
    )
  })
})

describe('groupEventsByDay', () => {
  it('月 → 日 にまとめ、並びは変えない', () => {
    const rows = [
      { event_date: '2026-12-20', id: 'a' },
      { event_date: '2026-12-20', id: 'b' },
      { event_date: '2026-12-01', id: 'c' },
      { event_date: '2026-11-30', id: 'd' },
    ]
    expect(groupEventsByDay(rows)).toEqual([
      {
        month: '2026-12',
        days: [
          { date: '2026-12-20', events: [rows[0], rows[1]] },
          { date: '2026-12-01', events: [rows[2]] },
        ],
      },
      { month: '2026-11', days: [{ date: '2026-11-30', events: [rows[3]] }] },
    ])
    expect(groupEventsByDay([])).toEqual([])
  })
})

describe('formatEventTime', () => {
  it('DB の time を HH:MM にする', () => {
    expect(formatEventTime('09:30:00')).toBe('09:30')
    expect(formatEventTime('23:59:59.123')).toBe('23:59')
    expect(formatEventTime(null)).toBeNull()
    expect(formatEventTime('')).toBeNull()
    expect(formatEventTime('9:30')).toBeNull()
  })
})

describe('isMissingTableError', () => {
  it('テーブルがまだ無いエラーを見分ける（PostgREST・Postgres・文言）', () => {
    expect(isMissingTableError({ code: 'PGRST205', message: "Could not find the table 'public.day_events' in the schema cache" })).toBe(true)
    expect(isMissingTableError({ code: '42P01', message: 'relation "public.day_events" does not exist' })).toBe(true)
    expect(isMissingTableError(new Error('relation "public.day_events" does not exist'))).toBe(true)
  })

  it('ほかのエラーは違う', () => {
    expect(isMissingTableError({ code: '42501', message: 'permission denied for table day_events' })).toBe(false)
    expect(isMissingTableError(new Error('Failed to fetch'))).toBe(false)
    expect(isMissingTableError(null)).toBe(false)
  })
})
