import { describe, expect, it } from 'vitest'
import {
  emptyEventForm,
  EVENT_NOTE_MAX,
  eventErrorMessage,
  eventFormOf,
  isFormChanged,
  newUuid,
  toEventFields,
  type EventFormValues,
} from '@/lib/event-form'
import { EVENT_TITLE_MAX } from '@/lib/event-text'
import type { DayEvent } from '@/lib/events-query'
import { NetworkError } from '@/lib/network-error'

const TODAY = '2026-12-20'
const form = (over: Partial<EventFormValues> = {}): EventFormValues => ({ ...emptyEventForm(TODAY), title: 'Aさんとランチ', ...over })

describe('toEventFields', () => {
  it('入力を DB の列にそろえる', () => {
    expect(toEventFields(form({ time: '12:10', categories: ['food', 'people'], note: '  駅前の店  ', starred: true }), TODAY)).toEqual({
      ok: true,
      fields: {
        event_date: TODAY,
        event_time: '12:10',
        title: 'Aさんとランチ',
        categories: ['people', 'food'],
        note: '駅前の店',
        starred: true,
      },
    })
  })

  it('時刻とメモは空なら null。秒つきの時刻は HH:MM にする', () => {
    const r = toEventFields(form({ time: '', note: '   ' }), TODAY)
    expect(r.ok && r.fields.event_time).toBeNull()
    expect(r.ok && r.fields.note).toBeNull()
    const s = toEventFields(form({ time: '09:05:30' }), TODAY)
    expect(s.ok && s.fields.event_time).toBe('09:05')
  })

  it('題名の前後の空白を除き、改行や空白の続きを 1 つにする', () => {
    const r = toEventFields(form({ title: '  美術館に\n 行った  ' }), TODAY)
    expect(r.ok && r.fields.title).toBe('美術館に 行った')
  })

  it('題名が空・長すぎるときは保存しない', () => {
    expect(toEventFields(form({ title: '   ' }), TODAY)).toEqual({ ok: false, error: '題名を入れてください' })
    expect(toEventFields(form({ title: 'あ'.repeat(EVENT_TITLE_MAX + 1) }), TODAY).ok).toBe(false)
    expect(toEventFields(form({ title: 'あ'.repeat(EVENT_TITLE_MAX) }), TODAY).ok).toBe(true)
  })

  it('今日より先の日付・暦にない日付は保存しない', () => {
    expect(toEventFields(form({ date: '2026-12-21' }), TODAY)).toEqual({ ok: false, error: '今日より先の日付には残せません' })
    expect(toEventFields(form({ date: '2026-02-30' }), TODAY).ok).toBe(false)
    expect(toEventFields(form({ date: '' }), TODAY).ok).toBe(false)
    expect(toEventFields(form({ date: '2026-12-19' }), TODAY).ok).toBe(true)
  })

  it('時刻の形が違えば保存しない', () => {
    expect(toEventFields(form({ time: '25:00' }), TODAY).ok).toBe(false)
    expect(toEventFields(form({ time: '9:30' }), TODAY).ok).toBe(false)
  })

  it('メモが長すぎれば保存しない', () => {
    expect(toEventFields(form({ note: 'あ'.repeat(EVENT_NOTE_MAX + 1) }), TODAY).ok).toBe(false)
  })

  it('カテゴリは 9 種類以外を捨て、最大 3 つ', () => {
    const r = toEventFields(form({ categories: ['other', 'health', 'home', 'leisure', 'bogus' as never] }), TODAY)
    expect(r.ok && r.fields.categories).toEqual(['leisure', 'home', 'health'])
  })
})

describe('eventFormOf / isFormChanged', () => {
  const event: DayEvent = {
    id: 'e1',
    event_date: '2026-12-19',
    event_time: '18:00:00',
    title: '歯医者',
    categories: ['health'],
    note: null,
    starred: false,
    source: 'calendar',
  }

  it('保存済みのできごとを、編集シートの値にする', () => {
    expect(eventFormOf(event)).toEqual({ title: '歯医者', date: '2026-12-19', time: '18:00', categories: ['health'], note: '', starred: false })
  })

  it('値が変わったかを見分ける', () => {
    const a = eventFormOf(event)
    expect(isFormChanged(a, { ...a })).toBe(false)
    expect(isFormChanged(a, { ...a, categories: ['health'] })).toBe(false)
    expect(isFormChanged(a, { ...a, starred: true })).toBe(true)
    expect(isFormChanged(a, { ...a, categories: [] })).toBe(true)
    expect(isFormChanged(a, { ...a, note: 'x' })).toBe(true)
  })
})

describe('newUuid', () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

  it('randomUUID があれば使う', () => {
    expect(newUuid({ randomUUID: () => 'fixed', getRandomValues: (a) => a })).toBe('fixed')
  })

  it('randomUUID がない環境（https でない開発中など）でも、v4 の形の UUID を作る', () => {
    const ids = new Set(
      Array.from({ length: 50 }, () =>
        newUuid({ getRandomValues: (a: Uint8Array) => globalThis.crypto.getRandomValues(a) })
      )
    )
    expect(ids.size).toBe(50)
    for (const id of ids) expect(id).toMatch(UUID_V4)
  })
})

describe('eventErrorMessage', () => {
  it('原因ごとに、次にすることが分かる文にする', () => {
    expect(eventErrorMessage(new NetworkError(), '保存')).toContain('電波のある所')
    const chunk = Object.assign(new Error('Loading chunk 123 failed.'), { name: 'ChunkLoadError' })
    expect(eventErrorMessage(chunk, '保存')).toContain('電波のある所')
    expect(eventErrorMessage(new Error('Unauthorized'), '保存')).toContain('ログインし直して')
    expect(eventErrorMessage(new Error("Could not find the table 'public.day_events' in the schema cache"), '保存')).toContain(
      'データベースの更新'
    )
    expect(eventErrorMessage(new Error('このできごとは見つかりませんでした（別の画面で削除された可能性があります）'), '保存')).toContain(
      '見つかりませんでした'
    )
    expect(eventErrorMessage(new Error('boom'), '削除')).toBe('削除できませんでした。時間をおいてもう一度お試しください。')
  })
})
