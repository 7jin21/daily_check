'use client'

import Link from 'next/link'
import { useState } from 'react'
import EventRow from './EventRow'
import EventSheet from './EventSheet'
import { ChevronRightIcon } from '@/components/ui/icons'
import { MoodGlyph } from '@/components/ui/StateGlyphs'
import { moodLabel } from '@/lib/constants'
import type { DayEvent, EventMonth } from '@/lib/events-query'
import { formatJSTDate } from '@/lib/jst'
import './events.css'

// できごとの一覧（月 → 日 → できごと）。日ごとの見出しに、その日の気分の月と「日記 ›」を置く（日記のない日は出さない）。
// 行を押すと編集シートを開く。

interface Props {
  months: EventMonth<DayEvent>[]
  /** 日記のある日の気分（日記のない日は入っていない。気分のない日記は null） */
  diaries: Record<string, number | null>
  today: string
}

export default function EventTimeline({ months, diaries, today }: Props) {
  // 閉じるときは開いていた行を残したままにする（閉じる間にシートの中身が「追加」に変わって見えないように）
  const [editing, setEditing] = useState<DayEvent | null>(null)
  const [open, setOpen] = useState(false)
  const openEvent = (event: DayEvent) => {
    setEditing(event)
    setOpen(true)
  }

  return (
    <>
      <div className="space-y-9">
        {months.map((m) => (
          <section key={m.month}>
            <h2 className="eyebrow mb-2">{formatJSTDate(`${m.month}-01`, { year: 'numeric', month: 'long' })}</h2>
            {m.days.map((d) => {
              const hasDiary = Object.prototype.hasOwnProperty.call(diaries, d.date)
              const mood = diaries[d.date]
              return (
                <div key={d.date} className="ev-day">
                  <div className="ev-day-head">
                    <h3 className="ev-day-date">{formatJSTDate(d.date, { month: 'numeric', day: 'numeric', weekday: 'short' })}</h3>
                    {d.date === today && <span className="ev-day-today">今日</span>}
                    {mood != null && <MoodGlyph mood={mood} size={16} label={`この日の気分 ${moodLabel(mood) ?? ''}`} />}
                    {hasDiary && (
                      <Link href={`/entries/${d.date}`} className="ev-day-link">
                        日記
                        <ChevronRightIcon size={14} />
                      </Link>
                    )}
                  </div>
                  <ul>
                    {d.events.map((e) => (
                      <li key={e.id}>
                        <EventRow event={e} onOpen={openEvent} />
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </section>
        ))}
      </div>
      <EventSheet open={open} onClose={() => setOpen(false)} event={editing} date={editing?.event_date ?? null} dateEditable />
    </>
  )
}
