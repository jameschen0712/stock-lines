// 把脈用的歷史統計表：2015–2026 上市普通股（流動性過濾），依「多空狀態 × 動能區間 × 大盤在 60 日線上下」分組，
// 統計之後 5／20 天收盤報酬、20 天內最大跌幅、60／120 天內最高價漲幅的分布。輸出 data/stats.json（給網頁用）。
const fs = require('fs');
const { load, features, color } = require('./engine');
const M = load(); features(M); const { N, S, idx } = M;
const MOMB = [-0.15, -0.10, -0.05, 0, 0.05, 0.10, 0.15]; // 8 個區間
const momBucket = m => { let k = 0; while (k < MOMB.length && m >= MOMB[k]) k++; return k; };
const ST = { R: 0, C: 1, M: 2, G: 3 };
const cells = {};
const add = (key, rec) => { (cells[key] = cells[key] || []).push(rec); };
for (const s of S) {
  for (let i = s.first + 150; i < N - 1; i++) {
    if (!M.elig(s, i)) continue;
    const c = color(s, i); if (!c || !Number.isFinite(s.mom[i])) continue;
    const mk = idx[i] > M.TX60[i] ? 1 : 0;
    const C0 = s.rawC[i]; let ok = true; const rec = {};
    let maxH = 0, minL = 0;
    for (let j = i + 1; j <= Math.min(N - 1, i + 120); j++) {
      if (s.XD[j]) { ok = j > i + 20; break; } // 除權息或參考價重設：只保留之前的部分
      const h = s.rawH[j] / C0 - 1, l = s.rawL[j] / C0 - 1;
      maxH = Math.max(maxH, h); if (j <= i + 20) minL = Math.min(minL, l);
      if (j === i + 5) rec.r5 = s.rawC[j] / C0 - 1;
      if (j === i + 20) { rec.r20 = s.rawC[j] / C0 - 1; rec.dd20 = minL; }
      if (j === i + 60) rec.h60 = maxH;
      if (j === i + 120) rec.h120 = maxH;
    }
    if (!ok || rec.r20 === undefined) continue;
    add(`${ST[c]}_${momBucket(s.mom[i])}_${mk}`, rec);
  }
}
const q = (a, p) => { if (!a.length) return null; const k = (a.length - 1) * p, lo = Math.floor(k); return a[lo] + (a[Math.min(a.length - 1, lo + 1)] - a[lo]) * (k - lo); };
const PCT = [...Array(21).keys()].map(k => k / 20); // 0,5,...,100 百分位
const out = { built: new Date().toISOString().slice(0, 10), period: `${M.dates[0]}–${M.dates.at(-1)}`, momEdges: MOMB, states: ['多頭強', '多頭整理', '空頭反彈', '空頭'], cells: {} };
for (const [key, recs] of Object.entries(cells)) {
  const col = f => recs.map(r => r[f]).filter(v => v !== undefined).sort((a, b) => a - b);
  const r5 = col('r5'), r20 = col('r20'), dd20 = col('dd20'), h60 = col('h60'), h120 = col('h120');
  const r4 = x => x == null ? null : +x.toFixed(4);
  out.cells[key] = { n: recs.length,
    up5: r4(r5.filter(v => v > 0).length / r5.length), med5: r4(q(r5, 0.5)),
    up20: r4(r20.filter(v => v > 0).length / r20.length), med20: r4(q(r20, 0.5)), r20q: [0.1, 0.25, 0.5, 0.75, 0.9].map(p => r4(q(r20, p))),
    dd20q: [0.1, 0.25, 0.5].map(p => r4(q(dd20, p))),
    h60: h60.length > 30 ? PCT.map(p => r4(q(h60, p))) : null, h120: h120.length > 30 ? PCT.map(p => r4(q(h120, p))) : null };
}
fs.writeFileSync(__dirname + '/../data/stats.json', JSON.stringify(out));
console.log('cells', Object.keys(out.cells).length, 'total', Object.values(out.cells).reduce((a, c) => a + c.n, 0));
for (const k of ['3_0_0', '3_0_1', '3_2_0', '0_5_1', '0_7_1', '2_1_0']) { const c = out.cells[k]; if (c) console.log(k, c.n, 'up5', c.up5, 'med5', c.med5, 'up20', c.up20, 'med20', c.med20, 'h120 med', c.h120 && c.h120[10]); }
