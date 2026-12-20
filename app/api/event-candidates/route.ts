import { NextRequest, NextResponse } from 'next/server'
import { createReadonlyServerClient } from '@/lib/supabase-server'
import { getGroqClient, GROQ_MODELS } from '@/lib/groq'
import { EVENT_CATEGORIES } from '@/lib/event-categories'
import { normalizeForMatch } from '@/lib/event-text'
import {
  MAX_EVENT_SUGGESTIONS,
  notesText,
  suggestionsFromLines,
  verifySuggestions,
  type EventSuggestion,
  type NotesInput,
} from '@/lib/event-candidates'

// 夜のチェックインの入力から「できごと」の候補を切り出す（下書き画面が 1 回だけ呼ぶ）。
//
// 重要な設計方針:
// - 題名は本人の文の一部をそのまま抜き出させ、サーバーで照合する。本人の入力に含まれない題名（言い換え・作り話）は捨て、
//   残す題名は本人が書いた文字に戻す（lib/event-candidates.ts の verifySuggestions）。
// - 日記の流れを止めない。AI が未設定・失敗・すべて照合できなかったときは、「今日あったこと」の箇条書きの行を候補にする。

export const runtime = 'nodejs'

/** 1 欄の上限（清書の API と同じ。超えた分は読まない） */
const FIELD_MAX = 1000

const FIELDS = [
  ['events', '今日あったこと'],
  ['challenges', '困ったこと・課題'],
  ['gratitude', '感謝できること'],
  ['freeform', '自由メモ'],
] as const

interface CandidatesResponse {
  suggestions: EventSuggestion[]
  /** ai = AI が本人の文から切り出した候補、line = 箇条書きの行（AI を使っていない） */
  source: 'ai' | 'line'
}

function readNotes(body: unknown): NotesInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const field = (k: keyof NotesInput) => (typeof b[k] === 'string' ? (b[k] as string).slice(0, FIELD_MAX) : '')
  return { events: field('events'), challenges: field('challenges'), gratitude: field('gratitude'), freeform: field('freeform') }
}

/** AI が使えないときの候補（箇条書きの行。1 行だけの文章からは作らない） */
const fallback = (input: NotesInput): CandidatesResponse => ({ suggestions: suggestionsFromLines(input.events), source: 'line' })

// 「その他」は AI には付けさせない（迷うものは付けないほうが、本人があとで選びやすい）
const CATEGORY_GUIDE = EVENT_CATEGORIES.filter((c) => c.code !== 'other')
  .map((c) => `- ${c.code}（${c.label}：${c.hint}）`)
  .join('\n')

const SYSTEM_PROMPT = `あなたは日記のメモから「できごと」を拾い出すアシスタントです。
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

function buildUserPrompt(input: NotesInput): string {
  return FIELDS.filter(([k]) => input[k].trim())
    .map(([k, label]) => `【${label}】\n${input[k].trim()}`)
    .join('\n\n')
}

export async function POST(req: NextRequest) {
  // 1. セッション確認（未ログインは弾く）
  const supabase = await createReadonlyServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // 2. 入力
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const input = readNotes(body)
  const notes = notesText(input)

  // 3. 材料が無ければ AI を呼ばない（題名は 2 文字以上）
  if (normalizeForMatch(notes).length < 2) return NextResponse.json({ suggestions: [], source: 'line' } satisfies CandidatesResponse)

  // 4. GROQ 未設定 → 箇条書きの行（日記の流れは止めない）
  if (!process.env.GROQ_API_KEY) return NextResponse.json(fallback(input))

  // 5. 切り出し（短い抜き出しなので高速モデル / JSON モード / 毎回同じ結果になるよう temperature 0）
  try {
    const completion = await getGroqClient().chat.completions.create({
      model: GROQ_MODELS.fast,
      max_tokens: 1000,
      temperature: 0,
      // gpt-oss は reasoning が JSON モードを壊し 400(json_validate_failed) を起こすことがあるため抑える
      reasoning_effort: 'low',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserPrompt(input) },
      ],
    })
    const text = completion.choices[0]?.message?.content ?? ''
    const parsed = JSON.parse(text) as { events?: unknown }
    if (!Array.isArray(parsed.events)) throw new Error('events が配列ではありません')

    const { items, dropped } = verifySuggestions(notes, parsed.events)
    // 出した候補がどれも本人の言葉と照合できなかった（言い換えた）ときは、AI が使えないときと同じ扱いにする
    if (items.length === 0 && dropped > 0) return NextResponse.json(fallback(input))
    return NextResponse.json({ suggestions: items, source: 'ai' } satisfies CandidatesResponse)
  } catch (err) {
    console.error('GROQ event-candidates error:', err)
    return NextResponse.json(fallback(input))
  }
}
