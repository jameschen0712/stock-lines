// 一半大一半小（測試）的小型股名單和模擬（updater/half.js）：node tools/test_half.mjs
import { createRequire } from 'node:module'; const require = createRequire(import.meta.url); const Half = require('../updater/half.js'), PF = require('../updater/portfolio.js'), { buildPlan, adjust } = require('../updater/plan.js');
let bad = 0; const ok = (c, t) => { console.log((c ? '  ✓ ' : '  ✗ ') + t); if (!c) bad++; };
let sd = 7; const rnd = () => (sd = sd * 48271 % 2147483647) / 2147483647, gs = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const days = []; for (let t = Date.UTC(2025, 8, 1); days.length < 420; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10)); }
const NS = 260, stocks = [], full = {}; for (let j = 0; j < NS; j++) { const code = String(1101 + j); stocks.push({ code, name: 's' + code, market: j % 2 ? 'TPEx' : 'TWSE' }); let c = 8 + rnd() * 90; const base = Math.exp(Math.log(3e5) + rnd() * 5), dr = .0006 + rnd() * .0012; full[code] = days.map(d => { const o = +(c * (1 + gs() * .004)).toFixed(2); c = Math.max(2, +(c * (1 + Math.max(-.09, Math.min(.09, dr + gs() * .016)))).toFixed(2)); return { d, o, h: +(Math.max(o, c) * 1.004).toFixed(2), l: +(Math.min(o, c) * .996).toFixed(2), c, v: Math.round(base * Math.exp(gs() * .5) * (rnd() < .02 ? 9 : 1) / 10) * 10, ref: null }; }); }
const at = n => Object.fromEntries(Object.entries(full).map(([k, r]) => [k, r.slice(0, n)])), ixAt = n => days.slice(0, n).map((d, i) => ({ d, c: i >= 330 && i < 350 ? 80 : 100 + i * .1 }));
const quiet = f => { const l = console.log; console.log = () => {}; try { return f(); } finally { console.log = l; } };
// 名單：和正式買點（plan.strat.brk）用同樣的個股條件，只差成交值、股價、爆量
let same = true, nB = 0, nS = 0, sorted = true, rule = true; let P = null, okEq = true, lots = true, buys = { big: 0, small: 0 }, sells = 0, over = false, closedBuy = false, yr = null;
for (let n = 260; n < 420; n++) { const rows = at(n), ix = ixAt(n), p = quiet(() => buildPlan(stocks, rows, ix)); const L = p.strat.small; if (!L) { ok(false, '名單沒有算出來'); break; }
  const val = c => rows[c].slice(-20).reduce((a, r) => a + r.c * r.v, 0) / 20, spike = c => { const v = rows[c].map(r => r.v); return v.at(-1) >= 5 * v.slice(-61, -1).reduce((a, b) => a + b, 0) / 60; };
  if (p.strat.brk.length) { const a = p.strat.brk.filter(x => x.close <= 50 && !spike(x.code)).map(x => x.code).sort().join(), b = L.filter(x => val(x.code) >= 5e7).map(x => x.code).sort().join(); if (a !== b && L.length < 60) same = false; nB += p.strat.brk.length; } nS += L.length;
  for (let k = 0; k < L.length; k++) { if (k && L[k].val20 < L[k - 1].val20) sorted = false; if (L[k].close > 50 || val(L[k].code) < 1e7 - 1 || spike(L[k].code)) rule = false; }
  const p0 = P; p.port = quiet(() => PF.step(P, p, rows, ix)); const h = p.port.half; if (!h) { ok(false, '模擬沒有算出來'); break; }
  for (const e of h.ev || []) { if (e[0] === 'buy') { buys[e[1]]++; if (p0 && !p0.port.half.open) closedBuy = true; } if (e[0] === 'sell') sells++; }
  for (const a of h.sub) { if (a.cash < -2) okEq = false; if (a.hold.length > 10) over = true; if (a.k === 'small') for (const x of a.hold) if (x.sh % 1000) lots = false; }
  const s = h.sub.reduce((x, a) => x + a.v, 0); if (Math.abs(s - h.eq.at(-1)[1]) > 1) okEq = false; if (p0 && p0.d.slice(0, 4) !== p.d.slice(0, 4)) { yr = Math.abs(s / p0.port.half.eq.at(-1)[1] - 1) < .06; } P = p; }
ok(nB > 100 && nS > 100, `有足夠的樣本（正式買點 ${nB}、小型股名單 ${nS} 檔次）`); ok(same, '成交值 5000 萬以上的部分和正式買點完全一致（只差股價、爆量）'); ok(rule, '股價 50 元以下、成交值 1000 萬以上、沒有爆量 5 倍'); ok(sorted, '成交值小的排前面');
ok(buys.big > 5 && buys.small > 5 && sells > 5, `兩半都會買賣（大 ${buys.big}、小 ${buys.small}、賣 ${sells}）`); ok(lots, '小的那半只買整張'); ok(okEq && !over, '現金不會變負、每半最多 10 檔、總和一致'); ok(!closedBuy, '大盤沒過關不買'); ok(yr === true, '跨年調回一半一半，總資產不會憑空變動');
ok(P.port.tri && P.port.tri.sub.length === 3 && P.port.brk, '不影響「現在的規則」和「分三套」');
console.log(bad ? `\n${bad} 項沒過` : '\n全部通過'); process.exit(bad ? 1 : 0);
