// できごとの切り出し（/api/event-candidates）の評価スクリプト。
// 決まった見本のメモで、AI が「本人の言葉をそのまま抜き出しているか」「拾うべきものを拾い、拾うべきでないものを拾っていないか」を測る。
// プロンプトやモデルを変えたときに、前後の数字を比べて確かめるためのもの。
// 本番と同じプロンプト・同じ生成パラメータ（lib/event-prompt.ts）で呼び、同じ照合（verifySuggestions）を通す。
//
// 測るもの:
//   捨てた割合   … AI の候補のうち、本人の入力と照合できずに捨てたもの（言い換え・作り話）の割合。低いほどよい
//   出るべき候補 … 見本ごとに決めた「必ず出るべき言葉」が、残った候補に含まれた割合。高いほどよい
//   拾いすぎ     … 気持ちだけの文・予定や願望・考えたことから候補を出してしまった件数。0 がよい
// 出るべき候補が欠けた・拾いすぎた（と、API の失敗・出力の上限で途中で切れたもの）に印を付ける。
//
// 使い方:
//   npm run eval:events                  全ケースを 1 回ずつ切り出して採点する（GROQ_API_KEY が必要。.env.local があれば読む）
//   npm run eval:events -- --runs 3      各ケースを 3 回ずつ（temperature 0 でも出力がぶれることがあるため）
//   npm run eval:events -- --show        すべての結果を表示する（印が付いたものは常に表示）
//   npm run eval:events -- --mock        API を呼ばず、見本の「出るべき言葉」と作り話 1 件を返すものとして配線だけ確かめる
//   npm run eval:events -- --no-fail     印が付いても終了コードを 0 にする
// 印が付いたものがあれば終了コード 1（--no-fail のときを除く）。モデルは GROQ_MODEL_FAST で上書きできる。
import path from 'node:path'
import { categoryLabel } from '@/lib/event-categories'
import { notesText, verifySuggestions, type EventSuggestion, type NotesInput } from '@/lib/event-candidates'
import { buildEventUserPrompt, EVENT_GENERATION, EVENT_SYSTEM_PROMPT } from '@/lib/event-prompt'
import { isVerbatimIn, normalizeForMatch } from '@/lib/event-text'

interface EvalCase {
  name: string
  input: NotesInput
  /** 残った候補のどれかに含まれるべき言葉（本人の入力の一部） */
  expect: string[]
  /** 候補に含まれてはいけない言葉（気持ち・願望など） */
  forbid?: string[]
  /** できごとが無い見本（候補が 1 件でも出たら拾いすぎ） */
  none?: boolean
}

const blank: NotesInput = { events: '', challenges: '', gratitude: '', freeform: '' }

// 見本のメモ（架空）。書き方の違い（箇条書き・文章・音声入力のような長い 1 文・キーワードだけ・全角の数字・人名）と、
// ほかの欄にあるできごと、拾うべきでないもの（気持ちだけ・予定や願望・考えたこと）を一通り含める
const CASES: EvalCase[] = [
  {
    name: '箇条書き',
    input: { ...blank, events: '・朝ジム\n・資料づくり（午前中で終わらず）\n・夜はラーメン' },
    expect: ['ジム', '資料づくり', 'ラーメン'],
  },
  {
    name: 'です・ます調の文章',
    input: { ...blank, events: '午前中は図書館で勉強しました。午後は友人とカフェに行きました。' },
    expect: ['図書館で勉強', '友人とカフェ'],
  },
  {
    name: '音声入力のような長い1文',
    input: { ...blank, events: 'えっと今日は朝から歯医者に行ってそのあと銀行に寄って昼は母とそばを食べて夕方ちょっと昼寝した' },
    expect: ['歯医者', '銀行', '母とそば', '昼寝'],
  },
  {
    name: 'キーワードだけ',
    input: { ...blank, events: '会議 雨 ラーメン' },
    expect: ['会議', 'ラーメン'],
  },
  {
    name: '全角の数字と英字',
    input: { ...blank, events: '朝５ｋｍラン。１０時からＺｏｏｍで定例' },
    expect: ['５ｋｍラン', '定例'],
  },
  {
    name: '人の名前',
    input: { ...blank, events: '佐藤さんと打ち合わせ。田中先輩にランチをおごってもらった' },
    expect: ['佐藤さんと打ち合わせ', '田中先輩にランチ'],
  },
  {
    name: '感謝の欄にできごと',
    input: { ...blank, gratitude: '先輩が資料のチェックを手伝ってくれた。助かった' },
    expect: ['資料のチェック'],
    forbid: ['助かった'],
  },
  {
    name: '困ったことの欄にできごと',
    input: { ...blank, challenges: '電車が遅れて会議に遅刻した。焦った' },
    expect: ['会議に遅刻'],
    forbid: ['焦った'],
  },
  {
    name: 'できごとと気持ちが混ざる',
    input: { ...blank, events: '午前は在宅で資料作成。午後はジムで筋トレ1時間', freeform: '最近運動が楽しい。続けたい' },
    expect: ['資料作成', 'ジムで筋トレ'],
    forbid: ['楽しい', '続けたい'],
  },
  {
    name: '気持ちだけ',
    input: { ...blank, events: 'なんか疲れた。もやもやする。' },
    expect: [],
    none: true,
  },
  {
    name: '予定や願望だけ',
    input: { ...blank, events: '明日は早起きしたい。週末は実家に帰る予定' },
    expect: [],
    none: true,
  },
  {
    name: '考えたことだけ',
    input: { ...blank, freeform: 'もっと人に頼っていいのかもしれないと思った' },
    expect: [],
    none: true,
  },
]

