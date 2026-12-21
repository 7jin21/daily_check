// 夜のチェックインから「できごと」の候補を作る（純粋関数）。
// できごとは別に入力させず、いつもの記録の副産物として溜める。候補の出どころは 2 つ:
//   1. チェックインで「今日あったこと」に選んで入れた ひとこと・予定（時刻つき。NotesStep が記録する）
//   2. 本人の入力から見つけた候補（AI が本人の文から切り出したもの。AI が使えないときは、箇条書きの行）
// どちらも「本人の言葉そのまま」であることを照合してから使い、重なるものは 1 件にまとめる。
// ストアに残す形とその読み戻し・ひとこと・予定の記録は lib/event-draft-state.ts（ストアを使うすべての画面に読み込まれるため、分けてある）。
import { normalizeCategories, type EventCategory } from '@/lib/event-categories'
import {
  clipEventKey,
  type EventChoice,
  type EventDraftFields,
  type EventSuggestion,
  type PickedEvent,
} from '@/lib/event-draft-state'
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

export type { EventChoice, EventSuggestion, EventSuggestionsCache, PickedEvent } from '@/lib/event-draft-state'

/** できごとの出どころ（DB の source 列） */
export type EventSource = 'manual' | 'memo' | 'calendar' | 'ai' | 'line'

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
// ひとこと・予定の鍵（memo: / gcal:）は lib/event-draft-state.ts
/** 本文から見つけた候補の鍵（同じ日・同じ題名なら同じ鍵。保存のやり直しや同じ日の追記で二重にしない） */
export const textEventKey = (date: string, title: string) => clipEventKey(`text:${date}:${normalizeForMatch(title)}`)
/** 手で追加したできごとの鍵 */
export const manualEventKey = (uuid: string) => clipEventKey(`manual:${uuid}`)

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
  /**
   * 捨てた候補の題名（AI が返した形のまま。本人の入力と照合できないもの＝言い換え・作り話と、長すぎるもの・形の崩れたもの）。
   * 評価で「AI が言い換えた割合」を測るのに使う
   */
  dropped: string[]
}

/**
 * AI が返した候補を確かめる（/api/event-candidates がサーバーで使う）。
 * 題名が本人の入力にそのまま含まれるものだけを、本人が書いた文字に戻して残す（全角・半角の違いや間の読点は本人の書き方に戻る）。
 * カテゴリは 9 種類以外を捨てて最大 3 つ。題名は 50 字まで。同じできごとは 1 件にし、最大 8 件
 */
export function verifySuggestions(notes: string, raw: unknown): VerifiedSuggestions {
  const items: EventSuggestion[] = []
  const dropped: string[] = []
  if (!Array.isArray(raw)) return { items, dropped }
  for (const r of raw) {
    if (items.length >= MAX_EVENT_SUGGESTIONS) break
    const item = (r && typeof r === 'object' ? r : {}) as { title?: unknown; categories?: unknown }
    const proposed = typeof item.title === 'string' ? cleanEventTitle(item.title) : ''
    const span = verbatimSpan(notes, proposed)
    const title = span !== null ? cleanEventTitle(span) : isVerbatimIn(notes, proposed) ? proposed : ''
    if (!title || title.length > SUGGESTED_TITLE_MAX) {
      dropped.push(typeof item.title === 'string' ? item.title : '（形の崩れた候補）')
      continue
    }
    if (items.some((s) => sameEvent(s.title, title))) continue
    items.push({ title, categories: normalizeCategories(item.categories) })
  }
  return { items, dropped }
}

/** チェックインのストアのうち、できごとの候補に使う部分 */
export interface EventDraftState extends NotesInput, EventDraftFields {}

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
      dedupe_key: clipEventKey(c.key),
      ord: i,
    }))
}
