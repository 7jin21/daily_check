'use client'

import { useState } from 'react'
import EventSheet from './EventSheet'
import { PlusIcon } from '@/components/ui/icons'

// できごとを手で追加するボタン（押すと編集シートが開く）。
// icon: 見出しの右上の「＋」 ／ button: 何もないときの大きなボタン ／ chip: 日記の詳細画面の小さな「＋ 追加」

interface Props {
  /** 追加する日付。null なら開いた時点の今日 */
  date: string | null
  /** 日付を変えられるか（日記の詳細画面からは、その日に固定） */
  dateEditable?: boolean
  variant?: 'icon' | 'button' | 'chip'
}

export default function AddEventButton({ date, dateEditable = true, variant = 'icon' }: Props) {
  const [open, setOpen] = useState(false)
  const openSheet = () => setOpen(true)
  return (
    <>
      {variant === 'icon' && (
        <button
          type="button"
          onClick={openSheet}
          className="icon-btn"
          style={{ background: 'var(--btn-bg)', color: 'var(--btn-fg)', borderColor: 'transparent' }}
          aria-label="できごとを追加"
          aria-haspopup="dialog"
        >
          <PlusIcon size={20} />
        </button>
      )}
      {variant === 'button' && (
        <button type="button" onClick={openSheet} className="btn btn-primary" aria-haspopup="dialog">
          <PlusIcon size={18} />
          できごとを残す
        </button>
      )}
      {variant === 'chip' && (
        <button type="button" onClick={openSheet} className="chip" style={{ color: 'var(--primary)', fontWeight: 700 }} aria-haspopup="dialog">
          <PlusIcon size={14} />
          追加
        </button>
      )}
      <EventSheet open={open} onClose={() => setOpen(false)} event={null} date={date} dateEditable={dateEditable} />
    </>
  )
}
