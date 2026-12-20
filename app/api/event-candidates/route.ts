import { NextRequest, NextResponse } from 'next/server'
import { createReadonlyServerClient } from '@/lib/supabase-server'
import { getGroqClient, GROQ_MODELS } from '@/lib/groq'
import { normalizeForMatch } from '@/lib/event-text'
import { notesText, suggestionsFromLines, verifySuggestions, type EventSuggestion, type NotesInput } from '@/lib/event-candidates'
import { buildEventUserPrompt, EVENT_GENERATION, EVENT_SYSTEM_PROMPT, readEventNotes } from '@/lib/event-prompt'

// 夜のチェックインの入力から「できごと」の候補を切り出す（下書き画面が 1 回だけ呼ぶ）。
//
// 重要な設計方針:
// - 題名は本人の文の一部をそのまま抜き出させ、サーバーで照合する。本人の入力に含まれない題名（言い換え・作り話）は捨て、
//   残す題名は本人が書いた文字に戻す（lib/event-candidates.ts の verifySuggestions）。
// - 日記の流れを止めない。AI が未設定・失敗・すべて照合できなかったときは、「今日あったこと」の箇条書きの行を候補にする。
// - プロンプトと生成パラメータは lib/event-prompt.ts（評価スクリプト scripts/eval-events.ts と共通）。

export const runtime = 'nodejs'

interface CandidatesResponse {
  suggestions: EventSuggestion[]
  /** ai = AI が本人の文から切り出した候補、line = 箇条書きの行（AI を使っていない） */
  source: 'ai' | 'line'
}

/** AI が使えないときの候補（箇条書きの行。1 行だけの文章からは作らない） */
const fallback = (input: NotesInput): CandidatesResponse => ({ suggestions: suggestionsFromLines(input.events), source: 'line' })

export async function POST(req: NextRequest) {
  // 1. セッション確認（未ログインは弾く）
  const supabase = await createReadonlyServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // 2. 入力（1 欄 1000 字まで読む）
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const input = readEventNotes(body)
  const notes = notesText(input)

  // 3. 材料が無ければ AI を呼ばない（題名は 2 文字以上）
  if (normalizeForMatch(notes).length < 2) return NextResponse.json({ suggestions: [], source: 'line' } satisfies CandidatesResponse)

  // 4. GROQ 未設定 → 箇条書きの行（日記の流れは止めない）
  if (!process.env.GROQ_API_KEY) return NextResponse.json(fallback(input))

  // 5. 切り出し
  try {
    const completion = await getGroqClient().chat.completions.create({
      model: GROQ_MODELS.fast,
      ...EVENT_GENERATION,
      messages: [
        { role: 'system', content: EVENT_SYSTEM_PROMPT },
        { role: 'user', content: buildEventUserPrompt(input) },
      ],
    })
    const text = completion.choices[0]?.message?.content ?? ''
    const parsed = JSON.parse(text) as { events?: unknown }
    if (!Array.isArray(parsed.events)) throw new Error('events が配列ではありません')

    const { items, dropped } = verifySuggestions(notes, parsed.events)
    // 出した候補がどれも本人の言葉と照合できなかった（言い換えた）ときは、AI が使えないときと同じ扱いにする
    if (items.length === 0 && dropped.length > 0) return NextResponse.json(fallback(input))
    return NextResponse.json({ suggestions: items, source: 'ai' } satisfies CandidatesResponse)
  } catch (err) {
    console.error('GROQ event-candidates error:', err)
    return NextResponse.json(fallback(input))
  }
}
