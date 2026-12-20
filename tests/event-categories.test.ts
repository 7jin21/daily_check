import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  categoryLabel,
  EVENT_CATEGORIES,
  isEventCategory,
  MAX_EVENT_CATEGORIES,
  normalizeCategories,
} from '@/lib/event-categories'
import { EVENT_TITLE_MAX } from '@/lib/event-text'

const MIGRATION = readFileSync(join(__dirname, '../supabase/migrations/20261220090000_day_events.sql'), 'utf8')

describe('isEventCategory', () => {
  it('決まった 9 種類だけを受け付ける', () => {
    for (const c of EVENT_CATEGORIES) expect(isEventCategory(c.code)).toBe(true)
    expect(EVENT_CATEGORIES).toHaveLength(9)
  })

  it('それ以外の値は受け付けない', () => {
    for (const v of ['none', '', 'WORK', ' work', 'family', undefined, null, 1, ['work']]) {
      expect(isEventCategory(v)).toBe(false)
    }
  })
})

describe('categoryLabel', () => {
  it('表示名を返し、知らない code はそのまま返す', () => {
    expect(categoryLabel('people')).toBe('人')
    expect(categoryLabel('work')).toBe('仕事・学び')
    expect(categoryLabel('unknown')).toBe('unknown')
  })
})

describe('normalizeCategories', () => {
  it('9 種類以外と重複を捨て、定義の並びにそろえる', () => {
    expect(normalizeCategories(['food', 'people', 'x', 'food'])).toEqual(['people', 'food'])
  })

  it('最大 3 つ（定義の並びで先の 3 つ）', () => {
    expect(normalizeCategories(['other', 'health', 'home', 'leisure'])).toEqual(['leisure', 'home', 'health'])
    expect(MAX_EVENT_CATEGORIES).toBe(3)
  })

  it('配列でなければ空', () => {
    expect(normalizeCategories('work')).toEqual([])
    expect(normalizeCategories(undefined)).toEqual([])
    expect(normalizeCategories({ 0: 'work' })).toEqual([])
  })
})

describe('DB の制約と同じ値になっている', () => {
  it('カテゴリの code と並び・最大数', () => {
    const m = /categories <@ array\[([^\]]+)\]::text\[\]/.exec(MIGRATION)
    expect(m).not.toBeNull()
    const codes = (m as RegExpExecArray)[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''))
    expect(codes).toEqual(EVENT_CATEGORIES.map((c) => c.code))
    expect(MIGRATION).toContain(`cardinality(categories) <= ${MAX_EVENT_CATEGORIES}`)
  })

  it('題名の長さ', () => {
    expect(MIGRATION).toContain(`char_length(btrim(title)) between 1 and ${EVENT_TITLE_MAX}`)
  })
})
