// 夜のチェックインから「できごと」の候補を作る（純粋関数）。
// できごとは別に入力させず、いつもの記録の副産物として溜める。候補の出どころは 2 つ:
//   1. チェックインで「今日あったこと」に選んで入れた ひとこと・予定（時刻つき。NotesStep が記録する）
//   2. 本人の入力から見つけた候補（AI が本人の文から切り出したもの。AI が使えないときは、箇条書きの行）
// どちらも「本人の言葉そのまま」であることを照合してから使い、重なるものは 1 件にまとめる。
import { normalizeCategories, type EventCategory } from '@/lib/event-categories'
import {
  cleanEventTitle,
  EVENT_TITLE_MAX,
  isVerbatimIn,
  normalizeForMatch,
  positionIn,
  sameEvent,
  SUGGESTED_TITLE_MAX,
} from '@/lib/event-text'

/** できごとの出どころ（DB の source 列） */
export type EventSource = 'manual' | 'memo' | 'calendar' | 'ai' | 'line'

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

export interface EventCandidate {
  /** 二重登録を防ぐ鍵（DB の dedupe_key） */
  key: string
  title: string
  time: string | null
  source: EventSource
  categories: EventCategory[]
  /** 一覧に残すか（既定はオン） */
  on: boolean
}

/** AI の候補の最大件数 */
export const MAX_EVENT_SUGGESTIONS = 8
/** 下書き画面に出す候補の最大件数 */
export const MAX_EVENT_CANDIDATES = 30
/** dedupe_key の最大長（DB の check 制約と同じ） */
const KEY_MAX = 200

const clipKey = (key: string) => key.slice(0, KEY_MAX)

/** ひとことの鍵 */
export const memoEventKey = (memoId: string) => clipKey(`memo:${memoId}`)
/** 予定の鍵（何日にもまたがる予定は日ごとに同じ id で届くので、日付を含める） */
export const calendarEventKey = (eventId: string, date: string) => clipKey(`gcal:${eventId}@${date}`)
/** 本文から見つけた候補の鍵（同じ日・同じ題名なら同じ鍵。保存のやり直しや同じ日の追記で二重にしない） */
export const textEventKey = (date: string, title: string) => clipKey(`text:${date}:${normalizeForMatch(title)}`)
/** 手で追加したできごとの鍵 */
export const manualEventKey = (uuid: string) => clipKey(`manual:${uuid}`)

/** 4 つの欄をつないだ本人の入力（照合と並び順の基準） */
export function notesText(input: { events: string; challenges: string; gratitude: string; freeform: string }): string {
  return [input.events, input.challenges, input.gratitude, input.freeform].filter((s) => s && s.trim()).join('\n')
}

/** PickList の項目（ひとこと・予定）から、記録しておく形を作る。meta が HH:MM でなければ（「終日」など）時刻なし */
export function pickedEventOf(
  item: { id: string; label: string; meta?: string },
  source: 'memo' | 'calendar',
  date: string
): PickedEvent {
  const time = item.meta && /^\d{2}:\d{2}$/.test(item.meta) ? item.meta : null
  const key = source === 'memo' ? memoEventKey(item.id) : calendarEventKey(item.id, date)
  return { key, title: item.label.trim(), time, source }
}

/**
 * AI が使えないときの候補: 「今日あったこと」が箇条書き（空でない行が 2 行以上）なら、短い行を 1 件ずつ候補にする。
 * 1 行だけの文章は、できごとの区切りが分からないので候補にしない（文をまるごと題名にしない）
 */
export function suggestionsFromLines(eventsText: string): EventSuggestion[] {
  const lines = eventsText.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const out: EventSuggestion[] = []
  for (const line of lines) {
    const title = cleanEventTitle(line)
    if (title.length > SUGGESTED_TITLE_MAX || normalizeForMatch(title).length < 2) continue
    if (out.some((s) => sameEvent(s.title, title))) continue
    out.push({ title, categories: [] })
  }
  return out.slice(0, MAX_EVENT_CANDIDATES)
}

