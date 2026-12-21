const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs, deferred } = require('./helpers.cjs')

const tick = () => new Promise((resolve) => setImmediate(resolve))
const quiet = { warn() {}, error() {}, log() {} }
const frame = (value) => new TextEncoder().encode(`${JSON.stringify(value)}\n`)

function harness({ question, fetchDraft, restored, saveEntry, eventTitles, suggestEvents, saveEvents } = {}) {
  let persistence
  const { useCheckinStore: store } = loadTs('stores/checkin.ts', {
    zustand: {
      create: () => (initialize) => {
        let state
        const set = (update) => { state = { ...state, ...(typeof update === 'function' ? update(state) : update) } }
        const get = () => state
        state = initialize(set, get)
        const hook = () => state
        hook.getState = get
        hook.setState = set
        return hook
      },
    },
    'zustand/middleware': { persist: (initialize, options) => { persistence = options; return initialize } },
  })
  store.setState({
    mood: 3, energy: 3, events: '今日は仕事を終えた。',
    checkinDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' }),
  })
  if (restored) store.setState(persistence.merge(restored, store.getState()))
  let states = [], refs = [], effects = [], cleanups = []
  let stateIndex = 0, refIndex = 0, generationRequests = 0, questionRequests = 0
  const saves = [], apiCalls = [], navigations = [], eventSaves = []
  let memoClears = 0, suggestionRequests = 0
  const react = {
    useState(initial) {
      const i = stateIndex++
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial
      return [states[i], (value) => { states[i] = typeof value === 'function' ? value(states[i]) : value }]
    },
    useRef(initial) { const i = refIndex++; return refs[i] ??= { current: initial } },
    useMemo: (compute) => compute(),
    useEffect: (effect) => effects.push(effect),
  }
  const element = (type, props) => typeof type === 'function' ? type(props) : { type, props }
  const jsx = { jsx: element, jsxs: element }
  const { default: Page } = loadTs('app/draft/page.tsx', {
    react,
    'react/jsx-runtime': jsx,
    'next/navigation': { useRouter: () => ({ push(path) { navigations.push(path) }, replace(path) { navigations.push(path) } }) },
    '@/components/checkin/ReflectionQuestion': (props) => ({ type: 'ReflectionQuestion', props }),
    '@/components/draft/WaitingViews': {
      GeneratingView: (props) => ({ type: 'GeneratingView', props }),
      ReadingView: (props) => ({ type: 'ReadingView', props }),
    },
    '@/components/draft/SavedView': (props) => ({ type: 'SavedView', props: { ...props, children: props.merged ? '追記しました' : '保存しました' } }),
    '@/components/draft/draft.css': {},
    '@/stores/checkin': { useCheckinStore: store },
    '@/stores/settings': { useSettingsStore: (select) => select({ settings: { notificationsEnabled: false } }) },
    '@/stores/memos': { useMemoStore: { getState: () => ({ date: store.getState().checkinDate, removeUsedIn() { memoClears++ } }) } },
    '@/lib/entry-save': {
      hasEntryWithWords: async () => false,
      refreshEntryMeta: async () => null,
      saveFullEntry: async (entry) => {
        saves.push(entry)
        return saveEntry ? saveEntry(entry) : { id: 'entry', draft: entry.editedDraft, tags: entry.tags, merged: false, appended: false }
      },
    },
    '@/lib/reflection-prefetch': {
      clearReflectionCache() {},
      requestReflection: async () => { questionRequests++; return question ? question() : { skip: true } },
    },
    '@/lib/save-echo': { markSaveEcho() {} },
    // できごと: その日に登録済みの題名・本人の入力から見つけた候補・一覧への保存
    '@/lib/day-events': {
      fetchDayEventTitles: async (date) => (eventTitles ? eventTitles(date) : []),
      saveCandidateEvents: async (rows) => {
        eventSaves.push(rows)
        if (saveEvents) return saveEvents(rows)
      },
    },
    '@/lib/event-suggest': {
      requestEventSuggestions: async (input) => {
        suggestionRequests++
        return suggestEvents ? suggestEvents(input) : { source: 'line', items: [] }
      },
    },
    '@/components/draft/EventCandidates': (props) => ({ type: 'EventCandidates', props }),
    '@/lib/notion-client': { syncNotion: async (body) => { apiCalls.push({ path: '/api/notion-sync', body }) } },
    '@/lib/api-client': {
      apiPost: async (path, body, options) => {
        apiCalls.push({ path, body })
        if (path === '/api/checkin-question') {
          questionRequests++
          return question ? question(options) : { skip: true }
        }
        return { tags: [], summary: '', dominantEmotion: '' }
      },
    },
  }, {
    Error, TypeError,
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    console: quiet,
    window: { confirm: () => true },
    fetch: async (url, options) => {
      generationRequests++
      if (fetchDraft) return fetchDraft(options)
      return new Response(Buffer.concat([frame({ type: 'delta', text: '完成した日記。' }), frame({ type: 'done' })]))
    },
  })
  const render = () => { stateIndex = 0; refIndex = 0; effects = []; return Page() }
  const mount = () => { render(); cleanups = effects.map((effect) => effect()).filter((f) => typeof f === 'function') }
  const unmount = () => { cleanups.forEach((cleanup) => cleanup()); cleanups = [] }
  const remount = () => { states = []; refs = []; mount() }
  return {
    store, render, mount, unmount, remount, saves, apiCalls, navigations, eventSaves,
    memoClears: () => memoClears,
    suggestionRequests: () => suggestionRequests,
    strictReplay() { unmount(); cleanups = effects.map((effect) => effect()).filter((f) => typeof f === 'function') },
    persisted: () => persistence.partialize(store.getState()),
    generationRequests: () => generationRequests,
    questionRequests: () => questionRequests,
  }
}

