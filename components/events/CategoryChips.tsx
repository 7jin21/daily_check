'use client'

import { CheckIcon } from '@/components/ui/icons'
import { EVENT_CATEGORIES, MAX_EVENT_CATEGORIES, normalizeCategories, type EventCategory } from '@/lib/event-categories'
import './events.css'

// できごとのカテゴリを選ぶ札（編集シート・下書き画面の候補で共通）。
// 最大 3 つ。3 つ選んだら、ほかの札は押せなくする（4 つ目を押して何も起きない、を避ける）。

interface Props {
  value: EventCategory[]
  onChange: (next: EventCategory[]) => void
  size?: 'sm' | 'md'
  disabled?: boolean
  /** まとまりの名前（読み上げ用）。見出しがあるなら labelledBy で指す */
  label?: string
  labelledBy?: string
}

export default function CategoryChips({ value, onChange, size = 'md', disabled = false, label = 'カテゴリ', labelledBy }: Props) {
  const full = value.length >= MAX_EVENT_CATEGORIES
  const toggle = (code: EventCategory) => {
    if (value.includes(code)) onChange(value.filter((c) => c !== code))
    else if (!full) onChange(normalizeCategories([...value, code]))
  }
  return (
    <div
      className="ev-cat-choices"
      data-size={size}
      role="group"
      aria-label={labelledBy ? undefined : `${label}（${MAX_EVENT_CATEGORIES} つまで）`}
      aria-labelledby={labelledBy}
    >
      {EVENT_CATEGORIES.map((c) => {
        const on = value.includes(c.code)
        return (
          <button
            key={c.code}
            type="button"
            className="ev-cat-choice"
            aria-pressed={on}
            disabled={disabled || (!on && full)}
            onClick={() => toggle(c.code)}
            title={c.hint || undefined}
          >
            {on && <CheckIcon size={13} />}
            {c.label}
          </button>
        )
      })}
    </div>
  )
}
