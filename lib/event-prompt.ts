// できごとの候補を切り出すプロンプトと生成パラメータ。
// 本番の /api/event-candidates と評価スクリプト（scripts/eval-events.ts）で同じものを使う（評価した設定と本番がずれないように）。
import { EVENT_CATEGORIES } from '@/lib/event-categories'
import { MAX_EVENT_SUGGESTIONS, type NotesInput } from '@/lib/event-candidates'

/** 1 欄の上限（清書の API と同じ。超えた分は読まない） */
export const EVENT_FIELD_MAX = 1000

/**
 * 短い抜き出しなので高速モデル・JSON モード・毎回同じ結果になるよう temperature 0。
 * gpt-oss は reasoning が JSON モードを壊し 400(json_validate_failed) を起こすことがあるため reasoning を抑え、
 * 推論のトークンも max_tokens に数えられるので余裕を持たせる
 */
export const EVENT_GENERATION = {
  max_tokens: 1000,
  temperature: 0,
  reasoning_effort: 'low',
  response_format: { type: 'json_object' },
} as const

const FIELDS = [
  ['events', '今日あったこと'],
  ['challenges', '困ったこと・課題'],
  ['gratitude', '感謝できること'],
  ['freeform', '自由メモ'],
] as const

// 「その他」は AI には付けさせない（迷うものは付けないほうが、本人があとで選びやすい）
const CATEGORY_GUIDE = EVENT_CATEGORIES.filter((c) => c.code !== 'other')
  .map((c) => `- ${c.code}（${c.label}：${c.hint}）`)
  .join('\n')

export const EVENT_SYSTEM_PROMPT = `あなたは日記のメモから「できごと」を拾い出すアシスタントです。
できごと＝その日にしたこと・起きたこと・会った人・行った場所・食べたもの。あとで「何があった日か」をたどる目印になる事実です。

拾わないもの:
- 気持ちや感想だけの文（例: 疲れた、楽しかった、不安だった）
- 考えたこと・気づいたこと・反省
- これからの予定や願望（例: 明日は早く寝たい）

title のルール（いちばん大事）:
- メモの文から、連続した一部を「そのまま」抜き出す。言い換え・要約・語順の入れ替え・言葉の追加はしない。漢字・かな・数字の書き方も変えない。
- 文末の「した」「しました」「に行った」などは省いてよい。それ以外は削らない。
- できるだけ短く（目安は 20 文字以内）。1 つの文に複数のできごとがあれば分ける。
  例: 「朝はジムで筋トレ、昼はAさんとランチした」→「ジムで筋トレ」「Aさんとランチ」
- 同じできごとは 1 回だけ。メモに出てくる順に、最大 ${MAX_EVENT_SUGGESTIONS} 件。
- できごとが無ければ空の配列にする。

categories のルール:
- 次の code から 0〜3 個。当てはまるものが無ければ空の配列。
${CATEGORY_GUIDE}

必ず次の JSON だけを返す:
{"events":[{"title":"メモから抜き出した言葉","categories":["work"]}]}`

/** 送られてきた本文から 4 つの欄を読む（文字列でない値は空。1 欄 EVENT_FIELD_MAX 字まで） */
export function readEventNotes(body: unknown): NotesInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const field = (k: keyof NotesInput) => (typeof b[k] === 'string' ? (b[k] as string).slice(0, EVENT_FIELD_MAX) : '')
  return { events: field('events'), challenges: field('challenges'), gratitude: field('gratitude'), freeform: field('freeform') }
}

/** AI に渡す本文: 書いた欄だけを見出しつきで並べる */
export function buildEventUserPrompt(input: NotesInput): string {
  return FIELDS.filter(([k]) => input[k].trim())
    .map(([k, label]) => `【${label}】\n${input[k].trim()}`)
    .join('\n\n')
}
