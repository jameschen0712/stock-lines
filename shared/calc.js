// 三條線、K 線還原（伺服器端）：公式不放在網頁上，網頁只拿算好的結果來畫
  const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
const ema = (a, n) => { const k = 2 / (n + 1); const o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o.push(e); } return o; };

import { adjust2, makeCal } from './adjust2.js';

// 舊版減法還原（2026-12 以前網站用的；現在只給比較工具 tools/adj2_*.mjs 用）
function adjustSub(rows) {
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

// 外部事件表（web/hist/ev/<代號>.json 的 e：[[yymmdd 或 YYYY-MM-DD, 因子, 種類], ...]）→ adjust2 的 events（日期 → { f, kind }）
//   事件日這檔沒成交 → 移到下一個有成交的日子；事件在第一根（含）之前、或最後一根之後 → 不用；同一根多個事件 → 因子連乘
//   （和研究正式版 rs/agent13/build13.mjs 的接法相同）
const evDate = x => typeof x === 'number' || /^\d{6}$/.test(String(x)) ? (s => `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`)(String(x).padStart(6, '0')) : String(x).slice(0, 10);
function extEvents(rows, list) {
  const m = new Map(); if (!list || !list.length || !rows.length) return m;
  const D = rows.map(r => String(r.d).slice(0, 10));
  for (const e of list) { const d = evDate(e[0]), f = +e[1]; if (!(f > 0) || !Number.isFinite(f)) continue;
    let lo = 0, hi = D.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (D[mid] < d) lo = mid + 1; else hi = mid; } // 第一個 ≥ 事件日的
    if (lo >= D.length || lo === 0) continue;
    const z = m.get(D[lo]); if (z) { z.f *= f; z.kind += '+' + (e[2] || ''); } else m.set(D[lo], { f, kind: e[2] || '外部事件表' }); }
  return m;
}

// K 線還原（比例還原，shared/adjust2.js）：還原價＝原始價 × fa（fa＝這一天之後所有事件因子的連乘，最後一根＝1）
//   rows：照日期排序的原始日 K（{d,o,h,l,c,v,ref}；Yahoo 補的那幾天標 yf:1、盤中即時那一根標 live:1 並帶 Yahoo 平盤價當 ref）
//   opts：{ cal: 市場交易日（加權指數有的日子）, market: 'TWSE'|'TPEx', code, ev: 外部事件表（見 extEvents） }
//   輸出每根：o h l c 還原價、ro rh rl rc 原始價、v 還原量、rv 原始量、fa 因子、adj＝rc − c（相容用）、ev（事件日）
//   報酬一律用還原價相除（c[j] / c[i] − 1 就是含息報酬）
function adjust(rows, opts = {}) {
  const o = { ...opts }; if (o.cal && !o.cal.ix) o.cal = makeCal(o.cal, o.market);
  o.events = extEvents(rows, o.ev); delete o.ev;
  return adjust2(rows, o);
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


// 日 K（adjust 之後的）併成週 K（fa 取那一週最後一天的）：K 線圖的週線、週三線，以及每日更新的「新買點週三線」共用
//   週一的日期：同一週（和上一個週一相差不到 7 天）就不再轉字串（只省時間，結果相同）
function weekly(rows) { const out = []; let w = null, key = '', km = NaN;
  for (const r of rows) { const t = new Date(r.d + 'T00:00:00Z'); const mt = t - ((t.getUTCDay() + 6) % 7) * 864e5; const mon = mt === km ? key : new Date(mt).toISOString().slice(0, 10);
    if (mon !== key) { km = mt; if (w) out.push(w); key = mon; w = { ...r, ref: null }; } else { w.h = Math.max(w.h, r.h); w.l = Math.min(w.l, r.l); w.rh = Math.max(w.rh, r.rh); w.rl = Math.min(w.rl, r.rl); w.c = r.c; w.rc = r.rc; w.v += r.v; w.d = r.d; if (r.fa != null) w.fa = r.fa; } }
  if (w) out.push(w); return out; }

// 某一天收盤時的週三線（本週只用到那一天為止）：回傳 at(i) → { t, f, m }（rows 第 i 根那天；算不出來是 NaN）。和 compute(weekly(rows.slice(0, i + 1))) 的最後一根相同，只是不用每天重算整段
function weekAt(rows) {
  const mon = d => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return t - ((t.getUTCDay() + 6) % 7) * 864e5; };
  const W = weekly(rows), C = W.map(w => w.c), P = W.map(w => (w.h + w.l + w.c) / 3), IDX = new Map(W.map((w, q) => [mon(w.d), q])), k = 2 / 9, sum = (e, n) => { let s = 0; for (let x = e - n + 1; x <= e; x++) s += C[x]; return s; };
  const U = ema(P.map((v, i) => i ? Math.max(v - P[i - 1], 0) * W[i].v : 0), 8), D = ema(P.map((v, i) => i ? Math.max(P[i - 1] - v, 0) * W[i].v : 0), 8);
  return i => { const key = mon(rows[i].d), q = IDX.get(key); let h = -Infinity, l = Infinity, v = 0; for (let x = i; x >= 0 && mon(rows[x].d) === key; x--) { h = Math.max(h, rows[x].h); l = Math.min(l, rows[x].l); v += rows[x].v; }
    const c = rows[i].c, p = (h + l + c) / 3, u = q ? Math.max(p - P[q - 1], 0) * v * k + U[q - 1] * (1 - k) : 0, d = q ? Math.max(P[q - 1] - p, 0) * v * k + D[q - 1] * (1 - k) : 0, f = u / (u + d) - 0.5;
    return { t: q >= 143 ? c - (sum(q - 1, 71) + c) / 72 - (C[q - 72] - sum(q - 72, 72) / 72) : NaN, f: Number.isFinite(f) ? f : 0, m: q >= 25 ? c / ((sum(q - 1, 25) + c) / 26) - 1 : NaN }; };
}

export { adjust, adjustSub, extEvents, compute, sma, ema, weekly, weekAt };
