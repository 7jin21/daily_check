import { describe, expect, it } from 'vitest'
import { sanitizeSearchQuery, SEARCH_QUERY_MAX } from '@/lib/search-query'

describe('sanitizeSearchQuery', () => {
  it('or() の構文になるカンマ・括弧を取り除く', () => {
    expect(sanitizeSearchQuery('a,b(c)')).toBe('a b c')
  })

  it('ilike のワイルドカードと \\ をエスケープする', () => {
    expect(sanitizeSearchQuery('50%_off\\')).toBe('50\\%\\_off\\\\')
  })

  it('前後の空白を除き、日本語はそのまま', () => {
    expect(sanitizeSearchQuery('  Aさんとランチ  ')).toBe('Aさんとランチ')
  })

  it('長さは 50 文字まで', () => {
    expect(sanitizeSearchQuery('あ'.repeat(80))).toHaveLength(SEARCH_QUERY_MAX)
  })

  it('切った位置で「\\」だけが末尾に残らない（後ろの % を打ち消さない）', () => {
    const out = sanitizeSearchQuery('a'.repeat(SEARCH_QUERY_MAX - 1) + '%')
    expect(out.endsWith('\\%')).toBe(true)
    expect(out.replace(/\\[%_\\]/g, '')).not.toContain('\\')
  })
})
