// GET /api/lines?code=2454&tf=d&until=2025-10-01&n=300&sim=mid&simn=20
// 伺服器算好三條線、K 線顏色、賣點、歷史相似情況，網頁只負責畫圖（公式不放在網頁上）
//   tf：d 日、w 週、1m/5m/15m/30m/60m 分 K（分 K 來自 Yahoo）
//   until：只用到這天為止的資料（歷史練習用；這時候不接 Yahoo）
//   sim：在最後面接上模擬的後續 K 棒（bear/mid/bull/rand），simn 根
import * as Y from '../../shared/yahoo.js';
import { authorized } from '../../shared/edgeauth.js';
import { vdb } from '../../shared/vtrade.js';
import { adjust, compute } from '../../shared/calc.js';
import '../../shared/sellsig.js';
const SellSig = globalThis.SellSig;
const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null, r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null;

async function dbRows(D, code, from, until) {
  const out = []; for (let f = 0; f < 5000; f += 1000) {
    const q = code === 't00' ? `index_daily?select=d,o,h,l,c,v&d=gte.${from}${until ? `&d=lte.${until}` : ''}&order=d&offset=${f}&limit=1000`
      : `prices?select=d,o,h,l,c,v,ref&code=eq.${encodeURIComponent(code)}&d=gte.${from}${until ? `&d=lte.${until}` : ''}&order=d&offset=${f}&limit=1000`;
    const r = await D.get(q); out.push(...r); if (r.length < 1000) break;
  }
  return out;
}
// 2025 年以前的行情放在靜態檔 /hist/<代號>.json（資料庫免費方案容量有限）
const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
// 靜態檔只在重新部署時才會變（重新部署會換新的 isolate），同一個 isolate 內讀一次就記住原始 JSON（約 100 檔，一檔約 0.2 MB），每次照樣轉成新的資料列
const HIST = new Map();
async function histJ(env, request, code) {
  if (HIST.has(code)) { const v = HIST.get(code); HIST.delete(code); HIST.set(code, v); return v; }
  const r = await env.ASSETS.fetch(new URL(`/hist/${code === 't00' ? '_t00' : code}.json`, request.url));
  if (!r.ok) { if (r.status !== 404) throw new Error('hist ' + r.status); HIST.set(code, null); return null; } // 讀取失敗（不是沒有檔案）不記住，下次再讀
  const j = await r.json(); HIST.set(code, j); if (HIST.size > 100) HIST.delete(HIST.keys().next().value); return j;
}
async function hist(env, request, code) {
  try { if (!env.ASSETS || !/^[0-9A-Za-z]{2,7}$/.test(code)) return null; const j = await histJ(env, request, code); if (!j) return null;
    return j.d.map((d, i) => code === 't00' ? { d: ymd(d), c: j.c[i] } : { d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] }); } catch (e) { return null; }
}
async function paged(D, q) { const out = []; for (let f = 0; f < 6000; f += 1000) { const r = await D.get(`${q}&offset=${f}&limit=1000`); out.push(...r); if (r.length < 1000) break; } return out; }
function weekly(rows) { const out = []; let w = null, key = '';
  for (const r of rows) { const t = new Date(r.d + 'T00:00:00Z'); const mon = new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    if (mon !== key) { if (w) out.push(w); key = mon; w = { ...r, ref: null }; } else { w.h = Math.max(w.h, r.h); w.l = Math.min(w.l, r.l); w.rh = Math.max(w.rh, r.rh); w.rl = Math.min(w.rl, r.rl); w.c = r.c; w.rc = r.rc; w.v += r.v; w.d = r.d; } }
  if (w) out.push(w); return out; }

// 歷史相似情況（統計資料只放在伺服器）
import { fcKey, fcCell } from '../../shared/forecast.js';
import FP from '../../shared/data/forecast_paths.json';
function ghost(rows, P, which, n) {
  const k = which === 'rand' ? Math.floor(Math.random() * P.length) : ({ bear: 4, mid: 10, bull: 16 })[which] ?? 10; const a = P[k];
  const last = rows.at(-1); const c0 = last.c, rc0 = last.rc ?? last.c; const v20 = rows.slice(-20).reduce((x, r) => x + (+r.v || 0), 0) / 20;
  const out = []; let t = Date.parse(String(last.d).slice(0, 10) + 'T00:00:00Z');
  for (let j = 0; j < Math.min(n, a.length / 5); j++) { do { t += 864e5; } while ([0, 6].includes(new Date(t).getUTCDay()));
    const [o, h, l, c, v] = a.slice(j * 5, j * 5 + 5).map((x, m) => m < 4 ? x / 1000 : x / 10);
    out.push({ d: new Date(t).toISOString().slice(0, 10), o: c0 * (1 + o), h: c0 * (1 + h), l: c0 * (1 + l), c: c0 * (1 + c), ro: rc0 * (1 + o), rh: rc0 * (1 + h), rl: rc0 * (1 + l), rc: rc0 * (1 + c), v: v * v20, ref: null, adj: 0, ghost: true }); }
  return out;
}

