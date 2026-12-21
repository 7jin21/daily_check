'use client'

import { useId, useState } from 'react'
import CategoryChips from '@/components/events/CategoryChips'
import { CheckIcon, ChevronDownIcon } from '@/components/ui/icons'
import { categoryLabel, type EventCategory } from '@/lib/event-categories'
import type { EventCandidate } from '@/lib/event-candidates'

// 下書き画面の保存ボタンの上:「できごと N 件を一覧にも残す」の 1 行（既定でオン）。
// できごとは別に入力させず、いつもの記録の副産物として溜める。ふだんは 1 行のまま保存すればよく、
// 開くと 1 件ずつのオン／オフとカテゴリを直せる（直した内容は端末に残り、再読み込みしても消えない）。

interface Props {
  candidates: EventCandidate[]
  /** 一覧にも残すか（この記録だけ） */
  enabled: boolean
  /** 本人の入力から候補を探している最中 */
  searching: boolean
  /** 保存中・清書中など */
  disabled: boolean
  onEnabledChange: (enabled: boolean) => void
  onToggle: (candidate: EventCandidate) => void
  onCategoriesChange: (candidate: EventCandidate, categories: EventCategory[]) => void
}

export default function EventCandidates({
  candidates,
  enabled,
  searching,
  disabled,
  onEnabledChange,
  onToggle,
  onCategoriesChange,
}: Props) {
  const [open, setOpen] = useState(false)
  // カテゴリの札を開いている候補（1 件ずつ開く。全部に札を並べると保存ボタンが遠くなる）
  const [editing, setEditing] = useState<string | null>(null)
  const listId = useId()

  if (candidates.length === 0) {
    return searching ? (
      <p className="dv-ev-searching" role="status">
        できごとを探しています…
      </p>
    ) : null
  }

  const onCount = candidates.filter((c) => c.on).length
  const count = onCount === candidates.length ? `${onCount} 件` : `${onCount} / ${candidates.length} 件`

  return (
    <section className="dv-ev" aria-label="できごと">
      <div className="dv-ev-head">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          className="dv-ev-master"
          disabled={disabled}
          onClick={() => onEnabledChange(!enabled)}
        >
          <span className="pick-check" data-on={enabled} aria-hidden="true">
            {enabled && <CheckIcon size={14} strokeWidth={2} />}
          </span>
          <span>
            できごと {count}を一覧にも残す
            {searching && <small>（さらに探しています…）</small>}
          </span>
        </button>
        <button
          type="button"
          className="dv-ev-open"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? '閉じる' : '選ぶ'}
          <ChevronDownIcon size={16} />
        </button>
      </div>

      {open && (
        <ul id={listId} className="dv-ev-list" data-off={!enabled}>
          {candidates.map((c) => {
            // 外した候補・全体を外したときは札を閉じる（開いた印と中身を食い違わせない）
            const chipsOpen = editing === c.key && enabled && c.on
            return (
              <li key={c.key}>
                <div className="dv-ev-row">
                  <button
                    type="button"
                    className="pick-item"
                    data-on={c.on}
                    aria-pressed={c.on}
                    disabled={disabled || !enabled}
                    onClick={() => onToggle(c)}
                  >
                    <span className="pick-check" aria-hidden="true">
                      {c.on && <CheckIcon size={14} strokeWidth={2} />}
                    </span>
                    {c.time && <span className="pick-meta">{c.time}</span>}
                    <span className="pick-label">{c.title}</span>
                  </button>
                  <button
                    type="button"
                    className="dv-ev-cats"
                    aria-expanded={chipsOpen}
                    aria-label={`「${c.title}」のカテゴリ: ${c.categories.length ? c.categories.map(categoryLabel).join('、') : 'なし'}`}
                    disabled={disabled || !enabled || !c.on}
                    onClick={() => setEditing(chipsOpen ? null : c.key)}
                  >
                    <span>{c.categories.length ? c.categories.map(categoryLabel).join('・') : 'カテゴリ'}</span>
                    <ChevronDownIcon size={14} />
                  </button>
                </div>
                {chipsOpen && (
                  <div className="dv-ev-chips">
                    <CategoryChips
                      size="sm"
                      value={c.categories}
                      disabled={disabled}
                      label={`「${c.title}」のカテゴリ`}
                      onChange={(next) => onCategoriesChange(c, next)}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
