# 設定教學

照順序做，全部大約 30 分鐘（加上回補歷史資料約 2 小時，自動跑，不用顧）。

## 1. 建立 GitHub repo
1. GitHub 右上角 **+ → New repository**
2. Repository name：`stock-lines`（或你喜歡的名字），選 **Private**，其他都不要勾
3. 建好後告訴 Claude，Claude 會把程式推上去

## 2. 建立 Supabase 專案（資料庫）
1. https://supabase.com → **New project**
   - Name：`stock-lines`
   - Database Password：按 Generate，存在安全的地方
   - Region：**Northeast Asia (Tokyo)**
   - 方案：**Free**
2. 左邊 **SQL Editor → New query**，把 `supabase/schema.sql` 整份貼上，按 **Run**，看到 Success 就好（之後 schema 有更新時，整份再跑一次也沒關係）
3. 左邊 **Authentication → Sign In / Providers**
   - **Allow new users to sign up**：**關掉**（只有你建立的帳號能登入）
   - Email provider：開；Confirm email：關
4. **Authentication → Users → Add user → Create new user**
   - 幫你自己和朋友各建一個帳號（Email＋密碼），勾 **Auto Confirm User**
5. **Project Settings → API**，把這兩個傳給 Claude（這兩個本來就是公開用的）：
   - Project URL（`https://xxxx.supabase.co`）
   - anon public key（`eyJ...`）

> ⚠️ 同一頁的 **service_role** key 不要傳給任何人（包括 Claude），只貼到下一步的 GitHub Secrets。

## 3. 讓 GitHub 能寫入資料庫
GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**，新增兩個：
- `SUPABASE_URL`：Project URL
- `SUPABASE_SERVICE_KEY`：**service_role** key

## 4. 回補歷史資料（只做一次）
repo → **Actions** → 左邊選「回補歷史股價（手動執行）」→ **Run workflow**，日期用預設 `2023-06-01` → Run。
約 2 小時跑完。中途失敗也沒關係，再按一次會從缺的日期繼續補。

之後每個交易日台北時間 16:40、19:20 會自動更新（「每日更新股價」），不用管它。

## 5. 網頁上線（Cloudflare Pages）
1. Cloudflare → **Workers & Pages → Create → Pages → Connect to Git**，選 `stock-lines`
2. Build command：**留空**；Build output directory：`web`（`functions/` 資料夾會自動變成盤中行情 API，不用另外設定）
3. **Settings → Variables and Secrets** 新增兩個（Production）：
   - `SUPABASE_URL`：Project URL
   - `SUPABASE_ANON_KEY`：anon public key（只用來確認有登入的人才能抓即時行情）
   加完要重新部署一次（Deployments → 最新一筆 → Retry deployment）
4. 部署完會得到 `https://xxxx.pages.dev`
5. 回 Supabase **Authentication → URL Configuration**，Site URL 填這個網址

## 6. 今日操作頁的第一次資料
回補歷史跑完後，到 repo → **Actions** → 「每日更新股價」→ **Run workflow** 跑一次，就會產生第一份操作計畫。之後每天收盤後自動更新。
進網頁後按右上角「資金」填你的總資金；買了股票就在「持股登記」填一筆，網頁才會提醒你什麼時候賣。

之後每次 push 到 `main`，Cloudflare 會自動重新部署。

## 常見問題
- **網頁顯示讀取失敗**：先確認第 2 步 SQL 有跑、第 5 步的網址和 anon key 已填進 `web/config.js`
- **Actions 每天都失敗**：可能是證交所擋了 GitHub 的海外機器。告訴 Claude，改用 Cloudflare 排程或你自己電腦每天跑一次
- **加朋友**：Supabase → Authentication → Users → Add user；要移除就刪掉該帳號（每個人的持股和資金設定是分開的）
- **今日操作頁顯示「即時行情讀取失敗」**：確認第 5 步的兩個環境變數有設、也有重新部署；證交所即時行情偶爾會擋，等一分鐘會自動再抓