// 精簡格式（網頁送 z=1 才用；web/linesapi.js 的 LinesUnpack 還原成原本的格式）：
//   數值欄改成「整數的差分」，日期改成「隔幾天」，原始價用「還原價＋還原差」推回。
//   每一個值都先用網頁還原的同一個算式驗證，還原後和原本不完全相同的，就把原本的值原樣附上（x）。
const zNum = (A, cand) => { let best = null;
  for (const [s, mul] of cand) { const dec = m => mul ? m * mul : m / s; const z = new Array(A.length), x = {}; let p = 0, nx = 0;
    for (let i = 0; i < A.length; i++) { const v = A[i]; if (v === null || v === undefined) { z[i] = null; continue; }
      const m = typeof v === 'number' ? (mul ? Math.round(v / mul) : Math.round(v * s)) : NaN;
      if (Number.isSafeInteger(m) && Number.isSafeInteger(m - p) && dec(m) === v) { z[i] = m - p; p = m; } else { z[i] = null; x[i] = v; nx++; } }
    if (!best || nx < best.nx) best = { nx, o: { ...(mul ? { u: mul } : { s }), z, ...(nx ? { x } : {}) } }; if (!nx) break; }
  return best.o; };
const zDate = A => { if (!A.length || !A.every(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))) return A;
  let p = Date.parse(A[0] + 'T00:00:00Z'); if (!Number.isFinite(p)) return A; const g = [];
  for (const d of A) { const t = Date.parse(d + 'T00:00:00Z'); const k = Math.round((t - p) / 864e5); if (!Number.isFinite(k) || k < 0) return A; g.push(k); p += k * 864e5; if (new Date(p).toISOString().slice(0, 10) !== d) return A; }
  return { t0: A[0], g }; };
