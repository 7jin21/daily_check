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
  verbatimSpan,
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

/** 本人の入力（チェックインの 4 つの欄） */
export interface NotesInput {
  events: string
  challenges: string
  gratitude: string
  freeform: string
}

/** 4 つの欄をつないだ本人の入力（照合と並び順の基準） */
export function notesText(input: NotesInput): string {
  return [input.events, input.challenges, input.gratitude, input.freeform].filter((s) => s && s.trim()).join('\n')
}

/** 候補を見つける材料の同一性（4 つの欄が変わらなければ、AI に聞き直さない） */
export function eventInputKey(input: NotesInput): string {
  return JSON.stringify([input.events, input.challenges, input.gratitude, input.freeform].map((s) => (s ?? '').trim()))
}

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

export interface VerifiedSuggestions {
  items: EventSuggestion[]
  /** 本人の入力と照合できずに捨てた数（言い換え・作り話・長すぎるもの）。評価で「AI が言い換えた割合」を測るのに使う */
  dropped: number
}

/**
 * AI が返した候補を確かめる（/api/event-candidates がサーバーで使う）。
 * 題名が本人の入力にそのまま含まれるものだけを、本人が書いた文字に戻して残す（全角・半角の違いや間の読点は本人の書き方に戻る）。
 * カテゴリは 9 種類以外を捨てて最大 3 つ。題名は 50 字まで。同じできごとは 1 件にし、最大 8 件
 */
export function verifySuggestions(notes: string, raw: unknown): VerifiedSuggestions {
  const items: EventSuggestion[] = []
  let dropped = 0
  if (!Array.isArray(raw)) return { items, dropped }
  for (const r of raw) {
    if (items.length >= MAX_EVENT_SUGGESTIONS) break
    const item = (r && typeof r === 'object' ? r : {}) as { title?: unknown; categories?: unknown }
    const proposed = typeof item.title === 'string' ? cleanEventTitle(item.title) : ''
    const span = verbatimSpan(notes, proposed)
    const title = span !== null ? cleanEventTitle(span) : isVerbatimIn(notes, proposed) ? proposed : ''
    if (!title || title.length > SUGGESTED_TITLE_MAX) {
      dropped++
      continue
    }
    if (items.some((s) => sameEvent(s.title, title))) continue
    items.push({ title, categories: normalizeCategories(item.categories) })
  }
  return { items, dropped }
}

/** 本人の入力から見つけた候補（下書き画面で 1 回だけ作り、入力の鍵と一緒にストアに残す） */
export interface EventSuggestionsCache {
  /** eventInputKey。いまの入力と違えば使わない */
  key: string
  source: 'ai' | 'line'
  items: EventSuggestion[]
}

/** チェックインのストアのうち、できごとの候補に使う部分 */
export interface EventDraftState extends NotesInput {
  pickedEvents: PickedEvent[]
  eventSuggestions: EventSuggestionsCache | null
  eventChoices: Record<string, EventChoice>
}

/** ストアの値と、その日に登録済みの題名から、下書き画面に出す候補を作る（入力が変わった後の古い候補は使わない） */
export function candidatesFromState(state: EventDraftState, date: string, existingTitles: string[]): EventCandidate[] {
  const cached = state.eventSuggestions?.key === eventInputKey(state) ? state.eventSuggestions : null
  return buildEventCandidates({
    date,
    notes: notesText(state),
    picked: state.pickedEvents,
    suggestions: cached?.items ?? [],
    suggestionSource: cached?.source ?? 'line',
    existingTitles,
    choices: state.eventChoices,
  })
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
}): Pick<EventDraftState, 'pickedEvents' | 'eventSuggestions' | 'eventChoices'> {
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