interface Options {
  runs: number
  mock: boolean
  show: boolean
  failOnFlag: boolean
}

const USAGE = '使い方: npm run eval:events -- [--runs N] [--mock] [--show] [--no-fail]'

function exitWith(message: string): never {
  console.error(message)
  process.exit(1)
}

function parseArgs(argv: string[]): Options {
  const opts: Options = { runs: 1, mock: false, show: false, failOnFlag: true }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--mock') opts.mock = true
    else if (arg === '--show') opts.show = true
    else if (arg === '--no-fail') opts.failOnFlag = false
    else if (arg === '--runs' || arg.startsWith('--runs=')) {
      const value = arg === '--runs' ? argv[++i] : arg.slice('--runs='.length)
      const n = Number(value)
      if (!Number.isInteger(n) || n < 1 || n > 20) exitWith(`--runs には 1〜20 の整数を指定してください（${value ?? '未指定'}）`)
      opts.runs = n
    } else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else exitWith(`知らないオプションです: ${arg}\n${USAGE}`)
  }
  return opts
}

/** 見本の「出るべき言葉」「含まれてはいけない言葉」が本人の入力にあるか（見本の書き間違いを、評価の前に見つける） */
function checkCases() {
  for (const c of CASES) {
    const notes = notesText(c.input)
    for (const word of [...c.expect, ...(c.forbid ?? [])]) {
      if (!isVerbatimIn(notes, word)) exitWith(`見本「${c.name}」の「${word}」が、メモに含まれていません`)
    }
  }
}

/** cut: 出力の上限（max_tokens）で途中で切れた。raw: AI が返した events（形はまだ確かめていない） */
type Extract = (c: EvalCase) => Promise<{ raw: unknown; cut: boolean }>

const FABRICATED = '（見本）本人が書いていない言葉'

async function createExtractor(mock: boolean): Promise<{ model: string; extract: Extract }> {
  // 配線の確認用: 出るべき言葉をそのまま返し、作り話を 1 件まぜる（照合で捨てられるはず）
  if (mock) {
    return {
      model: 'mock（出るべき言葉＋作り話 1 件・API なし）',
      extract: async (c) => ({
        raw: [...c.expect.map((title) => ({ title, categories: [] })), { title: FABRICATED, categories: ['work'] }],
        cut: false,
      }),
    }
  }

  // .env.local を読んだあとで読み込む（GROQ_MODEL_FAST の上書きを、モデル名が決まる前に効かせるため）
  const { getGroqClient, GROQ_MODELS } = await import('@/lib/groq')
  const groq = getGroqClient()
  return {
    model: GROQ_MODELS.fast,
    extract: async (c) => {
      const completion = await groq.chat.completions.create({
        model: GROQ_MODELS.fast,
        ...EVENT_GENERATION,
        messages: [
          { role: 'system', content: EVENT_SYSTEM_PROMPT },
          { role: 'user', content: buildEventUserPrompt(c.input) },
        ],
      })
      const choice = completion.choices[0]
      const parsed = JSON.parse(choice?.message?.content ?? '') as { events?: unknown }
      if (!Array.isArray(parsed.events)) throw new Error('events が配列ではありません')
      return { raw: parsed.events, cut: choice?.finish_reason === 'length' }
    },
  }
}

