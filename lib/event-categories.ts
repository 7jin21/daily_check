// できごとのカテゴリ。決まった言葉だけを本人が選ぶ（AI が毎回自由に付けるタグと違い、言葉が揃うので集計に使える）。
// code と並びは DB の check 制約（supabase/migrations/20261220090000_day_events.sql）と同じにすること。
// 1 件に最大 3 つ（「A さんとランチ」は 人＋食。1 つに絞らせると、選び方が日によってぶれる）。

export const EVENT_CATEGORIES = [
  { code: 'work', label: '仕事・学び', hint: '会議、作業、勉強' },
  { code: 'people', label: '人', hint: '友人・家族・同僚と会う、話す' },
  { code: 'exercise', label: '運動', hint: 'ジム、散歩、ヨガ' },
  { code: 'food', label: '食', hint: '外食、料理、お茶' },
  { code: 'outing', label: 'おでかけ', hint: '外出、旅行、ライブ' },
  { code: 'leisure', label: '趣味・休息', hint: '読書、映画、ゲーム、昼寝' },
  { code: 'home', label: '家のこと', hint: '家事、手続き、買い物' },
  { code: 'health', label: '体調', hint: '通院、不調、睡眠' },
  { code: 'other', label: 'その他', hint: '' },
] as const

export type EventCategory = (typeof EVENT_CATEGORIES)[number]['code']

/** 1 件のできごとに付けられるカテゴリの数 */
export const MAX_EVENT_CATEGORIES = 3

const CODES: readonly string[] = EVENT_CATEGORIES.map((c) => c.code)

export function isEventCategory(value: unknown): value is EventCategory {
  return typeof value === 'string' && CODES.includes(value)
}

/** カテゴリの表示名（知らない code はそのまま返す） */
export function categoryLabel(code: string): string {
  return EVENT_CATEGORIES.find((c) => c.code === code)?.label ?? code
}

/**
 * カテゴリの並びを整える: 決まった 9 種類以外と重複を捨て、定義の並びにそろえて最大 3 つにする。
 * AI の出力・URL・保存済みの値など、どこから来た値にも使う（DB の check 制約に通る形にする）
 */
export function normalizeCategories(values: unknown): EventCategory[] {
  if (!Array.isArray(values)) return []
  const picked = new Set(values.filter(isEventCategory))
  return EVENT_CATEGORIES.map((c) => c.code)
    .filter((code) => picked.has(code))
    .slice(0, MAX_EVENT_CATEGORIES)
}