test('stream interruption on navigation retains partial text and returns with recovery UI, not an endless spinner', async () => {
  let stream
  const h = harness({ fetchDraft: ({ signal }) => new Response(new ReadableStream({
    start(controller) {
      stream = controller
      signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')))
    },
  })) })
  h.mount()
  await tick()
  stream.enqueue(frame({ type: 'delta', text: '途中までの言葉' }))
  await tick()
  assert.equal(h.store.getState().isGenerating, true)
  h.unmount()
  await tick()
  assert.equal(h.store.getState().isGenerating, false)
  assert.equal(h.store.getState().editedDraft, '途中までの言葉')
  assert.equal(h.persisted().draftIncomplete, true)
  h.remount()
  assert.equal(h.generationRequests(), 1)
  assert.equal(h.store.getState().isGenerating, false)
  assert.match(JSON.stringify(h.render()), /清書が途中で止まりました/)
  assert.equal(h.store.getState().editedDraft, '途中までの言葉')
  h.unmount()

  const reloaded = harness({ restored: h.persisted() })
  reloaded.mount()
  assert.equal(reloaded.generationRequests(), 0)
  assert.equal(reloaded.store.getState().editedDraft, '途中までの言葉')
  assert.match(JSON.stringify(reloaded.render()), /清書が途中で止まりました/)
  reloaded.unmount()
})

test('leaving during the reflection gate prevents a late response from starting generation', async () => {
  const response = deferred()
  const h = harness({ question: () => response.promise })
  h.mount()
  h.unmount()
  response.resolve({ skip: true })
  await tick()
  assert.equal(h.generationRequests(), 0)
  assert.equal(h.store.getState().editedDraft, '')
})

test('legacy persisted text without completed metadata is restored as incomplete', () => {
  const h = harness({ restored: { editedDraft: '旧版で途中まで届いた本文', draftResult: null } })
  h.mount()
  assert.equal(h.store.getState().draftIncomplete, true)
  assert.equal(h.store.getState().editedDraft, '旧版で途中まで届いた本文')
  assert.equal(h.generationRequests(), 0)
  assert.match(JSON.stringify(h.render()), /清書が途中で止まりました/)
  h.unmount()
})

