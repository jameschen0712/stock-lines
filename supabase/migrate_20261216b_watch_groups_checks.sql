-- 多組自選股的補充（2026-12-16，可選；重複執行也不會壞）
-- 網頁本身已經會擋這些情況，這裡是資料庫層再擋一次：組名 1～20 字、前後不能是空白；watch_groups 只能是陣列。
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.watchlist'::regclass and conname = 'watchlist_grp_len') then
    alter table public.watchlist add constraint watchlist_grp_len check (char_length(grp) between 1 and 20 and grp = btrim(grp));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.settings'::regclass and conname = 'settings_watch_groups_array') then
    alter table public.settings add constraint settings_watch_groups_array check (watch_groups is null or jsonb_typeof(watch_groups) = 'array');
  end if;
end $$;
-- 讓 Supabase API 馬上認得新欄位（平常會自動，保險起見）
notify pgrst, 'reload schema';
