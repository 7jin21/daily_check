# Inner Mirror 改善提案とロードマップ（2026-12-13）

> **更新（2026-12-13・開発者の判断）**：データ保全・信頼の土台にあたる P1〜P4 は**見送り**とし、次の優先は「できごと（イベント）」機能とする → 設計は [`events-design.md`](./events-design.md)。以下の分析は判断の記録として残す。なお P1（ひとことの消失）は、できごと機能の第 3 段階（ひとことをサーバー保存のできごとへ統合する）で、副次的に解消できる。

> **前提について**：依頼文の「参考リポジトリ」「現在の日記アプリ」欄は空欄のままでした。そこで、現在の日記アプリは本リポジトリ（`7jin21/daily_check` = Inner Mirror）とし、参考リポジトリは「日記ドメインで問題になる論点（書く速さ・データ保全・プライバシー・同期）」に強い次の 3 つを選び、**実際に取得してコードを読んだうえで**引用しています。別のリポジトリを想定していた場合は差し替えて再分析できます。
>
> | 参考リポジトリ | 選定理由 | 主に読んだ箇所 |
> |---|---|---|
> | **usememos/memos**（メモ用の Web サービス） | 「思いついた瞬間に書き留める」体験と、オフラインでも失われない保存の作り | `web/src/lib/offline/*`（README, db.ts, ids.ts, drafts.ts）、`components/MemoEditor/README.md`、`OutboxDiscardDialog.tsx`、`sw/sw.ts` |
> | **standardnotes/app**（暗号化ノート） | 改訂履歴とプライバシーの設計 | `snjs/lib/Services/History/HistoryManager.ts`、`web/.../RevisionHistoryModal/*`、`encryption/src` |
> | **actualbudget/actual**（ローカルファーストの家計簿） | 端末側を正とする同期と、列単位のマージ | `packages/crdt/src/crdt/*`（timestamp.ts, merkle）、`loot-core/src/server/sync/*`（messages-pending.ts, encoder.ts） |

---

## エグゼクティブサマリー

- Inner Mirror は**「書く負荷を下げる工夫」と「AI が本人の言葉を言い換えない設計」がすでに高い水準**にある。次の伸びしろは、新しい機能ではなく**「書いた言葉が絶対に失われない」という信頼の土台**にある。
- 調べた結果、**黙って言葉が失われる経路が少なくとも 4 つ**ある：①日中の「ひとこと」が日付をまたぐと無言で捨てられる、②日記の編集が上書きのみで履歴がない、③複数端末の同時編集で後から保存した方が勝つ（後勝ち）、④電波がないと保存そのものができない（設計書 §3.4 では IndexedDB に溜めて再送する方針だったが、まだ作られていない）。
- 日記は**書いた本人にとって代わりのないデータ**であり、1 回の消失で使うのをやめてしまうリスクがある。これはストリークや AI 分析をどれだけ足しても取り返せない。
- **推奨ルート**：①「ひとこと」を消さない（半日）→ ②改訂履歴と楽観ロック（2〜3 日）→ ③保存待ちの送信箱（Outbox）でオフラインでも保存できるようにする（1〜1.5 週）。②で入れる「版番号」と「保存の ID」を、③で二重保存を防ぐ仕組みとしてそのまま使うので、この順番が最も手戻りが少ない。

---

## Step 1：参考リポジトリから抽出した「優れた Web サービスの要素」

### 1-1. UX / インタラクション

