// 沒有參考價時的估計法準確度：拿「有參考價」的上市股當驗證集（假裝不知道參考價），量偽陽性、偽陰性、估出來的因子誤差
// 用法：node --max-old-space-size=8000 tools/adj2_nullref_eval.mjs [web/hist] [recent.jsonl.gz] [輸出目錄]
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { loadAll } from './adj2_compare.mjs'; import { makeCal } from '../shared/adjust2.js';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const H = process.argv[2] || path.join(ROOT, 'web/hist'), RECENT = process.argv[3] || null, OUT = process.argv[4] || '/tmp/adj2';
const { S, cal } = loadAll(H, RECENT); const CAL = makeCal(cal, 'TWSE'), CALO = makeCal(cal, 'TPEx');
const lim = d => d < '2015-06-01' ? 0.07 : 0.10;
// 上市、前一天有成交（缺 0 天）、有參考價、參考價不是錯的
const X = []; const dayGap = new Map(); // 當天沒事件的股票開盤跳空（算大盤開盤）
for (const s of S.values()) { if (s.market !== 'TWSE') continue; const R = s.rows;
  for (let i = 5; i < R.length; i++) { const p = R[i - 1], r = R[i]; if (r.ref == null || !(p.c > 0)) continue; if (CAL.ix.get(r.d) - CAL.ix.get(p.d) !== 1) continue;
    const L = lim(r.d) + 0.012; if (Math.abs(r.c / r.ref - 1) > L && Math.abs(r.c / p.c - 1) <= L) continue;
    const f = r.ref / p.c, ev = Math.abs(f - 1) > 1e-6, x = { code: s.code, d: r.d, f, ev, og: r.o / p.c, cg: r.c / p.c, stock: /^[1-9]\d{3}$/.test(s.code) }; X.push(x);
    if (!ev) { let a = dayGap.get(r.d); if (!a) dayGap.set(r.d, a = []); a.push(r.o / r.ref); } } }
const med = new Map([...dayGap].map(([d, a]) => { a.sort((x, y) => x - y); return [d, a[a.length >> 1]]; }));
const res = { n: X.length, events: X.filter(x => x.ev).length, years: (new Date(cal.at(-1)) - new Date(cal[0])) / 365.25 / 864e5 };
const PR = (pred) => { let tp = 0, fp = 0, fn = 0; for (const x of X) { const p = pred(x); if (p && x.ev) tp++; else if (p) fp++; else if (x.ev) fn++; } return { tp, fp, fn, precision: +(tp / (tp + fp)).toFixed(4), recall: +(tp / (tp + fn)).toFixed(4), fpPerYear: Math.round(fp / res.years) }; };
res.openGap = {}; for (const t of [0.003, 0.005, 0.01, 0.02, 0.03, 0.05]) res.openGap[t] = PR(x => x.og < 1 - t);
res.openGapMkt = {}; for (const t of [0.005, 0.01, 0.02, 0.03]) res.openGapMkt[t] = PR(x => x.og / (med.get(x.d) ?? 1) < 1 - t); // 扣掉當天大盤開盤跳空
res.limitRuleStock = PR(x => x.stock && (() => { const L = lim(x.d) + 0.005; return x.og < 1 - L || x.og > 1 + L || x.cg < 1 - L || x.cg > 1 + L; })());
res.limitRule = PR(x => { const L = lim(x.d) + 0.005; return x.og < 1 - L || x.og > 1 + L || x.cg < 1 - L || x.cg > 1 + L; });
// 已知是事件（上櫃的「沒有參考價」標記）時，用開盤估因子的誤差
const E = X.filter(x => x.ev && x.f < 1); const q = (a, ps) => { a = a.slice().sort((x, y) => x - y); return Object.fromEntries(ps.map(p => [p, +a[Math.floor(p * (a.length - 1))].toFixed(4)])); };
const err1 = E.map(x => Math.abs(x.og - x.f)), err2 = E.map(x => Math.abs(x.og / (med.get(x.d) ?? 1) - x.f));
const fr = (a, t) => +(a.filter(e => e <= t).length / a.length).toFixed(3);
res.factorErr = { n: E.length, open: { q: q(err1, [0.5, 0.75, 0.9, 0.95, 0.99]), within05: fr(err1, 0.005), within1: fr(err1, 0.01), within2: fr(err1, 0.02) },
  openMinusMkt: { q: q(err2, [0.5, 0.75, 0.9, 0.95, 0.99]), within05: fr(err2, 0.005), within1: fr(err2, 0.01), within2: fr(err2, 0.02) },
  missedOpenUp: +(E.filter(x => x.og >= 0.998).length / E.length).toFixed(3), // 開盤沒低於前收 0.2%：上櫃標記法會不調整
  // 估錯的影響：調整後當天還原漲跌和真正的差（＝誤差），用上櫃標記法（開盤估、開盤 ≥ 前收 0.998 不調）
  tpexRuleErr: q(E.map(x => x.og >= 0.998 ? 1 - x.f : Math.abs(x.og - x.f)), [0.5, 0.9, 0.99]) };
// 上櫃「沒參考價、前一天有成交」標記：月份分布和上市真正事件比
const mon = a => { const m = new Array(12).fill(0); a.forEach(d => m[+d.slice(5, 7) - 1]++); const t = a.length; return m.map(v => +(v / t).toFixed(3)); };
const tp = []; const perStockYear = new Map(); const tpOg = [];
for (const s of S.values()) { if (s.market !== 'TPEx') continue; const R = s.rows; for (let i = 1; i < R.length; i++) { const p = R[i - 1], r = R[i];
  if (r.ref != null || CALO.ix.get(r.d) - CALO.ix.get(p.d) !== 1) continue; tp.push(r.d); tpOg.push(r.o / p.c); const k = s.code + r.d.slice(0, 4); perStockYear.set(k, (perStockYear.get(k) || 0) + 1); } }
const cnt = {}; for (const v of perStockYear.values()) cnt[Math.min(v, 5)] = (cnt[Math.min(v, 5)] || 0) + 1;
res.tpexMarker = { n: tp.length, monthShare: mon(tp), twseEventMonthShare: mon(E.map(x => x.d)), perStockYear: cnt,
  openGapQ: q(tpOg, [0.05, 0.25, 0.5, 0.75, 0.95]), twseEventOpenGapQ: q(E.map(x => x.og), [0.05, 0.25, 0.5, 0.75, 0.95]),
  twseNonEventOpenGapQ: q(X.filter(x => !x.ev).map(x => x.og), [0.05, 0.25, 0.5, 0.75, 0.95]) };
fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'nullref_eval.json'), JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
