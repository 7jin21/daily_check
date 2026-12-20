import { notFound } from 'next/navigation'
import ViewsPreview from './ViewsPreview'

// 開発専用: 下書き画面の待ち時間・清書中・保存のあとを、ログインや AI なしで確かめる（デザイン確認用。本番では 404）
// ?view=reading | generating | saved | candidates ／ &mood=1〜5 ／ &merged=1（追記） ／ &past=1（書き忘れた日）
// view=saved のとき &events=saving | saved | failed（できごとを一覧に残した結果）
// view=candidates（保存ボタンの上の、できごとの候補）のとき &searching=1（候補を探している最中） ／ &empty=1（候補なし）
const EVENT_STATUSES = ['saving', 'saved', 'failed'] as const

export default async function DevViewsPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string
    mood?: string
    merged?: string
    past?: string
    events?: string
    searching?: string
    empty?: string
  }>
}) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { view, mood, merged, past, events, searching, empty } = await searchParams
  const m = Number(mood)
  return (
    <ViewsPreview
      view={view === 'reading' || view === 'saved' || view === 'candidates' ? view : 'generating'}
      mood={m >= 1 && m <= 5 ? m : 4}
      merged={merged === '1'}
      past={past === '1'}
      events={EVENT_STATUSES.find((s) => s === events) ?? null}
      searching={searching === '1'}
      empty={empty === '1'}
    />
  )
}
