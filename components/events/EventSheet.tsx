'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useRouter } from 'next/navigation'
import CategoryChips from './CategoryChips'
import { CloseIcon, StarIcon } from '@/components/ui/icons'
import {
  emptyEventForm,
  EVENT_NOTE_MAX,
  eventErrorMessage,
  eventFormOf,
  isFormChanged,
  toEventFields,
  type EventFormValues,
} from '@/lib/event-form'
import { EVENT_TITLE_MAX } from '@/lib/event-text'
import type { DayEvent } from '@/lib/events-query'
import { formatJSTDate, todayJST } from '@/lib/jst'
import './events.css'

// できごとの追加・編集シート（下から出る <dialog>）。
// 削除は 2 段階のボタンにする（モーダルの上に、さらに確認ダイアログを重ねない）。
// 入力が変わっているときは、背景のタップや Esc では閉じない（うっかり閉じて入力を失わないように）。

const SOURCE_NOTE: Partial<Record<DayEvent['source'], string>> = {
  memo: '夜の記録で、ひとことから残したできごとです',
  calendar: '夜の記録で、予定から残したできごとです',
  ai: '夜の記録で書いたことから残したできごとです',
  line: '夜の記録で書いたことから残したできごとです',
}

/**
 * 保存・削除の処理（Supabase のクライアントを含んで大きい）は、シートを開いたときに裏で読み込む。
 * 一覧の画面を開くだけなら読み込まないので、リスト・カレンダーの表示が重くならない
 */
const loadEventsApi = () => import('@/lib/day-events')

/** IME の変換を確定する Enter で、フォームを送らない */
function ignoreImeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
}

interface Props {
  open: boolean
  onClose: () => void
  /** 編集するできごと。null なら追加 */
  event: DayEvent | null
  /** 追加するときの日付。null なら開いた時点の今日 */
  date: string | null
  /** 日付を変えられるか（一覧から開いたとき。日記の詳細画面からは、その日に固定） */
  dateEditable: boolean
}

