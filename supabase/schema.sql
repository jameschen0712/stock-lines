-- 三線看盤 資料庫結構（在 Supabase SQL Editor 整份執行一次）
-- 原始資料只存「未還原」價格與每日參考價；還原、三條線、訊號都在網頁上計算。

create table if not exists public.stocks (
  code   text primary key,          -- 2330, 6488, 00631L ...
  name   text not null,
  market text not null check (market in ('TWSE','TPEx'))
);

create table if not exists public.prices (
  code text    not null references public.stocks(code) on delete cascade,
  d    date    not null,
  o    numeric not null,
  h    numeric not null,
  l    numeric not null,
  c    numeric not null,
  v    bigint  not null,            -- 成交股數
  ref  numeric,                     -- 當日參考價（用來算除權息、分割的還原）
  primary key (code, d)
);
create index if not exists prices_d_idx on public.prices (d);

create table if not exists public.index_daily (
  d date primary key,
  c numeric not null                -- 加權指數收盤
);

-- 權限：登入的人只能讀；寫入只有更新程式（service_role，會略過 RLS）
alter table public.stocks      enable row level security;
alter table public.prices      enable row level security;
alter table public.index_daily enable row level security;

drop policy if exists "read stocks" on public.stocks;
drop policy if exists "read prices" on public.prices;
drop policy if exists "read index"  on public.index_daily;
create policy "read stocks" on public.stocks      for select to authenticated using (true);
create policy "read prices" on public.prices      for select to authenticated using (true);
create policy "read index"  on public.index_daily for select to authenticated using (true);

-- 匿名（未登入）完全不能讀
revoke all on public.stocks, public.prices, public.index_daily from anon;
grant select on public.stocks, public.prices, public.index_daily to authenticated;

-- ===== 今日操作（2026-12-11 加入）=====
-- 每天收盤後算好的「明天操作計畫」（買進名單、盤中預備名單、大盤狀態），一天一筆 JSON
create table if not exists public.daily_plan (
  d    date primary key,
  data jsonb not null
);
alter table public.daily_plan enable row level security;
drop policy if exists "read plan" on public.daily_plan;
create policy "read plan" on public.daily_plan for select to authenticated using (true);
revoke all on public.daily_plan from anon;
grant select on public.daily_plan to authenticated;

-- 每個人自己的持股紀錄：只有本人看得到、改得到
create table if not exists public.positions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code       text not null,
  name       text,
  rule       text not null default 'X',      -- A 強勢股急殺、B 超跌跳空、P 恐慌反轉日、X 自己買的
  buy_date   date not null,
  buy_price  numeric not null,
  shares     integer not null,               -- 股數（1 張 = 1000 股）
  tp         numeric,                        -- 停利幅度，例如 0.05
  max_days   integer default 20,
  sell_date  date,
  sell_price numeric,
  note       text,
  created_at timestamptz default now()
);
alter table public.positions enable row level security;
drop policy if exists "own positions" on public.positions;
create policy "own positions" on public.positions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.positions from anon;
grant select, insert, update, delete on public.positions to authenticated;

-- 每個人的設定（總資金）
create table if not exists public.settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  capital numeric not null default 1000000
);
alter table public.settings enable row level security;
drop policy if exists "own settings" on public.settings;
create policy "own settings" on public.settings for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.settings from anon;
grant select, insert, update on public.settings to authenticated;

-- 更新程式（service_role）要能寫入所有資料表。新版 Supabase 預設不自動開放新資料表，所以明確給權限
grant usage on schema public to service_role, authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role, authenticated;

-- ===== 把脈與提醒（2026-12-11 加入）=====
alter table public.positions add column if not exists stop_price   numeric;  -- 自訂停損價
alter table public.positions add column if not exists target_price numeric;  -- 自訂目標價
alter table public.positions add column if not exists alert_price  numeric;  -- 自訂提醒價（碰到就通知）
alter table public.settings  add column if not exists tg_chat_id   text;     -- Telegram 綁定後由提醒程式寫入
alter table public.settings  add column if not exists tg_link_code text;     -- 綁定用的一次性代碼
alter table public.settings  add column if not exists notify       boolean not null default true;
-- 已送出的提醒（同一件事一天只通知一次），只有提醒程式（service_role）能讀寫
create table if not exists public.alerts_sent (
  user_id uuid not null references auth.users(id) on delete cascade,
  key     text not null,
  d       date not null,
  msg     text,
  created_at timestamptz default now(),
  primary key (user_id, key, d)
);
alter table public.alerts_sent enable row level security;
drop policy if exists "own alerts" on public.alerts_sent;
create policy "own alerts" on public.alerts_sent for select to authenticated using (user_id = auth.uid());
revoke all on public.alerts_sent from anon;
grant select on public.alerts_sent to authenticated;
grant all on public.alerts_sent to service_role;
grant all on all tables in schema public to service_role;

