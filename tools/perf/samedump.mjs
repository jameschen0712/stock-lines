// 比對測試的一半：用某一份程式（root）跑一輪固定的請求，把每個回應（狀態＋內容）照順序印成 JSON lines
//   node --import ./tools/perf/fakeclock.mjs tools/perf/samedump.mjs <程式根目錄> <資料根目錄（web/）> <情境 session|after|yfail|until>
//   tools/test_samecalc.mjs 會對新、舊兩份程式各跑一次，逐字比對
import { setup } from './cpuenv.mjs';
import { clock } from './fakeclock.mjs';
import fs from 'node:fs';
import path from 'node:path';
const [root, dataRoot, mode] = process.argv.slice(2);
// 程式在 root，資料（web/）照 dataRoot：舊程式的暫存目錄只有 functions、shared，web 用連結指到同一份
export const CODES = JSON.parse(fs.readFileSync(new URL('./samecodes.json', import.meta.url), 'utf8'));
const T = { session: '2026-12-22T10:30', after: '2026-12-22T20:00', yfail: '2026-12-22T10:30', until: '2026-12-20T15:00', pre: '2026-12-22T08:30' }[mode];
clock.set(T);
const E = await setup(root, { syn: CODES.syn, evToday: CODES.evToday, pre: CODES.pre });
if (mode === 'yfail') E.YFAIL.on = true;
const all = [...new Set(Object.values(CODES).flat())];
const out = (k, r) => process.stdout.write(JSON.stringify([k, r.status, r.body]) + '\n');
for (const c of all) {
  if (mode === 'until') { out(`${c} until`, await E.call('lines', `code=${c}&tf=d&until=2025-10-01&n=300&z=1`)); out(`${c} until basic`, await E.call('lines', `code=${c}&tf=d&until=2025-10-01&n=300&basic=1&z=1`)); continue; }
  for (const qs of ['tf=d&n=61&z=1', 'tf=d', 'tf=d&n=5&z=1', 'tf=w&z=1', 'tf=d&basic=1&n=300&z=1']) { E.clearCache(); out(`${c} ${qs}`, await E.call('lines', `code=${c}&${qs}`)); }
}
for (const c of CODES.long.slice(0, 3)) { E.clearCache(); out(`${c} 5m`, await E.call('lines', `code=${c}&tf=5m&z=1`)); }
if (mode !== 'until') {
  const W = all.filter(c => !/[A-Z]/.test(c)).slice(0, 50);
  E.clearCache(); for (let i = 0; i < W.length; i += 12) out(`brkbatch full ${i}`, await E.call('brkbatch', `full=1&n=61&codes=${W.slice(i, i + 12).join(',')}`));
  E.clearCache(); for (let i = 0; i < W.length; i += 12) out(`brkbatch brief ${i}`, await E.call('brkbatch', `n=5&codes=${W.slice(i, i + 12).join(',')}`));
  // wlive：拿掉每次都不同的時間欄位再比
  const strip = b => { try { const j = JSON.parse(b); delete j.at; delete j.qAt; return JSON.stringify(j); } catch (e) { return b; } };
  // 新版第一次只補 12 檔的基礎 K 線（其他下一次再補）：連問 6 次，比最後 2 次（全部補齊之後）
  E.clearCache(); for (let k = 0; k < 6; k++) { const r = await E.call('wlive', `codes=${W.join(',')}`); if (k >= 4) out(`wlive ${k}`, { status: r.status, body: strip(r.body) }); }
  // 把脈（12 檔持股）、即時行情、雷達即時星星
  E.DB.positions = W.slice(0, 12).map((c, i) => ({ id: i + 1, code: c, shares: 1000 * (1 + i % 3), buy_price: 50 + i, buy_date: '2026-11-0' + (1 + i % 9), note: i % 2 ? '導師' : null, rule: null }));
  E.DB.daily_plan = [{ d: E.days.at(-1), data: { buys: [], rules: {}, market: {}, strong: [], strat: { mkt: { above60: true } }, scarry: { d: E.days.at(-1), c: Object.fromEntries(W.map(c => [c, [100, 7100, 1.2, 2500, 99.5, 1e8, 9e7, 56, 56]])) } } }];
  const strip2 = b => { try { const j = JSON.parse(b); delete j.at; delete j.qAt; return JSON.stringify(j); } catch (e) { return b; } };
  E.clearCache(); out('pulse', { status: (await E.call('pulse', '')).status, body: strip2((await E.call('pulse', '')).body) });
  E.clearCache(); out('pulse extra', { status: 200, body: strip2((await E.call('pulse', 'codes=2330,6488')).body) });
  E.clearCache(); out('quotes', { status: 200, body: strip2((await E.call('quotes', `codes=${W.join(',')},t00,o00`)).body) });
  E.clearCache(); out('livescan', { status: 200, body: strip2((await E.call('livescan', '')).body) });
}
process.exit(0);
