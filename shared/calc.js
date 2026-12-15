// 三條線、K 線還原（伺服器端）：公式不放在網頁上，網頁只拿算好的結果來畫
  const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
const ema = (a, n) => { const k = 2 / (n + 1); const o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o.push(e); } return o; };

function adjust(rows) {
  const n = rows.length, gap = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const pc = rows[i - 1].c, r = rows[i];
    let g = 0;
    if (r.ref != null && r.ref > 0) g = pc - r.ref;
    else if (r.c / pc < 0.6) { const k = Math.round(pc / r.c); if (k >= 2) g = pc * (1 - 1 / k); } // 沒有參考價的分割
    if (Math.abs(g) > 0.011 && g > 0) gap[i] = g; // 只處理參考價往下調（配息、配股、分割）
  }
  const out = new Array(n); let A = 0;
  for (let i = n - 1; i >= 0; i--) { const r = rows[i]; out[i] = { ...r, ro: r.o, rh: r.h, rl: r.l, rc: r.c, o: r.o - A, h: r.h - A, l: r.l - A, c: r.c - A, adj: A }; A += gap[i]; }
  return out;
}

// 三條線
//   趨勢：X = 收盤 − 72 日均線；趨勢 = X − 72 天前的 X
//   動能：收盤相對 26 日均線的乖離
//   資金：成交量加權的漲跌力道比（8 日指數平均）
function compute(rows) {
  const C = rows.map(r => r.c);
  const m26 = sma(C, 26), m72 = sma(C, 72);
  const mom = C.map((v, i) => v / m26[i] - 1);
  const X = C.map((v, i) => v - m72[i]);
  const trend = X.map((v, i) => i >= 72 ? v - X[i - 72] : NaN);
  const P = rows.map(r => (r.h + r.l + r.c) / 3);
  const up = P.map((v, i) => i ? Math.max(v - P[i - 1], 0) * rows[i].v : 0), dn = P.map((v, i) => i ? Math.max(P[i - 1] - v, 0) * rows[i].v : 0);
  const U = ema(up, 8), D = ema(dn, 8);
  const flow = U.map((u, i) => { const q = u / (u + D[i]) - 0.5; return Number.isFinite(q) ? q : 0; });
  const shortUp = C.map((_, i) => Number.isFinite(mom[i]) ? (mom[i] > 0 || (trend[i] > 0 && flow[i] > 0)) : null);
  // 狀態：0 多頭強、1 多頭整理、2 空頭反彈、3 空頭
  const state = shortUp.map((s, i) => s === null || !Number.isFinite(trend[i]) ? null : (trend[i] > 0 ? (s ? 0 : 1) : (s ? 2 : 3)));
  const sig = shortUp.map((s, i) => i && s !== null && shortUp[i - 1] !== null && s !== shortUp[i - 1] ? (s ? 'buy' : 'sell') : null);
  return { trend, flow, mom, state, sig, m26 };
}


// 日 K（adjust 之後的）併成週 K：K 線圖的週線、週三線，以及每日更新的「新買點週三線」共用
function weekly(rows) { const out = []; let w = null, key = '';
  for (const r of rows) { const t = new Date(r.d + 'T00:00:00Z'); const mon = new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    if (mon !== key) { if (w) out.push(w); key = mon; w = { ...r, ref: null }; } else { w.h = Math.max(w.h, r.h); w.l = Math.min(w.l, r.l); w.rh = Math.max(w.rh, r.rh); w.rl = Math.min(w.rl, r.rl); w.c = r.c; w.rc = r.rc; w.v += r.v; w.d = r.d; } }
  if (w) out.push(w); return out; }

export { adjust, compute, sma, ema, weekly };
