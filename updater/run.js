// 用法：
//   node updater/run.js daily              → 補最近 10 天（收盤後每天跑）
//   node updater/run.js backfill 2023-06-01 → 從指定日期補到今天（會跳過資料庫已有的日期）
//   node updater/signals.js                  → 只重算明天的操作計畫
const { day } = require('./sources');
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
  let n = 0, skipped = 0;
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86400e3) {
    const d = fmt(new Date(t)); const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    if (have.has(d)) { skipped++; continue; }
    try {
      const x = await day(d);
      if (!x) { console.log(d, '非交易日'); }
      else { await db.saveDay(x); n++; console.log(d, '股票', x.prices.length, x.tpexOk ? '' : '（上櫃抓取失敗，下次再補）', '加權', x.index && x.index.c); }
    } catch (e) { console.error(d, '失敗：', e.message); }
    await sleep(3000); // 不要打太快，避免被證交所封鎖
  }
  console.log(`完成：寫入 ${n} 天，略過已有 ${skipped} 天`);
  // 每天更新完，產生明天的操作計畫（買進名單、盤中預備名單）
  // 加權指數的開高低收（這個月；回補時從開始的月份補起）
  try { await require('./indexohlc').run(mode === 'backfill' ? start.slice(0, 7) : null); } catch (e) { console.error('加權指數開高低收失敗：', e.message); }
  if (mode === 'daily') { try { await require('./chips').run('daily'); } catch (e) { console.error('籌碼更新失敗：', e.message); } }
  if (mode === 'daily') await signals.run().catch(e => { console.error('操作計畫產生失敗：', e.message); process.exitCode = 1; });
})();
