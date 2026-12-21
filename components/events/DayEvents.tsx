'use client'

import Link from 'next/link'
import { useState } from 'react'
import AddEventButton from './AddEventButton'
import EventRow from './EventRow'
import EventSheet from './EventSheet'
import { ChevronRightIcon } from '@/components/ui/icons'
import { eventsHref, type DayEvent } from '@/lib/events-query'
import './events.css'

// 日記の詳細画面に置く、その日のできごとの小さな目次（時刻・題名・カテゴリ）。
// 「＋ 追加」で、その日に固定してできごとを残せる。行を押すと編集シートを開く。

export default function DayEvents({ date, events }: { date: string; events: DayEvent[] }) {
  // 閉じるときは開いていた行を残したままにする（閉じる間にシートの中身が「追加」に変わって見えないように）
  const [editing, setEditing] = useState<DayEvent | null>(null)
  const [open, setOpen] = useState(false)

  return (
    <section className="card mb-6" aria-labelledby="day-events-title" style={{ paddingTop: 14, paddingBottom: 14 }}>
      <div className="flex items-center justify-between gap-3">
        <h2 id="day-events-title" className="eyebrow">
          できごと{events.length > 0 && <span className="sr-only">（{events.length}件）</span>}
        </h2>
        <AddEventButton date={date} dateEditable={false} variant="chip" />
      </div>

      {events.length === 0 ? (
        <p className="mt-2 text-xs font-ui text-[var(--muted)] leading-relaxed">この日にあったことを、ひとつずつ残しておけます。</p>
      ) : (
        <>
          <ul className="ev-compact mt-1">
            {events.map((e) => (
              <li key={e.id}>
                <EventRow
                  event={e}
                  onOpen={(ev) => {
                    setEditing(ev)
                    setOpen(true)
                  }}
                />
              </li>
            ))}
          </ul>
          <div className="flex justify-end">
            <Link href={eventsHref({ to: date })} className="ev-day-link">
              できごとの一覧で見る
              <ChevronRightIcon size={14} />
            </Link>
          </div>
        </>
      )}

      <EventSheet open={open} onClose={() => setOpen(false)} event={editing} date={date} dateEditable={false} />
    </section>
  )
}
