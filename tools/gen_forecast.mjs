// 產生 shared/data/forecast.json：K 線圖下方「歷史相似情況」扇形範圍圖用的統計（依個股波動度縮放版）。
//
// 資料：研究用的 /home/claude/rs/bin（2015-01-05 ～ 2026-12-11 上市櫃日線：c/h/l/v/r(參考價)，meta.json 的 dates/codes/ix(加權指數)），
//       和研究員 agent11/fc3.c 用的是同一份。這裡從原始檔重算，不依賴研究員的快取：
//   還原價 TRI（含息）：同 rs/agent/prep.mjs「修正版 TRI」（停牌後用最後有效收盤接續；參考價往下調＝配息配股，報酬含息）
//   20 日波動度 vol20：同 rs/agent/prep.mjs——第 i 天往回 20 個日報酬（TRI[q]/TRI[q-1]-1，q=i-19..i）的母體標準差，至少 15 個有效報酬
//   20 日均成交值 val：原始收盤×成交量的 20 日平均
//   多空狀態、動能：同 rs/agent2/prep.mjs（網站 shared/calc.js 同一套三條線；動能＝收盤/26日均-1）
//   大盤位置：加權指數 > 60 日平均
// 樣本（同 fc3.c）：四位數普通股（1xxx–9xxx）、上市滿 150 個交易日之後、TRI>0、20 日均成交值 ≥ 2,000 萬、狀態與動能算得出來、vol20>0。
// 分組：多空狀態(4) × 動能區間(8，邊界 -15%,-10%,-5%,0,5%,10%,15%) × 大盤在 60 日線上下(2)；
//       全期樣本 < MINN 的格子不單獨存，用同狀態、同大盤位置的「x」格（該狀態全部動能合併）。
// 每格存的是「d 天後報酬 ÷ 當時 vol20^0.65」的分位數（7.5、25、50、75、92.5%）、上漲比例、樣本數；
// 網站畫的時候乘回這檔股票現在的 vol20^0.65（shared/forecast.js）。0.65 次方：研究員 fc3.c 測過，各波動度組覆蓋率最接近。
//
//   node tools/gen_forecast.mjs          產生 shared/data/forecast.json（全期資料）並附上走前驗證結果
//   node tools/gen_forecast.mjs --wf     只跑走前驗證，印出覆蓋率表（不寫檔）
// 走前驗證（同 fc3.c）：2017–2026 每一年，只用「年初以前已經看得到 d 天結果」的樣本算分位數，測當年每一個樣本。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const B = '/home/claude/rs/bin/';
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../shared/data/forecast.json');
const WF_ONLY = process.argv.includes('--wf');
const ALPHA = 0.65, MINN = 500, WF_MIN = 200;
const DAYS = [1, 2, 3, 5, 7, 10, 15, 20, 25, 30, 40, 50, 60];
const LO = +(process.env.FC_LO || 0.09); const QS = [LO, 0.25, 0.5, 0.75, 1 - LO];
const MOME = [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15];

const M = JSON.parse(fs.readFileSync(B + 'meta.json')); const N = M.dates.length, S = M.codes.length;
const ld = k => new Float32Array(fs.readFileSync(B + k + '.f32').buffer.slice(0));
const c = ld('c'), h = ld('h'), l = ld('l'), v = ld('v'), r = ld('r');
const IX = M.ix, IX60 = new Float64Array(N).fill(NaN);
for (let i = 59; i < N; i++) { let s = 0; for (let k = i - 59; k <= i; k++) s += IX[k]; IX60[i] = s / 60; }
const okCode = M.codes.map(x => /^[1-9]\d{3}$/.test(x));