| 要素 | 実装上の根拠 | なぜ優れているか |
|---|---|---|
| **保存は「先に端末へ、あとでサーバーへ」** | memos `lib/offline/README.md`：「新しいメモは、どんな通信よりも先に送信箱（Outbox）へ書き込み、サーバーが確認してから消す」「オフライン専用の経路は別に持たない」 | 保存ボタンを押した瞬間に「保存できた」と分かる（楽観的 UI）。通信が成功したときと失敗したときで UI の流れが分かれないため、例外の経路にバグが溜まりにくい |
| **「未送信」を正直に見せる** | memos `MemoView/components/SyncFailureNotice.tsx`、`AppSidebar/SyncStatus.tsx`、`OutboxDiscardDialog.tsx`（「サーバーにないので、捨てると復元できない」と明示） | 楽観的 UI の弱点である「実は保存されていなかった」をなくす。状態を隠さないことが信頼につながる |
| **下書きは「何を編集しているか」ごとの鍵で残す** | memos `MemoEditor/edit/draftKey.ts`（`edit:<name>` / `new:<scope>`）。既存メモの編集下書きには `update_time` を記録し、その間にサーバー側で更新されていたら「下書きと現在の内容のどちらを使うか」を尋ねる | 書きかけが消えず、別端末の更新も黙って上書きしない |
| **入力した文字だけを再描画する** | memos MemoEditor README：`useEditorSelector` で必要な部分だけを購読し、入力中は `content` を読む部品しか再描画しない | 長い文章を書いても入力がもたつかない |

### 1-2. 機能設計とドメイン特化（「作らない」判断を含む）

- **memos**：記録の中心は「1 つの入力欄＋時系列」。保存形式は**標準の Markdown**で、「編集していないブロックは 1 バイトも変えずに保存する」（README）。データを独自形式に閉じ込めないという判断。
- **Standard Notes**：機能の幅よりも「暗号化・履歴・どこでも読める」に投資している。改訂履歴は、**25 文字未満の小さな変更を間引いて**意味のある版だけを残す（`LargeEntryDeltaThreshold = 25`、記録数が 20 を超えたら整理）。履歴を「全部残す」のではなく「戻りたくなる版を残す」設計。
- **Actual**：同期の単位は「行×列」（`messages_pending` の主キーが `(dataset,row,column)`）。**文書全体ではなく項目ごとにマージする**ので、別々の端末で別々の項目を直しても衝突しない。

### 1-3. アーキテクチャ / 品質

| 要素 | 根拠 | 学び |
|---|---|---|
| **ID を端末で作り、作成の再試行を安全にする（冪等性）** | memos `lib/offline/ids.ts`：「同じ ID で再送すると、サーバーは 2 件目を作らず AlreadyExists を返す」 | 再送しても二重に登録されない |
| **「応答がない」と「断られた」を区別する** | memos README のルール：「`navigator.onLine` は『オフライン』と言ったときだけ信じる」「断られた場合だけ、ログアウトや未送信分の保留をしてよい」 | 電波が弱いだけでログアウトさせたり、データを捨てたりしない。※Inner Mirror の `lib/network-error.ts` / `currentUserId()` は同じ考え方をすでに一部実装しており、良い設計 |
| **IndexedDB への書き込みが確定してから完了扱い** | memos `db.ts`：「書き込みが確定したときだけ resolve するヘルパー」。別タブとのバージョン競合（`onversionchange` / `onblocked`）にも対応 | 「保存した」と表示したのに実際は残っていない、という状態を作らない |
| **時刻の一貫性** | Actual `crdt/timestamp.ts`（ハイブリッド論理時計：Clock / Timestamp / clientId）＋ merkle 木で差分を検出 | 端末の時計がずれていても、変更の順序を決められる |
| **E2E 暗号化** | Actual `sync/encoder.ts` に encrypt 処理、Standard Notes `packages/encryption` | サーバー運営者にも中身が読めない形でデータを預かる |

### 1-4. リテンション（継続利用）の工夫

- 3 つとも、**派手な仕掛けよりも「信頼できるから毎日そこに書く」**ことが継続の土台になっている。memos は「すぐ書ける・消えない」、Standard Notes は「いつでも前の版に戻れる・他人に読まれない」。
- 日記では特にこれが効く。**記録が 1 回失われると、それまで積み上げた連続記録（ストリーク）の価値まで信じられなくなる**からだ。

---

## Step 2：Inner Mirror の現状診断

### 2-1. 強み（すでにトップクラスの部分）

