import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// /api/event-candidates を、ログインと GROQ を偽物に差し替えて呼ぶ。
// AI の候補は本人の入力と照合し、言い換えを捨て、残す題名は本人が書いた文字に戻す。失敗しても箇条書きの行で代わりを返す
const state = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  reply: '' as string,
  fail: null as Error | null,
  params: null as Record<string, unknown> | null,
  calls: 0,
}))

vi.mock('@/lib/supabase-server', () => ({
  createReadonlyServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}))

vi.mock('@/lib/groq', () => ({
  GROQ_MODELS: { quality: 'test-quality', fast: 'test-fast', transcribe: 'test-whisper' },
  getGroqClient: () => ({
    chat: {
      completions: {
        create: async (params: Record<string, unknown>) => {
          state.calls++
          state.params = params
          if (state.fail) throw state.fail
          return { choices: [{ message: { content: state.reply } }] }
        },
      },
    },
  }),
}))

const { POST } = await import('@/app/api/event-candidates/route')

type Notes = { events: string; challenges: string; gratitude: string; freeform: string }
const notes = (events: string, extra: Partial<Notes> = {}): Notes => ({ events, challenges: '', gratitude: '', freeform: '', ...extra })
const aiReply = (events: unknown) => JSON.stringify({ events })

async function call(body: unknown) {
  const res = await POST(
    new NextRequest('http://localhost/api/event-candidates', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )
  return { status: res.status, json: await res.json() }
}

/** 送ったプロンプト（user） */
const userPrompt = () => ((state.params?.messages as { role: string; content: string }[]) ?? []).find((m) => m.role === 'user')?.content ?? ''

beforeEach(() => {
  process.env.GROQ_API_KEY = 'test-key'
  state.user = { id: 'user-1' }
  state.reply = aiReply([])
  state.fail = null
  state.params = null
  state.calls = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  delete process.env.GROQ_API_KEY
  vi.restoreAllMocks()
})

describe('/api/event-candidates', () => {
  it('ログインしていなければ 401（AI は呼ばない）', async () => {
    state.user = null
    const { status } = await call(notes('Aさんとランチした'))
    expect(status).toBe(401)
    expect(state.calls).toBe(0)
  })

  it('本文が JSON でなければ 400', async () => {
    const { status } = await call('{')
    expect(status).toBe(400)
  })

  it('材料がなければ AI を呼ばずに空で返す', async () => {
    expect((await call(notes('  '))).json).toEqual({ suggestions: [], source: 'line' })
    expect((await call(notes('。'))).json).toEqual({ suggestions: [], source: 'line' })
    expect(state.calls).toBe(0)
  })

  it('本人の言葉だけを残す: 言い換え・作り話を捨て、題名は本人が書いた文字に戻す。カテゴリは 9 種類から最大 3 つ', async () => {
    state.reply = aiReply([
      { title: '・09:30 定例会議', categories: ['work', 'meeting'] },
      { title: 'Aさんとランチ', categories: ['people', 'food', 'outing', 'leisure'] },
      { title: 'ジムで5km', categories: ['exercise'] }, // 本人は全角で「５ｋｍ」と書いた
      { title: 'Bさんと昼食をとった', categories: ['people'] }, // 言い換え（本人は「ランチ」）
      { title: '映画を観に行った', categories: ['leisure'] }, // 書いていない（作り話）
      { title: 'Aさんとランチした', categories: ['food'] }, // 同じできごと
      { title: 42, categories: ['work'] }, // 形が崩れている
    ])
    const input = notes('・09:30 定例会議\nAさんとランチした。\nジムで５ｋｍ走った', { gratitude: 'Cさんが、資料を手伝ってくれた' })
    const { status, json } = await call(input)
    expect(status).toBe(200)
    expect(json).toEqual({
      source: 'ai',
      suggestions: [
        { title: '定例会議', categories: ['work'] },
        { title: 'Aさんとランチ', categories: ['people', 'food', 'outing'] },
        { title: 'ジムで５ｋｍ', categories: ['exercise'] },
      ],
    })
    // 速いモデル・JSON・毎回同じ結果
    expect(state.params).toMatchObject({ model: 'test-fast', temperature: 0, response_format: { type: 'json_object' } })
    // 4 つの欄を見出しつきで渡す（空の欄は渡さない）
    expect(userPrompt()).toContain('【今日あったこと】\n・09:30 定例会議')
    expect(userPrompt()).toContain('【感謝できること】\nCさんが、資料を手伝ってくれた')
    expect(userPrompt()).not.toContain('【困ったこと・課題】')
  })

  it('ほかの欄に書いたできごとも拾える（間の読点を落とした題名は、本人の書き方に戻す）', async () => {
    state.reply = aiReply([{ title: 'Cさんが資料を手伝ってくれた', categories: ['people', 'work'] }])
    const { json } = await call(notes('疲れた', { gratitude: 'Cさんが、資料を手伝ってくれた' }))
    expect(json).toEqual({ source: 'ai', suggestions: [{ title: 'Cさんが、資料を手伝ってくれた', categories: ['work', 'people'] }] })
  })

  it('AI ができごとは無いと答えたら、そのまま空（箇条書きの行で埋めない）', async () => {
    state.reply = aiReply([])
    const { json } = await call(notes('・疲れた\n・眠い'))
    expect(json).toEqual({ suggestions: [], source: 'ai' })
  })

  it('候補が 8 件を超えたら、最初の 8 件まで', async () => {
    const lines = Array.from({ length: 10 }, (_, i) => `できごと${i + 1}`)
    state.reply = aiReply(lines.map((title) => ({ title, categories: [] })))
    const { json } = await call(notes(lines.join('\n')))
    expect(json.suggestions.map((s: { title: string }) => s.title)).toEqual(lines.slice(0, 8))
  })

  describe('代わりの結果（「今日あったこと」の箇条書きの行）', () => {
    const bullets = notes('・09:30 定例会議\n・Aさんとランチ')
    const fallback = {
      source: 'line',
      suggestions: [
        { title: '定例会議', categories: [] },
        { title: 'Aさんとランチ', categories: [] },
      ],
    }

    it('GROQ が未設定', async () => {
      delete process.env.GROQ_API_KEY
      expect((await call(bullets)).json).toEqual(fallback)
      expect(state.calls).toBe(0)
    })

    it('AI の呼び出しが失敗した', async () => {
      state.fail = new Error('rate limited')
      expect((await call(bullets)).json).toEqual(fallback)
    })

    it('JSON でない・形が違う', async () => {
      state.reply = 'できごと: 定例会議'
      expect((await call(bullets)).json).toEqual(fallback)
      state.reply = JSON.stringify({ events: '定例会議' })
      expect((await call(bullets)).json).toEqual(fallback)
    })

    it('出した候補がどれも本人の言葉と照合できなかった（すべて言い換えた）', async () => {
      state.reply = aiReply([{ title: '定例ミーティング', categories: ['work'] }])
      expect((await call(bullets)).json).toEqual(fallback)
    })

    it('1 行だけの文章は区切りが分からないので、候補にしない', async () => {
      delete process.env.GROQ_API_KEY
      expect((await call(notes('朝から会議で、夜はAさんとごはん'))).json).toEqual({ suggestions: [], source: 'line' })
    })
  })

  it('1 欄は 1000 字まで読む（超えた分は AI に渡さない）', async () => {
    const long = 'あ'.repeat(1200)
    await call(notes(long))
    expect(userPrompt()).toContain('あ'.repeat(1000))
    expect(userPrompt()).not.toContain('あ'.repeat(1001))
  })
})