export default function EventSheet({ open, onClose, event, date, dateEditable }: Props) {
  const router = useRouter()
  const ref = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const categoryId = useId()
  const timeId = useId()

  const [today, setToday] = useState(date ?? '')
  const [initial, setInitial] = useState<EventFormValues>(() => emptyEventForm(date ?? ''))
  const [values, setValues] = useState<EventFormValues>(initial)
  const [noteOpen, setNoteOpen] = useState(false)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // 開くたびに入力を作り直す（前に開いたときの入力を持ち越さない）。
  // 描画の中で直すので、ダイアログが開いた最初の画面から新しい値になっている
  const [initializedOpen, setInitializedOpen] = useState(false)
  if (open !== initializedOpen) {
    setInitializedOpen(open)
    if (open) {
      const now = todayJST()
      const init = event ? eventFormOf(event) : emptyEventForm(date ?? now)
      setToday(now)
      setInitial(init)
      setValues(init)
      setNoteOpen(init.note !== '')
      setBusy(null)
      setConfirmDelete(false)
      setError(null)
    }
  }

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      void loadEventsApi().catch(() => {}) // 保存を押すまでに読み込んでおく（失敗しても保存のときにもう一度試す）
      dialog.showModal()
      // 追加のときは題名の欄へ。編集のときは閉じるボタンに置いたまま（キーボードを出さない）
      if (!event) dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, event])

  const changed = isFormChanged(values, initial)
  const set = (patch: Partial<EventFormValues>) => setValues((v) => ({ ...v, ...patch }))
  const requestClose = () => {
    if (!busy) onClose()
  }

  const save = async () => {
    if (busy) return
    if (event && !changed) {
      onClose()
      return
    }
    const result = toEventFields(values, today)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setBusy('save')
    setError(null)
    try {
      const api = await loadEventsApi()
      if (event) await api.updateDayEvent(event.id, result.fields)
      else await api.createDayEvent(result.fields)
      setBusy(null)
      router.refresh()
      onClose()
    } catch (err) {
      setBusy(null)
      setError(eventErrorMessage(err, '保存'))
    }
  }

  const remove = async () => {
    if (!event || busy) return
    setBusy('delete')
    setError(null)
    try {
      const api = await loadEventsApi()
      await api.deleteDayEvent(event.id)
      setBusy(null)
      router.refresh()
      onClose()
    } catch (err) {
      setBusy(null)
      setConfirmDelete(false)
      setError(eventErrorMessage(err, '削除'))
    }
  }

  return (
    <dialog
      ref={ref}
      className="ev-sheet"
      aria-labelledby={headingId}
      onClose={onClose}
      onCancel={(e) => {
        if (changed || busy) e.preventDefault()
      }}
      onClick={(e) => {
        // 背景（シートの外）のタップで閉じる。入力が変わっていれば閉じない
        if (e.target === e.currentTarget && !changed) requestClose()
      }}
    >
      <form
        className="ev-sheet-body"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="ev-grabber" aria-hidden="true" />
        <div className="ev-sheet-head">
          <h2 id={headingId} className="ev-sheet-title">
            {event ? 'できごとを編集' : 'できごとを残す'}
            {!dateEditable && values.date && (
              <span className="ev-sheet-date">{formatJSTDate(values.date, { month: 'long', day: 'numeric', weekday: 'short' })}</span>
            )}
          </h2>
          <button type="button" className="icon-btn" aria-label="閉じる" onClick={requestClose} disabled={busy !== null}>
            <CloseIcon size={18} />
          </button>
        </div>

        <label className="ev-field">
          <span className="ev-field-label">題名</span>
          <input
            data-autofocus
            className="ev-input"
            value={values.title}
            maxLength={EVENT_TITLE_MAX}
            placeholder="例：Aさんとランチ"
            autoComplete="off"
            enterKeyHint="done"
            onKeyDown={ignoreImeEnter}
            onChange={(e) => set({ title: e.target.value })}
          />
        </label>

        <div className="ev-two">
          {dateEditable && (
            <label className="ev-field">
              <span className="ev-field-label">日付</span>
              <input
                type="date"
                className="ev-input"
                value={values.date}
                max={today || undefined}
                required
                onChange={(e) => set({ date: e.target.value })}
              />
            </label>
          )}
          <div className="ev-field">
            <label htmlFor={timeId} className="ev-field-label">
              時刻 <span className="ev-field-hint">なくてもよい</span>
            </label>
            <div className="ev-time-wrap">
              <input id={timeId} type="time" className="ev-input" value={values.time} onChange={(e) => set({ time: e.target.value })} />
              {values.time && (
                <button type="button" className="btn-quiet" onClick={() => set({ time: '' })} aria-label="時刻を消す">
                  消す
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="ev-field">
          <span id={categoryId} className="ev-field-label">
            カテゴリ <span className="ev-field-hint">3 つまで</span>
          </span>
          <CategoryChips value={values.categories} onChange={(categories) => set({ categories })} labelledBy={categoryId} />
        </div>

        <button
          type="button"
          className="ev-star-toggle"
          aria-pressed={values.starred}
          onClick={() => set({ starred: !values.starred })}
        >
          <StarIcon size={18} filled={values.starred} />
          大切なできごと
        </button>

        {noteOpen ? (
          <label className="ev-field">
            <span className="ev-field-label">メモ</span>
            <textarea
              className="ev-input ev-textarea"
              value={values.note}
              maxLength={EVENT_NOTE_MAX}
              rows={3}
              placeholder="そのときのこと、思ったこと"
              onChange={(e) => set({ note: e.target.value })}
            />
          </label>
        ) : (
          <div className="mt-2">
            <button type="button" className="btn-quiet" onClick={() => setNoteOpen(true)}>
              メモを書く
            </button>
          </div>
        )}

        {error && (
          <p className="ev-error" role="alert">
            {error}
          </p>
        )}

        {confirmDelete ? (
          <div className="ev-confirm">
            <p>このできごとを削除します。元に戻せません。</p>
            <div className="flex gap-2">
              <button type="button" className="btn btn-sm btn-danger flex-1" onClick={() => void remove()} disabled={busy !== null}>
                {busy === 'delete' ? '削除しています…' : '削除する'}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmDelete(false)} disabled={busy !== null}>
                やめる
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex gap-2 mt-5">
              <button type="submit" className="btn btn-primary btn-sm flex-1" disabled={busy !== null || !values.title.trim()}>
                {busy === 'save' ? '保存しています…' : '保存する'}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={requestClose} disabled={busy !== null}>
                やめる
              </button>
            </div>
            {event && (
              <div className="mt-2 text-center">
                <button type="button" className="btn-quiet" data-tone="danger" onClick={() => setConfirmDelete(true)} disabled={busy !== null}>
                  このできごとを削除する
                </button>
              </div>
            )}
          </>
        )}

        {event && SOURCE_NOTE[event.source] && <p className="ev-source">{SOURCE_NOTE[event.source]}</p>}
      </form>
    </dialog>
  )
}