test('reset invalidates pending reflection even without navigation', async () => {
  const response = deferred()
  const h = harness({ question: () => response.promise })
  h.mount()
  h.store.getState().reset()
  response.resolve({ skip: true })
  await tick()
  assert.equal(h.generationRequests(), 0)
  assert.equal(h.store.getState().draftIncomplete, false)
  h.unmount()
})

test('StrictMode effect replay restarts the gate and only the current request generates a draft', async () => {
  const responses = [deferred(), deferred()]
  let count = 0
  const h = harness({
    question: () => responses[count++].promise,
    fetchDraft: () => new Response(Buffer.concat([
      frame({ type: 'delta', text: '完成した日記。' }), frame({ type: 'done' }),
    ])),
  })
  h.mount()
  h.strictReplay()
  assert.equal(h.questionRequests(), 2)
  responses[0].resolve({ skip: true })
  responses[1].resolve({ skip: true })
  await tick()
  assert.equal(h.generationRequests(), 1)
  assert.equal(h.store.getState().editedDraft, '完成した日記。')
  assert.equal(h.store.getState().draftIncomplete, false)
  assert.equal(h.store.getState().isGenerating, false)
  h.unmount()
})

test('length-limited streams retain their partial text and warning; fallback still uses the original memo', async () => {
  const partial = harness({ fetchDraft: () => new Response(Buffer.concat([
    frame({ type: 'delta', text: '長い文章の途中' }), frame({ type: 'error', reason: 'length' }),
  ])) })
  partial.mount()
  await tick()
  assert.equal(partial.store.getState().editedDraft, '長い文章の途中')
  assert.equal(partial.store.getState().draftIncomplete, true)
  assert.equal(partial.store.getState().isGenerating, false)
  assert.match(JSON.stringify(partial.render()), /清書が途中で止まりました/)
  partial.unmount()
  const fallback = harness({ fetchDraft: () => new Response('template', { headers: { 'X-Draft-Fallback': '1' } }) })
  fallback.mount()
  await tick()
  assert.equal(fallback.store.getState().editedDraft, '今日は仕事を終えた。')
  assert.equal(fallback.store.getState().draftIncomplete, false)
  fallback.unmount()
})

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  return [tree, ...nodes(tree.props?.children)]
}

function button(tree, text) {
  const result = nodes(tree).find((n) => n.type === 'button' && JSON.stringify(n.props.children)?.includes(text))
  assert.ok(result, `Expected button: ${text}`)
  return result
}

const readyDraft = () => ({
  editedDraft: '保存する本文', draftIncomplete: false,
  draftResult: { draft: '保存する本文', tags: ['仕事'], summary: '一日の記録', dominantEmotion: '満足', fromAI: true },
})

const saveResult = (draft = '保存する本文') => ({ id: 'saved-entry', draft, tags: ['仕事'], merged: false, appended: false })

