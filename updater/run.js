// 用法：
//   node updater/run.js daily              → 補最近 10 天（收盤後每天跑）
//   node updater/run.js backfill 2023-06-01 → 從指定日期補到今天（會跳過資料庫已有的日期）
//   node updater/signals.js                  → 只重算明天的操作計畫
const { day, tpex } = require('./sources');
const signals = require('./signals');
const db = require('./db');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = d => d.toISOString().slice(0, 10);
const taipeiToday = () => fmt(new Date(Date.now() + 8 * 3600e3));

async function datesHave() {
  const have = new Set();
  // index_daily 一天一筆，拿來判斷哪些日子已經抓過
  for (let off = 0; ; off += 1000) { const r = await db.select(`index_daily?select=d&order=d&offset=${off}&limit=1000`); r.forEach(x => have.add(x.d)); if (r.length < 1000) break; }
  return have;
}

(async () => {
  const mode = process.argv[2] || 'daily';
  const end = taipeiToday();
  const start = mode === 'backfill' ? (process.argv[3] || '2023-06-01') : fmt(new Date(Date.parse(end) - 10 * 86400e3));
  const have = mode === 'backfill' ? await datesHave() : new Set();
  let n = 0, skipped = 0; const t0 = Date.now(), mins = () => (Date.now() - t0) / 60e3;
  let days = [];
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86400e3) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) days.push(fmt(new Date(t))); }
  // 每日更新：最新一天先抓，再抓資料庫缺的日子，最後才重抓已經完整的日子（順便更正）；證交所、櫃買很慢的時候超過 8 分鐘就不重抓，一定要留時間算明天的操作計畫
  const full = new Set();
  if (mode === 'daily') {
    days.reverse();
    try { const a = await db.select(`prices?select=code,d&code=in.(2330,6488)&d=gte.${start}`), c = {}; a.forEach(r => { c[r.d] = (c[r.d] || 0) + 1; }); days.slice(1).forEach(d => { if (c[d] === 2) full.add(d); }); } catch (e) { console.error('查已有日子失敗：', e.message); }
    days = [...days.filter(d => !full.has(d)), ...days.filter(d => full.has(d))];
  }
  const noTpex = [];
  for (const d of days) {
    if (have.has(d)) { skipped++; continue; }
    if (full.has(d) && mins() > 8) { skipped++; continue; }
    try {
      const x = await day(d);
      if (!x) { console.log(d, '非交易日'); }
      else { await db.saveDay(x); n++; if (!x.tpexOk && !full.has(d)) noTpex.push(d); console.log(d, '股票', x.prices.length, x.tpexOk ? '' : '（上櫃抓取失敗，等一下再補）', '加權', x.index && x.index.c); }
    } catch (e) { console.error(d, '失敗：', e.message); }
    await sleep(3000); // 不要打太快，避免被證交所封鎖
  }
  // 上櫃沒抓到的日子再試一次
  if (mode === 'daily') for (const d of noTpex) {
    try { const b = await tpex(d); if (b) { await db.saveDay({ stocks: b.stocks, prices: b.prices.filter(p => p.o > 0 && p.h > 0 && p.l > 0), index: null }); console.log(d, '上櫃補到', b.prices.length); } } catch (e) { console.error(d, '上櫃還是失敗，下次再補：', e.message); }
  }
  console.log(`完成：寫入 ${n} 天，略過已有 ${skipped} 天`);
  // 每天更新完，產生明天的操作計畫（買進名單、盤中預備名單）
  // 加權指數的開高低收（這個月；回補時從開始的月份補起）
  try { await require('./indexohlc').run(mode === 'backfill' ? start.slice(0, 7) : null); } catch (e) { console.error('加權指數開高低收失敗：', e.message); }
  if (mode === 'daily') { try { await require('./chips').run('daily', null, null, 8); } catch (e) { console.error('籌碼更新失敗：', e.message); } }
  if (mode === 'daily') await signals.run().catch(e => { console.error('操作計畫產生失敗：', e.message); process.exitCode = 1; });
})();