// ---- 每一檔：TRI、val、vol20、狀態、動能 ----
const TRI = new Float64Array(N * S).fill(NaN), VAL = new Float64Array(N * S).fill(NaN), VOL = new Float64Array(N * S).fill(NaN);
const MOM = new Float32Array(N * S).fill(NaN), ST = new Int8Array(N * S).fill(-1);
for (let j = 0; j < S; j++) {
  const raw = new Float64Array(N), gap = new Float64Array(N), adj = new Float64Array(N), tri = new Float64Array(N).fill(NaN); let pc = NaN;
  for (let i = 0; i < N; i++) { raw[i] = c[i * S + j] > 0 ? c[i * S + j] : NaN; if (!(raw[i] > 0)) continue;
    if (pc > 0) { const R = r[i * S + j]; let g = 0; if (R > 0) g = pc - R; else if (raw[i] / pc < 0.6) { const k = Math.round(pc / raw[i]); if (k >= 2) g = pc * (1 - 1 / k); } if (g > 0.011) gap[i] = g; } pc = raw[i]; }
  let A = 0; for (let i = N - 1; i >= 0; i--) { adj[i] = raw[i] - A; A += gap[i]; }
  let t = NaN, lv = -1; for (let i = 0; i < N; i++) { if (!(raw[i] > 0)) continue; if (lv < 0) { t = 1; tri[i] = 1; lv = i; continue; }
    let x = (raw[i] + gap[i]) / raw[lv] - 1; if (!(Math.abs(x) < 0.6)) x = adj[i] / adj[lv] - 1; if (!(Math.abs(x) < 0.6)) x = 0; t *= 1 + x; tri[i] = t; lv = i; }
  for (let i = 0; i < N; i++) TRI[i * S + j] = tri[i];
  { let s = 0; const q = []; for (let i = 0; i < N; i++) { const x = raw[i] > 0 ? raw[i] * (v[i * S + j] || 0) : NaN; q.push(x); s += Number.isFinite(x) ? x : 0; if (q.length > 20) { const y = q.shift(); s -= Number.isFinite(y) ? y : 0; } if (q.length === 20 && q.every(Number.isFinite)) VAL[i * S + j] = s / 20; } }
  for (let i = 20; i < N; i++) { let s = 0, s2 = 0, n = 0; for (let q = i - 19; q <= i; q++) { const x = tri[q] / tri[q - 1] - 1; if (Number.isFinite(x)) { s += x; s2 += x * x; n++; } } if (n >= 15) VOL[i * S + j] = Math.sqrt(s2 / n - (s / n) ** 2); }
  // 三條線（只用有交易的天數）
  const ix = []; for (let i = 0; i < N; i++) if (tri[i] > 0 && c[i * S + j] > 0) ix.push(i); const n = ix.length; if (n < 150) continue;
  const Cc = new Float64Array(n), P = new Float64Array(n), V = new Float64Array(n);
  for (let q = 0; q < n; q++) { const i = ix[q], k = i * S + j, f = tri[i] / c[k]; Cc[q] = tri[i]; const H = (h[k] > 0 ? h[k] : c[k]) * f, L = (l[k] > 0 ? l[k] : c[k]) * f; P[q] = (H + L + Cc[q]) / 3; V[q] = v[k] || 0; }
  const sma = (a, m) => { const o = new Float64Array(n).fill(NaN); let s = 0; for (let q = 0; q < n; q++) { s += a[q]; if (q >= m) s -= a[q - m]; if (q >= m - 1) o[q] = s / m; } return o; };
  const m26 = sma(Cc, 26), m72 = sma(Cc, 72); const X = new Float64Array(n); for (let q = 0; q < n; q++) X[q] = Cc[q] - m72[q];
  const kk = 2 / 9; let U = 0, D = 0;
  for (let q = 0; q < n; q++) { const up = q ? Math.max(P[q] - P[q - 1], 0) * V[q] : 0, dn = q ? Math.max(P[q - 1] - P[q], 0) * V[q] : 0; U = q ? up * kk + U * (1 - kk) : up; D = q ? dn * kk + D * (1 - kk) : dn;
    let f = U / (U + D) - 0.5; if (!Number.isFinite(f)) f = 0; const mo = Cc[q] / m26[q] - 1; const tr = q >= 72 ? X[q] - X[q - 72] : NaN; const k = ix[q] * S + j;
    MOM[k] = mo; if (Number.isFinite(mo) && Number.isFinite(tr)) { const su = mo > 0 || (tr > 0 && f > 0); ST[k] = tr > 0 ? (su ? 0 : 1) : (su ? 2 : 3); } }
}