test('saving locks editing and navigation immediately, rejects duplicate clicks, and clears only after success', async () => {
  const pending = deferred()
  const h = harness({ restored: readyDraft(), saveEntry: () => pending.promise })
  h.mount()
  const before = h.render()
  const saving = button(before, '保存する').props.onClick()
  await button(before, '保存する').props.onClick()
  assert.equal(h.saves.length, 1)

  // 再描画前の古いハンドラでも、保存中に書換えや画面遷移を起こさない。
  nodes(before).find((n) => n.type === 'textarea').props.onChange({ target: { value: '保存中の追記' } })
  nodes(before).find((n) => n.props?.['aria-label'] === '入力に戻る').props.onClick()
  button(before, '原文のまま').props.onClick()
  button(before, '清書し直す').props.onClick()
  await button(before, '短くして').props.onClick()
  assert.equal(h.store.getState().editedDraft, '保存する本文')
  assert.equal(h.store.getState().draftMode, 'tidy')
  assert.deepEqual(h.navigations, [])
  assert.equal(h.generationRequests(), 0)
  assert.equal(h.apiCalls.length, 0)

  const during = nodes(h.render())
  assert.equal(during.find((n) => n.type === 'textarea').props.readOnly, true)
  assert.equal(during.find((n) => n.props?.['aria-label'] === '入力に戻る').props.disabled, true)
  assert.ok(during.filter((n) => n.props?.role === 'radio').every((n) => n.props.disabled))
  assert.equal(h.persisted().editedDraft, '保存する本文')

  pending.resolve(saveResult())
  await saving
  assert.equal(h.saves[0].editedDraft, '保存する本文')
  assert.equal(h.store.getState().editedDraft, '')
  assert.equal(h.memoClears(), 1)
  assert.match(JSON.stringify(h.render()), /保存しました/)
  assert.equal(h.apiCalls.find((c) => c.path === '/api/notion-sync').body.draft, '保存する本文')
  h.unmount()
})

for (const change of ['reset', 'input', 'targetDate', 'editedDraft']) {
  test(`late save success preserves a changed draft (${change})`, async () => {
    const pending = deferred()
    const h = harness({ restored: readyDraft(), saveEntry: () => pending.promise })
    h.mount()
    // 開いたときの読み込み（その日のできごと・候補）を済ませ、比べるのは保存の完了がしたことだけにする
    await tick()
    const saving = button(h.render(), '保存する').props.onClick()
    if (change === 'reset') {
      // 値が同じ新しい入力でも、resetVersionが異なるので古い保存は消せない。
      const sameValues = h.persisted()
      h.store.getState().reset()
      h.store.setState(sameValues)
    } else if (change === 'input') h.store.getState().setEvents('別の出来事を入力')
    else if (change === 'targetDate') h.store.getState().setTargetDate('2026-10-31')
    else h.store.getState().setEditedDraft('別の画面から変更された本文')
    const expected = h.persisted()
    pending.resolve(saveResult())
    await saving
    assert.deepEqual(h.persisted(), expected)
    assert.equal(h.memoClears(), 0)
    assert.doesNotMatch(JSON.stringify(h.render()), /保存しました/)
    assert.equal(button(h.render(), '保存する').props.disabled, false)
    h.unmount()
  })
}

test('save completion after navigation cannot clear new input or replace the current screen', async () => {
  const pending = deferred()
  const h = harness({ restored: readyDraft(), saveEntry: () => pending.promise })
  h.mount()
  const saving = button(h.render(), '保存する').props.onClick()
  h.unmount() // ブラウザの戻る・共通ナビゲーションなど、ページ外からの離脱。
  h.store.getState().setEvents('離脱後に入力したメモ')
  h.store.getState().setEditedDraft('離脱後の新しい本文')
  h.remount()
  pending.resolve(saveResult())
  await saving
  assert.equal(h.store.getState().events, '離脱後に入力したメモ')
  assert.equal(h.store.getState().editedDraft, '離脱後の新しい本文')
  assert.equal(h.memoClears(), 0)
  assert.doesNotMatch(JSON.stringify(h.render()), /保存しました/)
  h.unmount()
})