export interface BuildCandidatesInput {
  /** 記録の対象日 YYYY-MM-DD */
  date: string
  /** 本人の入力（notesText） */
  notes: string
  picked: PickedEvent[]
  suggestions: EventSuggestion[]
  /** suggestions の出どころ（AI か、箇条書きの行か） */
  suggestionSource: 'ai' | 'line'
  /** その日にすでに登録されているできごとの題名 */
  existingTitles: string[]
  choices: Record<string, EventChoice>
}

/**
 * 下書き画面に出す候補を作る。
 * ① 選んで入れた ひとこと・予定でも、本文から消された行は除く
 * ② 見つけた候補が、選んで入れた項目と同じできごとなら 1 件にまとめる（カテゴリだけ引き継ぐ）。本人の言葉でない候補は捨てる
 * ③ その日にすでに登録されたできごとと重なるものは除く
 * ④ 時刻のあるものは時刻順、ないものは本文に出てくる順に並べ、本人が変えたオン／オフとカテゴリを当てる
 */
export function buildEventCandidates(input: BuildCandidatesInput): EventCandidate[] {
  const { date, notes, picked, suggestions, suggestionSource, existingTitles, choices } = input
  interface Draft {
    key: string
    title: string
    time: string | null
    source: EventSource
    categories: EventCategory[]
    pos: number
    seq: number
  }
  const drafts: Draft[] = []
  let seq = 0

  for (const p of picked) {
    const title = cleanEventTitle(p.title).slice(0, EVENT_TITLE_MAX)
    if (!isVerbatimIn(notes, title) || drafts.some((d) => d.key === p.key)) continue
    drafts.push({ key: p.key, title, time: p.time, source: p.source, categories: [], pos: positionIn(notes, title), seq: seq++ })
  }

  for (const s of suggestions) {
    const title = cleanEventTitle(s.title)
    if (title.length > SUGGESTED_TITLE_MAX || !isVerbatimIn(notes, title)) continue
    const same = drafts.find((d) => sameEvent(d.title, title))
    if (same) {
      if (same.categories.length === 0) same.categories = normalizeCategories(s.categories)
      continue
    }
    drafts.push({
      key: textEventKey(date, title),
      title,
      time: null,
      source: suggestionSource,
      categories: normalizeCategories(s.categories),
      pos: positionIn(notes, title),
      seq: seq++,
    })
  }

  const fresh = drafts.filter((d) => !existingTitles.some((t) => sameEvent(t, d.title)))
  const far = Number.MAX_SAFE_INTEGER
  fresh.sort((a, b) => {
    if (a.time && b.time) return a.time.localeCompare(b.time) || a.seq - b.seq
    if (a.time) return -1
    if (b.time) return 1
    return (a.pos < 0 ? far : a.pos) - (b.pos < 0 ? far : b.pos) || a.seq - b.seq
  })

  return fresh.slice(0, MAX_EVENT_CANDIDATES).map((d) => {
    const choice = choices[d.key]
    return {
      key: d.key,
      title: d.title,
      time: d.time,
      source: d.source,
      categories: choice ? normalizeCategories(choice.categories) : d.categories,
      on: choice ? choice.on : true,
    }
  })
}

/** DB に入れる 1 行（user_id はブラウザ側で足す） */
export interface DayEventInsert {
  event_date: string
  event_time: string | null
  title: string
  categories: EventCategory[]
  source: EventSource
  dedupe_key: string
  ord: number
}

/** オンの候補を、DB に入れる行にする（並びは画面と同じ。時刻のないものは ord の順に並ぶ） */
export function toEventRows(date: string, candidates: EventCandidate[]): DayEventInsert[] {
  return candidates
    .filter((c) => c.on)
    .map((c, i) => ({
      event_date: date,
      event_time: c.time,
      title: c.title,
      categories: normalizeCategories(c.categories),
      source: c.source,
      dedupe_key: clipKey(c.key),
      ord: i,
    }))
}
