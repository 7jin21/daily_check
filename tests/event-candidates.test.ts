import { describe, expect, it } from 'vitest'
import {
  buildEventCandidates,
  candidatesFromState,
  eventInputKey,
  manualEventKey,
  notesText,
  suggestionsFromLines,
  textEventKey,
  toEventRows,
  verifySuggestions,
  type BuildCandidatesInput,
  type EventCandidate,
  type EventDraftState,
} from '@/lib/event-candidates'
import { calendarEventKey, memoEventKey, pickedEventOf, restoreEventState, type PickedEvent } from '@/lib/event-draft-state'

const DATE = '2026-12-20'

const memo = (id: string, title: string, time: string | null): PickedEvent => ({ key: memoEventKey(id), title, time, source: 'memo' })
const cal = (id: string, title: string, time: string | null): PickedEvent => ({
  key: calendarEventKey(id, DATE),
  title,
  time,
  source: 'calendar',
})

const build = (over: Partial<BuildCandidatesInput>): EventCandidate[] =>
  buildEventCandidates({
    date: DATE,
    notes: '',
    picked: [],
    suggestions: [],
    suggestionSource: 'ai',
    existingTitles: [],
    choices: {},
    ...over,
  })

const titles = (cs: EventCandidate[]) => cs.map((c) => c.title)

describe('鍵', () => {
  it('同じ日・同じ題名なら毎回同じ鍵（全角・記号の違いは同じ）', () => {
    expect(textEventKey(DATE, 'Ａさんとランチ。')).toBe(textEventKey(DATE, 'aさんと ランチ'))
    expect(textEventKey(DATE, 'Aさんとランチ')).toBe('text:2026-12-20:aさんとランチ')
    expect(textEventKey('2026-12-21', 'Aさんとランチ')).not.toBe(textEventKey(DATE, 'Aさんとランチ'))
  })

  it('出どころごとの形', () => {
    expect(memoEventKey('m1')).toBe('memo:m1')
    expect(calendarEventKey('ev1', DATE)).toBe('gcal:ev1@2026-12-20')
    expect(manualEventKey('u-1')).toBe('manual:u-1')
  })

  it('DB の上限（200 文字）を超えない', () => {
    expect(textEventKey(DATE, 'あ'.repeat(300))).toHaveLength(200)
    expect(calendarEventKey('x'.repeat(300), DATE)).toHaveLength(200)
  })
})

describe('notesText', () => {
  it('空でない欄だけを改行でつなぐ', () => {
    expect(notesText({ events: '朝ジム', challenges: '', gratitude: '  ', freeform: '映画を観た' })).toBe('朝ジム\n映画を観た')
  })
})

describe('pickedEventOf', () => {
  it('時刻のある ひとこと', () => {
    expect(pickedEventOf({ id: 'm1', label: ' Aさんとランチ ', meta: '12:10' }, 'memo', DATE)).toEqual({
      key: 'memo:m1',
      title: 'Aさんとランチ',
      time: '12:10',
      source: 'memo',
    })
  })

  it('時刻は HH:MM にそろえる（「9:30」→「09:30」）。時刻としてありえない値は時刻なし', () => {
    expect(pickedEventOf({ id: 'm1', label: '散歩', meta: '9:30' }, 'memo', DATE).time).toBe('09:30')
    expect(pickedEventOf({ id: 'm1', label: '散歩', meta: '24:00' }, 'memo', DATE).time).toBeNull()
    expect(pickedEventOf({ id: 'm1', label: '散歩', meta: '12:60' }, 'memo', DATE).time).toBeNull()
    expect(pickedEventOf({ id: 'm1', label: '散歩' }, 'memo', DATE).time).toBeNull()
  })

  it('終日の予定は時刻なし。鍵には日付が入る', () => {
    expect(pickedEventOf({ id: 'ev1', label: '在宅勤務', meta: '終日' }, 'calendar', DATE)).toEqual({
      key: 'gcal:ev1@2026-12-20',
      title: '在宅勤務',
      time: null,
      source: 'calendar',
    })
  })
})