-- ===== 模擬帳號（紙上交易，2026-12-11 加入）=====
-- 每個交易日 13:00 由提醒程式（Worker）照導師建議＋今日操作自動下單，持股寫在模擬帳號自己的 positions。
create table if not exists public.paper_accounts (
  sim_user_id uuid primary key references auth.users(id) on delete cascade,  -- 模擬帳號
  src_user_id uuid references auth.users(id) on delete set null,             -- 從哪個帳號複製持股（報告也傳給他）
  started     date,                 -- 開始日（第一次執行時填）
  cash        numeric,              -- 現金
  start_value numeric,              -- 開始時總資產
  start_ix    numeric,              -- 開始時加權指數
  active      boolean not null default true,
  created_at  timestamptz default now()
);
create table if not exists public.paper_orders (
  id          bigint generated always as identity primary key,
  sim_user_id uuid not null references auth.users(id) on delete cascade,
  code text not null, name text, shares integer not null, limit_price numeric not null,
  kind text, reason text, buy_into jsonb, created date not null, done date
);
create table if not exists public.paper_trades (
  id          bigint generated always as identity primary key,
  sim_user_id uuid not null references auth.users(id) on delete cascade,
  d date not null, hm text, side text not null, code text not null, name text,
  shares integer not null, price numeric not null, fee numeric, tax numeric, kind text, reason text
);
create table if not exists public.paper_equity (
  sim_user_id uuid not null references auth.users(id) on delete cascade,
  d date not null, cash numeric, value numeric, total numeric, ix numeric,
  primary key (sim_user_id, d)
);
alter table public.paper_accounts enable row level security;
alter table public.paper_orders   enable row level security;
alter table public.paper_trades   enable row level security;
alter table public.paper_equity   enable row level security;
drop policy if exists "paper own" on public.paper_accounts;
create policy "paper own" on public.paper_accounts for select to authenticated using (sim_user_id = auth.uid() or src_user_id = auth.uid());
drop policy if exists "paper orders own" on public.paper_orders;
create policy "paper orders own" on public.paper_orders for select to authenticated using (sim_user_id in (select sim_user_id from public.paper_accounts where sim_user_id = auth.uid() or src_user_id = auth.uid()));
drop policy if exists "paper trades own" on public.paper_trades;
create policy "paper trades own" on public.paper_trades for select to authenticated using (sim_user_id in (select sim_user_id from public.paper_accounts where sim_user_id = auth.uid() or src_user_id = auth.uid()));
drop policy if exists "paper equity own" on public.paper_equity;
create policy "paper equity own" on public.paper_equity for select to authenticated using (sim_user_id in (select sim_user_id from public.paper_accounts where sim_user_id = auth.uid() or src_user_id = auth.uid()));
revoke all on public.paper_accounts, public.paper_orders, public.paper_trades, public.paper_equity from anon;
grant select on public.paper_accounts, public.paper_orders, public.paper_trades, public.paper_equity to authenticated;
grant all on public.paper_accounts, public.paper_orders, public.paper_trades, public.paper_equity to service_role;
grant usage, select on all sequences in schema public to service_role;

-- ===== 自選股（2026-12-11 加入）=====
create table if not exists public.watchlist (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code       text not null,
  name       text,
  note       text,
  created_at timestamptz default now(),
  unique (user_id, code)
);
alter table public.watchlist enable row level security;
drop policy if exists "own watchlist" on public.watchlist;
create policy "own watchlist" on public.watchlist for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.watchlist from anon;
grant select, insert, update, delete on public.watchlist to authenticated;
grant all on public.watchlist to service_role;
-- 多組自選股（2026-12-16 加入）：同一檔可以放在不同組；組別順序與名稱存在 settings.watch_groups
-- 結果和 migrate_20261216_watch_groups.sql（線上已執行）＋ migrate_20261216b_watch_groups_checks.sql 相同，這裡改寫成可重複執行的版本
alter table public.watchlist add column if not exists grp text not null default '自選股1';
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.watchlist'::regclass and conname = 'watchlist_grp_len') then
    alter table public.watchlist add constraint watchlist_grp_len check (char_length(grp) between 1 and 20 and grp = btrim(grp));
  end if;
