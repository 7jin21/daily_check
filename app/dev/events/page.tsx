import { notFound } from 'next/navigation'
import DayEvents from '@/components/events/DayEvents'
import EventsScreen, { type EventsLoadState } from '@/components/events/EventsScreen'
import { parseEventsParams, type DayEvent } from '@/lib/events-query'
import { subtractDays, todayJST } from '@/lib/jst'

// 開発専用: できごとの一覧を、ログインや DB なしで確かめる（デザイン確認用。本番では 404）
// ?state=empty | missing | error ／ 絞り込み: ?cat=people ・ ?star=1 ・ ?q=ランチ（見本の中で絞り込む）
// ?part=day: 日記の詳細画面に置く「その日のできごと」の目次（&state=empty で何もない日）
// 編集シートは開けるが、保存はできない（ログインしていないので、エラーの見た目を確かめられる）

function sampleEvents(today: string): DayEvent[] {
  const ev = (id: string, daysAgo: number, time: string | null, title: string, categories: string[], extra: Partial<DayEvent> = {}): DayEvent => ({
    id,
    event_date: subtractDays(today, daysAgo),
    event_time: time,
    title,
    categories,
    note: null,
    starred: false,
    source: 'manual',
    ...extra,
  })
  return [
    ev('1', 0, '09:30:00', '定例会議', ['work'], { source: 'calendar' }),
    ev('2', 0, '12:10:00', 'Aさんとランチ', ['people', 'food'], { source: 'memo', starred: true }),
    ev('3', 0, null, 'ジムで5km走った', ['exercise'], { source: 'ai' }),
    ev('4', 0, null, '夜は「鬼平犯科帳」を読んだ', ['leisure'], { source: 'ai', note: '第3巻の途中まで。長谷川平蔵の台詞がいい' }),
    ev('5', 1, null, '在宅勤務', ['work'], { source: 'calendar' }),
    ev('6', 1, '18:00:00', '歯医者', ['health'], { source: 'calendar' }),
    ev('7', 1, null, '母と電話', ['people']),
    ev('8', 3, null, '美術館で印象派展を見た', ['outing', 'leisure'], { starred: true, note: '思ったより混んでいた' }),
    ev('9', 3, null, '洗濯と掃除', ['home']),
    ev('10', 4, null, 'なんとなく早起きできた', []),
    ev('11', 25, null, '友人の結婚式', ['people', 'outing'], { starred: true }),
  ].sort(
    // DB と同じ並び: 新しい日から。同じ日の中は、時刻のあるものを時刻順に先に
    (a, b) =>
      b.event_date.localeCompare(a.event_date) ||
      (a.event_time ?? '99').localeCompare(b.event_time ?? '99')
  )
}

export default async function DevEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; cat?: string; star?: string; q?: string; part?: string }>
}) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = await searchParams
  const params = parseEventsParams(sp)
  const today = todayJST()
  const state: EventsLoadState = sp.state === 'missing' ? 'missing-table' : sp.state === 'error' ? 'error' : 'ok'

  const rows = sp.state === 'empty' ? [] : sampleEvents(today)

  if (sp.part === 'day') {
    return (
      <div className="px-4 pt-6 pb-8">
        <DayEvents date={today} events={rows.filter((r) => r.event_date === today)} />
      </div>
    )
  }
  const filtered = rows.filter(
    (r) =>
      (!params.cat || (params.cat === 'none' ? r.categories.length === 0 : r.categories.includes(params.cat))) &&
      (!params.star || r.starred) &&
      (!params.rawQuery || r.title.includes(params.rawQuery) || (r.note ?? '').includes(params.rawQuery))
  )
  const filtering = params.cat !== null || params.rawQuery !== '' || params.star
  const diaries: Record<string, number | null> = {
    [today]: 4,
    [subtractDays(today, 1)]: 2,
    [subtractDays(today, 3)]: 5,
    [subtractDays(today, 4)]: null,
  }

  return (
    <EventsScreen
      params={params}
      today={today}
      rows={state === 'ok' ? filtered : []}
      diaries={diaries}
      total={filtering ? filtered.length : null}
      nextTo={state === 'ok' && filtered.length > 0 && !filtering ? subtractDays(today, 26) : null}
      state={state}
    />
  )
}
