'use client'

import { useEffect, useState } from 'react'
import { GeneratingView, ReadingView } from '@/components/draft/WaitingViews'
import SavedView, { type EventsSaveState } from '@/components/draft/SavedView'
import EventCandidates from '@/components/draft/EventCandidates'
import SaveActions from '@/components/draft/SaveActions'
import { subtractDays } from '@/lib/jst'
import type { EventCandidate } from '@/lib/event-candidates'

const MEMO = '朝ジムで30分走った。会議が長引いて疲れた。夜は友達とラーメン。前提を確認してほしかった'
const DRAFT =
  '朝はジムで30分走った。会議が長引いて少し疲れたけれど、夜は友達とラーメンを食べて元気が出た。\n\n前提を確認してほしかった、とも思う。'

/** 清書が少しずつ届く様子をまねる */
function StreamingPreview() {
  const [n, setN] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setN((v) => (v >= DRAFT.length ? v : v + 2)), 70)
    return () => clearInterval(t)
  }, [])
  return <GeneratingView text={DRAFT.slice(0, n)} original={MEMO} onCancel={() => setN(0)} />
}

const SAMPLE_CANDIDATES: EventCandidate[] = [
  { key: 'gcal:1', title: '定例会議', time: '09:30', source: 'calendar', categories: ['work'], on: true },
  { key: 'text:1', title: 'ジムで30分走った', time: null, source: 'ai', categories: ['exercise'], on: true },
  { key: 'text:2', title: '友達とラーメン', time: null, source: 'ai', categories: ['people', 'food'], on: true },
]

/** 下書き画面の下のほう（できごとの候補と保存ボタン） */
function CandidatesPreview({ searching, empty }: { searching: boolean; empty: boolean }) {
  const [items, setItems] = useState(empty ? [] : SAMPLE_CANDIDATES)
  const [enabled, setEnabled] = useState(true)
  const update = (key: string, patch: Partial<EventCandidate>) =>
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  return (
    <div className="dv-page">
      <div className="flex-1 mb-4">
        <textarea className="dv-textarea" readOnly value={DRAFT} rows={6} aria-label="日記の本文（見本）" />
      </div>
      <EventCandidates
        candidates={items}
        enabled={enabled}
        searching={searching}
        disabled={false}
        onEnabledChange={setEnabled}
        onToggle={(c) => update(c.key, { on: !c.on })}
        onCategoriesChange={(c, categories) => update(c.key, { categories })}
      />
      <SaveActions
        willAppend={false}
        isSaving={false}
        saveError={null}
        saveDisabled={false}
        showRegenerate
        regenerateDisabled={false}
        onSave={() => {}}
        onRegenerate={() => {}}
      />
    </div>
  )
}

/** 保存のあと。できごとの結果は events=saving|saved|failed（「もう一度」で、残しています → 残しました） */
function SavedPreview({ mood, merged, past, events }: { mood: number; merged: boolean; past: boolean; events: EventsSaveState['status'] | null }) {
  const [state, setState] = useState<EventsSaveState | null>(events ? { status: events, count: 3 } : null)
  const today = new Date().toISOString().slice(0, 10)
  return (
    <SavedView
      entryDate={past ? subtractDays(today, 2) : today}
      mood={mood}
      merged={merged}
      isToday={!past}
      showReminderNudge
      events={state}
      onRetryEvents={() => {
        setState({ status: 'saving', count: 3 })
        setTimeout(() => setState({ status: 'saved', count: 3 }), 800)
      }}
    />
  )
}

export default function ViewsPreview({
  view,
  mood,
  merged,
  past,
  events,
  searching,
  empty,
}: {
  view: 'reading' | 'generating' | 'saved' | 'candidates'
  mood: number
  merged: boolean
  past: boolean
  events: EventsSaveState['status'] | null
  searching: boolean
  empty: boolean
}) {
  if (view === 'reading') return <ReadingView />
  if (view === 'saved') return <SavedPreview mood={mood} merged={merged} past={past} events={events} />
  if (view === 'candidates') return <CandidatesPreview searching={searching} empty={empty} />
  return <StreamingPreview />
}