describe('suggestionsFromLines（AI が使えないとき）', () => {
  it('箇条書きの短い行を 1 件ずつ候補にする', () => {
    const text = '・09:30 定例会議\n・Aさんとランチ\n\n- ジムで5km走った。'
    expect(suggestionsFromLines(text).map((s) => s.title)).toEqual(['定例会議', 'Aさんとランチ', 'ジムで5km走った'])
  })

  it('1 行だけの文章は区切りが分からないので候補にしない', () => {
    expect(suggestionsFromLines('今日はAさんとランチして、そのあとジムで走った')).toEqual([])
  })

  it('長い行・短すぎる行・重なる行は除く', () => {
    const long = 'とても長い文章'.repeat(10)
    expect(suggestionsFromLines(`ジム\n${long}\n。\nジム。`).map((s) => s.title)).toEqual(['ジム'])
  })
})

describe('buildEventCandidates', () => {
  it('① 選んで入れた ひとこと・予定でも、本文から消された行は除く', () => {
    const notes = '・09:30 定例会議\n夕方は散歩'
    const cs = build({ notes, picked: [cal('ev1', '定例会議', '09:30'), memo('m1', 'Aさんとランチ', '12:10')] })
    expect(titles(cs)).toEqual(['定例会議'])
    expect(cs[0]).toMatchObject({ key: 'gcal:ev1@2026-12-20', time: '09:30', source: 'calendar', on: true })
  })

  it('② AI の候補が選んで入れた項目と重なれば 1 件にまとめ、カテゴリを引き継ぐ', () => {
    const notes = '・12:10 Aさんとランチ\nそのあとジムで5km走った'
    const cs = build({
      notes,
      picked: [memo('m1', 'Aさんとランチ', '12:10')],
      suggestions: [
        { title: 'Aさんとランチ', categories: ['people', 'food'] },
        { title: 'ジムで5km走った', categories: ['exercise'] },
      ],
    })
    expect(cs).toHaveLength(2)
    expect(cs[0]).toMatchObject({ key: 'memo:m1', title: 'Aさんとランチ', time: '12:10', source: 'memo', categories: ['people', 'food'] })
    expect(cs[1]).toMatchObject({ key: textEventKey(DATE, 'ジムで5km走った'), source: 'ai', categories: ['exercise'] })
  })

  it('② 本人の言葉でない候補（言い換え）と、長すぎる候補は捨てる', () => {
    const notes = 'Aさんとランチした。' + '長い話'.repeat(30)
    const cs = build({
      notes,
      suggestions: [
        { title: 'Aさんと昼食', categories: ['people'] },
        { title: '長い話'.repeat(20), categories: [] },
        { title: 'Aさんとランチ', categories: ['people', 'bogus' as never] },
      ],
    })
    expect(titles(cs)).toEqual(['Aさんとランチ'])
    expect(cs[0].categories).toEqual(['people'])
  })

  it('② 重なる候補どうしは 1 件にする', () => {
    const notes = 'Aさんとランチした'
    const cs = build({
      notes,
      suggestions: [
        { title: 'Aさんとランチ', categories: [] },
        { title: 'Aさんとランチした', categories: ['food'] },
      ],
    })
    expect(titles(cs)).toEqual(['Aさんとランチ'])
  })

  it('③ その日にすでに登録されたできごとと重なるものは除く', () => {
    const notes = '・12:10 Aさんとランチ\nジムで5km走った'
    const cs = build({
      notes,
      picked: [memo('m1', 'Aさんとランチ', '12:10')],
      suggestions: [{ title: 'ジムで5km走った', categories: [] }],
      existingTitles: ['Aさんとランチした'],
    })
    expect(titles(cs)).toEqual(['ジムで5km走った'])
  })

  it('④ 時刻のあるものは時刻順に先に、ないものは本文に出てくる順', () => {
    const notes = '夜は読書した。朝はジムに行った\n・18:00 歯医者\n・09:30 定例会議'
    const cs = build({
      notes,
      picked: [cal('ev2', '歯医者', '18:00'), cal('ev1', '定例会議', '09:30')],
      suggestions: [
        { title: '朝はジムに行った', categories: [] },
        { title: '夜は読書した', categories: [] },
      ],
    })
    expect(titles(cs)).toEqual(['定例会議', '歯医者', '夜は読書した', '朝はジムに行った'])
  })

  it('箇条書きの行から作った候補は出どころが line', () => {
    const notes = '・散歩\n・洗濯'
    const cs = build({ notes, suggestions: suggestionsFromLines(notes), suggestionSource: 'line' })
    expect(cs.map((c) => c.source)).toEqual(['line', 'line'])
  })

  it('本人が変えたオン／オフとカテゴリを当てる（既定はオン）', () => {
    const notes = '散歩した。洗濯した'
    const key = textEventKey(DATE, '洗濯した')
    const cs = build({
      notes,
      suggestions: [
        { title: '散歩した', categories: ['exercise'] },
        { title: '洗濯した', categories: [] },
      ],
      choices: { [key]: { on: false, categories: ['home'] } },
    })
    expect(cs.map((c) => [c.title, c.on, c.categories])).toEqual([
      ['散歩した', true, ['exercise']],
      ['洗濯した', false, ['home']],
    ])
  })

  it('同じ入力なら毎回同じ結果（鍵も同じ）', () => {
    const input = {
      notes: '・12:10 Aさんとランチ\nジムで走った',
      picked: [memo('m1', 'Aさんとランチ', '12:10')],
      suggestions: [{ title: 'ジムで走った', categories: ['exercise' as const] }],
    }
    expect(build(input)).toEqual(build(input))
  })
})