1. **書く心理的ハードルの低さ**：2 画面のチェックイン、「気分だけで記録する」（`saveMoodOnly`）、音声入力（PWA で動かない Web Speech API を避けて Whisper を選んだ判断も適切）、書き忘れた日を 7 日前まであとから書ける。
2. **AI の役割を「清書係」に絞っている**：言い換えや水増しをしない。「AI が足した言葉」に下線を引き、本人の言葉が何割かを示す（`OwnWords`）。評価スクリプト（`scripts/eval-draft`）もある。AI 日記の最大の弱点である「自分の日記に思えない」を、設計で正面から解決している。
3. **書きかけの保護**：`stores/checkin.ts` が書きかけを localStorage に残す。`checkin-rollover.ts` は日付をまたいでも言葉のある書きかけを消さない。`resetVersion` / `currentSaveSnapshot()` で古い非同期の応答が新しい入力を上書きしない。
4. **同じ日の記録は消さずに追記する**（`saveFullEntry` → `mergeEntryText`）。
5. **障害に強い作り**：AI が使えなくても書ける（`offline-draft.ts`）。Notion 同期は期限付きのロック（リース）と途中経過の記録で重複作成を防ぐ（`20261101221850_notion_sync_lease.sql`）。RLS でユーザーごとにデータを分離。CI では lint・型チェック・テスト・ビルドを実行。
6. **継続の仕掛けが日記に合っている**：連続記録が途切れても昨日を書けば戻せる（`restorable`）、1 年前・ひと月前の今日（フラッシュバック）、「言葉つき N 日」という指標。

### 2-2. ボトルネック・不足（コードで確認した事実）

| # | 問題 | 該当コード | 起きること |
|---|---|---|---|
| B1 | **「ひとこと」が日付をまたぐと無言で捨てられる** | `stores/memos.ts`：`todaysMemos()` は `state.date === today` のときしか返さず、`add()` も日付が違えば `[]` から始める | 夜チェックインせずに寝ると、昨日の昼に書いたメモは**通知もなく消える**。`checkin-rollover.ts` の「言葉は消さない」という方針と矛盾している |
| B2 | **編集は上書きのみで、改訂履歴がない** | `EditableContent.tsx`：`update({ edited_draft: draft }).eq('id', entryId)` | 誤って消した・上書きした内容を取り戻せない |
| B3 | **複数端末で後から保存した方が勝つ（後勝ち）／読み込みと書き込みの間に割り込まれる** | 上記の update には版の確認がない。`LaterNote.tsx` は freeform を読んで→足して→書く（2 回の往復）。`saveFullEntry` も読んで→マージして→upsert する | iPhone と PC で同じ日を開いていると、片方の変更が消える。この割り込みの対策はまだ入っていない |
| B4 | **電波がないと保存できない** | `saveMoodOnly` / `saveFullEntry` はどちらも Supabase に直接書き込み、失敗すると「通信を確認して」と表示するだけ。設計書 §3.4 の「IndexedDB に溜めて復帰時に送る」はまだない | 地下鉄・機内・圏外の山で「30 秒で記録」が成り立たない（書きかけは残るが、記録は完了しない） |
| B5 | **ページを開くことができない（アプリの外枠を端末に残していない）** | `public/sw.js` は静的アセットしかキャッシュせず、ページの表示要求（navigate）を扱っていない | オフラインでホーム画面のアイコンから開くと何も出ない。PWA として「アプリ」らしくない |
| B6 | **構造のあるデータを本文の文字列に埋め込んでいる** | `lib/freeform.ts`：ふりかえりの問いと答え、あとから添えた一言を `【ふりかえり】` などの印で freeform に入れ、表示するときに正規表現で分けている（「DB の列は増やさない方針」） | 分析・検索・同期・エクスポートのたびに解析が必要。印の書式を変えると過去のデータが壊れやすい |
| B7 | **AI ルートに回数制限がない** | `app/api/*` に rate limit の実装なし（README の「今後の実装予定」にも記載） | 自分以外にも公開すると、GROQ のコスト増や 429 エラーで他の利用者まで巻き込まれる |
| B8 | **機能が多い** | README 88KB。ホームには水鏡・週の波紋・連続記録・気分の線・フラッシュバック・最近の記録・フォーカス・ひとこと | 新しく使い始めた人にとっては「何をすればいいか」が分かりにくい。何が継続に効いているかを測る仕組みもない |