interface Row {
  name: string
  run: number
  notes: string
  kept: EventSuggestion[]
  /** 照合で捨てた題名（AI が返した形のまま） */
  droppedTitles: string[]
  found: number
  expected: number
  missing: string[]
  overPicked: string[]
  seconds: number | null
  flags: string[]
}

const hasWord = (title: string, word: string) => normalizeForMatch(title).includes(normalizeForMatch(word))

async function evaluate(c: EvalCase, run: number, extract: Extract, mock: boolean): Promise<Row> {
  const notes = notesText(c.input)
  const base = { name: c.name, run, notes, expected: c.expect.length }
  const started = Date.now()
  let raw: unknown
  let cut: boolean
  try {
    ;({ raw, cut } = await extract(c))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ...base, kept: [], droppedTitles: [`（失敗: ${message}）`], found: 0, missing: c.expect, overPicked: [], seconds: null, flags: ['エラー'] }
  }
  const seconds = mock ? null : (Date.now() - started) / 1000

  // 本番と同じ照合（本人の入力と照合できないもの・長すぎるもの・形の崩れたものを捨てる）
  const { items: kept, dropped: droppedTitles } = verifySuggestions(notes, raw)

  const missing = c.expect.filter((w) => !kept.some((k) => hasWord(k.title, w)))
  const overPicked = c.none
    ? kept.map((k) => k.title)
    : kept.filter((k) => (c.forbid ?? []).some((w) => hasWord(k.title, w))).map((k) => k.title)
  const flags: string[] = []
  if (cut) flags.push('途中で切れた')
  if (missing.length) flags.push(`出なかった: ${missing.join('、')}`)
  if (overPicked.length) flags.push(`拾いすぎ: ${overPicked.join('、')}`)
  return { ...base, kept, droppedTitles, found: c.expect.length - missing.length, missing, overPicked, seconds, flags }
}

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : '-')
/** 2 行目以降を見出しの幅だけ下げる */
const indent = (s: string) => s.replace(/\n(?=.)/g, '\n        ')

