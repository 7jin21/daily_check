import { StarIcon } from '@/components/ui/icons'
import { categoryLabel } from '@/lib/event-categories'
import { formatEventTime, type DayEvent } from '@/lib/events-query'
import './events.css'

// できごとの 1 行（一覧と日記の詳細画面で共通）。押すと編集シートを開く。
// 時刻のないできごとは、時刻の欄に小さな点を置く（行頭がそろって、時刻のある行と並べても読みやすい）。

export default function EventRow({ event, onOpen }: { event: DayEvent; onOpen: (event: DayEvent) => void }) {
  const time = formatEventTime(event.event_time)
  return (
    <button type="button" className="ev-row" aria-haspopup="dialog" onClick={() => onOpen(event)}>
      <span className="ev-time" data-none={time ? undefined : 'true'}>
        {time ?? <span aria-hidden="true">・</span>}
      </span>
      <span className="ev-main">
        <span className="ev-title">{event.title}</span>
        {event.categories.length > 0 && (
          <span className="ev-cats">
            {event.categories.map((c) => (
              <span key={c} className="ev-cat">
                {categoryLabel(c)}
              </span>
            ))}
          </span>
        )}
        {event.note && <span className="ev-note">{event.note}</span>}
      </span>
      {event.starred && (
        <span className="ev-star">
          <StarIcon size={16} filled />
          <span className="sr-only">大切なできごと</span>
        </span>
      )}
    </button>
  )
}