---

## Step 3：日記アプリに特化した改善提案（ギャップ分析）

評価軸：**インパクト**（日記ドメインの 4 価値＝書く心理的ハードルの低さ・振り返りの楽しさ・データの安全性・継続のしやすさ への効き具合）×**実装コスト**

```
            実装コスト 低                    実装コスト 高
インパクト ┌──────────────────────────┬──────────────────────────┐
  高       │ ★P1 ひとことを消さない        │ ★P3 送信箱でオフライン保存   │
           │ ★P2 改訂履歴＋楽観ロック      │                            │
           ├──────────────────────────┼──────────────────────────┤
  中       │ P5 AI の回数制限と            │ P4 オフラインでも開いて読める │
           │    プライバシー境界の明示      │ P6 データ構造の正規化         │
           │ P7 計測して機能を絞る          │                            │
           └──────────────────────────┴──────────────────────────┘
```

### P1. 「ひとこと」を消さない（日付をまたいで持ち越し、救済する）
- **概要**：`stores/memos.ts` で日付ごとに保存する（`byDate: Record<string, Memo[]>`）。日付をまたいでも消さず、ホームに「昨日のひとこと 3 件 → 昨日の日記に入れる」を出す（既存の書き忘れ救済 `/checkin?date=` へ渡す）。7 日を過ぎたら、消す前に確認する。
- **応用元**：memos の「下書きは消さず、目的ごとの鍵で保存する」（`draftKey.ts`）。Inner Mirror 自身の `checkin-rollover.ts`（「言葉のある書きかけは消さない」）の方針をメモにも揃える。
- **効果**：データの安全性（黙って失われる経路を 1 つ塞ぐ）＋継続のしやすさ（「昨日のメモがあるから昨日を書こう」と書き忘れ救済への導線が強くなる）。
- **優先度**：インパクト高 × コスト低 → **最優先のすぐできる改善（半日）**。

### P2. 改訂履歴＋楽観ロック（「どの版にも戻れる」「別端末の変更を消さない」）
- **概要**：`entry_revisions` テーブルを追加し、DB トリガーで更新前の版を自動保存する。`diary_entries.version` を加えて、編集の保存は「読み込んだ版と一致したときだけ」成功させる。日記の詳細画面に「履歴」を置き、どの版にも戻せるようにする（戻すこと自体も 1 つの版として残るので、戻した操作も取り消せる）。
- **応用元**：Standard Notes `HistoryManager`（小さな変更を間引いて意味のある版を残す・履歴のモーダル）。memos の「下書きに `update_time` を記録し、その間に更新されていたら確認する」。
- **効果**：データの安全性（B2・B3 を解消）。安心して書き直せるので、清書を手直しすることへのためらいも減る。
- **優先度**：インパクト高 × コスト低〜中 → **最優先（2〜3 日）**。P3 の土台にもなる。

### P3. 送信箱（Outbox）で、電波がなくても「記録完了」にする
- **概要**：保存はすべて、まず IndexedDB の送信箱に書き込む → 画面はその場で「保存済み（未送信）」にする → 通信できたら送る。AI 清書は通信が必要なので、オフラインのときは「原文のまま」モード（既存の `composeRaw`）で保存し、あとで清書できるようにする。
- **応用元**：memos `lib/offline`（作成より先に送信箱へ書く・端末で作った ID で冪等に送る・応答がないことと断られたことを区別する・未送信だと表示する）。Actual の「端末を正とする」考え方。
- **効果**：書く心理的ハードルの低さ（どこでも 30 秒で記録が終わる）＋データの安全性。設計書 §3.4 の約束を果たすことにもなる。
- **優先度**：インパクト高 × コスト中〜高（1〜1.5 週）。**P2 の `version` と保存 ID を前提にする**。