test('save failure retains text, unlocks editing, and allows saving the corrected text on retry', async () => {
  const pending = [deferred(), deferred()]
  let attempt = 0
  const h = harness({ restored: readyDraft(), saveEntry: () => pending[attempt++].promise })
  h.mount()
  const first = button(h.render(), '保存する').props.onClick()
  pending[0].reject(new Error('保存テスト失敗'))
  await first
  assert.equal(h.store.getState().editedDraft, '保存する本文')
  assert.equal(h.memoClears(), 0)
  const afterFailure = h.render()
  assert.match(JSON.stringify(afterFailure), /保存テスト失敗/)
  const textarea = nodes(afterFailure).find((n) => n.type === 'textarea')
  assert.equal(textarea.props.readOnly, false)
  textarea.props.onChange({ target: { value: '修正して再保存する本文' } })
  const second = button(h.render(), '保存する').props.onClick()
  assert.equal(h.saves[1].editedDraft, '修正して再保存する本文')
  pending[1].resolve(saveResult('修正して再保存する本文'))
  await second
  assert.match(JSON.stringify(h.render()), /保存しました/)
  assert.equal(h.store.getState().editedDraft, '')
  h.unmount()
})

test('a failed save from a departed screen does not redirect or add errors to the new screen', async () => {
  const pending = deferred()
  const h = harness({ restored: readyDraft(), saveEntry: () => pending.promise })
  h.mount()
  const saving = button(h.render(), '保存する').props.onClick()
  h.unmount()
  h.store.getState().setEditedDraft('新しい本文')
  h.remount()
  pending.reject(new Error('Unauthorized'))
  await saving
  assert.equal(h.store.getState().editedDraft, '新しい本文')
  assert.deepEqual(h.navigations, [])
  assert.doesNotMatch(JSON.stringify(h.render()), /保存できませんでした/)
  h.unmount()
})

test('append saves keep the latest full-entry synchronization and appended confirmation', async () => {
  const fullDiary = '前の日記\n\n今回の追記'
  const h = harness({
    restored: readyDraft(),
    saveEntry: async () => ({ id: 'entry', merged: true, appended: true, draft: fullDiary, tags: ['一日全体'] }),
  })
  h.mount()
  await button(h.render(), '保存する').props.onClick()
  await tick()
  const sync = h.apiCalls.find((c) => c.path === '/api/notion-sync')
  assert.equal(sync.body.draft, fullDiary)
  assert.deepEqual(sync.body.tags, ['一日全体'])
  assert.match(JSON.stringify(h.render()), /追記しました/)
  h.unmount()
})

test('a carried draft keeps its original target date and text across the latest rollover flow', async () => {
  const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' })
  const h = harness({ restored: { ...readyDraft(), checkinDate: yesterday } })
  h.mount()
  assert.equal(h.store.getState().targetDate, yesterday)
  assert.equal(h.store.getState().editedDraft, '保存する本文')
  assert.equal(h.generationRequests(), 0)
  await button(h.render(), '保存する').props.onClick()
  assert.equal(h.saves[0].entryDate, yesterday)
  h.unmount()
})

test('recovering an incomplete draft does not relabel later handwritten additions as AI text', async () => {
  const h = harness({ fetchDraft: () => new Response(Buffer.concat([
    frame({ type: 'delta', text: 'AIの途中の本文' }), frame({ type: 'error', reason: 'length' }),
  ])) })
  h.mount()
  await tick()
  assert.ok(h.store.getState().aiText.includes('AIの途中の本文'))
  nodes(h.render()).find((n) => n.type === 'textarea').props.onChange({ target: { value: 'AIの途中の本文。本人が追記した言葉。' } })
  h.unmount()
  h.remount()
  assert.equal(h.store.getState().editedDraft, 'AIの途中の本文。本人が追記した言葉。')
  assert.equal(h.store.getState().aiText.includes('本人が追記した言葉'), false)
  h.unmount()
})

// ───────── できごと（保存と一緒に一覧へ残す候補） ─────────

const dayInput = () => ({
  ...readyDraft(),
  events: '・09:30 朝会\nAさんとランチした',
  pickedEvents: [{ key: 'gcal:ev1@day', title: '朝会', time: '09:30', source: 'calendar' }],
})
const aiSuggestions = () => ({
  source: 'ai',
  items: [
    { title: '朝会', categories: ['work'] },
    { title: 'Aさんとランチ', categories: ['people', 'food'] },
  ],
})
const panelOf = (tree) => nodes(tree).find((n) => n.type === 'EventCandidates')
// 読み込んだモジュールは別の実行環境（vm）で動くので、作られた配列・オブジェクトは JSON にしてから比べる
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

