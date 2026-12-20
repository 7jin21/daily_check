import Link from 'next/link'
import { SearchIcon, StarIcon } from '@/components/ui/icons'
import { EVENT_CATEGORIES } from '@/lib/event-categories'
import { eventsHref, type CategoryFilter, type EventsParams } from '@/lib/events-query'
import './events.css'

// できごとの絞り込み（検索・カテゴリ・★）。リンクと GET のフォームだけでできていて、画面の JavaScript がなくても動く。
// 条件を変えたら、ページ送りの位置（to）は最初に戻す。

export default function EventFilters({ params }: { params: EventsParams }) {
  const { cat, rawQuery, star } = params
  const catLink = (c: CategoryFilter | null) => eventsHref({ cat: c, q: rawQuery, star })
  const current = (active: boolean) => (active ? ('true' as const) : undefined)

  return (
    <div className="mb-2">
      <form method="GET" action="/entries" className="mb-3 flex gap-2" role="search">
        <input type="hidden" name="view" value="events" />
        {cat && <input type="hidden" name="cat" value={cat} />}
        {star && <input type="hidden" name="star" value="1" />}
        <input
          type="search"
          name="q"
          defaultValue={rawQuery}
          placeholder="題名・メモで検索"
          aria-label="できごとを検索"
          className="flex-1 min-w-0 px-4 py-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] placeholder:text-[var(--muted-2)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]"
        />
        <button type="submit" className="icon-btn" aria-label="検索">
          <SearchIcon size={20} />
        </button>
      </form>

      <nav className="ev-filters hide-scrollbar" aria-label="できごとの絞り込み">
        <Link href={eventsHref({ cat, q: rawQuery, star: !star })} className="chip ev-filter" aria-current={current(star)}>
          <StarIcon size={14} filled={star} />
          大切
        </Link>
        <span className="ev-filter-sep" aria-hidden="true" />
        <Link href={catLink(null)} className="chip ev-filter" aria-current={current(cat === null)}>
          すべて
        </Link>
        {EVENT_CATEGORIES.map((c) => (
          <Link key={c.code} href={catLink(c.code)} className="chip ev-filter" aria-current={current(cat === c.code)}>
            {c.label}
          </Link>
        ))}
        <Link href={catLink('none')} className="chip ev-filter" aria-current={current(cat === 'none')}>
          未分類
        </Link>
      </nav>
    </div>
  )
}
