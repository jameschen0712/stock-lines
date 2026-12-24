// weekAt（某一天為止的週三線）＝ compute(weekly(那一天以前)) 的最後一根：node tools/test_weekat.mjs
import fs from 'node:fs'; import { weekAt, weekly, compute } from '../shared/calc.js';
const y = x => `20${String(x).slice(0, 2)}-${String(x).slice(2, 4)}-${String(x).slice(4)}`; let n = 0, bad = 0, wk = 0;
for (const c of ['2330', '2379', '6285', '1101', '8069', '2603', '3017', '7777']) { const j = JSON.parse(fs.readFileSync(new URL(`../web/hist/${c}.json`, import.meta.url))); const rows = j.d.map((d, i) => ({ d: y(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], rh: j.h[i], rl: j.l[i], rc: j.c[i] })), at = weekAt(rows);
  for (let i = 3; i < rows.length; i += 37) { const L = compute(weekly(rows.slice(0, i + 1))), q = L.trend.length - 1, a = at(i), eq = (p, r) => (!Number.isFinite(p) && !Number.isFinite(r)) || Math.abs(p - r) <= 1e-7 * Math.max(1, Math.abs(r)); n++; if (Number.isFinite(a.t)) wk++;
    if (!(eq(a.t, L.trend[q]) && eq(a.f, L.flow[q]) && eq(a.m, L.mom[q]))) { bad++; if (bad < 5) console.log(c, rows[i].d, a, L.trend[q], L.flow[q], L.mom[q]); } } }
console.log(bad ? `✗ ${bad}／${n} 天不同` : `✓ 全部通過：${n} 天（算得出趨勢的 ${wk} 天）`); process.exit(bad ? 1 : 0);