test('events: candidates are prepared alongside the draft and sent only after the diary is saved', async () => {
  const diary = deferred()
  const sent = deferred()
  const h = harness({ restored: dayInput(), suggestEvents: aiSuggestions, saveEntry: () => diary.promise, saveEvents: () => sent.promise })
  h.mount()
  await tick()
  const date = h.store.getState().checkinDate
  const panel = panelOf(h.render())
  // 選んで入れた予定と AI の候補が重なれば 1 件（時刻は予定、カテゴリは AI）。時刻のあるものが先
  assert.deepEqual(plain(panel.props.candidates.map((c) => [c.title, c.time, c.source, c.categories, c.on])), [
    ['朝会', '09:30', 'calendar', ['work'], true],
    ['Aさんとランチ', null, 'ai', ['people', 'food'], true],
  ])
  panel.props.onCategoriesChange(panel.props.candidates[1], ['people'])

  const saving = button(h.render(), '保存する').props.onClick()
  // 保存を待つ間に選び直しても、送るのは押した時点の候補
  panelOf(h.render()).props.onToggle(panelOf(h.render()).props.candidates[0])
  await tick()
  assert.equal(h.eventSaves.length, 0, '日記の保存が終わるまで、できごとは送らない')
  diary.resolve(saveResult())
  await saving
  assert.deepEqual(plain(h.eventSaves[0].map((r) => [r.event_date, r.title, r.event_time, r.source, r.categories, r.dedupe_key, r.ord])),
    [
      [date, '朝会', '09:30', 'calendar', ['work'], 'gcal:ev1@day', 0],
      [date, 'Aさんとランチ', null, 'ai', ['people'], `text:${date}:aさんとランチ`, 1],
    ]
  )
  // 保存のあとの画面はすぐ出し、できごとの結果はあとから出す
  assert.match(JSON.stringify(h.render()), /保存しました/)
  assert.deepEqual(plain(h.render().props.events), { status: 'saving', count: 2 })
  sent.resolve()
  await tick()
  assert.deepEqual(plain(h.render().props.events), { status: 'saved', count: 2 })
  // 次の記録には持ち越さない
  assert.deepEqual(plain(h.store.getState().pickedEvents), [])
  assert.equal(h.store.getState().eventSuggestions, null)
  assert.deepEqual(plain(h.store.getState().eventChoices), {})
  h.unmount()
})

test('events: a failed send keeps the saved diary, says so, and retry sends the same rows', async () => {
  let attempts = 0
  const h = harness({
    restored: dayInput(),
    suggestEvents: aiSuggestions,
    saveEvents: () => {
      attempts++
      if (attempts === 1) throw new TypeError('Failed to fetch')
    },
  })
  h.mount()
  await tick()
  await button(h.render(), '保存する').props.onClick()
  await tick()
  const view = h.render()
  assert.match(JSON.stringify(view), /保存しました/)
  assert.deepEqual(plain(view.props.events), { status: 'failed', count: 2 })
  view.props.onRetryEvents()
  assert.deepEqual(plain(h.render().props.events), { status: 'saving', count: 2 })
  await tick()
  assert.deepEqual(plain(h.render().props.events), { status: 'saved', count: 2 })
  assert.equal(h.eventSaves.length, 2)
  assert.deepEqual(plain(h.eventSaves[1]), plain(h.eventSaves[0]))
  assert.equal(h.saves.length, 1, 'やり直すのは、できごとだけ（日記は保存し直さない）')
  h.unmount()
})

