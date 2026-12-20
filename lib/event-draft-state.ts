// 夜のチェックインのあいだ、端末（チェックインのストア）に残す「できごと」の状態と、その読み戻し。
// ストアはチェックイン・下書き・設定の各画面が読み込むので、ここには照合や候補の組み立て（lib/event-candidates.ts。
// 正規化の表なども含む）を持ち込まない。ここに置くと、それを使わない画面のファイルまで大きくなるため。
import { normalizeCategories, type EventCategory } from '@/lib/event-categories'

/** チェックインで「今日あったこと」に入れた ひとこと・予定 */
export interface PickedEvent {
  key: string
  title: string
  /** HH:MM（終日の予定は null） */
  time: string | null
  source: 'memo' | 'calendar'
}

/** 本人の入力から見つけた候補（AI の切り出し、または箇条書きの行） */
export interface EventSuggestion {
  title: string
  categories: EventCategory[]
}

/** 下書き画面で本人が変えたオン／オフとカテゴリ（候補の鍵ごと。変えていない候補は既定のまま） */
export interface EventChoice {
  on: boolean
  categories: EventCategory[]
}

/** 本人の入力から見つけた候補（下書き画面で 1 回だけ作り、入力の鍵と一緒にストアに残す） */
export interface EventSuggestionsCache {
  /** eventInputKey。いまの入力と違えば使わない */
  key: string
  source: 'ai' | 'line'
  items: EventSuggestion[]
}

/** チェックインのストアに残す、できごとの部分 */
export interface EventDraftFields {
  pickedEvents: PickedEvent[]
  eventSuggestions: EventSuggestionsCache | null
  eventChoices: Record<string, EventChoice>
}

/** dedupe_key の最大長（DB の check 制約と同じ） */
const KEY_MAX = 200

/** 鍵を DB の上限の長さにそろえる */
export const clipEventKey = (key: string) => key.slice(0, KEY_MAX)

/** ひとことの鍵 */
export const memoEventKey = (memoId: string) => clipEventKey(`memo:${memoId}`)
/** 予定の鍵（何日にもまたがる予定は日ごとに同じ id で届くので、日付を含める） */
export const calendarEventKey = (eventId: string, date: string) => clipEventKey(`gcal:${eventId}@${date}`)

/** 「9:30」「09:30」を HH:MM にそろえる。時刻でなければ（「終日」など）null */
function hhmm(value: string | undefined): string | null {
  const m = value?.match(/^(\d{1,2}):(\d{2})$/)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${m[1].padStart(2, '0')}:${m[2]}`
}

/** PickList の項目（ひとこと・予定）から、記録しておく形を作る。meta が時刻でなければ（「終日」など）時刻なし */
export function pickedEventOf(
  item: { id: string; label: string; meta?: string },
  source: 'memo' | 'calendar',
  date: string
): PickedEvent {
  const key = source === 'memo' ? memoEventKey(item.id) : calendarEventKey(item.id, date)
  return { key, title: item.label.trim(), time: hhmm(item.meta), source }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * 端末に残っていた値を読み戻す（形の崩れた値で下書き画面が落ちて、日記を保存できなくなることを防ぐ）。
 * 崩れた項目だけを捨て、読めるものは残す
 */
export function restoreEventState(saved: {
  pickedEvents?: unknown
  eventSuggestions?: unknown
  eventChoices?: unknown
}): EventDraftFields {
  const pickedEvents = (Array.isArray(saved.pickedEvents) ? saved.pickedEvents : []).filter(
    (p): p is PickedEvent =>
      isRecord(p) &&
      typeof p.key === 'string' &&
      typeof p.title === 'string' &&
      (p.time === null || typeof p.time === 'string') &&
      (p.source === 'memo' || p.source === 'calendar')
  )
  const s = saved.eventSuggestions
  const eventSuggestions: EventSuggestionsCache | null =
    isRecord(s) && typeof s.key === 'string' && (s.source === 'ai' || s.source === 'line') && Array.isArray(s.items)
      ? {
          key: s.key,
          source: s.source,
          items: s.items
            .filter((i): i is { title: string; categories?: unknown } => isRecord(i) && typeof i.title === 'string')
            .map((i) => ({ title: i.title, categories: normalizeCategories(i.categories) })),
        }
      : null
  const eventChoices: Record<string, EventChoice> = {}
  if (isRecord(saved.eventChoices)) {
    for (const [key, c] of Object.entries(saved.eventChoices)) {
      if (isRecord(c) && typeof c.on === 'boolean') eventChoices[key] = { on: c.on, categories: normalizeCategories(c.categories) }
    }
  }
  return { pickedEvents, eventSuggestions, eventChoices }
}
