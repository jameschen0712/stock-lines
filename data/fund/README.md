# data/fund：基本面歷史資料（「543 選股法」回測用）

上市＋上櫃**普通股**（4 位數代號，不含 ETF、特別股、權證），2014 年起。只供研究，網站不讀這裡。

- 抓取：`.github/workflows/fundamentals.yml`「基本面歷史資料（543 選股回測用，手動）」→ `tools/fund/fetch.mjs`
- 自動更新：`.github/workflows/auto-data.yml`（估值每月 1 日、除權息 2 日、季報在法定截止日後）；只補新的一期，檢查沒過不覆蓋，結果在 `data/check/auto/*.txt`
- 解析與公式：`tools/fund/lib.mjs`（離線測試 `node tools/fund/test_parse.mjs`）
- 衍生指標：`node tools/fund/build.mjs`；完整度檢查：`node tools/fund/check.mjs`（結果也存在 `check.txt`）
- 每個年檔旁邊的 `YYYY.status.json` 記錄來源網址、每個日子／季別抓到幾檔、失敗與未完成項目

所有檔案都是 gzip 壓縮的 CSV（`zcat 2020.csv.gz | head`）。空欄＝官方沒有值（例：虧損公司沒有本益比）。

## 「可用日」avail：回測只能在 avail 當天（含）以後用這筆資料

| 資料 | avail |
|---|---|
| 本益比／殖利率／淨值比 | 資料日 d 的隔天（收盤後才公布） |
| 季報 | 法定公布截止日的隔天：Q1 5/15、Q2 8/14、Q3 11/14、年報（Q4）隔年 3/31（`deadline` 欄是截止日）。早公布的公司也一律用截止日，保守、不偷看。**例外要注意**：半年報（Q2）金融保險業和第一上市（KY）公司的期限是 8/31，金控 Q1／Q3 是 5/30、11/29，遇假日還會順延；這些公司的 `avail` 目前仍填一般公司的日子，會偏早，回測用到時請自己往後移 |
| 除權息 | 除權息日 |
| 年度股利支付率 | max(該年最後一次除息日, 前一年年報可用日) |

## valuation/YYYY.csv.gz — 每月最後一個交易日（季底也包含在內）

`d,code,mkt,pe,pb,yld,close,div,divYear,fq,avail`

- `mkt`：L＝上市、O＝上櫃。`pe` 本益比、`pb` 股價淨值比、`yld` 殖利率(%)。
- 上市（證交所 `BWIBBU_d`）：2014 年版只有 pe/yld/pb；新版多了 `close` 收盤價、`divYear` 股利年度、`fq` 本益比用的財報季（例 2023Q3）。
- 上櫃（櫃買 `peQryDate`）：多了 `div` 每股股利（官方附註：現金＋股票股利，屬前一年度）、`divYear`；沒有 close。
- 本益比用近四季 EPS（官方定義），EPS ≤ 0 時官方不算 → 空。
- 用 `freq=day` 抓的每日版放在 `valuation_daily/`（同格式）。
- 交易日來自 `data/patch/calendar.json`（2015 起）；2014 年沒有官方日曆，從月底往前試到有資料的那天。

## financials/YYYY.csv.gz — 季報（公開資訊觀測站 t163sb04 綜合損益表、t163sb05 資產負債表 彙總報表）

`code,y,q,mkt,fmt,fmtBS,rev,cost,gross,opInc,pretax,net,netParent,eps,curAssets,assets,curLiab,liab,capital,equityParent,equity,bvps,deadline,avail`

- **損益表欄位是年初到該季的累計**（Q2＝上半年、Q4＝全年），單季要自己相減（build.mjs 已算好）。金額單位：千元；`eps`、`bvps` 單位：元。
- `rev` 營業收入、`gross` 營業毛利（有「淨額」欄就用淨額）、`opInc` 營業利益、`net` 本期淨利、`netParent` 歸屬母公司業主淨利、`eps` 基本每股盈餘（累計）。
- `assets` 資產總計、`liab` 負債總計、`equityParent` 歸屬母公司業主權益、`equity` 權益總計、`bvps` 每股參考淨值（季底時點）。
- `fmt`：損益表格式（依真實表頭判斷）。`gen` 一般產業（上市約 770、上櫃約 580 家）；`mix` 異業（新纖、中纖、龍邦、三商等少數一般公司，沒有毛利欄，metrics 有收但 gm 空）；
  `bank` 銀行／金控／票券、`sec` 證券期貨、`ins` 保險（**metrics 排除**）。`fmtBS` 資產負債表格式（gen 有流動資產、fin 沒有）。
- 沒有子公司的公司，「歸屬於母公司業主」的淨利與權益欄官方填 `--` → 空；metrics 會改用本期淨利／權益總計。
- 來源只用 `mopsov.twse.com.tw`（新版 `mops.twse.com.tw` 的 ajax 會回阻擋頁）。
- 2014 年起上市櫃公司都已採 IFRS（2013 年起），沒有新舊會計格式混用的問題。
- `data/fund/raw/*.html.gz` 是每種報表存一份的官方原始回應，欄名改了可以拿來對。

## dividends/YYYY.csv.gz — 除權息（依除權息日所在年分檔）

`code,mkt,exd,kind,cash,stock,value,src,avail`

- `cash` 每股現金股利（元）、`stock` 每千股無償配股（股）、`kind` 息／權／權息、`value` 官方「權值＋息值」。
- 上市：證交所 `TWT49U`。「息」直接用權值＋息值當現金股利（官方小數有誤差，例 2330 2014-07-14 實配 3 元、表上 2.999912 → 2.9999）；
  「權息」另查 `TWT49UDetail` 拆現金與配股（`src=TWT49UDetail`）。「權」現金＝0（含現金增資除權）。
- 上櫃：櫃買 `exDailyQ`，有「現金股利」「每仟股無償配股」欄。

## metrics.csv.gz — 每檔每季衍生指標（只含 fmt=gen）

`code,y,q,mkt,avail,eps_q,eps_ttm,eps_y,ni_ttm,roe_ttm,roa_ttm,gm_ttm,debt,bvps,n_ttm`

- `eps_q` 單季 EPS、`eps_ttm` 近四季、`eps_y` 全年（只有 Q4）。不滿連續四季 → TTM 空。
- `roe_ttm`＝近四季歸屬母公司淨利 ÷ 平均（本季底、四季前季底）歸屬母公司權益 ×100
- `roa_ttm`＝近四季本期淨利 ÷ 平均（本季底、四季前季底）資產總計 ×100
- `gm_ttm`＝近四季毛利 ÷ 近四季營收 ×100；`debt`＝負債總計 ÷ 資產總計 ×100

## dividends_by_year.csv.gz — 每檔每年現金股利與股利支付率

`code,mkt,exYear,cash,stock,n,lastEx,epsPrevY,payout,avail`

- `cash`＝除息日在 exYear 的現金股利合計；`payout`＝cash ÷ 前一年全年 EPS ×100（EPS ≤ 0 → 空）。
- 季配息公司「除息年」和「盈餘年度」不完全對齊（Q4 盈餘的股利隔年下半年才除息），這是近似。

## 沒有放在這裡的

- **Beta**：用 `web/hist` 的日收盤（2015 起）和加權指數自己算，不另外抓。
- **3 獨**（獨家、獨大、獨特）：主觀判斷，沒辦法回測。