describe('toEventRows', () => {
  it('オンの候補だけを、画面と同じ並び（ord）で DB の行にする', () => {
    const notes = '・09:30 定例会議\n散歩した。洗濯した'
    const cs = build({
      notes,
      picked: [cal('ev1', '定例会議', '09:30')],
      suggestions: [
        { title: '散歩した', categories: ['exercise'] },
        { title: '洗濯した', categories: [] },
      ],
      choices: { [textEventKey(DATE, '散歩した')]: { on: false, categories: [] } },
    })
    expect(toEventRows(DATE, cs)).toEqual([
      {
        event_date: DATE,
        event_time: '09:30',
        title: '定例会議',
        categories: [],
        source: 'calendar',
        dedupe_key: 'gcal:ev1@2026-12-20',
        ord: 0,
      },
      {
        event_date: DATE,
        event_time: null,
        title: '洗濯した',
        categories: [],
        source: 'ai',
        dedupe_key: textEventKey(DATE, '洗濯した'),
        ord: 1,
      },
    ])
  })
})

describe('eventInputKey', () => {
  const base = { events: 'Aさんとランチ', challenges: '', gratitude: '', freeform: '' }
  it('前後の空白だけの違いは同じ入力', () => {
    expect(eventInputKey({ ...base, events: ' Aさんとランチ\n' })).toBe(eventInputKey(base))
  })
  it('どの欄が変わっても別の入力（欄をまたいで同じ文字列になっても区別する）', () => {
    expect(eventInputKey({ ...base, freeform: 'メモ' })).not.toBe(eventInputKey(base))
    expect(eventInputKey({ ...base, events: 'A', challenges: 'B' })).not.toBe(eventInputKey({ ...base, events: 'AB' }))
  })
})

