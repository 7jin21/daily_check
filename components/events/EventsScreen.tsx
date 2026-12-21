import Link from 'next/link'
import AddEventButton from './AddEventButton'
import EventFilters from './EventFilters'
import EventTimeline from './EventTimeline'
import { EntriesHeader, ViewToggle } from '@/components/entries/EntriesChrome'
import { AlertIcon, ArrowLeftIcon, ArrowRightIcon, MirrorMark } from '@/components/ui/icons'
import { categoryLabel } from '@/lib/event-categories'
import { eventsHref, groupEventsByDay, type DayEvent, type EventsParams } from '@/lib/events-query'
import './events.css'

// できごとの一覧の画面（データの取得はしない。EventsView と開発用のプレビューから使う）

export type EventsLoadState = 'ok' | 'missing-table' | 'error'

interface Props {
  params: EventsParams
  today: string
  /** このページに出すできごと（日付の新しい順。日の途中で切れていない） */
  rows: DayEvent[]
  /** 日記のある日の気分（日記のない日は入っていない） */
  diaries: Record<string, number | null>
  /** 絞り込み中の件数（絞り込んでいないときは null） */
  total: number | null
  /** 古いほうへのページ送りの to（なければ null） */
  nextTo: string | null
  state: EventsLoadState
}

/** 絞り込みの条件を短い言葉にする（例: 人・「ランチ」） */
function filterLabel(p: EventsParams): string {
  const parts: string[] = []
  if (p.star) parts.push('★大切')
  if (p.cat) parts.push(p.cat === 'none' ? '未分類' : categoryLabel(p.cat))
  if (p.rawQuery) parts.push(`「${p.rawQuery}」`)
  return parts.join('・')
}

export default function EventsScreen({ params, today, rows, diaries, total, nextTo, state }: Props) {
  const filtering = params.cat !== null || params.rawQuery !== '' || params.star
  const base = { cat: params.cat, q: params.rawQuery, star: params.star }
  const nothingYet = state === 'ok' && rows.length === 0 && !filtering && !params.to

  return (
    <div className="px-5 pt-8 pb-8">
      <EntriesHeader eyebrow="Moments" title="できごと" action={state === 'ok' ? <AddEventButton date={null} /> : false} />

      <ViewToggle view="events" />

      {state !== 'ok' ? (
        <div className="notice" data-tone={state === 'missing-table' ? 'warn' : 'danger'} role="status">
          <AlertIcon size={18} />
          <div>
            <b>{state === 'missing-table' ? 'できごとの準備がまだです' : 'できごとを読み込めませんでした'}</b>
            {state === 'missing-table'
              ? 'データベースの更新（マイグレーションの適用）が済むと使えるようになります。日記はこれまでどおり使えます。'
              : '時間をおいて、開き直してください。日記はこれまでどおり使えます。'}
          </div>
        </div>
      ) : nothingYet ? (
        <div className="text-center py-16 text-[var(--muted)]">
          <MirrorMark size={48} className="empty-mark" />
          <p className="font-medium text-lg text-[var(--foreground)]">できごとは、まだありません</p>
          <p className="text-sm mt-2 leading-relaxed">
            夜の記録を保存すると、書いたことの中から
            <br />
            できごとが、ここに溜まっていきます。
            <br />
            ここから、ひとつずつ足すこともできます。
          </p>
          <div className="mt-6">
            <AddEventButton date={null} variant="button" />
          </div>
        </div>
      ) : (
        <>
          <EventFilters params={params} />

          {filtering && total !== null && (
            <div className="ev-summary">
              <p>
                <b>{filterLabel(params)}</b> のできごと {total} 件
              </p>
              <Link href={eventsHref({})} className="text-xs text-[var(--primary)] underline underline-offset-2">
                解除
              </Link>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="text-center py-16 text-[var(--muted)]">
              <MirrorMark size={44} className="empty-mark" />
              <p className="font-medium text-[var(--foreground)]">
                {params.to ? 'これより前のできごとはありません' : '見つかりませんでした'}
              </p>
              {!params.to && <p className="text-sm mt-2">条件を変えて試してみてください</p>}
            </div>
          ) : (
            <div className="mt-5">
              <EventTimeline months={groupEventsByDay(rows)} diaries={diaries} today={today} />
            </div>
          )}

          {(params.to || nextTo) && (
            <div className="flex items-center justify-between mt-8">
              {params.to ? (
                <Link href={eventsHref(base)} className="gap-1.5 text-sm text-[var(--primary)] font-bold font-ui inline-flex items-center">
                  <ArrowLeftIcon size={16} />
                  最新へ戻る
                </Link>
              ) : (
                <span />
              )}
              {nextTo ? (
                <Link
                  href={eventsHref({ ...base, to: nextTo })}
                  className="gap-1.5 text-sm text-[var(--primary)] font-bold font-ui inline-flex items-center"
                >
                  古いできごと
                  <ArrowRightIcon size={16} />
                </Link>
              ) : (
                <span />
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
