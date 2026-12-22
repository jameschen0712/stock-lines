# 股脈

台股操作提醒與個股查詢。只限受邀帳號登入。

- **今日操作**（首頁 `index.html`）：今天開盤要買的股票、盤中即時檢查的預備名單（尾盤可先買）、手上持股該賣的提醒，每一檔都寫出原因與張數。盤中每 60 秒更新。
- **個股走勢**（`chart.html`）：K 線、加權指數、趨勢／資金／動能三條線、多空狀態與買賣點。

- `web/`：網頁（Cloudflare Pages 直接部署，不需要 build）。網址加 `?demo` 用內建示範資料（示範時間固定在 2026/12/11 13:22，行情是虛構的）
- `functions/api/quotes.js`：盤中即時行情（Cloudflare Pages Function，轉抓證交所基本市況報導）
- `updater/`：每日抓證交所、櫃買中心盤後資料寫入 Supabase，接著算出隔天的操作計畫（`plan.js`，GitHub Actions 排程）
- `supabase/schema.sql`：資料表與權限

指標說明（全部用減法還原後的收盤價計算）：
- 趨勢 = (收盤 − 72 日均線) − 72 天前的 (收盤 − 72 日均線)
- 動能 = 收盤 ÷ 26 日均線 − 1
- 資金 = 成交量加權的漲跌力道比（8 日指數平均）− 0.5
- 多空狀態：趨勢正負決定多／空；動能為正、或趨勢與資金同為正，視為短線偏多。短線偏多轉換時標示買點／賣點

僅供研究參考，不構成任何投資建議。設定步驟見 SETUP.md。

## 今日操作的三條規則（2015–2026 上市普通股回測）
都是「收盤出訊號 → 隔天開盤買 → 漲到停利價賣 → 最多抱 20 個交易日」，每筆用總資金十分之一，最多 10 檔。
- **強勢股急殺**：近 20 天漲幅排在前 20%，收盤卻跌到 26 日均線下 10% 以上。停利 5%。337 筆，勝率 95%，每筆 +4.2%。
- **超跌跳空**：跌到 26 日均線下 10% 以上、大盤在 60 日線下、當天最低價高於前一天最高價。停利 3%。1353 筆，勝率 97%，每筆 +2.1%。
- **恐慌反轉日**：同一天 ≥ 30 檔上市股同時超跌（26 日線下 10%）又收長紅（> 4%），買成交值最大的 10 檔。停利 5%。18 次全賺。
- 盤中預備名單是同樣條件的盤中即時版本（尾盤買），「尾盤價買」的回測結果和隔天開盤買相近，但盤中成立、收盤消失的情況沒有回測。
上櫃股票尚未回測，所以不會出現在名單裡。研究細節見研究程式 research/winrate/。

## 模擬帳號（紙上交易）
驗證「照導師建議＋今日操作做，一個月後有沒有賺錢」。規則在 `shared/paper.js` 開頭，由提醒 Worker 每個交易日 13:00 執行（`worker/src/index.js` 的 `paperRun`），Telegram 傳 `/paper` 可在盤中手動跑一次（每天只跑一次）。
- 設定：Supabase 建一個模擬帳號 → 跑最新的 `supabase/schema.sql` → 在 `paper_accounts` 填一列（模擬帳號、要複製持股的原帳號）。
- 第一次執行會把原帳號的未賣持股與總資金複製到模擬帳號（現金＝總資金 − 持股成本），之後模擬帳號的持股會出現在它自己登入後的今日操作頁。
- 紀錄：`paper_trades`（每筆買賣與原因）、`paper_orders`（等反彈的掛單）、`paper_equity`（每天總資產、加權指數）。每天的結果傳到原帳號綁定的 Telegram。

## K 線在瀏覽器算（2026-12）
Cloudflare 免費方案每次請求只有 10ms CPU，/api/lines 要 15～30ms，常被擋成 503。日 K／週 K 改在瀏覽器的 Web Worker 算，靜態檔不吃請求額度。
- **計算只有一份**：`shared/linescore.js`（和它用到的 calc、adjust2、brkstate、sellsig、highbuy、forecast），伺服器 `functions/api/lines.js` 直接用，瀏覽器用打包檔 `web/calc/<雜湊>.js`。**改了 shared/ 的計算程式，commit 前要跑 `node tools/build_calc.mjs`**（要 esbuild），再跑 `node tools/test_calc_bundle.mjs`、`node tools/test_samecalc.mjs`（瀏覽器對伺服器逐位相同）。
- **行情**：2025 以前 `web/hist/<代號>.json`；資料庫那一段由 `updater/recent.js` 變成 `web/hist/r/`（每檔一個，每月 12 日起收一次）和 `web/hist/t/`（256 個小檔，每天更新）；`t/_ver.json` 是版本，瀏覽器照它換快取。第一次（或資料庫較早的日子有修正）要手動跑 GitHub Actions「K 線靜態檔回補（手動）」。改了 `web/hist` 或 `web/hist/ev` 之後跑 `node updater/recent.js ver`（每日更新也會自動重算）。
- **今天那一根**：`/api/livebar`（只轉 Yahoo 報價，約 0.5～1ms CPU）。
- **退回**：缺檔、還沒回補、計算失敗 → 自動改用 `/api/lines`。全站切回：`web/linesapi.js` 的 `LOCAL_CALC` 改 `false`；自己的瀏覽器：網址加 `?calc=server`（切回來 `?calc=browser`）。
- 公式檔登入後才載入、有壓縮，但它是公開的靜態檔，**只擋得住一般人**，懂技術的人找得到。
- 用在 K 線圖、彈窗、自選股（含盤中三條線，`/api/wlive?q=1` 只回報價）、雷達和模擬投資的名單（`LinesAPI.list`）、今日頁持股健檢。手機第一次開雷達時，還沒下載的歷史檔先問伺服器，名單出來後再趁空檔下載（一次最多 40 檔）。把脈（/api/pulse）、導師、Telegram 還是伺服器算。
- `web/data/listed.json`：近兩年多才上市櫃的股票的官方首日（`updater/recent.js` 自動更新，部署時打包進伺服器和 Telegram Worker），把脈和導師用它排除上市櫃前的興櫃價（`shared/listed.js`）。
