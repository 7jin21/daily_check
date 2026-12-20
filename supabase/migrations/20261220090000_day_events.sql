-- できごと（day_events）: その日に起きたこと・したことを 1 件ずつ残す。
-- 日記（diary_entries）とは日付でゆるくつながる（外部キーは持たない）。
-- 日記の行に入れないのは、日記がまだない日に登録するとき「気分のない日記の行」ができて、
-- 連続記録・平均気分（lib/home-model.ts）が狂うため。
--
-- 二重登録を防ぐ鍵 dedupe_key（同じ鍵の 2 回目の登録は無視する）:
--   memo:<ひとことの id> / gcal:<予定の id>@<日付> / text:<日付>:<正規化した題名> / manual:<端末で作った UUID>
-- 一意制約は部分インデックスにしない（PostgREST の upsert の on_conflict が部分インデックスを見つけられないため）。

create table if not exists public.day_events (
  id uuid default uuid_generate_v4() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  event_date date not null,                 -- JST の暦日（diary_entries.entry_date と同じ基準）
  event_time time,                          -- 任意（ひとこと・予定から来たものに入る）
  title text not null check (char_length(btrim(title)) between 1 and 140),
  -- カテゴリは決まった言葉だけ（集計がぶれないように）。lib/event-categories.ts と同じ並び・同じ code
  categories text[] not null default '{}' check (
    categories <@ array['work', 'people', 'exercise', 'food', 'outing', 'leisure', 'home', 'health', 'other']::text[]
    and cardinality(categories) <= 3
  ),
  note text check (note is null or char_length(note) <= 1000),
  starred boolean not null default false,   -- 大切なできごと
  source text not null default 'manual' check (source in ('manual', 'memo', 'calendar', 'ai', 'line')),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  ord smallint not null default 0,          -- 一度に登録した、時刻のないできごとの並び（本文に出てくる順）
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  unique (user_id, dedupe_key)
);

-- 一覧（新しい日から）と、日記の詳細画面（その日の分）で使う
create index if not exists day_events_user_date_idx
  on public.day_events (user_id, event_date desc, event_time);

alter table public.day_events enable row level security;

create policy "day_events: own rows only"
  on public.day_events
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.day_events from anon;
-- ログインした利用者の権限は明示する（新しいテーブルを API に自動で公開しない設定のプロジェクトでも動くように。
-- 読み書きできる行は上のポリシーで自分の分だけに絞られる。notion_sync_state と同じ）
grant select, insert, update, delete on public.day_events to authenticated;

create trigger day_events_updated_at
  before update on public.day_events
  for each row execute function public.handle_updated_at();
