// 「符合幾項」：updater/fivesig.js（計算）、web/brkpts.js（顯示）：node tools/test_fivesig.mjs
import { createRequire } from 'node:module'; import fs from 'node:fs'; const require = createRequire(import.meta.url); const { five, revMonth, revHigh, loadRev } = require('../updater/fivesig.js');
let bad = 0; const ok = (c, t) => { console.log((c ? '  ✓ ' : '  ✗ ') + t); if (!c) bad++; };
const days = []; for (let t = Date.UTC(2025, 0, 1); days.length < 300; t += 864e5) { const d = new Date(t); if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10)); }
const mk = (g, o = 0) => { let c = 100; return days.map((d, i) => { const p = c; c *= 1 + g(i); return { d, c, o: o ? p * (1 + o) : p }; }); }; const ix = mk(i => i % 2 ? .01 : -.0095).map(r => ({ d: r.d, c: r.c }));
const rev = {}; for (let k = 0; k < 40; k++) rev[`${2023 + Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, '0')}`] = 100 + k; const YM = '2025-12';
const up = five(mk(i => (i % 2 ? .01 : -.0095) + (i > 180 ? .004 : 0) + (i % 3 - 1) * .002), ix, rev, YM); ok(up.bits === 31 && !up.na, '一路走強＋營收創高：5 項都符合 ' + JSON.stringify(up));
const dn = five(mk(i => (i % 2 ? .01 : -.0095) - (i > 180 ? .004 : 0) + (i % 3 - 1) * .002), ix, { ...rev, [YM]: 1 }, YM); ok(dn.bits === 0 && !dn.na, '一路走弱、營收沒創高：0 項 ' + JSON.stringify(dn));
const s = five(mk(() => .002).slice(-70), ix, undefined, YM); ok((s.na & 29) === 29 && !(s.bits & 29), '上市太短、沒有營收：標資料不足，不當成不符合 ' + JSON.stringify(s));
ok(five([], ix, rev, YM).na === 30, '沒有日線不會壞'); { const r = mk(() => .002); r.pop(); ok(five(r, ix, rev, YM).na === 30, '最後一根不是當天就不算'); }
{ const D = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16']; ok(revMonth(D, '2026-12-10') === '2026-10' && revMonth(D, '2026-12-14') === '2026-10' && revMonth(D, '2026-12-15') === '2026-11' && revMonth(['2026-01-05'], '2026-01-05') === '2025-11', '營收月份：11 日起第 3 個交易日才換，跨年正確'); }
ok(revHigh({ '2025-12': 5 }, YM) === null && revHigh(rev, '2026-04') === true && revHigh(rev, '2026-05') === null, '營收月份不夠或還沒公布回 null'); { const R = loadRev(2026); ok(Object.keys(R).length > 1500 && R['2330']['2026-10'] > 1e8, '讀得到 data/revenue'); }
const W = {}; new Function('window', fs.readFileSync(new URL('../web/brkpts.js', import.meta.url), 'utf8'))(W); const N = { five: { d: days[0], v: 1, c: { A: [31, 0], B: [0, 1], C: [6, 9] } } }, B = W.BrkPts;
ok(B.five(N, 'A').n === 5 && B.five(N, 'C').n === 2 && B.five(N, 'C').na.length === 2 && B.five(N, 'C').miss.length === 1 && B.five(N, 'X') === null && B.five({}, 'A') === null && B.fiveChip(null, 'A') === '', '網頁解讀；舊資料沒有就不顯示'); ok(/符合 5\/5/.test(B.fiveChip(N, 'A')) && /f5hi/.test(B.fiveChip(N, 'A')) && /f5lo/.test(B.fiveChip(N, 'B')), '標籤');
console.log(bad ? `有 ${bad} 項沒過` : '全部通過'); process.exit(bad ? 1 : 0);
