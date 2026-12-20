import { describe, expect, it } from 'vitest'
import { cleanEventTitle, isVerbatimIn, normalizeForMatch, positionIn, sameEvent, verbatimSpan } from '@/lib/event-text'

describe('normalizeForMatch', () => {
  it('全角の英数字・記号を半角にそろえ、小文字にする', () => {
    expect(normalizeForMatch('５ｋｍ走った！')).toBe('5km走った')
    expect(normalizeForMatch('ＡさんとＰＣ')).toBe('aさんとpc')
  })

  it('空白・句読点・括弧を除く', () => {
    expect(normalizeForMatch(' 「Aさんと ランチ」。')).toBe('aさんとランチ')
    expect(normalizeForMatch('09:30　定例会議')).toBe('0930定例会議')
  })

  it('長音「ー」は語の一部なので残し、半角カナはそろえる', () => {
    expect(normalizeForMatch('コーヒー')).toBe('コーヒー')
    expect(normalizeForMatch('ｺｰﾋｰ')).toBe('コーヒー')
  })
})

describe('cleanEventTitle', () => {
  it('行頭の箇条書きの印と時刻を外す（ひとこと・予定を入れた行の形）', () => {
    expect(cleanEventTitle('・09:30 定例会議')).toBe('定例会議')
    expect(cleanEventTitle('・9：30 朝会')).toBe('朝会')
    expect(cleanEventTitle('・終日 在宅勤務')).toBe('在宅勤務')
    expect(cleanEventTitle('- ジムで5km走った。')).toBe('ジムで5km走った')
  })

  it('時刻や「終日」の後ろに空白がなければ、言葉の一部として残す', () => {
    expect(cleanEventTitle('終日在宅勤務')).toBe('終日在宅勤務')
    expect(cleanEventTitle('12:00に集合')).toBe('12:00に集合')
  })

  it('文末の句読点を外し、改行や空白の続きを 1 つにする', () => {
    expect(cleanEventTitle('Aさんとランチ！！')).toBe('Aさんとランチ')
    expect(cleanEventTitle('美術館に\n  行った')).toBe('美術館に 行った')
  })

  it('言葉そのものは変えない', () => {
    expect(cleanEventTitle('久しぶりに母と電話')).toBe('久しぶりに母と電話')
  })
})

describe('isVerbatimIn', () => {
  const notes = 'Aさんとランチした。そのあとジムで５ｋｍ走った\n夜は「鬼平」を読んだ'

  it('本人の文の連続した一部なら含まれる（全角・空白・記号の違いは同じとみなす）', () => {
    expect(isVerbatimIn(notes, 'Aさんとランチ')).toBe(true)
    expect(isVerbatimIn(notes, 'ジムで5km走った')).toBe(true)
    expect(isVerbatimIn(notes, 'A さんと ランチ')).toBe(true)
    expect(isVerbatimIn(notes, '鬼平を読んだ')).toBe(true)
  })

  it('言い換え・要約・語順の入れ替えは含まれない', () => {
    expect(isVerbatimIn(notes, 'ランチを食べた')).toBe(false)
    expect(isVerbatimIn(notes, 'Aさんと昼食')).toBe(false)
    expect(isVerbatimIn(notes, '5km走った、ジムで')).toBe(false)
    expect(isVerbatimIn(notes, '読書')).toBe(false)
  })

  it('2 文字に満たない題名は照合しない', () => {
    expect(isVerbatimIn(notes, '走')).toBe(false)
    expect(isVerbatimIn(notes, '。')).toBe(false)
    expect(isVerbatimIn(notes, '')).toBe(false)
  })
})

describe('sameEvent', () => {
  it('同じ形、または片方が大部分を含むなら同じできごと', () => {
    expect(sameEvent('Aさんとランチ', 'Aさんとランチ')).toBe(true)
    expect(sameEvent('Aさんとランチ', 'Aさんとランチした')).toBe(true)
    expect(sameEvent('定例会議', '・09:30 定例会議')).toBe(true)
    expect(sameEvent('ジムで５ｋｍ走った', 'ジムで5km走った')).toBe(true)
  })

  it('短い語が長い文の一部にすぎないなら別のできごと', () => {
    expect(sameEvent('会議', '企画会議の資料作り')).toBe(false)
    expect(sameEvent('ジム', 'ジムで5km走った')).toBe(false)
  })

  it('空や 1 文字は同じとみなさない', () => {
    expect(sameEvent('', '会議')).toBe(false)
    expect(sameEvent('。', '。')).toBe(false)
    expect(sameEvent('会', '会議')).toBe(false)
  })
})

describe('positionIn', () => {
  const notes = '朝ジム。昼にAさんとランチ。夜は読書'

  it('本文に出てくる順に並べられる', () => {
    expect(positionIn(notes, '朝ジム')).toBeLessThan(positionIn(notes, 'Aさんとランチ'))
    expect(positionIn(notes, 'Aさんとランチ')).toBeLessThan(positionIn(notes, '夜は読書'))
  })

  it('見つからなければ -1', () => {
    expect(positionIn(notes, '映画')).toBe(-1)
    expect(positionIn(notes, '')).toBe(-1)
  })
})

describe('verbatimSpan（残す題名を、本人が書いた文字に戻す）', () => {
  it('全角・半角や大文字・小文字の違いは、本人の書き方に戻す', () => {
    expect(verbatimSpan('朝ジムで５ｋｍ走った', 'ジムで5km')).toBe('ジムで５ｋｍ')
    expect(verbatimSpan('Zoom会議に出た', 'zoom会議')).toBe('Zoom会議')
  })

  it('間の読点・空白を落とした題名は、本人が書いたとおりに戻す（前後の記号は含めない）', () => {
    expect(verbatimSpan('今日は、Aさんと、ランチ。', 'Aさんとランチ')).toBe('Aさんと、ランチ')
    expect(verbatimSpan('・ 定例会議 ', '定例会議')).toBe('定例会議')
  })

  it('同じ言葉が何度も出てくるときは最初の場所', () => {
    expect(verbatimSpan('会議、また会議', '会議')).toBe('会議')
  })

  it('含まれない・短すぎるときは null', () => {
    expect(verbatimSpan('Aさんとランチした', 'Bさんとランチ')).toBeNull()
    expect(verbatimSpan('Aさんとランチした', 'A')).toBeNull()
    expect(verbatimSpan('Aさんとランチした', '、。')).toBeNull()
  })

  it('1 文字が正規化で何文字かに変わっても、元の範囲に戻せる', () => {
    expect(verbatimSpan('㈱ABCに訪問', '株ABCに訪問')).toBe('㈱ABCに訪問')
    expect(verbatimSpan('10㌔走った', '10キロ')).toBe('10㌔')
  })
})