describe('verifySuggestions（AI の候補をサーバーで確かめる）', () => {
  const notes = '朝ジムで５ｋｍ走った\nAさんと、ランチ'
  it('本人の言葉と照合できたものだけを、本人の文字で残す。捨てた数を数える', () => {
    const { items, dropped } = verifySuggestions(notes, [
      { title: 'ジムで5km', categories: ['exercise', 'zzz'] },
      { title: 'Aさんとランチ', categories: ['people', 'food'] },
      { title: 'Aさんと昼食', categories: ['people'] },
      { title: 'x'.repeat(10) },
      'ジム',
      null,
    ])
    expect(items).toEqual([
      { title: 'ジムで５ｋｍ', categories: ['exercise'] },
      { title: 'Aさんと、ランチ', categories: ['people', 'food'] },
    ])
    expect(dropped).toEqual(['Aさんと昼食', 'x'.repeat(10), '（形の崩れた候補）', '（形の崩れた候補）'])
  })

  it('同じできごとは 1 件（捨てた数には数えない）', () => {
    const { items, dropped } = verifySuggestions(notes, [{ title: 'Aさんとランチ' }, { title: 'Aさんと、ランチ' }])
    expect(items.map((i) => i.title)).toEqual(['Aさんと、ランチ'])
    expect(dropped).toEqual([])
  })

  it('本文に含まれていても、50 字を超える題名は候補にしない（文をまるごと題名にしない）', () => {
    const long = 'あ'.repeat(51)
    expect(verifySuggestions(long, [{ title: long }])).toEqual({ items: [], dropped: [long] })
  })

  it('配列でなければ何もしない', () => {
    expect(verifySuggestions(notes, 'ジム')).toEqual({ items: [], dropped: [] })
  })
})

describe('candidatesFromState（下書き画面の候補）', () => {
  const state = (over: Partial<EventDraftState> = {}): EventDraftState => ({
    events: '・09:30 朝会\nAさんとランチした',
    challenges: '',
    gratitude: '',
    freeform: '',
    pickedEvents: [cal('ev1', '朝会', '09:30')],
    eventSuggestions: null,
    eventChoices: {},
    ...over,
  })

  it('いまの入力の候補を使い、選んで入れた予定と合わせる', () => {
    const st = state()
    const cs = candidatesFromState(
      { ...st, eventSuggestions: { key: eventInputKey(st), source: 'ai', items: [{ title: 'Aさんとランチ', categories: ['food'] }] } },
      DATE,
      []
    )
    expect(cs.map((c) => [c.title, c.source])).toEqual([
      ['朝会', 'calendar'],
      ['Aさんとランチ', 'ai'],
    ])
  })

  it('入力が変わったあとの古い候補は使わない', () => {
    const cs = candidatesFromState(
      state({ eventSuggestions: { key: 'old', source: 'ai', items: [{ title: 'Aさんとランチ', categories: [] }] } }),
      DATE,
      []
    )
    expect(titles(cs)).toEqual(['朝会'])
  })
})

describe('restoreEventState（端末に残っていた値を読み戻す）', () => {
  it('形の崩れた項目だけを捨てる', () => {
    expect(
      restoreEventState({
        pickedEvents: [memo('m1', '散歩', '07:10'), { key: 'k', title: 3 }, { key: 'k', title: 't', time: null, source: 'ai' }, null],
        eventSuggestions: { key: 'k', source: 'ai', items: [{ title: 'ランチ', categories: ['food', 'zzz'] }, { title: 1 }] },
        eventChoices: { a: { on: false, categories: ['people'] }, b: { on: 'no' }, c: null },
      })
    ).toEqual({
      pickedEvents: [memo('m1', '散歩', '07:10')],
      eventSuggestions: { key: 'k', source: 'ai', items: [{ title: 'ランチ', categories: ['food'] }] },
      eventChoices: { a: { on: false, categories: ['people'] } },
    })
  })

  it('値がなければ空（古い版のアプリが残した値）', () => {
    expect(restoreEventState({})).toEqual({ pickedEvents: [], eventSuggestions: null, eventChoices: {} })
    expect(restoreEventState({ pickedEvents: 'x', eventSuggestions: { key: 1 }, eventChoices: [] })).toEqual({
      pickedEvents: [],
      eventSuggestions: null,
      eventChoices: {},
    })
  })
})
