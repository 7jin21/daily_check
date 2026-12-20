// できごとの編集シートの入力を、DB に入れる形にそろえる（純粋関数）。
// 画面ではなくここで確かめるので、DB の check 制約に当たって分かりにくいエラーになることがない。
import { normalizeCategories, type EventCategory } from '@/lib/event-categories'
import { EVENT_TITLE_MAX } from '@/lib/event-text'
import { formatEventTime, isCalendarDate, isMissingTableError, type DayEvent } from '@/lib/events-query'
import { isNetworkFailure } from '@/lib/network-error'

/** メモの長さの上限（DB の check 制約と同じ） */
export const EVENT_NOTE_MAX = 1000

/** 編集シートの入力（画面の値そのまま） */
export interface EventFormValues {
  title: string
  date: string
  /** "" または "HH:MM" */
  time: string
  categories: EventCategory[]
  note: string
  starred: boolean
}

/** DB に入れる列（追加・編集で共通） */
export interface EventFields {
  event_date: string
  event_time: string | null
  title: string
  categories: EventCategory[]
  note: string | null
  starred: boolean
}

export type EventFormResult = { ok: true; fields: EventFields } | { ok: false; error: string }

/** 追加するときの最初の値 */
export function emptyEventForm(date: string): EventFormValues {
  return { title: '', date, time: '', categories: [], note: '', starred: false }
}

/** 編集するときの最初の値 */
export function eventFormOf(event: DayEvent): EventFormValues {
  return {
    title: event.title,
    date: event.event_date,
    time: formatEventTime(event.event_time) ?? '',
    categories: normalizeCategories(event.categories),
    note: event.note ?? '',
    starred: event.starred,
  }
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/

/** 入力を確かめて DB の列にする。今日より先の日付には登録できない（その日にあったことを残す場所なので） */
export function toEventFields(form: EventFormValues, today: string): EventFormResult {
  const title = form.title.replace(/\s+/g, ' ').trim()
  if (!title) return { ok: false, error: '題名を入れてください' }
  if (title.length > EVENT_TITLE_MAX) return { ok: false, error: `題名は ${EVENT_TITLE_MAX} 文字までです` }
  if (!isCalendarDate(form.date)) return { ok: false, error: '日付を選んでください' }
  if (form.date > today) return { ok: false, error: '今日より先の日付には残せません' }
  const timeText = form.time.trim()
  const time = TIME_RE.exec(timeText)
  if (timeText && !time) return { ok: false, error: '時刻の形が正しくありません' }
  const note = form.note.trim()
  if (note.length > EVENT_NOTE_MAX) return { ok: false, error: `メモは ${EVENT_NOTE_MAX} 文字までです` }
  return {
    ok: true,
    fields: {
      event_date: form.date,
      event_time: time ? `${time[1]}:${time[2]}` : null,
      title,
      categories: normalizeCategories(form.categories),
      note: note || null,
      starred: form.starred,
    },
  }
}

/** 入力が最初の値から変わったか（変わっていなければ、閉じるときに確かめない） */
export function isFormChanged(a: EventFormValues, b: EventFormValues): boolean {
  return (
    a.title !== b.title ||
    a.date !== b.date ||
    a.time !== b.time ||
    a.note !== b.note ||
    a.starred !== b.starred ||
    a.categories.join(',') !== b.categories.join(',')
  )
}

type CryptoLike = { getRandomValues(array: Uint8Array): Uint8Array; randomUUID?: () => string }

/**
 * 端末で作る UUID（手で追加したできごとの鍵に使う）。
 * crypto.randomUUID は https か localhost でしか使えないので、使えないとき（LAN の IP で開いた開発中など）は getRandomValues で作る
 */
export function newUuid(c: CryptoLike = globalThis.crypto): string {
  if (typeof c.randomUUID === 'function') return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant 10
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** 保存・削除に失敗したときに画面に出す文（原因ごとに、次にすることが分かる言い方にする） */
export function eventErrorMessage(err: unknown, action: '保存' | '削除'): string {
  // 保存の処理は開いたときに読み込むので、その読み込みの失敗（ChunkLoadError）も通信の失敗として伝える
  if (isNetworkFailure(err) || (err instanceof Error && err.name === 'ChunkLoadError')) {
    return `通信できず、${action}できませんでした。電波のある所でもう一度お試しください。`
  }
  if (err instanceof Error && err.message === 'Unauthorized') return 'ログインが切れています。ログインし直してから、もう一度お試しください。'
  if (isMissingTableError(err)) return 'できごとを残す準備がまだです（データベースの更新が必要です）。'
  if (err instanceof Error && err.message.startsWith('このできごとは見つかりませんでした')) return err.message
  return `${action}できませんでした。時間をおいてもう一度お試しください。`
}
