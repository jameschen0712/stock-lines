# data/patch：補資料用的官方原始資料

資料稽核（2026-12）找到 web/hist 的缺漏與參考價問題，這個資料夾放向證交所／櫃買中心抓回來的**官方公開資料**，
還沒有合併進 web/hist 或資料庫（合併與還原演算法由下一步處理）。

- 抓取程式：`tools/patch/fetch.js`（共用解析在 `tools/patch/lib.js`，離線測試 `node tools/patch/test_parse.js`）
- 工作流程：`.github/workflows/patch-fetch.yml`「補資料：抓官方缺漏與參考價（手動）」
- 比對報告：`node tools/patch/verify.js [--recent recent.jsonl.gz] [--audit 稽核資料夾]`
- 缺漏清單（要補的日子、新股、待核對參考價）：`tools/patch/targets.json`

同一類重跑會**合併**（以日期／代號為鍵覆蓋），可以分段跑；`_status.json` 記每一類最後一次跑的時間、筆數與失敗項目。

日期一律 `YYYY-MM-DD`；價格保留官方小數；成交量單位是「股」。

## calendar.json — 官方交易日、加權收盤、櫃買指數

```
{ "twse": { "2016-01-30": 8145.21, ... },            // 證交所 FMTQIK 每月：有交易的日子 → 發行量加權股價指數收盤
  "tpex": { "2016-01-30": [o,h,l,c], ... },          // 櫃買 indexInfo/inx 每月：有交易的日子 → 櫃買指數開高低收
  "holidays": { "tpex": { "2016": [[名稱,日期,星期,說明],...] }, "twse": { "2021": [...] } },  // 開休市日期表原文
  "makeup": { "2016": ["2016-01-30", ...] },          // 開休市表說明裡「X月Y日（星期六）補行上班」
  "months": { "twse": ["2015-01",...], "tpex": [...] } }  // 已抓過的月份（重跑會略過，當月一定重抓）
```
- 補行上班的週六**不一定有交易**（近年改成只交割不交易），以 `twse`／`tpex` 有沒有那天為準。
- 來源：證交所 `https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=YYYYMM01&response=json`、
  `https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?date=YYYY&response=json`（2021 起）；
  櫃買 `https://www.tpex.org.tw/www/zh-tw/indexInfo/inx?date=YYYY/MM/01&response=json`、
  `https://www.tpex.org.tw/www/zh-tw/bulletin/tradingDate?date=YYYY/01/01&response=json`。

## days.jsonl — 缺漏日的全市場日行情（一行一天）

格式和 `updater/history.js fetch` 的 jsonl 一樣（`history.js build` 讀得懂的欄位），另外多幾個欄位：
```
{ "d": "2016-01-30",
  "ix": 8145.21,                 // 加權收盤（MI_INDEX；沒有就用 calendar）
  "tix": 125.03,                 // 櫃買指數收盤
  "p": [[code,o,h,l,c,v,ref], ...],   // 同 web/hist：v＝成交股數，ref＝當天參考價（漲跌幅基準）
  "n": { "2330": ["台積電","TWSE"], ... },
  "lim": { "8299": [漲停價, 跌停價] },  // 只有上櫃：前一交易日公布的「次日漲停價／次日跌停價」
  "twse": true, "tpex": true,      // 這天各市場有沒有抓到
  "official": { "twse": true, "tpex": true },  // 官方日曆這天有沒有開市
  "prevTpex": "2016-01-29",        // 拿次日參考價用的前一個上櫃交易日
  "mgmt": ["1234"],                // 上櫃「管理股票」表裡的代號（updater/sources.js 目前沒讀這張表）
  "rs": { "twse49": 3, "twseNull": 0, "tpexPrevNext": 700, "tpexDiff": 2, "tpexNull": 0 } }  // 參考價來源統計
```
- 上市參考價＝收盤 − 漲跌價差；漲跌欄標 X（除權息）時改用 TWT49U 的開盤競價基準。
- 上櫃參考價＝**前一個上櫃交易日公布的「次日參考價」**（除權息、減資恢復也有值）；前一天沒有這檔（新上櫃）才用 收盤 − 漲跌。
  次日參考價是漲跌幅基準（和 web/hist 平日的 ref 同義）；現金增資除權那種「基準價＝前收」的情況，還原要另外看 exright 的 `ref`。
- 來源：`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=YYYYMMDD&type=ALLBUT0999&response=json`、
  `https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=&endDate=&response=json`、
  `https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=YYYY/MM/DD&response=json`。

## newstocks.jsonl — 新股從上市日到 2025-12-31（web/hist 之前缺的前段）

```
{ "code": "7767", "name": "仁大資訊", "market": "TPEx", "listed": "2025-12-10", "firstMark": "2025-12-10",
  "p": [["2025-12-10", o,h,l,c,v,ref], ...] }
```
- 上市首日 ref＝收盤 − 漲跌＝承銷價。上櫃 v＝成交張數 × 1000（官方個股月表只有張數，零股不含）。
- 來源：`https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=YYYYMM01&stockNo=代號&response=json`、
  `https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=代號&date=YYYY/MM/01&response=json`。