// ---- 樣本 ----
const momb = m => { let k = 0; while (k < MOME.length && m >= MOME[k]) k++; return k; };
const HD = DAYS.length; let cap = 4e6, ne = 0;
let Ei = new Int32Array(cap), Eb = new Int16Array(cap), Ev = new Float32Array(cap), Er = new Float32Array(cap * HD);
for (let i = 150; i < N; i++) { const a = IX[i] > IX60[i] ? 1 : 0;
  for (let j = 0; j < S; j++) { if (!okCode[j]) continue; const k = i * S + j; if (!(TRI[k] > 0 && c[k] > 0 && VAL[k] >= 2e7)) continue;
    const st = ST[k]; if (st < 0 || !Number.isFinite(MOM[k]) || !(VOL[k] > 0)) continue;
    if (ne >= cap) throw new Error('cap');
    Ei[ne] = i; Eb[ne] = st * 18 + momb(MOM[k]) * 2 + a; Ev[ne] = VOL[k];
    for (let d = 0; d < HD; d++) { const ii = i + DAYS[d]; const b2 = ii < N ? TRI[ii * S + j] : NaN; Er[ne * HD + d] = b2 > 0 ? b2 / TRI[k] - 1 : NaN; }
    ne++; } }
console.error('樣本', ne);
const keyOf = b => { const st = Math.floor(b / 18), kk = (b % 18) >> 1, a = b & 1; return `${st}_${kk}_${a}`; };
const xOf = b => { const st = Math.floor(b / 18), a = b & 1; return `${st}_x_${a}`; };
// 格子：全期（20 天報酬算得出來的）樣本數 ≥ MINN 才單獨存
const cnt = {}; const d20 = DAYS.indexOf(20);
for (let e = 0; e < ne; e++) if (Number.isFinite(Er[e * HD + d20])) cnt[keyOf(Eb[e])] = (cnt[keyOf(Eb[e])] || 0) + 1;
const KEEP = new Set(Object.keys(cnt).filter(k => cnt[k] >= MINN));
const cellsOf = b => [KEEP.has(keyOf(b)) ? keyOf(b) : null, xOf(b)]; // 自己的格子（可能沒有）、x 格

const qpick = (arr, m, p) => arr[Math.round((m - 1) * p)];
// 用 [0, upto) 的樣本（第 d 個天數、且 i+DAYS[d] < T0）算每格分位數
function build(T0, dList, minN) {
  const out = {};
  for (const d of dList) { const H = DAYS[d]; const bags = {};
    for (let e = 0; e < ne; e++) { if (Ei[e] + H >= T0) break; const x = Er[e * HD + d]; if (!Number.isFinite(x)) continue; const y = x / Math.pow(Ev[e], ALPHA);
      for (const k of cellsOf(Eb[e])) if (k) { const g = bags[k] || (bags[k] = { a: [], up: 0 }); g.a.push(y); g.up += x > 0; } }
    for (const [k, g] of Object.entries(bags)) { const m = g.a.length; if (m < minN) continue; const A = Float32Array.from(g.a).sort();
      const o = out[k] || (out[k] = { n: 0, q: [], up: [] }); o.q[d] = QS.map(p => qpick(A, m, p)); o.up[d] = g.up / m; if (d === d20 || !o.n) o.n = m; } }
  return out;
}