end $$;
do $$ declare c text; begin
  for c in select conname from pg_constraint
           where conrelid = 'public.watchlist'::regclass and contype = 'u' and conname <> 'watchlist_user_grp_code_key' loop
    execute format('alter table public.watchlist drop constraint %I', c);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.watchlist'::regclass and conname = 'watchlist_user_grp_code_key') then
    alter table public.watchlist add constraint watchlist_user_grp_code_key unique (user_id, grp, code);
  end if;
end $$;
alter table public.settings add column if not exists watch_groups jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.settings'::regclass and conname = 'settings_watch_groups_array') then
    alter table public.settings add constraint settings_watch_groups_array check (watch_groups is null or jsonb_typeof(watch_groups) = 'array');
  end if;
end $$;
grant usage, select on all sequences in schema public to authenticated;
-- ===== 模擬投資（使用者自己操作的虛擬帳戶，2026-12-11 加入）=====
-- 和真實持股（positions）完全分開。成交只由伺服器（service_role）寫入，使用者只能讀自己的。
create table if not exists public.vt_accounts (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  email       text,
  season      integer not null default 1,
  start_cash  numeric not null,
  cash        numeric not null,
  start_ix    numeric,
  started_at  timestamptz default now(),
  ended_at    timestamptz,
  active      boolean not null default true,
  unique (user_id, season)
);
create table if not exists public.vt_orders (
  id          bigint generated always as identity primary key,
  account_id  bigint not null references public.vt_accounts(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  code text not null, name text, side text not null, shares integer not null,
  status      text not null default 'pending',   -- pending 預約／filled 成交／cancelled 取消
  price numeric, fee numeric, tax numeric, pnl numeric,
  signal      text,                               -- 下單當時是不是系統買點：swing／short／other／none
  note        text, reason text,
  created_at  timestamptz default now(), filled_at timestamptz, filled_d date
);
create table if not exists public.vt_positions (
  account_id  bigint not null references public.vt_accounts(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  code text not null, name text, shares integer not null, cost numeric not null, first_buy date, signal text,
  primary key (account_id, code)
);
create table if not exists public.vt_equity (
  account_id  bigint not null references public.vt_accounts(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  d date not null, cash numeric, value numeric, total numeric, ix numeric,
  primary key (account_id, d)
);
create table if not exists public.vt_admins (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.vt_accounts  enable row level security;
alter table public.vt_orders    enable row level security;
alter table public.vt_positions enable row level security;
alter table public.vt_equity    enable row level security;
alter table public.vt_admins    enable row level security;
drop policy if exists "vt own or admin" on public.vt_accounts;
create policy "vt own or admin" on public.vt_accounts  for select to authenticated using (user_id = auth.uid() or exists (select 1 from public.vt_admins a where a.user_id = auth.uid()));
drop policy if exists "vt own or admin" on public.vt_orders;
create policy "vt own or admin" on public.vt_orders    for select to authenticated using (user_id = auth.uid() or exists (select 1 from public.vt_admins a where a.user_id = auth.uid()));
drop policy if exists "vt own or admin" on public.vt_positions;
create policy "vt own or admin" on public.vt_positions for select to authenticated using (user_id = auth.uid() or exists (select 1 from public.vt_admins a where a.user_id = auth.uid()));
drop policy if exists "vt own or admin" on public.vt_equity;
create policy "vt own or admin" on public.vt_equity    for select to authenticated using (user_id = auth.uid() or exists (select 1 from public.vt_admins a where a.user_id = auth.uid()));
drop policy if exists "vt admin self" on public.vt_admins;
create policy "vt admin self" on public.vt_admins for select to authenticated using (user_id = auth.uid());
revoke all on public.vt_accounts, public.vt_orders, public.vt_positions, public.vt_equity, public.vt_admins from anon;
grant select on public.vt_accounts, public.vt_orders, public.vt_positions, public.vt_equity, public.vt_admins to authenticated;
grant all on public.vt_accounts, public.vt_orders, public.vt_positions, public.vt_equity, public.vt_admins to service_role;
grant usage, select on all sequences in schema public to service_role;
-- 管理者：lovemanpilot@gmail.com
insert into public.vt_admins (user_id) select id from auth.users where email = 'lovemanpilot@gmail.com' on conflict do nothing;

-- 歷史練習：成績、進行中的進度、老師出題（寫入一律經過 /api/paper，用 service key）
create table if not exists public.vt_challenges (
  id         bigint generated always as identity primary key,
  title      text not null,
  from_d     date not null, n integer not null, cash0 numeric not null,
  blind      boolean default false,
  active     boolean default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz default now()
);
create table if not exists public.vt_replays (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  email        text,
  status       text default 'done',            -- playing 進行中、done 已結算
  challenge_id bigint references public.vt_challenges(id) on delete set null,
  blind        boolean default false,
  from_d date, to_d date, n integer,
  cash0 numeric, total numeric, ret numeric, ix_ret numeric, mdd numeric, sys_ret numeric,
  trades integer, sells integer, wins integer,
  by_sig jsonb, orders jsonb, state jsonb, review jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
alter table public.vt_challenges enable row level security;
alter table public.vt_replays    enable row level security;
revoke all on public.vt_challenges from anon, authenticated;
revoke all on public.vt_replays    from anon, authenticated;
grant select, insert, update, delete on public.vt_replays, public.vt_challenges to service_role;
grant usage, select on all sequences in schema public to service_role;
-- 加權指數加上開高低、成交金額（百萬元）
alter table public.index_daily add column if not exists o numeric, add column if not exists h numeric, add column if not exists l numeric, add column if not exists v numeric;

-- 籌碼：三大法人買賣超（張）、融資融券餘額（張）。只有伺服器讀寫（網頁經由 /api）
create table if not exists public.chips (code text not null, d date not null, fi integer, it integer, dl integer, mb integer, sb integer, primary key (code, d));
create index if not exists chips_d on public.chips (d);
alter table public.chips enable row level security;
grant select, insert, update, delete on public.chips to service_role;
alter table public.vt_replays add column if not exists mode text default 'gm'; -- gm 股脈系統、basic 一般看盤
-- 網頁只能讀「公開版」的每日計畫（拿掉內部狀態 state 和觀察名單 watch），原表只有伺服器能讀
create or replace view public.daily_plan_public as select d, data - 'state' - 'watch' as data from public.daily_plan;
grant select on public.daily_plan_public to authenticated;
revoke select on public.daily_plan from anon, authenticated;

-- ===== 導師模式（股脈祕法，2026-12-13 加入）=====
alter table public.settings  add column if not exists mentor boolean not null default false;  -- 開啟導師模式
alter table public.settings  add column if not exists cash   numeric;                         -- 目前現金（導師照這個算股數）
alter table public.positions add column if not exists m60_thr numeric;                        -- 季線賣點價（每天收盤後更新）
create table if not exists public.mentor_actions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_d date not null, kind text not null, code text not null, name text, shares integer not null,
  pos_id bigint, why text, status text not null default 'pending', applied boolean not null default false, price numeric,
  created_at timestamptz default now()
);
alter table public.mentor_actions enable row level security;
drop policy if exists "own mentor actions" on public.mentor_actions;
create policy "own mentor actions" on public.mentor_actions for select to authenticated using (user_id = auth.uid());
drop policy if exists "own mentor actions update" on public.mentor_actions;
create policy "own mentor actions update" on public.mentor_actions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, update on public.mentor_actions to authenticated;
create table if not exists public.mentor_equity (user_id uuid not null references auth.users(id) on delete cascade, d date not null, equity numeric not null, primary key (user_id, d));
alter table public.mentor_equity enable row level security;
drop policy if exists "own mentor equity" on public.mentor_equity;
create policy "own mentor equity" on public.mentor_equity for select to authenticated using (user_id = auth.uid());
grant select on public.mentor_equity to authenticated;
grant all on public.mentor_actions, public.mentor_equity to service_role;

-- 導師：限價、開盤確認、學員回報的成交價
alter table public.mentor_actions add column if not exists limit_price numeric;
alter table public.mentor_actions add column if not exists fill_price numeric;
alter table public.mentor_actions add column if not exists opened boolean not null default false;

-- 自己在 K 線圖上畫的線（水平線、趨勢線）；價格碰到時 Telegram 通知
create table if not exists public.chart_lines (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  code text not null,
  kind text not null check (kind in ('h', 't')),
  d1 date, p1 numeric not null, d2 date, p2 numeric,
  alert boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists chart_lines_user_code on public.chart_lines (user_id, code);
alter table public.chart_lines enable row level security;
drop policy if exists "own chart lines" on public.chart_lines;
create policy "own chart lines" on public.chart_lines for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