### P4. オフラインでも開いて読める（アプリの外枠と、最後に見た内容を端末に残す）
- **概要**：`sw.js` にページ表示用の処理（ネットワークを優先し、失敗したら端末に残した版を出す）を追加し、`/offline` の外枠を事前に端末へ保存する。最近 30 日の記録は IndexedDB に読み取り用の写しとして残す（memos の reading copy に相当）。サインアウトしたときは写しも消す（既存の `clearUserLocalData` を拡張）。
- **応用元**：memos `sw/sw.ts`（`request.mode === "navigate"` の扱い・事前保存のマニフェスト）、`reading-copy.ts`、「API の応答はキャッシュしない」というルール。
- **効果**：振り返りの楽しさ（いつでも読める）、PWA らしさ。
- **優先度**：インパクト中 × コスト中。P3 のあとに。

### P5. AI の回数制限と「プライバシー境界」の明示
- **概要**：(a) `/api/generate-draft` などに、ユーザーごとの回数制限を入れる（Supabase に `ai_usage(user_id, day, count)` を持ち、RPC で上限を確認しながら加算する。追加のインフラはいらない）。(b) 設定画面に「AI に送る内容（清書・分析・質問）」と「送らない内容」を一覧で示し、分析に過去の本文を渡すかどうかを切り替えられるようにする。
- **応用元**：Standard Notes / Actual の E2E 暗号化。**ただし正直に言うと、完全な E2E 暗号化は「サーバー側の AI 清書・分析」と両立しない**。そこで暗号化そのものではなく「何がどこへ送られるかを本人が把握し、選べる」という同じ価値を、現実的な範囲で提供する。
- **効果**：データの安全性（信頼）。他の人に公開するための前提条件（README の「今後の実装予定」にもある）。
- **優先度**：インパクト中 × コスト低。自分以外に公開する前に必須。

### P6. データ構造の正規化（freeform に埋め込んだ印をやめる）
- **概要**：ふりかえりの問答と「あとから添えた一言」を `entry_reflections` / `entry_later_notes` に分ける（どちらも追記するだけなので、並行して書き込んでも安全）。移行のあいだは `parseFreeform` を読み取り専用の互換層として残す。
- **応用元**：Actual の「行×列」単位の同期（項目ごとに独立して更新できる）。memos の「保存形式は標準の形にする」。
- **効果**：`LaterNote` の読み込みと書き込みの間に割り込まれる問題（B3）が根本からなくなる。価値観の分析や検索・エクスポートを単純にできる。
- **優先度**：インパクト中 × コスト中。P2 と P3 が落ち着いてから。

### P7. 計測して機能を絞る（「作らない」判断を数字で下す）
- **概要**：本文を含まないイベントだけを記録する（`checkin_started` / `step_completed` / `saved{mode, hasWords}` / `home_section_tapped{name}`）。北極星指標は「**週あたりの言葉つき記録日数**」（既存の「言葉つき N 日」と同じ考え方）。4 週間触られないホームのセクションは折りたたむか、削除を検討する。
- **応用元**：memos の「1 つの入力欄＋時系列」という絞り込み。
- **効果**：継続のしやすさ（新しく使い始めた人の迷いが減る）。今後の改善の判断を感覚ではなく根拠で行える。
- **優先度**：インパクト中 × コスト低。

---

## Step 4：最初に着手すべきアクションプラン

### アクション A：P1「ひとこと」を消さない（半日）

