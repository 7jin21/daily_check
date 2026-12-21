// 下書き画面で、できごとの候補を本人の入力から切り出してもらう（/api/event-candidates）。
// 日記の流れを止めないため、例外を投げない: オフライン・ログイン切れ・サーバーの失敗・形の崩れた応答のときは、
// 「今日あったこと」の箇条書きの行を候補にする（サーバーで AI が使えないときと同じ代わりの結果）。
import { apiPost } from '@/lib/api-client'
import { normalizeCategories } from '@/lib/event-categories'
import {
  MAX_EVENT_CANDIDATES,
  suggestionsFromLines,
  type EventSuggestion,
  type EventSuggestionsCache,
  type NotesInput,
} from '@/lib/event-candidates'

export type SuggestionResult = Omit<EventSuggestionsCache, 'key'>

/** 応答の形を確かめる（本人の言葉かどうかの照合は、候補を作るとき buildEventCandidates がもう一度行う） */
function parseSuggestions(raw: unknown[]): EventSuggestion[] {
  const out: EventSuggestion[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const { title, categories } = r as { title?: unknown; categories?: unknown }
    if (typeof title === 'string' && title.trim()) out.push({ title, categories: normalizeCategories(categories) })
  }
  return out.slice(0, MAX_EVENT_CANDIDATES)
}

export async function requestEventSuggestions(input: NotesInput): Promise<SuggestionResult> {
  try {
    // 自動で再試行しない（候補は無くても日記は保存できる。待たせるより箇条書きの行で済ませる）
    const res = await apiPost<{ suggestions?: unknown; source?: unknown }>(
      '/api/event-candidates',
      { events: input.events, challenges: input.challenges, gratitude: input.gratitude, freeform: input.freeform },
      { retry: false }
    )
    if ((res.source === 'ai' || res.source === 'line') && Array.isArray(res.suggestions)) {
      return { source: res.source, items: parseSuggestions(res.suggestions) }
    }
  } catch {
    // 下の代わりの結果へ
  }
  return { source: 'line', items: suggestionsFromLines(input.events) }
}