test('events: they are still sent when a changed draft keeps the page from clearing', async () => {
  const diary = deferred()
  const h = harness({ restored: dayInput(), suggestEvents: aiSuggestions, saveEntry: () => diary.promise })
  h.mount()
  await tick()
  const saving = button(h.render(), '保存する').props.onClick()
  h.store.getState().setEditedDraft('別の画面から変更された本文')
  diary.resolve(saveResult())
  await saving
  // 日記は保存済みなので、できごとも送る（同じ鍵なので、次に保存しても二重にならない）
  assert.equal(h.eventSaves.length, 1)
  assert.deepEqual(plain(h.eventSaves[0].map((r) => r.title)), ['朝会', 'Aさんとランチ'])
  assert.doesNotMatch(JSON.stringify(h.render()), /保存しました/)
  assert.equal(h.store.getState().pickedEvents.length, 1)
  h.unmount()
})

test('events: a suggestion that arrives after saving, or for an older input, is not applied', async () => {
  const late = deferred()
  const h = harness({ restored: dayInput(), suggestEvents: () => late.promise })
  h.mount()
  await tick()
  const panel = panelOf(h.render())
  assert.equal(panel.props.searching, true)
  // 候補を待たずに保存した: 送るのは、押した時点で見えていた候補（選んで入れた予定）だけ
  assert.deepEqual(plain(panel.props.candidates.map((c) => c.title)), ['朝会'])
  await button(h.render(), '保存する').props.onClick()
  assert.deepEqual(plain(h.eventSaves[0].map((r) => r.title)), ['朝会'])
  // 保存のあと（リセット後）に、たまたま同じ言葉で次の記録を書きはじめた
  h.store.setState({ events: dayInput().events })
  late.resolve(aiSuggestions())
  await tick()
  assert.equal(h.store.getState().eventSuggestions, null, 'リセットのあとの新しい記録に、古い候補を書き込まない')
  h.unmount()

  const pending = deferred()
  const changed = harness({ restored: dayInput(), suggestEvents: () => pending.promise })
  changed.mount()
  await tick()
  changed.store.getState().setEvents('別の出来事を入力')
  pending.resolve(aiSuggestions())
  await tick()
  assert.equal(changed.store.getState().eventSuggestions, null, '入力が変わったら、古い入力の候補で上書きしない')
  changed.unmount()
})

test('events: suggestions are kept with the input, so returning to the draft does not ask again', async () => {
  const h = harness({ restored: dayInput(), suggestEvents: aiSuggestions })
  h.mount()
  await tick()
  h.unmount()
  h.remount()
  await tick()
  assert.equal(h.suggestionRequests(), 1)
  assert.equal(panelOf(h.render()).props.candidates.length, 2)
  h.unmount()
  h.store.getState().setEvents('・09:30 朝会\nBさんと散歩')
  h.remount()
  await tick()
  assert.equal(h.suggestionRequests(), 2, '入力が変わったら聞き直す')
  h.unmount()
})

test('events: already listed ones are left out, and nothing is sent when switched off, before the table exists, or when the diary fails', async () => {
  // その日にすでに一覧にあるできごとは候補に出さない。1 件を外せば、送るものはない
  const listed = harness({ restored: dayInput(), suggestEvents: aiSuggestions, eventTitles: () => ['Aさんとランチした'] })
  listed.mount()
  await tick()
  const panel = panelOf(listed.render())
  assert.deepEqual(plain(panel.props.candidates.map((c) => c.title)), ['朝会'])
  panel.props.onToggle(panel.props.candidates[0])
  await button(listed.render(), '保存する').props.onClick()
  assert.equal(listed.eventSaves.length, 0)
  assert.equal(listed.render().props.events, null)
  listed.unmount()

  // 本人が「一覧にも残す」を外した
  const off = harness({ restored: dayInput(), suggestEvents: aiSuggestions })
  off.mount()
  await tick()
  panelOf(off.render()).props.onEnabledChange(false)
  await button(off.render(), '保存する').props.onClick()
  assert.equal(off.eventSaves.length, 0)
  off.unmount()

  // テーブルがまだ無い（マイグレーション前）: 欄を出さず、送らない
  const missing = harness({ restored: dayInput(), suggestEvents: aiSuggestions, eventTitles: () => null })
  missing.mount()
  await tick()
  assert.equal(panelOf(missing.render()), undefined)
  await button(missing.render(), '保存する').props.onClick()
  assert.equal(missing.eventSaves.length, 0)
  assert.match(JSON.stringify(missing.render()), /保存しました/)
  missing.unmount()

  // 日記の保存に失敗した: できごとも送らない
  const failed = harness({
    restored: dayInput(),
    suggestEvents: aiSuggestions,
    saveEntry: () => {
      throw new TypeError('Failed to fetch')
    },
  })
  failed.mount()
  await tick()
  await button(failed.render(), '保存する').props.onClick()
  assert.equal(failed.eventSaves.length, 0)
  assert.doesNotMatch(JSON.stringify(failed.render()), /保存しました/)
  failed.unmount()
})