// ---- 走前驗證 ----
const YR = M.dates.map(s => +s.slice(0, 4)); const y0 = y => { let x = 0; while (x < N && YR[x] < y) x++; return x; };
function walkForward() {
  const TEST = [5, 10, 20].map(x => DAYS.indexOf(x));
  // 波動度三分位（全部樣本）
  const vs = Float32Array.from(Ev.subarray(0, ne)).sort(); const t1 = vs[Math.floor(ne / 3)], t2 = vs[Math.floor(2 * ne / 3)];
  const Z = {}; const acc = (key, hit, hitOld, inner, dir) => { const z = Z[key] || (Z[key] = { n: 0, c: 0, cOld: 0, c50: 0, dir: 0 }); z.n++; z.c += hit; z.cOld += hitOld; z.c50 += inner; z.dir += dir; };
  const QOLD = [0.1, 0.25, 0.5, 0.75, 0.9];
  for (let y = 2017; y <= 2026; y++) { const T0 = y0(y), T1 = y0(y + 1);
    const F = build(T0, TEST, WF_MIN);
    // 舊版（不分波動、10–90）也一起算，方便對照
    const FO = {}; for (const d of TEST) { const H = DAYS[d]; const bags = {}; for (let e = 0; e < ne; e++) { if (Ei[e] + H >= T0) break; const x = Er[e * HD + d]; if (!Number.isFinite(x)) continue; for (const k of cellsOf(Eb[e])) if (k) (bags[k] = bags[k] || []).push(x); }
      for (const [k, a] of Object.entries(bags)) { if (a.length < WF_MIN) continue; const A = Float32Array.from(a).sort(); (FO[k] = FO[k] || {})[d] = QOLD.map(p => qpick(A, A.length, p)); } }
    for (let e = 0; e < ne; e++) { if (Ei[e] < T0) continue; if (Ei[e] >= T1) break;
      const [own, xk] = cellsOf(Eb[e]); const per = y >= 2021 ? '後段2021-26' : '前段2017-20', tc = Ev[e] < t1 ? '低波動' : Ev[e] < t2 ? '中波動' : '高波動'; const s = Math.pow(Ev[e], ALPHA);
      for (const d of TEST) { const x = Er[e * HD + d]; if (!Number.isFinite(x)) continue;
        const k = own && F[own] && F[own].q[d] ? own : (F[xk] && F[xk].q[d] ? xk : null); if (!k) continue; const q = F[k].q[d];
        const ko = own && FO[own] && FO[own][d] ? own : xk; const qo = FO[ko] && FO[ko][d]; if (!qo) continue;
        const hit = x >= q[0] * s && x <= q[4] * s ? 1 : 0, inner = x >= q[1] * s && x <= q[3] * s ? 1 : 0, hitOld = x >= qo[0] && x <= qo[4] ? 1 : 0, dir = (F[k].up[d] > 0.5) === (x > 0) ? 1 : 0;
        for (const key of [`${DAYS[d]}|全部|全部`, `${DAYS[d]}|${per}|全部`, `${DAYS[d]}|全部|${tc}`, `${DAYS[d]}|${per}|${tc}`]) acc(key, hit, hitOld, inner, dir); } }
    console.error('走前', y, '完成'); }
  return { Z, t1, t2 };
}

const P1 = x => (x * 100).toFixed(1);
const wf = walkForward();
console.log(`\n走前驗證（2017–2026 逐年，只用當年以前的資料；波動度三分位界線 vol20=${P1(wf.t1)}%／${P1(wf.t2)}%）`);
console.log('| 天數 | 期間 | 波動 | 樣本 | 新版 7.5–92.5 覆蓋% | 新版 25–75 覆蓋% | 舊版(不分波動)10–90 覆蓋% | 上漲比例>50% 猜方向命中% |\n|---|---|---|---|---|---|---|---|');
for (const H of [5, 10, 20]) for (const per of ['全部', '前段2017-20', '後段2021-26']) for (const tc of ['全部', '低波動', '中波動', '高波動']) { const z = wf.Z[`${H}|${per}|${tc}`]; if (!z) continue;
  console.log(`| ${H} | ${per} | ${tc} | ${z.n} | ${P1(z.c / z.n)} | ${P1(z.c50 / z.n)} | ${P1(z.cOld / z.n)} | ${P1(z.dir / z.n)} |`); }
if (WF_ONLY) process.exit(0);

// ---- 全期統計檔 ----
const ALL = build(N + 100, DAYS.map((_, d) => d), 1);
const r3 = x => Math.round(x * 1000) / 1000;
const cells = {}; for (const k of Object.keys(ALL).sort()) { if (!(KEEP.has(k) || k.includes('_x_'))) continue; const o = ALL[k]; if (DAYS.some((_, d) => !o.q[d])) continue;
  cells[k] = { n: o.n, q: o.q.map(a => a.map(r3)), up: o.up.map(x => Math.round(x * 1000) / 1000) }; }
const z20 = wf.Z['20|全部|全部'];
const J = { built: new Date().toISOString().slice(0, 10), period: `${M.dates[0]}–${M.dates.at(-1)}`, alpha: ALPHA,
  note: 'q 是「報酬 ÷ 當時 20 日波動度^alpha」的分位數；用的時候乘回這檔現在的 20 日波動度^alpha。20 日波動度＝最近 20 個日報酬（還原價）的母體標準差。',
  wf: { from: 2017, to: 2026, cover: Math.round(z20.c / z20.n * 1000) / 1000, dir: Math.round(z20.dir / z20.n * 1000) / 1000 },
  momEdges: MOME, days: DAYS, q: QS, cells };
fs.writeFileSync(OUT, JSON.stringify(J));
console.log(`\n寫入 ${OUT}：${Object.keys(cells).length} 格，${fs.statSync(OUT).size} bytes；20 天走前覆蓋 ${P1(J.wf.cover)}%、方向命中 ${P1(J.wf.dir)}%`);
