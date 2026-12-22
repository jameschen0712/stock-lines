// 量每支 /api 的 CPU 時間（Cloudflare 免費方案每次請求 CPU 上限 10ms；超過會回 Error 1102）
//   PERF_NOW=2026-12-22T10:30 node --import ./tools/perf/fakeclock.mjs tools/perf/cpu.mjs [網站根目錄=.] [次數=5]
//   每個情境跑幾次，列最小、中位數、最大（本機 CPU 時間會被同一台機器上的其他程式干擾，最小值最接近程式本身的成本）；「冷」＝新的 isolate（模組重新載入、記憶體快取是空的）、邊緣快取也是空的
//   子請求（同站 /api/lines）的 CPU 另外列，不算在呼叫端（Cloudflare 上那是另一次呼叫，各自有 10ms）
import { setup } from './cpuenv.mjs';
import path from 'node:path';
const root = path.resolve(process.argv[2] || '.'), RUNS = +(process.argv[3] || 5);
const E = await setup(root);
const med = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
const OUT = [];
const LONG = ['2330', '2454', '1101'], OTHERS = ['6488', '8069', '2317', '2603', '3008', '2412', '1301', '2002'];
const WATCH = ['2330', '2454', '2317', '2303', '2308', '2382', '2412', '2881', '2882', '2886', '2891', '1101', '1216', '1301', '1303', '2002', '2207', '2357', '2379', '2395', '2408', '2603', '2609', '2615', '3008', '3034', '3037', '3045', '3231', '3443', '3661', '3711', '4904', '4938', '5871', '6415', '6505', '6669', '2327', '2345', '2449', '3017', '3035', '3529', '5269', '6488', '8069', '5347', '3105', '6274', '4966'];
// 雷達 carry（假的數值，liveStar 每檔是固定的少量運算）
E.DB.daily_plan = [{ d: E.days.at(-1), data: { scarry: { d: E.days.at(-1), c: Object.fromEntries(Array.from({ length: 560 }, (_, i) => { const c = String(1101 + i * 7).slice(0, 4); return [c, [100, 7100, 1.2, 2500, 99.5, 1e8, 9e7, 56, 56]]; }).filter(([c]) => E.series(c))) }, strat: { mkt: {} }, buys: [], rules: {}, market: {}, strong: [] } }];
E.DB.positions = WATCH.slice(0, 12).map((c, i) => ({ id: i + 1, code: c, shares: 1000, buy_price: 100, buy_date: '2026-11-0' + (1 + i % 9), note: '導師', rule: null }));
async function scen(label, fn, runs = RUNS, warm = 4) {
  for (let i = 0; i < warm; i++) await fn(-1); // 先跑幾次（JIT 暖身，和一直在跑的 isolate 一樣）；「冷」的情境 warm＝0
  const cpu = [], sub = [], subN = [], st = [];
  for (let i = 0; i < runs; i++) { const r = await fn(i); cpu.push(r.cpu); sub.push(r.subCpu || 0); subN.push(r.subs || 0); st.push(r.status); }
  const row = { 情境: label, '最小': +Math.min(...cpu).toFixed(1), 'CPU ms（中位數）': +med(cpu).toFixed(1), '最大': +Math.max(...cpu).toFixed(1), '子請求 /api CPU': +med(sub).toFixed(1), '子請求數': med(subN), 狀態: [...new Set(st)].join('/') };
  OUT.push(row); console.log(JSON.stringify(row));
}
const cold = () => { E.resetMods(); E.clearCache(); };
// 暖身（JIT）：先各跑一次，量到的才接近一直在跑的 isolate
for (const c of LONG) await E.call('lines', `code=${c}&tf=d&z=1&n=61`);
E.clearCache();
for (const c of [...LONG, '6488', '8069']) await scen(`lines 日K n=61 z=1 ${c}（isolate 暖、邊緣沒快取）`, async () => { E.clearCache(); return E.call('lines', `code=${c}&tf=d&n=61&z=1`); });
await scen('lines 日K 全部（K 線圖頁，n 預設 3000）2330', async () => { E.clearCache(); return E.call('lines', 'code=2330&tf=d&z=1'); });
await scen('lines 週K 2330', async () => { E.clearCache(); return E.call('lines', 'code=2330&tf=w&z=1'); });
await scen('lines 5分K 2330', async () => { E.clearCache(); return E.call('lines', 'code=2330&tf=5m&z=1'); });
await scen('lines 邊緣快取命中 2330', async () => E.call('lines', 'code=2330&tf=d&n=61&z=1'));
await scen('brkbatch full=1 n=61 12 檔（邊緣沒快取）', async () => { E.clearCache(); return E.call('brkbatch', 'full=1&n=61&codes=' + WATCH.slice(0, 12).join(',')); }, 3);
await scen('brkbatch full=1 n=61 12 檔（邊緣全命中）', async () => E.call('brkbatch', 'full=1&n=61&codes=' + WATCH.slice(0, 12).join(',')), 3);
await scen('wlive 51 檔（輪詢，isolate 暖，報價有變）', async i => { E.bumpQuotes(); return E.call('wlive', 'codes=' + WATCH.join(',')); });
await scen('wlive 51 檔（輪詢，isolate 暖，報價沒變）', async () => E.call('wlive', 'codes=' + WATCH.join(',')));
{ const l = E.days.at(-1), LB = c => E.call('livebar', `l=${l}&codes=${c.join(',')}`); await E.call('livebar', `l=${l}&codes=2330`).then(async r => { if (r.status >= 500 && /onRequestGet/.test(r.body)) return; // 舊版沒有這支
  await scen('livebar 1 檔（瀏覽器自己算時的即時那一根；邊緣沒快取）', async () => { E.clearCache(); return LB(['2330']); }); await scen('livebar 5 檔（這一檔＋前後各 2 檔）', async () => { E.clearCache(); return LB(WATCH.slice(0, 5)); }); await scen('livebar 50 檔（自選股）', async () => { E.clearCache(); return LB(WATCH.slice(0, 50)); }); }); }
await scen('quotes 51 檔', async () => { E.clearCache(); return E.call('quotes', 'codes=' + WATCH.join(',')); });
await scen('livescan 約 500 檔（邊緣沒快取）', async () => { E.clearCache(); return E.call('livescan', ''); });
await scen('pulse 12 檔持股', async () => { E.clearCache(); return E.call('pulse', ''); }, 3);
await scen('ver', async () => E.call('ver', ''), 3);
// 冷 isolate（模組重新載入：記憶體快取是空的、程式還沒被 JIT 最佳化），放最後（重新載入會讓前面的暖身失效）
for (const c of [...LONG, '6488']) await scen(`lines 日K n=61 z=1 ${c}（冷 isolate）`, async () => { cold(); return E.call('lines', `code=${c}&tf=d&n=61&z=1`); }, RUNS, 0);
await scen('wlive 51 檔（冷 isolate、邊緣沒快取：第一次）', async () => { cold(); return E.call('wlive', 'codes=' + WATCH.join(',')); }, 2, 0);
await scen('livebar 1 檔（冷 isolate）', async () => { cold(); return E.call('livebar', `l=${E.days.at(-1)}&codes=2330`); }, RUNS, 0);
console.log('\n| 情境 | 最小 | 中位數 | 最大 | 子請求 /api CPU | 子請求數 | 狀態 |\n|---|---|---|---|---|---|---|');
for (const r of OUT) console.log(`| ${r.情境} | ${r.最小} | ${r['CPU ms（中位數）']} | ${r.最大} | ${r['子請求 /api CPU']} | ${r.子請求數} | ${r.狀態} |`);
process.exit(0);