const zSparse = A => { const m = {}; A.forEach((v, i) => { if (v !== null && v !== undefined) m[i] = v; }); return { sp: A.length, m }; };
// 參考價幾乎都等於前一天的原始收盤：p＝等於前一根 rc、-＝沒有、x＝原樣附在 m
const zRef = (A, RC) => { const m = {}; let t = ''; A.forEach((v, i) => { if (v === null || v === undefined) t += '-'; else if (i > 0 && RC[i - 1] === v) t += 'p'; else { t += 'x'; m[i] = v; } }); return { pr: t, m }; };
const zState = A => A.every(v => v === null || v === 0 || v === 1 || v === 2 || v === 3) ? { st: A.map(v => v === null ? '-' : String(v)).join('') } : A;
const P2 = [[100]], P4 = [[1e4]];
const zr2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null; // 和 r2 相同（網頁還原用同一個算式）
function packRows(RO) {
  const k = Object.keys(RO[0]).filter(q => q !== 'ghost'); const sig = k.join(',');
  if (!RO.every(r => Object.keys(r).filter(q => q !== 'ghost').join(',') === sig)) return null;
  const col = q => RO.map(r => r[q]); const c = {}, x = {}, g = [];
  const RAW = [['ro', 'o'], ['rh', 'h'], ['rl', 'l'], ['rc', 'c']], rawOK = RAW.every(([a, b]) => k.includes(a) && k.includes(b)) && k.includes('adj');
  for (const q of k) {
    if (q === 'd') c.d = zDate(col('d'));
    else if (rawOK && RAW.some(([a]) => a === q)) continue;
    else if (q === 'v') c.v = zNum(col('v'), [[0, 1000], [0, 1]]);
    else if (q === 'ref') c.ref = rawOK ? zRef(col('ref'), col('rc')) : zSparse(col('ref'));
    else c[q] = zNum(col(q), P2);
  }
  RO.forEach((r, i) => { if (r.ghost) g.push(i); if (rawOK) { const e = RAW.map(([a, b]) => (r[b] === null || r.adj === null) ? null : zr2(r[b] + r.adj));
    if (RAW.some(([a], j) => e[j] !== r[a])) x[i] = RAW.map(([a]) => r[a]); } });
  return { n: RO.length, k, raw: rawOK ? 1 : 0, c, x, g, gv: RO.find(r => r.ghost)?.ghost ?? null };
}
function pack(o) {
  try { if (!Array.isArray(o.rows) || !o.rows.length) return o; const R = packRows(o.rows); if (!R) return o;
    const out = { z: 1 }; for (const key of Object.keys(o)) {
      if (key === 'rows') out.R = R;
      else if (key === 'idx' && Array.isArray(o.idx)) out.idx = zNum(o.idx, P2);
      else if (key === 'L' && o.L) out.L = { ...Object.fromEntries(Object.entries(o.L).map(([q, A]) => [q, !Array.isArray(A) ? A : q === 'state' ? zState(A) : q === 'sig' ? zSparse(A) : q === 'm26' ? zNum(A, P2) : zNum(A, P4)])) };
      else out[key] = o[key]; }
    return out; } catch (e) { return o; }
}
// 突破新高策略的買賣點（日 K）：抽成函式，週 K 也直接用已讀進來的日 K 算（不用再呼叫一次自己）
// 日期（brk.b／brk.s 的 key）一律是「訊號日」（收盤出現買點／賣點的那天）；成交在隔天開盤：brk.bp／brk.sp 是那一筆的實際成交價（隔天開盤的原始價；還沒有隔天資料的不給），brk.sw 是賣出原因（m2060／weak2／weakma，和模擬帳號同一組代碼）
function brkCalc(rows, L, E, idx) { const brk = { b: {}, s: {}, sw: {}, bp: {}, sp: {} }; const C = rows.map(r => r.c);
      // 訊號日 i 的成交價：隔天開盤（a 還原尺度、r 當時實際股價、i 成交那根）；訊號日是最後一根（隔天還沒有資料）時，先用訊號日收盤暫代（nx = 0）
      const px = i => { const n = i + 1 < E ? rows[i + 1] : null; return n && Number.isFinite(n.o) && (n.ro ?? n.o) > 0 ? { a: n.o, r: n.ro ?? n.o, i: i + 1, nx: 1 } : { a: C[i], r: rows[i].rc ?? C[i], i, nx: 0 }; };
      const ma = (A, n, i) => { if (i < n - 1) return NaN; let t = 0; for (let k = i - n + 1; k <= i; k++) { if (!Number.isFinite(A[k])) return NaN; t += A[k]; } return t / n; };
      const IXv = idx.map(v => Number.isFinite(v) ? v : NaN); let holding = false, b0 = -1, pk = -Infinity, e0 = null;
      for (let i = 61; i < E; i++) { const m60 = ma(C, 60, i), m20 = ma(C, 20, i), p20 = ma(C, 20, i - 1), p60 = ma(C, 60, i - 1); const ok = true, stop = false; // 圖上買賣點只看個股自己的 K 線（大盤濾網由使用者自己判斷，今日操作／雷達另外提醒）
        const hi = k => { let h = -Infinity; for (let q = k - 20; q < k; q++) h = Math.max(h, C[q]); return C[k] > h && C[k] > ma(C, 60, k) && ma(C, 20, k) > ma(C, 60, k) && L.state[k] !== 2; }; // K 棒還在空頭反彈的突破不算買點
        if (!holding && ok && hi(i)) { brk.b[rows[i].d] = 1; holding = true; b0 = i; pk = -Infinity; e0 = null; }
        else if (holding) { if (!e0) e0 = px(b0); pk = Math.max(pk, C[i]); const g = (pk - e0.a) / e0.r; // 買進後最高曾賺（和回測同一個定義）：買進價是訊號隔天的開盤價，最高收盤從買進那天起算
          const big = g >= 0.3 && L.state[i] === 1 && L.state[i - 1] === 1; // (乙) 賺過 30% 後：K 棒連 2 天多頭整理（多頭轉弱）就賣
          const wk = g >= 0.5 && C[i] < m20 && L.state[i] !== 0 && C[i - 1] < p20 && L.state[i - 1] !== 0; // (丙) 賺過 50% 後：連 2 天「收盤低於 20 日線、K 棒不是多頭強」就賣
          if (m20 < m60 || stop || big || wk) { brk.s[rows[i].d] = 1; brk.sw[rows[i].d] = m20 < m60 ? 'm2060' : big ? 'weak2' : 'weakma'; holding = false; } } }
      for (const [M, P] of [[brk.b, brk.bp], [brk.s, brk.sp]]) for (let i = 61; i < E; i++) if (M[rows[i].d]) { const p = px(i); if (p.nx) P[rows[i].d] = r2(p.r); }
      // 突破但月線還在季線下（還不是買點）：只標每段的第一天，讓使用者看得到它在突破
      brk.w = {}; { let hold2 = false, prevW = false; for (let i = 61; i < E; i++) { const d = rows[i].d; if (brk.b[d]) hold2 = true; else if (brk.s[d]) hold2 = false;
        let h = -Infinity; for (let q = i - 20; q < i; q++) h = Math.max(h, C[q]); const w = !hold2 && !brk.b[d] && C[i] > h && C[i] > ma(C, 60, i) && !(ma(C, 20, i) > ma(C, 60, i));
        if (w && !prevW) brk.w[d] = 1; prevW = w || (prevW && !hold2 && C[i] > ma(C, 60, i)); } }
      // 週線三線：每一天看「上一週已收完」的週 K 三線是否都翻多（2026-12 反推：突破新高＋週三線翻多，變大波段的機率是隨便一天的 1.36 倍）
      try { const W = weekly(rows.slice(0, E)), LW = compute(W); const w3 = q => q >= 0 && LW.trend[q] > 0 && LW.flow[q] > 0 && LW.mom[q] > 0;
        const wkOf = d => { const t = new Date(d.slice(0, 10) + 'T00:00:00Z'); return new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
        const WK = W.map(w => wkOf(w.d)); const idxW = new Map(WK.map((k, q) => [k, q])); brk.wk = {};
        brk.nw = {}; for (const d of [...Object.keys(brk.b), ...Object.keys(brk.w)]) { const q = idxW.get(wkOf(d)); if (q != null) { brk.wk[d] = w3(q - 1) ? 1 : 0; if (q < 150 && rows[0].d > '2015-02-01') brk.nw[d] = 1; } } // 資料從 2015 年初就有的，是更早上市的老股票 // 上市不到約 3 年（150 週）的突破：回測每筆平均只有約 3%，標「新股」
        { const k = E - 1, off = (rows[k].rc ?? C[k]) - C[k]; let s19 = 0, s59 = 0; for (let q = k - 19; q < k; q++) s19 += C[q]; for (let q = k - 59; q < k; q++) s59 += C[q];
          brk.t2060 = +((s59 - 3 * s19) / 2 + off).toFixed(2); brk.tday = rows[k].d; brk.stl = L.state[k] ?? null; } // 今天收盤要高過這個價，月線才會在季線上
        const L2 = W.length - 1; brk.wnow = { na: !(Number.isFinite(LW.trend[L2 - 1]) && Number.isFinite(LW.mom[L2 - 1])) ? 1 : 0, nw: W.length, done: w3(L2 - 1) ? 1 : 0, cur: w3(L2) ? 1 : 0, t: +(LW.trend[L2 - 1] ?? NaN).toFixed(2), f: +(LW.flow[L2 - 1] ?? NaN).toFixed(3), m: +(LW.mom[L2 - 1] ?? NaN).toFixed(4) }; } catch (e) { }
      // 最後一根是盤中的 K 棒：買點要等收盤確認
      { const d = rows[E - 1].d; if (rows[E - 1].live && brk.b[d]) brk.pend = { d, live: true, why: '', buy: true }; }
      // 這檔照規則的歷史成績（和回測同一個基準：訊號隔天開盤買、賣點訊號的隔天開盤賣；最後一天還沒有隔天資料時用收盤；扣手續費和證交稅；實際只同時抱 10 檔，不一定每次都買得到）
      // 報酬用「還原價差 ÷ 當時實際股價」算（含股息）；還原價是減法還原，早年可能很小甚至負，不能直接相除
      const RT = (p0, p1) => (1 + (p1.a - p0.a) / p0.r) * (1 - 0.00585) - 1;
      const T = []; let bi = null, bd = null, bp = null; for (let i = 0; i < E; i++) { const d = rows[i].d; if (brk.b[d]) { bi = i; bd = d; bp = 1; } else if (brk.s[d] && bp) { const p0 = px(bi), p1 = px(i); let pk = -Infinity; for (let q = p0.i; q <= i; q++) pk = Math.max(pk, C[q]); T.push({ d0: bd, d1: d, r: RT(p0, p1), pk: (pk - p0.a) / p0.r }); bp = null; } }
      if (T.length) { const W = T.filter(t => t.r > 0), Lo = T.filter(t => t.r <= 0); const tot = T.reduce((a, t) => a * (1 + t.r), 1) - 1;
        brk.st = { n: T.length, w: W.length, l: Lo.length, tot: r4(tot), aw: W.length ? r4(W.reduce((a, t) => a + t.r, 0) / W.length) : null, al: Lo.length ? r4(Lo.reduce((a, t) => a + t.r, 0) / Lo.length) : null,
          pk: r4(T.reduce((a, t) => a + t.pk, 0) / T.length), avg: r4(T.reduce((a, t) => a + t.r, 0) / T.length), from: T[0].d0, hold: bp ? (p0 => ({ d: bd, r: r4((C[E - 1] - p0.a) / p0.r) }))(px(bi)) : null, // 持有中：從買進價（隔天開盤）到最後一根收盤，還沒賣所以不扣費用
          bh: (() => { const p0 = px(rows.findIndex(r => r.d === T[0].d0)); return r4((C[E - 1] - p0.a) / p0.r); })() }; } return brk; }

// 即時報價讀不到時的降級：日 K／週 K 照樣用資料庫的日線回傳（沒有今天盤中那一根），回應多一個 liveErr，而且只快取 15 秒
const LIVE_ERR = '即時報價暫時讀不到', DEG_TTL = 15;
// 代號 → Yahoo 的真正代號（上市 .TW、上櫃 .TWO）：報價成功時記住一天，分 K 就不用每次為了查代號再打一次報價；報價失敗時也靠它補資料
const SYM = new Map(); const symReq = code => new Request('https://cache.local/ysym/v1/' + code);
async function symGet(code) { if (code === 't00' || code === 'o00') return Y.sym(code); if (SYM.has(code)) return SYM.get(code);
  try { const c = typeof caches !== 'undefined' ? caches.default : null; const hit = c && await c.match(symReq(code)); if (hit) { const v = await hit.text(); if (/^[0-9A-Za-z]{2,7}\.TWO?$/.test(v)) { SYM.set(code, v); return v; } } } catch (e) { } return null; }
function symPut(code, symbol, waitUntil) { if (!symbol || code === 't00' || code === 'o00' || SYM.get(code) === symbol) return; SYM.set(code, symbol); if (SYM.size > 2000) SYM.delete(SYM.keys().next().value);
  try { const c = typeof caches !== 'undefined' ? caches.default : null; if (c) waitUntil(c.put(symReq(code), new Response(symbol, { headers: { 'Cache-Control': 'public, max-age=86400' } })).catch(() => { })); } catch (e) { } }
// 快取裡沒有時查股票清單（只讀）：上市 .TW、上櫃 .TWO
async function symDb(D, code) { try { const r = await D.get(`stocks?select=market&code=eq.${encodeURIComponent(code)}&limit=1`); const m = r && r[0] && r[0].market; return m === 'TWSE' ? `${code}.TW` : m === 'TPEx' ? `${code}.TWO` : null; } catch (e) { return null; } }

export async function onRequestGet(ctx) {
  const { request, env } = ctx; const waitUntil = p => ctx.waitUntil(p);
  const json = (o, s = 200, cache = 'private, max-age=60') => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache } });
  const P = new URL(request.url).searchParams;
  // 首頁示範（沒登入）只開放台積電和大盤
  if (!(P.get('demo') === '1' && ['2330', 't00'].includes(P.get('code'))) && !(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const code = P.get('code') || ''; if (!/^[0-9A-Za-z]{2,7}$/.test(code)) return json({ error: '代號不對' }, 400);
  const tf = P.get('tf') || 'd'; if (!['d', 'w', '1m', '5m', '15m', '30m', '60m'].includes(tf)) return json({ error: '週期不對' }, 400);
  const until = /^\d{4}-\d{2}-\d{2}$/.test(P.get('until') || '') ? P.get('until') : null;
  const nMax = Math.min(3000, +P.get('n') || 3000);
  // 算好的結果存在伺服器邊緣重複用：盤中 30 秒（要更新今天那根 K 棒），其他時間 10 分鐘（資料只在收盤後更新）；sim=rand（隨機模擬）每次都要不同，不快取
  // z=1：回傳精簡格式（網頁 linesapi.js 會還原成原本的 rows）；快取鍵含 z，兩種格式分開存
  const C0 = typeof caches !== 'undefined' && P.get('sim') !== 'rand' ? caches.default : null; const tw = new Date(Date.now() + 8 * 3600e3), hm = tw.toISOString().slice(11, 16), wd = tw.getUTCDay();
  const ttl = until ? 3600 : (wd >= 1 && wd <= 5 && hm >= '08:55' && hm <= '13:40') ? 30 : 600;
  const ck = new Request('https://lines-cache.stock-lines/v5?' + [...P.entries()].filter(([k]) => k !== '_').sort().map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&'));
  if (C0) { try { const hit = await C0.match(ck); if (hit) return new Response(hit.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': hit.headers.get('X-Live-Err') ? 'private, max-age=5' : 'private, max-age=20', 'X-Lines-Cache': 'hit' } }); } catch (e) { } }
  // liveErr：這次沒拿到即時報價（降級）→ 回應最後多一個 liveErr 欄位；deg：降級或用到降級的資料 → 只快取 15 秒（不要把降級結果留 10 分鐘）
  let liveErr = null, deg = false;
  const out = (o, cc) => { if (liveErr) o = { ...o, liveErr }; const short = deg || !!liveErr;
    const body = JSON.stringify(P.get('z') === '1' ? pack(o) : o); if (C0 && waitUntil) { try { waitUntil(C0.put(ck, new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${short ? Math.min(ttl, DEG_TTL) : ttl}`, ...(short ? { 'X-Live-Err': '1' } : {}) } }))); } catch (e) { } }
    return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': short ? 'private, max-age=5' : cc, 'X-Lines-Cache': 'miss', ...(short ? { 'X-Live-Err': '1' } : {}) } }); };
  if (!env.SUPABASE_SERVICE_KEY) return json({ error: '伺服器還沒設定好' }, 503);
  const D = vdb(env.SUPABASE_URL || URL_, env.SUPABASE_SERVICE_KEY);
  try {
    let rows, idx, dayRows = null, dayIdx = null; // dayRows：週 K 時保留日 K（買賣點用日 K 算）
    if (tf === 'd' || tf === 'w') {
      const from = until ? new Date(Date.parse(until) - 900 * 864e5).toISOString().slice(0, 10) : '2015-01-01';
      const [db0, ix0, H, HX] = await Promise.all([dbRows(D, code, from, until), paged(D, `index_daily?select=d,c&d=gte.${from}${until ? `&d=lte.${until}` : ''}&order=d`), hist(env, request, code), hist(env, request, 't00')]);
      const inR = d => d >= from && (!until || d <= until);
      const first = db0.length ? db0[0].d : '9999-99-99';
      const db = (H || []).filter(r => r.d < first && inR(r.d)).map(r => code === 't00' ? { d: r.d, o: r.c, h: r.c, l: r.c, c: r.c, v: 0 } : r).concat(db0);
      const ixF = ix0.length ? ix0[0].d : '9999-99-99'; const ix = (HX || []).filter(r => r.d < ixF && inR(r.d)).concat(ix0);
      let raw = db.map(r => ({ d: r.d, o: +r.o || +r.c, h: +r.h || +r.c, l: +r.l || +r.c, c: +r.c, v: +r.v || 0, ref: r.ref == null ? null : +r.ref }));
      const IX = Object.fromEntries(ix.map(r => [r.d, +r.c]));
      if (!until) { // 最新的日子（今天盤中、資料庫還沒有的）用 Yahoo 補；資料庫沒有的較早日子也補在前面
        let Q = null; try { Q = await Y.quotes([code]); } catch (e) { liveErr = LIVE_ERR; } // 報價被限流（Yahoo 999）或失敗：不要整個失敗，下面改用資料庫的日線
        const q = Q && Q[code]; if (q) symPut(code, q.symbol, waitUntil);
        if (liveErr) { // 降級：資料庫沒有的日子仍用 Yahoo 日線補（知道代號、而且讀得到才補），但今天這根一律不放（沒有即時報價，盤中的 K 棒不能當成已收盤）
          try { const sy = await symGet(code) || await symDb(D, code);
            if (sy) { const YD = await Y.charts([sy, '^TWII'], 'd'); const today = tw.toISOString().slice(0, 10);
              const yb = (YD[code] || []).filter(b => b.d < today).map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: code === 't00' ? null : b.v * 1000, ref: null }));
              const last = raw.length ? raw.at(-1).d : '', first = raw.length ? raw[0].d : '9999';
              const v20 = raw.slice(-20).reduce((a, r) => a + r.v, 0) / Math.max(1, Math.min(20, raw.length));
              raw = yb.filter(b => b.d < first).concat(raw, yb.filter(b => b.d > last)).map(r => ({ ...r, v: r.v == null ? v20 : r.v }));
              for (const b of YD.t00 || []) if (b.d < today && !(b.d in IX)) IX[b.d] = b.c; } } catch (e) { /* 補不到就只用資料庫的 */ } }
        if (q) { const YD = await Y.charts([q.symbol, '^TWII'], 'd'); const yb = (YD[code] || []).map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: code === 't00' ? null : b.v * 1000, ref: null }));
          const last = raw.length ? raw.at(-1).d : '', first = raw.length ? raw[0].d : '9999';
          const v20 = raw.slice(-20).reduce((a, r) => a + r.v, 0) / Math.max(1, Math.min(20, raw.length));
          raw = yb.filter(b => b.d < first).concat(raw, yb.filter(b => b.d > last)).map(r => ({ ...r, v: r.v == null ? v20 : r.v }));
          // 今天盤中的 K 棒：用即時報價（15 秒快取）蓋過日線（日線快取 30 分鐘，開盤後常常還沒有今天這根）
          if (q.traded && q.date && q.open && q.high && q.low && q.date > last && (!raw.length || q.date >= raw.at(-1).d)) {
            const bar = { d: q.date, o: q.open, h: Math.max(q.high, q.price), l: Math.min(q.low, q.price), c: q.price, v: code === 't00' ? v20 : (q.vol || 0) * 1000, ref: null, live: 1 };
            if (raw.length && raw.at(-1).d === q.date) raw[raw.length - 1] = bar; else raw.push(bar);
          }
          for (const b of YD.t00 || []) if (!(b.d in IX)) IX[b.d] = b.c; }
      }
      if (raw.length < 30) return json({ error: '資料不足', n: raw.length }, 200);
      rows = adjust(raw); if (tf === 'w') { dayRows = rows; dayIdx = rows.map(r => IX[r.d] ?? null); rows = weekly(rows); } idx = rows.map(r => IX[r.d] ?? null);
    } else {
      // 分 K 只需要 Yahoo 的真正代號：記得就直接抓 K 線（少打一次報價）；不記得、或用記得的代號抓不到，才查報價
      const sy = await symGet(code); let YD = sy ? await Y.charts([sy, '^TWII'], tf).catch(() => null) : null;
      if (!YD || !(YD[code] || []).length) {
        let Q = null, qErr = false; try { Q = await Y.quotes([code]); } catch (e) { qErr = true; }
        const q = Q && Q[code];
        if (q) { symPut(code, q.symbol, waitUntil); if (!YD || q.symbol !== sy) YD = await Y.charts([q.symbol, '^TWII'], tf); }
        else if (!qErr) return json({ error: '查不到這個代號' }, 404);
        else if (!YD) { deg = true; const s2 = await symDb(D, code); if (!s2) return json({ error: LIVE_ERR + '，請稍後再試' }, 502); YD = await Y.charts([s2, '^TWII'], tf); }
      }
      const IX = Object.fromEntries((YD.t00 || []).map(x => [x.d + ' ' + x.hm, x.c]));
      rows = (YD[code] || []).map(b => ({ d: b.d + ' ' + b.hm, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, ref: null, ro: b.o, rh: b.h, rl: b.l, rc: b.c, adj: 0 })); idx = rows.map(r => IX[r.d] ?? null);
      if (rows.length < 30) return json({ error: `這個週期資料不足（${rows.length} 根）` }, 200);
    }
    if (P.get('basic') === '1') { // 一般模式：原始 K 線＋籌碼，不含股脈的任何計算
      const rs = rows.slice(-nMax); let chips = null;
      if (tf === 'd' && code !== 't00') { const C = {}; for (let f = 0; f < 3000; f += 1000) { const r = await D.get(`chips?select=d,fi,it,dl,mb,sb&code=eq.${encodeURIComponent(code)}&d=gte.${rs[0].d}${until ? `&d=lte.${until}` : ''}&order=d&offset=${f}&limit=1000`).catch(() => []); r.forEach(x => C[x.d] = [x.fi, x.it, x.dl, x.mb, x.sb]); if (r.length < 1000) break; }
        try { const r = await env.ASSETS.fetch(new URL(`/hist/ch/${code}.json`, request.url)); if (r.ok) { const j = await r.json(); j.d.forEach((d, i) => { const dd = ymd(d); if (!C[dd] && j.v[i]) C[dd] = j.v[i]; }); } } catch (e) {}
        chips = rs.map(r => C[r.d] || null); }
      return out({ code, tf, until, basic: 1, rows: rs.map(r => ({ d: r.d, o: r2(r.o), h: r2(r.h), l: r2(r.l), c: r2(r.c), v: Math.round(r.v || 0), ro: r2(r.ro), rh: r2(r.rh), rl: r2(r.rl), rc: r2(r.rc), adj: r2(r.adj || 0) })), idx: idx.slice(-nMax), chips }, until ? 'private, max-age=3600' : 'private, max-age=60');
    }
    let L = compute(rows); const k = rows.length - 1;
    // 大盤在 60 日線上嗎（歷史相似情況的分組用）
    const iv = idx.filter(Number.isFinite); const above = iv.length >= 60 ? iv.at(-1) > iv.slice(-60).reduce((a, b) => a + b, 0) / 60 : true;
    let fc = null, ghostFrom = null;
    if (tf === 'd' && code !== 't00') {
      fc = fcCell(L.state[k], L.mom[k], above); const key = fcKey(L.state[k], L.mom[k], above, FP.cells);
      const sim = P.get('sim'); if (sim && key) { const PP = FP.cells[key];
        if (PP) { const G = ghost(rows, PP, sim, Math.min(60, +P.get('simn') || 20)); if (G.length) { ghostFrom = rows.length; rows = rows.concat(G); idx = idx.concat(G.map(() => null)); L = compute(rows); } } }
    }
    // 賣點（只留回測有效的，給圖上標記）
    const sells = {}; if (tf === 'd') { const C = rows.map(r => r.c), O = rows.map(r => r.o), V = rows.map(r => r.v); for (let i = 60; i < (ghostFrom ?? rows.length); i++) { const t = SellSig.detect(C, O, V, i, false).filter(x => SellSig.TYPES[x].good); if (t.length) sells[rows[i].d] = t; } }
    // 突破新高策略的買賣點：大盤在季線上且沒跌破 120 日線 3% 時，收盤創 20 日新高、站上季線、月線在季線上 → 買；月線跌破季線、或大盤跌破 120 日線 3% → 出
    let brk = null; if (tf === 'd' && code !== 't00' && code !== 'o00') brk = brkCalc(rows, L, ghostFrom ?? rows.length, idx);
    // 週 K、分 K 也標買賣點：用日 K 算好的買賣日期，標到那一週／那一天的 K 棒上
    if (tf !== 'd' && code !== 't00' && code !== 'o00' && !until) { try {
      // 週 K：日 K 已經讀進來了，直接算（和另外呼叫 tf=d 的結果相同）；分 K 才呼叫 tf=d（有邊緣快取）
      const J = dayRows ? { brk: brkCalc(dayRows, compute(dayRows), dayRows.length, dayIdx) } : await (await fetch(new URL(`/api/lines?code=${encodeURIComponent(code)}&tf=d&n=5`, request.url), { headers: { Authorization: request.headers.get('Authorization') || '' } })).json();
      if (J && J.liveErr) deg = true; // 日 K 是降級的（沒有今天那一根）：這份分 K 也只快取 15 秒
      if (J && J.brk) { const B = J.brk; brk = { b: {}, s: {}, wk: {} }; const keyOf = d => tf === 'w' ? (t => new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10))(new Date(d.slice(0, 10) + 'T00:00:00Z')) : d.slice(0, 10);
        const first = new Map(); for (const r of rows) { const k = keyOf(r.d); if (!first.has(k)) first.set(k, r.d); } // 每一週／每一天的第一根（週 K 每週只有一根）
        const at = d => first.get(keyOf(d)); for (const d of Object.keys(B.b || {})) { const x = at(d); if (x) { brk.b[x] = 1; if (B.wk && d in B.wk) brk.wk[x] = B.wk[d]; if (B.nw && B.nw[d]) (brk.nw = brk.nw || {})[x] = 1; } } for (const d of Object.keys(B.s || {})) { const x = at(d); if (x) brk.s[x] = 1; } } } catch (e) { } }
    // 只回傳最後 nMax 根（指標已經用完整資料算好）
    const s0 = Math.max(0, rows.length - nMax - (ghostFrom != null ? rows.length - ghostFrom : 0));
    const cut = a => a.slice(s0);
    return out({ code, tf, until, ghostFrom: ghostFrom != null ? ghostFrom - s0 : null,
      rows: cut(rows).map(r => ({ d: r.d, o: r2(r.o), h: r2(r.h), l: r2(r.l), c: r2(r.c), v: Math.round(r.v || 0), ro: r2(r.ro), rh: r2(r.rh), rl: r2(r.rl), rc: r2(r.rc), ref: r.ref == null ? null : r2(r.ref), adj: r2(r.adj || 0), ...(r.ghost ? { ghost: 1 } : {}) })),
      L: { trend: cut(L.trend).map(r4), flow: cut(L.flow).map(r4), mom: cut(L.mom).map(r4), state: cut(L.state), sig: cut(L.sig), m26: cut(L.m26).map(r2) },
      idx: cut(idx), sells, brk, fc, now: { state: L.state[k], mom: r4(L.mom[k]), above } }, until ? 'private, max-age=3600' : 'private, max-age=20');
  } catch (e) { return json({ error: e.message }, 502); }
}