test('events: broken values left on the device are dropped instead of breaking the draft page', async () => {
  const h = harness({
    restored: {
      ...dayInput(),
      pickedEvents: [{ key: 'gcal:ev1@day', title: '朝会', time: '09:30', source: 'calendar' }, { key: 1 }, 'x', null],
      eventSuggestions: { key: 5, items: 'x' },
      eventChoices: { a: { on: 'yes' }, 'gcal:ev1@day': { on: false, categories: ['work', 'zzz'] } },
      eventsEnabled: 'yes',
    },
  })
  const st = h.store.getState()
  assert.deepEqual(plain(st.pickedEvents), [{ key: 'gcal:ev1@day', title: '朝会', time: '09:30', source: 'calendar' }])
  assert.equal(st.eventSuggestions, null)
  assert.deepEqual(plain(st.eventChoices), { 'gcal:ev1@day': { on: false, categories: ['work'] } })
  assert.equal(st.eventsEnabled, true)
  h.mount()
  await tick()
  assert.deepEqual(plain(panelOf(h.render()).props.candidates.map((c) => [c.title, c.on])), [['朝会', false]])
  h.unmount()
})

test('events: the store remembers inserted items once per key (newest last, at most 50), keeps them across clearDraft, and resets them with the check-in', () => {
  const h = harness()
  const st = () => h.store.getState()
  st().addPickedEvents([
    { key: 'memo:1', title: '散歩', time: '07:10', source: 'memo' },
    { key: 'gcal:a@day', title: '朝会', time: '09:30', source: 'calendar' },
  ])
  st().addPickedEvents([{ key: 'memo:1', title: '散歩した', time: '07:10', source: 'memo' }])
  assert.deepEqual(plain(st().pickedEvents.map((p) => p.title)), ['朝会', '散歩した'])
  for (let i = 0; i < 60; i++) st().addPickedEvents([{ key: `memo:x${i}`, title: `t${i}`, time: null, source: 'memo' }])
  assert.equal(st().pickedEvents.length, 50)
  assert.equal(st().pickedEvents[49].key, 'memo:x59')

  st().setEventChoice('memo:x59', { on: false, categories: ['exercise'] })
  st().setEventsEnabled(false)
  const persisted = plain(h.persisted())
  assert.equal(persisted.pickedEvents.length, 50)
  assert.equal(persisted.eventsEnabled, false)
  assert.deepEqual(persisted.eventChoices, { 'memo:x59': { on: false, categories: ['exercise'] } })

  // 清書し直すとき（下書きだけ捨てる）は、入れた項目と選択を残す
  st().clearDraft()
  assert.equal(st().pickedEvents.length, 50)
  assert.equal(st().eventsEnabled, false)
  st().reset()
  assert.deepEqual(plain(st().pickedEvents), [])
  assert.deepEqual(plain(st().eventChoices), {})
  assert.equal(st().eventSuggestions, null)
  assert.equal(st().eventsEnabled, true)
})
