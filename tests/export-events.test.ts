import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// /api/export?format=events-json | events-csv: できごとの全件を、日付と id の組でたどって欠けなく出す
interface Row {
  id: string
  ord: number
  event_date: string
  event_time: string | null
  title: string
  categories: string[]
  note: string | null
  starred: boolean
  source: string
  created_at: string
}

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  cursors: [] as string[],
  pageCap: 2,
  errorAt: 0,
  missingTable: false,
  userId: 'user-a' as string | null,
  selected: '',
}))

vi.mock('@/lib/supabase-server', () => ({
  createReadonlyServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: db.userId ? { id: db.userId } : null } }) },
    from(table: string) {
      expect(table).toBe('day_events')
      const orders: string[] = []
      let cursor = ''
      const query = {
        select(columns: string) {
          db.selected = columns
          return query
        },
        eq(column: string, value: string) {
          expect(column).toBe('user_id')
          expect(value).toBe(db.userId)
          return query
        },
        order(column: string, options: { ascending: boolean }) {
          expect(options.ascending).toBe(true)
          orders.push(column)
          return query
        },
        limit() {
          return query
        },
        or(filter: string) {
          cursor = filter
          return query
        },
        then(resolve: (value: unknown) => unknown) {
          expect(orders).toEqual(['event_date', 'id'])
          db.cursors.push(cursor)
          if (db.missingTable) return Promise.resolve({ data: null, error: { code: 'PGRST205', message: 'day_events' } }).then(resolve)
          if (db.errorAt === db.cursors.length) return Promise.resolve({ data: null, error: { message: 'unavailable' } }).then(resolve)
          // 日付と id の組でたどる: (event_date, id) > (date, id)
          const m = cursor.match(/^event_date\.gt\.([\d-]+),and\(event_date\.eq\.([\d-]+),id\.gt\.([^)]+)\)$/)
          if (cursor) expect(m?.[1]).toBe(m?.[2])
          const after = m ? { date: m[1], id: m[3] } : null
          const page = [...db.rows]
            .sort((a, b) => (a.event_date === b.event_date ? (a.id < b.id ? -1 : 1) : a.event_date < b.event_date ? -1 : 1))
            .filter((r) => !after || r.event_date > after.date || (r.event_date === after.date && r.id > after.id))
            .slice(0, db.pageCap)
          return Promise.resolve({ data: page, error: null }).then(resolve)
        },
      }
      return query
    },
  }),
}))

const { GET } = await import('@/app/api/export/route')

const row = (over: Partial<Row> & Pick<Row, 'id' | 'event_date' | 'title'>): Row => ({
  ord: 0,
  event_time: null,
  categories: [],
  note: null,
  starred: false,
  source: 'manual',
  created_at: '2026-12-01T10:00:00+00:00',
  ...over,
})

const get = (format: string) => GET(new NextRequest(`http://localhost/api/export?format=${format}`))

beforeEach(() => {
  // 同じ日（12/02）に 5 件。id の順と、画面の並び（時刻 → 作った順 → 並び順）は違う
  db.rows = [
    row({ id: 'e', event_date: '2026-12-02', title: '夜ごはん', event_time: '19:00:00' }),
    row({ id: 'a', event_date: '2026-12-02', title: '散歩', created_at: '2026-12-02T12:00:00+00:00', ord: 1 }),
    row({ id: 'c', event_date: '2026-12-02', title: '朝会', event_time: '09:30:00', categories: ['work', 'people'] }),
    row({ id: 'b', event_date: '2026-12-02', title: '読書', created_at: '2026-12-02T12:00:00+00:00', ord: 0 }),
    row({ id: 'd', event_date: '2026-12-02', title: 'ジム', created_at: '2026-12-02T08:00:00+00:00' }),
    row({ id: 'z', event_date: '2026-12-01', title: 'Aさんと、"ランチ"', note: '駅前の店\n2 回目', starred: true, source: 'ai' }),
    row({ id: 'y', event_date: '2026-12-03', title: '通院', categories: ['health'], source: 'calendar' }),
  ]
  db.cursors = []
  db.pageCap = 2
  db.errorAt = 0
  db.missingTable = false
  db.userId = 'user-a'
})

describe('/api/export できごと', () => {
  it('1 ページより多い日があっても、日付と id の組でたどって全件を出す。並びは画面と同じ', async () => {
    const res = await get('events-json')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="inner-mirror-events-\d{4}-\d{2}-\d{2}\.json"$/)
    const json = (await res.json()) as Record<string, unknown>[]
    expect(json.map((r) => r.title)).toEqual(['Aさんと、"ランチ"', '朝会', '夜ごはん', 'ジム', '読書', '散歩', '通院'])
    // 7 件 ÷ 2 件ずつ ＝ 4 ページと、空を確かめる 1 回
    expect(db.cursors).toEqual([
      '',
      'event_date.gt.2026-12-02,and(event_date.eq.2026-12-02,id.gt.a)',
      'event_date.gt.2026-12-02,and(event_date.eq.2026-12-02,id.gt.c)',
      'event_date.gt.2026-12-02,and(event_date.eq.2026-12-02,id.gt.e)',
      'event_date.gt.2026-12-03,and(event_date.eq.2026-12-03,id.gt.y)',
    ])
    // id と並び順は読むが、ファイルには出さない
    expect(db.selected).toMatch(/^id, ord, /)
    expect(Object.keys(json[0])).toEqual(['event_date', 'event_time', 'title', 'categories', 'note', 'starred', 'source', 'created_at'])
    expect(json[1]).toMatchObject({ event_time: '09:30:00', categories: ['work', 'people'] })
  })

  it('CSV: 見出しつき・BOM つき。カテゴリは | でつなぎ、カンマ・引用符・改行を含む値は囲む', async () => {
    const res = await get('events-csv')
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('Content-Disposition')).toMatch(/inner-mirror-events-.*\.csv"$/)
    // BOM はバイトで確かめる（text() は UTF-8 として読むときに BOM を外す）
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const csv = new TextDecoder().decode(bytes)
    expect(csv.startsWith('event_date,event_time,title,categories,note,starred,source,created_at\n')).toBe(true)
    expect(csv).toContain('2026-12-01,,"Aさんと、""ランチ""",,"駅前の店\n2 回目",true,ai,2026-12-01T10:00:00+00:00')
    expect(csv).toContain('2026-12-02,09:30:00,朝会,work|people,,false,manual,')
    expect(csv.trim().split('\n')).toHaveLength(1 + 7 + 1) // 見出し＋7 件（メモの改行で 1 行増える）
  })

  it('途中のページの失敗を、不完全なエクスポートの成功として返さない', async () => {
    db.errorAt = 2
    const res = await get('events-json')
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'データ取得に失敗しました' })
  })

  it('テーブルがまだ無い（マイグレーション前）ときは、空のファイル', async () => {
    db.missingTable = true
    const res = await get('events-json')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
    expect((await (await get('events-csv')).text()).trim()).toBe('event_date,event_time,title,categories,note,starred,source,created_at')
  })

  it('未ログインでは取得しない', async () => {
    db.userId = null
    expect((await get('events-json')).status).toBe(401)
    expect(db.cursors).toEqual([])
  })
})
