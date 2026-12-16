-- 多組自選股（2026-12-16）：同一檔可以放在不同組
-- 這段已在 2026-12-16 於線上 Supabase 執行過（原樣保存，請勿再執行：最後一個 add constraint 重跑會報「已存在」）。
-- 補充的檢查約束與 API 重新載入在 migrate_20261216b_watch_groups_checks.sql。
alter table public.watchlist add column if not exists grp text not null default '自選股1';
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.watchlist'::regclass and contype = 'u' loop
    execute format('alter table public.watchlist drop constraint %I', c);
  end loop; end $$;
alter table public.watchlist add constraint watchlist_user_grp_code_key unique (user_id, grp, code);
alter table public.settings add column if not exists watch_groups jsonb; -- 組別順序與名稱（含還沒放股票的空組）