**変更するファイル**
- `stores/memos.ts`：データ構造を `{ date, items }` から `{ byDate: Record<string, Memo[]> }` に変える。persist の `version: 1` と `migrate` で、旧データ（`date` と `items`）を `byDate[date]` へ移す。
- `stores/memos.ts` の `todaysMemos(state, today)` は互換のために残し、`memosFor(state, date)` と `pendingPastMemos(state, today)`（今日より前で、まだ残っているメモ）を追加する。
- `components/home/QuickMemo.tsx`（またはホームのセクション）：`pendingPastMemos` があれば「◯月◯日のひとこと N 件 → その日の日記に入れる」を表示し、`/checkin?date=YYYY-MM-DD` へ移動する。
- チェックインの「今日あったこと」にメモを入れる処理と `EditableContent.tsx`：`todaysMemos(memoState, entryDate)` を `memosFor(memoState, entryDate)` に置き換える（過去の日付でも、その日のメモを選べるようにする）。
- 片付けの方針：`removeUsedIn(date, text)` は日付を指定する形にする。7 日より前のメモは「捨てる / 今日の日記に入れる」を選んでもらってから消す（黙って消さない）。
- `lib/constants.ts` の `clearUserLocalData`：サインアウトのときは今どおり消す（共有端末への対策）。

**テスト**（`tests/memos.test.ts` を新規作成）：旧形式からの移行、日付をまたいでもメモが残ること、`pendingPastMemos` の範囲（1〜7 日前）、日付を指定した `removeUsedIn`。

### アクション B：P2 改訂履歴＋楽観ロック（2〜3 日）

**1. マイグレーション `supabase/migrations/004_entry_revisions.sql`**

```sql
alter table public.diary_entries add column if not exists version int not null default 1;

create table public.entry_revisions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.diary_entries(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  version int not null,                -- 保存したときの、更新前の版番号
  edited_draft text, ai_draft text, freeform text,
  mood int2, energy int2,
  created_at timestamptz not null default now()
);
create index entry_revisions_entry_idx on public.entry_revisions(entry_id, created_at desc);
alter table public.entry_revisions enable row level security;
create policy "revisions: read own" on public.entry_revisions for select
  to authenticated using (user_id = (select auth.uid()));
-- insert はトリガー（security definer）からだけ行う。クライアントには insert / update を許可しない

create function public.snapshot_entry_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (old.edited_draft, old.ai_draft, old.freeform, old.mood, old.energy)
     is distinct from (new.edited_draft, new.ai_draft, new.freeform, new.mood, new.energy) then
    new.version := old.version + 1;
    -- 間引き（Standard Notes 方式）：同じ記録への 10 分以内の連続保存は、1 つの版にまとめる
    if not exists (select 1 from public.entry_revisions r
                   where r.entry_id = old.id and r.created_at > now() - interval '10 minutes') then
      insert into public.entry_revisions(entry_id, user_id, version, edited_draft, ai_draft, freeform, mood, energy)
      values (old.id, old.user_id, old.version, old.edited_draft, old.ai_draft, old.freeform, old.mood, old.energy);
      -- 1 件の記録につき最新 50 版まで残す
      delete from public.entry_revisions where entry_id = old.id and id not in (
        select id from public.entry_revisions where entry_id = old.id order by created_at desc limit 50);
    end if;
  end if;
  return new;
end $$;

create trigger diary_entries_snapshot before update on public.diary_entries
  for each row execute function public.snapshot_entry_revision();
```

設計の要点：
- **版の記録はアプリではなく DB で行う**：`EditableContent`・`LaterNote`・`saveFullEntry`（同じ日の追記）・`refreshEntryMeta` など、更新する経路が複数あるため、トリガーにすれば記録漏れが起きない。
- 要約・タグの作り直し（`refreshEntryMeta`）は本文を変えないので、版を作らない（比較する列から外している）。
- `version` もトリガーで上げるので、クライアントが版番号を偽ることはできない。

**2. 楽観ロック：`lib/entry-edit.ts`（新規）**

```ts
export class EditConflictError extends Error {}
export async function updateEntryText(entryId: string, baseVersion: number, patch: { edited_draft?: string }) {
  const { data, error } = await getSupabaseClient()
    .from('diary_entries').update(patch)
    .eq('id', entryId).eq('version', baseVersion)   // 読み込んだ版と一致するときだけ更新する
    .select('version').maybeSingle()
  if (error) throw toError(error)
  if (!data) throw new EditConflictError()          // 0 行 = 別の端末で先に更新されている
  return data.version as number
}
```

