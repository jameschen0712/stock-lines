// 系統模擬持股的急跌停損（updater/portfolio.js）：整體收盤跌 15% → 隔天開盤全賣、同一段急跌不再買；大盤站回季線後才重新算。node tools/test_dipstop.mjs
import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const PF = require('../updater/portfolio.js'); const step = PF.step || PF;
let bad = 0; const ok = (c, t) => { console.log((c ? '  ✓ ' : '  ✗ ') + t); if (!c) bad++; };
const days = []; for (let t = Date.UTC(2025, 0, 1); days.length < 230; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10)); }
const N0 = 200, px = (i, k) => i < N0 ? 100 : 100 * k[Math.min(i - N0, k.length - 1)]; const PA = [1, .95, .9, .88, .86, .8, .8, .8], PB = [1, 1, .95, .9, .85, .84, .84, .84];
const rows = (code, k, n, ex) => days.slice(0, n).map((d, i) => ({ code, d, o: px(i, k), h: px(i, k) * 1.01, l: px(i, k) * .99, c: px(i, k), v: 1e6, ref: ex && i === ex ? px(i - 1, k) * .97 : null }));
const mk = o => ({ close: 80, ma60: 100, ma120: 100, dipBuy: false, dipExit: false, dipList: [{ code: '1111', name: '甲' }, { code: '2222', name: '乙' }], ...o });
let P = null; const log = []; for (let n = N0; n < N0 + 16; n++) { const i = n - 1, ix = days.slice(0, n).map((d, j) => ({ d, c: j < N0 - 2 ? 100 : i >= N0 + 9 && j >= N0 + 9 ? 130 : 80 })); const exit = n >= N0 + 10, again = n >= N0 + 13;
  const plan = { d: days[i], buys: [], swing: [], strat: { brk: [], gm: [], mom: [], near: {}, mkt: mk({ dipBuy: (n > N0 && !exit) || again, dipExit: exit && !again }) } }; plan.port = step(P, plan, { 1111: rows('1111', PA, n), 2222: rows('2222', PB, n) }, ix); const s = plan.port.brk; log.push([n - N0, s.dip ? s.dip.g : null, s.act.dipBuy, s.act.dipSell, s.act.dipWhy, s.dip ? s.dip.items.length : 0, s.ev.map(e => e[0]).join('')]); P = plan; }
const b = P.port.brk; if (process.env.V) console.log(log.map(x => JSON.stringify(x)).join('\n'));
const buyAt = log.findIndex(x => /buybuy/.test(x[6])), cut = log.findIndex(x => x[3] && x[4] === 'dipStop'); ok(buyAt > 0 && log[buyAt - 1][2], '觸發的隔天開盤買兩檔'); ok(cut > buyAt && log[cut][1] <= -.15 && log.slice(buyAt, cut).every(x => x[1] > -.15), `整體收盤跌超過 15%（${(log[cut][1] * 100).toFixed(1)}%）那天才排全賣`);
ok(log[cut + 1][6].includes('sellsell') && log[cut + 1][5] === 0, '隔天開盤兩檔都賣掉'); ok(log.slice(cut, 9).every(x => !x[2]), '同一段急跌（大盤還沒站回季線）不再買'); ok(b.done.filter(x => x.why === 'dipStop').length === 2 && b.done.every(x => x.pnl < 0), '成績單寫「急跌停損」'); ok(log.slice(12).some(x => x[2]), '大盤站回季線之後再急跌：可以重新買');
console.log(bad ? `\n${bad} 項沒過` : '\n全部通過'); process.exit(bad ? 1 : 0);
