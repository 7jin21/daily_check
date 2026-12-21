// できごとの題名の整え方と、「本人の言葉か」の照合（純粋関数）。
// AI の候補の検証（/api/event-candidates）・候補の突き合わせ（lib/event-candidates.ts）・重複の判定で共通に使う。
//
// このアプリの原則は「AI は本人の言葉を言い換えない」。できごとの題名も、本人の入力の連続した一部でなければ採用しない。
// 比べるときは NFKC（全角の英数字を半角に、など）で正規化し、空白と記号を除く（「5km」と「５ｋｍ」、句読点の有無を同じとみなす）。

/** 題名の長さの上限（DB の check 制約と同じ） */
export const EVENT_TITLE_MAX = 140

/** 候補として出す題名の長さの上限（文をまるごと候補にしない。手で登録するときは EVENT_TITLE_MAX まで） */
export const SUGGESTED_TITLE_MAX = 50

/** 比べるときに無視する文字（NFKC のあとの空白・句読点・括弧・記号）。長音「ー」は語の一部なので残す */
const MATCH_IGNORE = /[\s、。,.!?・「」『』()[\]【】<>…‥—―\-:~〜"'`]/g

/** 比較用の形: NFKC → 小文字 → 空白・記号を除く */
export function normalizeForMatch(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(MATCH_IGNORE, '')
}

/** 行頭の箇条書きの印 */
const LEADING_MARKS = /^[\s・･\-－*＊•●○◦▪■□◇◆→>＞]+/
/**
 * 行頭の時刻（「09:30 」「9：30 」）と「終日 」。ひとこと・予定を入れた行（「・09:30 会議」）の形。
 * 後ろに空白があるときだけ外す（「終日在宅勤務」「12:00に集合」の言葉を削らない）
 */
const LEADING_TIME = /^(?:(?:[01]?\d|2[0-3])[:：][0-5]\d|終日)\s+/
/** 文末の句読点・空白 */
const TRAILING_MARKS = /[\s、。,.!！?？]+$/

/** 題名を整える: 空白の続き（改行を含む）を 1 つにし、行頭の箇条書きの印と時刻、文末の句読点を外す（言葉そのものは変えない） */
export function cleanEventTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(LEADING_MARKS, '').replace(LEADING_TIME, '').replace(TRAILING_MARKS, '').trim()
}

/**
 * title が本人の入力 source の中に、そのまま（連続した一部として）含まれるか。
 * 正規化して 2 文字未満の題名は、意味のある照合ができないので含まれない扱いにする
 */
export function isVerbatimIn(source: string, title: string): boolean {
  const t = normalizeForMatch(title)
  return t.length >= 2 && normalizeForMatch(source).includes(t)
}

/**
 * title と同じ言葉（正規化して比べる）を本人の入力 source の中から探し、その部分を source の文字のまま返す。
 * AI が全角を半角にしたり、間の読点を落としたりしても、残す題名は本人が書いた文字にする（見つからなければ null）。
 * source を 1 文字ずつ正規化し、正規化したあとの各文字が source のどこから来たかを覚えておいて、元の範囲に戻す
 */
export function verbatimSpan(source: string, title: string): string | null {
  let target = ''
  for (const ch of title) target += normalizeForMatch(ch)
  if (target.length < 2) return null
  let norm = ''
  const from: number[] = []
  const to: number[] = []
  let i = 0
  for (const ch of source) {
    const n = normalizeForMatch(ch)
    for (let k = 0; k < n.length; k++) {
      from.push(i)
      to.push(i + ch.length)
    }
    norm += n
    i += ch.length
  }
  const at = norm.indexOf(target)
  if (at < 0) return null
  return source.slice(from[at], to[at + target.length - 1])
}

/** 片方がもう片方を含むとき、同じできごととみなす長さの比（「会議」と「企画会議の資料作り」は別のできごと） */
const SAME_EVENT_MIN_RATIO = 0.4

/**
 * 2 つの題名が同じできごとを指すか。
 * 同じ形か、片方がもう片方を含み、短いほうが長いほうの 4 割以上あるとき（「Aさんとランチ」と「Aさんとランチした」）
 */
export function sameEvent(a: string, b: string): boolean {
  const x = normalizeForMatch(a)
  const y = normalizeForMatch(b)
  if (!x || !y) return false
  if (x === y) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short.length >= 2 && long.includes(short) && short.length / long.length >= SAME_EVENT_MIN_RATIO
}

/** 本文の中で、題名が最初に出てくる位置（正規化した形で数える。見つからなければ -1）。候補を本文に出てくる順に並べるために使う */
export function positionIn(source: string, title: string): number {
  const t = normalizeForMatch(title)
  return t ? normalizeForMatch(source).indexOf(t) : -1
}