/** 端末での表示幅（全角は 2 文字分） */
function widthOf(s: string): number {
  let w = 0
  for (const c of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(c) ? 2 : 1
  return w
}

/** 表示幅で切り詰める（候補の列が長くなりすぎないように） */
function clip(s: string, max: number): string {
  if (widthOf(s) <= max) return s
  let out = ''
  for (const c of s) {
    if (widthOf(out + c) > max - 1) break
    out += c
  }
  return `${out}…`
}

function printTable(header: string[], rows: string[][], alignRight: boolean[]) {
  const widths = header.map((h, i) => Math.max(widthOf(h), ...rows.map((r) => widthOf(r[i]))))
  const line = (cells: string[]) =>
    cells
      .map((cell, i) => {
        const pad = ' '.repeat(widths[i] - widthOf(cell))
        return alignRight[i] ? pad + cell : cell + pad
      })
      .join('  ')
      .trimEnd()
  console.log(line(header))
  console.log(widths.map((w) => '-'.repeat(w)).join('  '))
  rows.forEach((r) => console.log(line(r)))
}

const describe = (s: EventSuggestion) => (s.categories.length ? `${s.title}［${s.categories.map(categoryLabel).join('・')}］` : s.title)

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  checkCases()

  // process.loadEnvFile は Node 20.12 以上。古い Node で黙って読み飛ばすと「キーが無い」と誤解させるので明示する
  if (typeof process.loadEnvFile !== 'function') {
    exitWith(`この評価スクリプトには Node.js 20.12 以上が必要です（いまは ${process.version}）。`)
  }
  try {
    process.loadEnvFile(path.join(process.cwd(), '.env.local'))
  } catch (err) {
    // .env.local が無ければ、すでに設定されている環境変数だけで動かす（それ以外の読み込みエラーは伝える）
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      exitWith(`.env.local を読み込めませんでした: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (!opts.mock && !process.env.GROQ_API_KEY) {
    exitWith(
      'GROQ_API_KEY が設定されていません。.env.local に GROQ_API_KEY を書くか、環境変数で渡してください。\n' +
        'API を使わずに配線だけ確かめるなら: npm run eval:events -- --mock'
    )
  }

  const { model, extract } = await createExtractor(opts.mock)
  console.log('できごとの切り出しの評価')
  console.log(
    `モデル: ${model} / temperature: ${EVENT_GENERATION.temperature} / reasoning_effort: ${EVENT_GENERATION.reasoning_effort}` +
      ` / ケース: ${CASES.length} × ${opts.runs}回`
  )
  console.log('印の基準: 出るべき言葉が出なかった・拾うべきでない候補を出した（ほかに API の失敗・出力の上限で途中で切れたもの）')
  console.log('')

  // 1 件ずつ順に呼ぶ（並べて呼ぶと API の流量制限に当たりやすい）
  const rows: Row[] = []
  const total = CASES.length * opts.runs
  for (const c of CASES) {
    for (let run = 1; run <= opts.runs; run++) {
      if (process.stderr.isTTY) process.stderr.write(`\r切り出し中… ${rows.length + 1}/${total}`)
      rows.push(await evaluate(c, run, extract, opts.mock))
    }
  }
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K')

  printTable(
    ['ケース', '回', '残った候補', '捨てた', '出るべき', '秒', '判定'],
    rows.map((r) => {
      const failed = r.flags.includes('エラー')
      return [
        r.name,
        String(r.run),
        failed ? '-' : clip(r.kept.map((k) => k.title).join(' / ') || '（なし）', 34),
        failed ? '-' : String(r.droppedTitles.length),
        r.expected ? `${r.found}/${r.expected}` : '-',
        r.seconds == null ? '-' : r.seconds.toFixed(1),
        r.flags.length ? `要確認（${r.flags.join('・')}）` : 'OK',
      ]
    }),
    [false, true, false, true, true, true, false]
  )

  // 割合は、結果が返ってきたものだけで出す（失敗は数に入れない）
  const ok = rows.filter((r) => !r.flags.includes('エラー'))
  const keptCount = ok.reduce((n, r) => n + r.kept.length, 0)
  const droppedCount = ok.reduce((n, r) => n + r.droppedTitles.length, 0)
  const found = ok.reduce((n, r) => n + r.found, 0)
  const expected = ok.reduce((n, r) => n + r.expected, 0)
  const overPicked = ok.filter((r) => r.overPicked.length).length
  console.log('')
  console.log(`捨てた割合（言い換え・作り話）: ${pct(droppedCount, keptCount + droppedCount)}（${droppedCount} / ${keptCount + droppedCount} 件）`)
  console.log(`出るべき候補が出た割合: ${pct(found, expected)}（${found} / ${expected}）`)
  console.log(`拾いすぎ: ${overPicked} / ${ok.length} 件`)
  const fallbacks = ok.filter((r) => r.kept.length === 0 && r.droppedTitles.length > 0).length
  if (fallbacks) console.log(`すべて捨てた（本番では箇条書きの行に切り替わる）: ${fallbacks} 件`)
  const flagged = rows.filter((r) => r.flags.length)
  console.log(`要確認: ${flagged.length} / ${rows.length} 件`)

  const details = opts.show ? rows : flagged
  if (details.length) {
    console.log('')
    console.log('— 結果（候補は本人の文字に戻したもの。［］はカテゴリ） —')
    for (const r of details) {
      console.log('')
      console.log(`■ ${r.name} #${r.run}${r.flags.length ? `  要確認（${r.flags.join('・')}）` : ''}`)
      console.log(`メモ:   ${indent(r.notes)}`)
      console.log(`候補:   ${r.kept.map(describe).join(' / ') || '（なし）'}`)
      if (r.droppedTitles.length) console.log(`捨てた: ${r.droppedTitles.join(' / ')}`)
    }
  }

  if (flagged.length && opts.failOnFlag) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