## refcheck.jsonl — 稽核的 11 筆疑似錯誤參考價

`{ code, market, d, pc(現有前收), ref(現有參考價), official:{d,o,h,l,c,v,ref,x,diffText}, prev, officialRef, note }`
— official 是官方個股日成交那天的資料，officialRef＝收盤 − 漲跌價差（漲跌標 X 時是 null，要看 exright／corp）。

## exright_tpex.jsonl／exright_twse.jsonl — 除權除息計算結果表（2015 起）

一行一次除權息：
```
{ "mkt": "TPEx", "d": "2025-04-17", "code": "9962", "name": "有益",
  "pc": 13.70,        // 除權息前收盤價
  "ref": 13.20,       // 除權息參考價（未經升降單位調整）
  "base": 13.20,      // 開始交易基準價（上櫃）／開盤競價基準（上市）＝當天漲跌幅的基準，和 web/hist 的 ref 同義
  "refNoDiv": ...,    // 減除股利參考價
  "up": ..., "dn": ...,   // 當天漲停／跌停價（ETF 無漲跌幅時是 9999.95／0.01）
  "kind": "除息",     // 權／息／權息
  "value": 0.5,       // 權值＋息值
  "cash": 0.5, "stockPer1000": 0,   // 上櫃才有：現金股利、每仟股無償配股
  "raw": { 原始欄位名稱: 值 } }  // 其他沒整理的原始欄位（例如權值、息值、現金增資認購），空白與 0 不存
```
- **還原（調整前面股價）請用 `ref`**：還原比例＝`ref / pc`。`base` 是當天漲跌幅的基準價，語意和 web/hist 平日的 ref 相同，
  但**現金增資除權時 `base` 可能等於前收**（例：5227 F-立凱 2015-01-21 現增除權，pc 39.90、ref 38.82、base 39.90），不能拿來還原。
- 來源：櫃買 `https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate=YYYY/MM/DD&endDate=YYYY/MM/DD&response=json`
  （網頁：https://www.tpex.org.tw/zh-tw/announce/market/ex/cal.html，民國 97 年起；一年查一次）；
  證交所 `https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=YYYYMMDD&endDate=YYYYMMDD&response=json`
  （網頁：https://www.twse.com.tw/zh/announcement/ex-right/twt49u.html；一個月查一次）。

## corp.jsonl — 減資、變更面額、ETF 分割／反分割 恢復買賣參考價

```
{ "mkt": "TPEx", "type": "減資",   // 減資｜變更面額｜ETF分割｜ETF反分割｜ETF分割或反分割（證交所兩者同一張表）
  "d": "2015-01-30",               // 恢復買賣日（這天的參考價就是 ref／base）
  "code": "4131", "name": "晶宇",
  "pc": 9.95,                      // 停止買賣前（最後交易日）收盤
  "ref": 12.56, "base": 12.55,     // 恢復買賣參考價、開始交易基準價
  "up": 13.40, "dn": 11.70, "exRef": 0,   // 漲跌停；除權參考價（減資同時除權時）
  "reason": "彌補虧損",
  "detail": { "停止買賣日期": "104/01/16", "每壹仟股換發新股票": "792.00000000 股", ... },
  "raw": { ... } }
```
- 還原比例＝`ref / pc`（`base` 是 ref 依升降單位取整後的開盤基準，差一個 tick）。
- 來源：證交所 `rwd/zh/reducation/TWTAUU`（減資，2011 起）、`rwd/zh/change/TWTB8U`（變更面額，2019 起）、
  `rwd/zh/split/TWTCAU`（ETF 分割／反分割，2024 起），參數 `startDate=YYYYMMDD&endDate=YYYYMMDD&response=json`；
  櫃買 `www/zh-tw/bulletin/revivt`（減資，民國 102 年起）、`bulletin/pvChgRslt`（變更面額）、
  `bulletin/etfSplitRslt`、`bulletin/etfRvsRslt`（ETF 分割、反分割），參數 `startDate=YYYY/MM/DD&endDate=YYYY/MM/DD&response=json`。

## raw_sample_*.json — 原始回應樣本

`raw_sample_tpex_20250417.json`（9962 有益 除息日）與前一天 `raw_sample_tpex_20250416.json`：櫃買 dailyQuotes 原樣，
只把資料列篩成股票與 ETF（原始還有權證等上萬列），`_patch` 記網址與抓取時間。證交所的同日 MI_INDEX 存成 `raw_sample_twse_*.json`。
用來說明 `updater/sources.js` 的 `tpex()` 為什麼除權息日拿不到參考價：除權息日「漲跌」欄是文字「除息／除權／除權息」，不是數字。
