// 自動點位：波段高低點、壓力／支撐、趨勢線、黃金切割（伺服器算，網頁只畫）
// rows：還原後的 K 線（o,h,l,c）。只用「到 end 為止」的資料，不偷看未來（回測也用同一份）。
(function (G) {
  function pivots(rows, end, k = 8, minMove = 0.04) {
    const P = [];
    for (let i = k; i <= end - k; i++) {
      let isH = true, isL = true;
      for (let j = i - k; j <= i + k; j++) { if (rows[j].h > rows[i].h) isH = false; if (rows[j].l < rows[i].l) isL = false; if (!isH && !isL) break; }
      if (isH) P.push([i, rows[i].h, 'H']); if (isL) P.push([i, rows[i].l, 'L']);
    }
    // 高低點要交替；同方向連續出現時留比較極端的
    const A = [];
    for (const p of P) { const q = A[A.length - 1];
      if (q && q[2] === p[2]) { if ((p[2] === 'H' && p[1] >= q[1]) || (p[2] === 'L' && p[1] <= q[1])) A[A.length - 1] = p; }
      else A.push(p); }
    // 太小的波動（不到 minMove）合併掉
    const B = [];
    for (const p of A) { const q = B[B.length - 1];
      if (q && Math.abs(p[1] / q[1] - 1) < minMove) { if (B.length >= 2) { const r = B[B.length - 2]; if ((r[2] === 'H' && p[2] === 'H' && p[1] > r[1]) || (r[2] === 'L' && p[2] === 'L' && p[1] < r[1])) { B.pop(); B[B.length - 1] = p; } } continue; }
      B.push(p); }
    return B;
  }
  function levels(rows, end = rows.length - 1, look = 250) {
    if (!rows || end < 60) return null;
    const P = pivots(rows, end).filter(p => p[0] >= end - look);
    const c = rows[end].c; const out = { piv: P, sr: [], tl: [], fib: null };
    // 壓力／支撐：過去的波段高低點都算（前高跌破後會變支撐、前低漲破後會變壓力），1.5% 內合併，碰越多次越強
    const cl = [];
    for (const [i, p] of P) { const g = cl.find(x => Math.abs(x.p / p - 1) < 0.015); if (g) { g.p = (g.p * g.n + p) / (g.n + 1); g.n++; g.last = Math.max(g.last, i); } else cl.push({ p, n: 1, first: i, last: i }); }
    const above = cl.filter(x => x.p > c * 1.003).sort((a, b) => a.p - b.p).slice(0, 2).map(x => ({ ...x, kind: 'R' }));
    const below = cl.filter(x => x.p < c * 0.997).sort((a, b) => b.p - a.p).slice(0, 2).map(x => ({ ...x, kind: 'S' }));
    out.sr = [...above, ...below].map(x => ({ kind: x.kind, p: x.p, n: x.n, first: x.first, last: x.last }));
    // 趨勢線：最近兩個「越來越高的低點」連成上升線、「越來越低的高點」連成下降線；中間不能有收盤明顯穿過
    const line = (kind) => {
      const pts = P.filter(p => p[2] === kind); if (pts.length < 2) return null;
      for (let t = pts.length - 1; t >= 1; t--) {
        const [i2, p2] = pts[t], [i1, p1] = pts[t - 1]; if (end - i1 > look) break;
        if (kind === 'L' ? !(p2 > p1) : !(p2 < p1)) continue;
        const s = (p2 - p1) / (i2 - i1); let ok = true;
        for (let i = i1; i <= end; i++) { const v = p1 + s * (i - i1); if (kind === 'L' ? rows[i].c < v * 0.97 : rows[i].c > v * 1.03) { ok = false; break; } }
        const now = p1 + s * (end - i1); if (!ok || !(now > 0) || Math.abs(now / c - 1) > 0.2) continue;
        return { kind: kind === 'L' ? 'up' : 'dn', i1, p1, i2, p2, slope: s, now };
      }
      return null;
    };
    for (const t of [line('L'), line('H')]) if (t) out.tl.push(t);
    // 黃金切割：最近 120 根的最高、最低；上漲段量回檔位，下跌段量反彈位
    let hi = -Infinity, lo = Infinity, ih = 0, il = 0;
    for (let i = Math.max(0, end - 119); i <= end; i++) { if (rows[i].h > hi) { hi = rows[i].h; ih = i; } if (rows[i].l < lo) { lo = rows[i].l; il = i; } }
    if (hi > lo * 1.08) { const up = ih > il; const R = [0.382, 0.5, 0.618];
      out.fib = { up, i0: up ? il : ih, p0: up ? lo : hi, i1: up ? ih : il, p1: up ? hi : lo, lv: R.map(r => [r, up ? hi - (hi - lo) * r : lo + (hi - lo) * r]) }; }
    return out;
  }
  const X = { pivots, levels };
  if (typeof module !== 'undefined' && module.exports) module.exports = X;
  G.Levels = X;
})(typeof globalThis !== 'undefined' ? globalThis : this);
