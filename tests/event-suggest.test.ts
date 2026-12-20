import { beforeEach, describe, expect, it, vi } from 'vitest'

// 下書き画面の候補の取り寄せ。失敗を投げず、使えない応答のときは箇条書きの行を候補にする
const api = vi.hoisted(() => ({ result: null as unknown, error: null as Error | null, calls: [] as unknown[][] }))

vi.mock('@/lib/api-client', () => ({
  apiPost: async (...args: unknown[]) => {
    api.calls.push(args)
    if (api.error) throw api.error
    return api.result
  },
}))

const { requestEventSuggestions } = await import('@/lib/event-suggest')

const input = { events: '・09:30 定例会議\n・Aさんとランチ', challenges: '', gratitude: 'Cさんに感謝', freeform: '' }
const lines = {
  source: 'line',
  items: [
    { title: '定例会議', categories: [] },
    { title: 'Aさんとランチ', categories: [] },
  ],
}

beforeEach(() => {
  api.result = null
  api.error = null
  api.calls = []
})

describe('requestEventSuggestions', () => {
  it('4 つの欄だけを、再試行なしで送る', async () => {
    api.result = { source: 'ai', suggestions: [] }
    await requestEventSuggestions({ ...input, mood: 3 } as typeof input)
    expect(api.calls).toEqual([['/api/event-candidates', input, { retry: false }]])
  })

  it('AI の候補の形を確かめる（題名のないもの・知らないカテゴリを捨てる）', async () => {
    api.result = {
      source: 'ai',
      suggestions: [{ title: '定例会議', categories: ['work', 'meeting'] }, { title: '' }, { categories: ['food'] }, 'x', null],
    }
    expect(await requestEventSuggestions(input)).toEqual({ source: 'ai', items: [{ title: '定例会議', categories: ['work'] }] })
  })

  it('オフライン・ログイン切れ・サーバーの失敗では、箇条書きの行を候補にする（投げない）', async () => {
    api.error = new TypeError('Failed to fetch')
    expect(await requestEventSuggestions(input)).toEqual(lines)
  })

  it('形の違う応答も、箇条書きの行にする', async () => {
    api.result = { tags: [], summary: '' }
    expect(await requestEventSuggestions(input)).toEqual(lines)
    api.result = { source: 'ai', suggestions: '定例会議' }
    expect(await requestEventSuggestions(input)).toEqual(lines)
  })
})