- `app/entries/[date]/page.tsx`：`entry.version` を `EditableContent` / `LaterNote` に渡す。
- `EditableContent.tsx` の `handleSave`：`updateEntryText` に置き換える。`EditConflictError` が出たら、memos と同じように「別の端末で更新されています。〔最新を読み込む（書いた内容はコピーしておく）〕〔自分の内容で上書き〕」を表示する。上書きした場合も前の版は履歴に残るので、どちらを選んでも失われない。
- `LaterNote.tsx`：読み込んでから書き込む処理を、版の確認つきの更新に変える（衝突したら 1 回だけ読み直して再試行する）。P6 で別テーブルに移したら不要になる。

**3. 履歴の UI**
- `components/entry/RevisionHistory.tsx`（新規）：詳細画面の下に「履歴（N）」を置き、開くと版の一覧（日時・何文字増えたか減ったか）とプレビューを表示する。「この版に戻す」を押すと、その版の内容で `updateEntryText` を呼ぶ（その操作もまた 1 つの版になる）。
- 戻したあとは、既存の `syncNotion` を呼んで Notion 側も揃える。

**4. テスト**：`tests/entry-edit.test.ts` で、衝突の判定・再試行（LaterNote）・UI の分岐を Supabase クライアントのモックで確認する。トリガーは Supabase CLI のローカル環境で手動確認する（README の「手動テスト」の節に手順を追加する）。

**手順（順番どおりに）**
1. マイグレーションを書き、ローカルの Supabase で適用 → SQL で update して版ができることと、10 分のまとめが効くことを確認する。
2. `lib/entry-edit.ts` とテストを書く。
3. 詳細画面から `version` を受け渡し、`EditableContent` と `LaterNote` を置き換える。
4. 履歴の UI を作る。
5. README の「データベース構造」と「セキュリティ設計」を更新する → PR を作る。

### （次の段階）P3 送信箱の設計方針の要点
- `lib/outbox.ts`：IndexedDB の `outbox` ストア。レコードは `{ saveId: crypto.randomUUID(), kind: 'mood' | 'full' | 'edit', entryDate, payload, baseVersion?, attempts, state }`。
- **冪等性**：`diary_entries` に `applied_save_ids uuid[]` を追加し、保存するときに同じ upsert の中で saveId を加える。再送するときは、すでに含まれていれば送らない（memos の「端末で作った ID で冪等にする」を、このアプリの DB 向けに置き換えたもの）。
- **送るタイミング**：起動したとき・`online` イベント・`visibilitychange`・保存の直後。※iOS Safari は Background Sync API に対応していないので、アプリを開いたときに送る方式を基本にする。
- **通信状態の判定**：Supabase の応答だけで判断する（`isNetworkFailure` を再利用する）。401（未ログイン）以外では、未送信の記録を捨てない。

---

## 推奨ルート（意思決定用）

> ※2026-12-13 の判断により、このルートは見送り。現在の優先は [`events-design.md`](./events-design.md)。

**P1（半日）→ P2（2〜3 日）→ P3（1〜1.5 週）→ P5（公開前に）→ P4 → P6 → P7**

理由：
1. **元に戻せない失敗から順に塞ぐ**：P1 と P2 は「黙って言葉が失われる」経路を、少ない手間で塞げる。新しい機能よりも先に信頼を固める。
2. **依存関係の順**：P2 で入れる `version`（楽観ロック）が、P3 で送信箱から再送するときの衝突判定と冪等性の前提になる。逆の順にすると、P3 を作り直すことになる。
3. **費用対効果**：P1 と P2 を合わせても 3 日程度で、「消えない日記」という主張がはっきり言えるようになる。そのうえで P3 を作れば、「いつでもどこでも 30 秒」という中心の約束が本当に成り立つ。

> 補足：この文書の Step 1 の記述は、2026-12-13 時点で各リポジトリの既定ブランチを浅く取得し、該当ファイルを読んで確認したものです。製品の思想について断定している箇所は、コードとリポジトリ内のドキュメントから読み取れる範囲にとどめています。
