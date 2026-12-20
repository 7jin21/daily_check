import Link from 'next/link'
import type { ReactNode } from 'react'
import { PlusIcon } from '@/components/ui/icons'

// 一覧画面（リスト・カレンダー・できごと）で共通の、見出しの帯と表示の切り替え。

export type EntriesViewName = 'list' | 'calendar' | 'events'

const VIEWS: { view: EntriesViewName; href: string; label: string }[] = [
  { view: 'list', href: '/entries', label: 'リスト' },
  { view: 'calendar', href: '/entries?view=calendar', label: 'カレンダー' },
  { view: 'events', href: '/entries?view=events', label: 'できごと' },
]

export function ViewToggle({ view }: { view: EntriesViewName }) {
  return (
    <nav
      className="flex gap-1 p-1 mb-6 rounded-full bg-[var(--surface-secondary)] border border-[var(--border)] w-fit"
      aria-label="表示の切り替え"
    >
      {VIEWS.map((v) => {
        const active = v.view === view
        return (
          <Link
            key={v.view}
            href={v.href}
            className={`px-4 py-2 rounded-full text-sm font-bold font-ui transition-colors ${
              active ? 'bg-[var(--btn-bg)] text-[var(--btn-fg)]' : 'text-[var(--muted)]'
            }`}
            aria-current={active ? 'page' : undefined}
          >
            {v.label}
          </Link>
        )
      })}
    </nav>
  )
}

/** 見出しの帯。action を渡さなければ、右上は「今日の記録をする」（false なら何も置かない） */
export function EntriesHeader({
  eyebrow = 'All entries',
  title = '日記一覧',
  action,
}: {
  eyebrow?: string
  title?: string
  action?: ReactNode
}) {
  return (
    <div className="section-head mb-5" style={{ borderBottomColor: 'var(--divider-strong)' }}>
      <div className="flex items-baseline gap-4">
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="text-2xl font-bold text-[var(--foreground)]">{title}</h1>
      </div>
      {action ?? (
        <Link
          href="/checkin"
          className="icon-btn"
          style={{ background: 'var(--btn-bg)', color: 'var(--btn-fg)', borderColor: 'transparent' }}
          aria-label="今日の記録をする"
        >
          <PlusIcon size={20} />
        </Link>
      )}
    </div>
  )
}
