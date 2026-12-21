'use client'

import { useEffect, useState } from 'react'
import { useCheckinStore } from '@/stores/checkin'
import { todaysMemos, useMemoStore } from '@/stores/memos'
import TextStep from './TextStep'
import PickList, { type PickItem } from './PickList'
import { apiGet } from '@/lib/api-client'
import { hapticTap } from '@/lib/haptics'
import { jstTimeHM, todayJST } from '@/lib/jst'
import { prefetchReflection } from '@/lib/reflection-prefetch'
import { appendLinesWithin } from '@/lib/memo-insert'
import { pickedEventOf } from '@/lib/event-draft-state'
import { ChevronDownIcon } from '@/components/ui/icons'

// チェックイン2画面目: テキスト4欄を1画面に集約。
// 「出来事」は常時表示、残り3欄は折りたたみ（値があれば自動で開く）。
// 日中に残した「ひとこと」と Google Calendar の当日予定は、残したいものだけ選んで「出来事」に入れられる。

interface CalendarEvent {
  id: string
  title: string
  startTime: string | null
  endTime: string | null
  isAllDay: boolean
}

const MAX_CHARS = 500

// 手が止まってからこれだけ待って、清書の前に出す問いを裏で作りはじめる（打つたびに作り直さないため）
const PREFETCH_DELAY_MS = 2000

type OptionalField = 'challenges' | 'gratitude' | 'freeform'

const OPTIONAL_SECTIONS: { id: OptionalField; label: string; placeholder: string }[] = [
  { id: 'challenges', label: '困ったこと・課題', placeholder: '問題・悩み・不安など…' },
  { id: 'gratitude', label: '感謝できること', placeholder: '小さなことでも大丈夫…' },
  { id: 'freeform', label: '自由メモ', placeholder: '思ったこと、気づいたこと、なんでも…' },
]

export default function NotesStep() {
  const {
    mood,
    energy,
    events,
    challenges,
    gratitude,
    freeform,
    checkinDate,
    targetDate,
    addPickedEvents,
    setEvents,
    setChallenges,
    setGratitude,
    setFreeform,
  } = useCheckinStore()

  const values: Record<OptionalField, string> = { challenges, gratitude, freeform }
  const setters: Record<OptionalField, (v: string) => void> = {
    challenges: setChallenges,
    gratitude: setGratitude,
    freeform: setFreeform,
  }

  // 値が入っている欄は最初から開いておく
  const [openSections, setOpenSections] = useState<Record<OptionalField, boolean>>({
    challenges: !!challenges.trim(),
    gratitude: !!gratitude.trim(),
    freeform: !!freeform.trim(),
  })

  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([])
  // 日中のひとこと（今日の記録のときだけ。localStorage 由来なのでマウント後に読む）
  const memoState = useMemoStore()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const today = todayJST()
  const memos = mounted && !targetDate ? [...todaysMemos(memoState, today)].reverse() : []

  // 当日の予定を取得（過去日付の記録では「今日の予定」はノイズなので出さない）
  useEffect(() => {
    if (targetDate) return
    let cancelled = false
    apiGet<{ events?: CalendarEvent[] }>('/api/calendar/today')
      .then((res) => {
        if (!cancelled && Array.isArray(res.events) && res.events.length > 0) {
          setCalendarEvents(res.events)
        }
      })
      .catch(() => { /* カレンダー未連携・失敗は静かに無視 */ })
    return () => { cancelled = true }
  }, [targetDate])

  // 書いている間に AI 内省ガイドの問いを先に作っておく（下書き画面で待たせないため）。
  // 入力が変わるたびに数え直し、同じ入力なら prefetchReflection 側で1回だけ。何も書いていなければ待たない
  useEffect(() => {
    if (![events, challenges, gratitude, freeform].some((v) => v.trim())) return
    const timer = setTimeout(() => {
      prefetchReflection(useCheckinStore.getState().getInput())
    }, PREFETCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [mood, energy, events, challenges, gratitude, freeform])

  /**
   * 選んだ行を「出来事」の末尾に足す（本人の言葉なので、清書でもそのまま残る）。入った件数を返す。
   * 欄の上限（500字）に入らない行は、途中で切らずに入れない（以前は黙って切り捨てていた）。
   * 入らなかったメモは、日記に入ったメモだけを片付ける保存処理（app/draft/page.tsx）によって残る
   */
  const insertLines = (picked: PickItem[]): number => {
    const lines = picked.map((p) => `・${p.meta ? `${p.meta} ` : ''}${p.label}`)
    const { text, added } = appendLinesWithin(events, lines, MAX_CHARS)
    if (added) setEvents(text)
    return added
  }

  /**
   * 入れた項目を、できごとの候補の材料としても覚えておく（時刻と、二重登録を防ぐ鍵のため）。
   * 入らなかった項目や、あとで本文から消された行は、候補を作るとき（下書き画面）に本文と照合して除く
   */
  const insertFrom = (source: 'memo' | 'calendar') => (picked: PickItem[]): number => {
    const added = insertLines(picked)
    if (added) addPickedEvents(picked.map((p) => pickedEventOf(p, source, checkinDate ?? today)))
    return added
  }

  const calendarItems: PickItem[] = calendarEvents.map((e) => ({
    id: e.id,
    label: e.title,
    meta: e.isAllDay || !e.startTime ? '終日' : jstTimeHM(new Date(e.startTime)),
  }))

  const toggleSection = (id: OptionalField) => {
    hapticTap()
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div className="space-y-5 pb-2">
      {/* 出来事（メイン欄） */}
      <section>
        <p className="ck-field-label" id="ck-events-label">
          今日あったこと
        </p>
        {(memos.length > 0 || calendarItems.length > 0) && (
          <div className="space-y-2.5 mb-3">
            {/* 項目が後から届いたときに選択状態を作り直すため、件数を key にする */}
            <PickList
              key={`memo-${memos.length}`}
              title="今日のひとこと"
              items={memos.map((m) => ({ id: m.id, label: m.text, meta: m.time }))}
              maxChars={MAX_CHARS}
              skippedNote="入らなかったメモは消えずに残ります。"
              onInsert={insertFrom('memo')}
            />
            <PickList
              key={`cal-${calendarItems.length}`}
              title="今日の予定"
              items={calendarItems}
              maxChars={MAX_CHARS}
              onInsert={insertFrom('calendar')}
            />
          </div>
        )}
        <TextStep
          value={events}
          onChange={setEvents}
          placeholder="出来事・行動・会った人など…"
          rows={4}
          labelledBy="ck-events-label"
        />
      </section>

      {/* 任意の3欄（折りたたみ） */}
      <div className="space-y-2.5">
        {OPTIONAL_SECTIONS.map(({ id, label, placeholder }) => {
          const isOpen = openSections[id]
          const value = values[id]
          const headId = `ck-fold-${id}`
          return (
            <section key={id} className="ck-fold">
              <button
                type="button"
                id={headId}
                onClick={() => toggleSection(id)}
                className="ck-fold-head"
                aria-expanded={isOpen}
              >
                <span className="min-w-0 truncate">
                  {label}
                  {!isOpen && value.trim() && (
                    <small>
                      {value.trim().slice(0, 18)}
                      {value.trim().length > 18 ? '…' : ''}
                    </small>
                  )}
                </span>
                <ChevronDownIcon size={18} />
              </button>
              {isOpen && (
                <div className="px-3 pb-3 animate-fade-in">
                  <TextStep
                    value={value}
                    onChange={setters[id]}
                    placeholder={placeholder}
                    rows={3}
                    showHint={false}
                    labelledBy={headId}
                  />
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}
