// GET /api/lines?code=2454&tf=d&until=2025-10-01&n=300&sim=mid&simn=20
// 伺服器算好三條線、K 線顏色、賣點、歷史相似情況（計算在 shared/linescore.js，和瀏覽器端 shared/calcworker.js 共用）
//   tf：d 日、w 週、1m/5m/15m/30m/60m 分 K（分 K 來自 Yahoo）
//   until：只用到這天為止的資料（歷史練習用；這時候不接 Yahoo）
//   sim：在最後面接上模擬的後續 K 棒（bear/mid/bull/rand），simn 根
import * as Y from '../../shared/yahoo.js';
import { authorized } from '../../shared/edgeauth.js';
import { vdb } from '../../shared/vtrade.js';
import { linesCacheKey } from '../../shared/lineskey.js';
import { r2, rfa, adjOf, ymd, histRows, mergeIx, mergeDb, applyLive, marketOf, toRows, calcAll, brkOnto, cutOut } from '../../shared/linescore.js';
import { LIVE_ERR, symGet, symPut, symDb } from '../../shared/ysym.js';
const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';

async function dbRows(D, code, from, until) {
  const out = []; for (let f = 0; f < 5000; f += 1000) {
    const q = code === 't00' ? `index_daily?select=d,o,h,l,c,v&d=gte.${from}${until ? `&d=lte.${until}` : ''}&order=d&offset=${f}&limit=1000`
      : `prices?select=d,o,h,l,c,v,ref&code=eq.${encodeURIComponent(code)}&d=gte.${from}${until ? `&d=lte.${until}` : ''}&order=d&offset=${f}&limit=1000`;
    const r = await D.get(q); out.push(...r); if (r.length < 1000) break;
  }
  return out;
}
// 2025 年以前的行情放在靜態檔 /hist/<代號>.json（資料庫免費方案容量有限）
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
    return histRows(j, code); } catch (e) { return null; }
}
// 外部事件表 /hist/ev/<代號>.json（官方除權息、減資、變更面額表，tools/patch/build_events.js 產生）：{ m: 市場, e: [[yymmdd, 因子, 種類], ...] }；沒有這個檔＝這檔沒有官方事件
//   和靜態檔一樣只在重新部署時才會變，同一個 isolate 內記住（檔案小，最多 500 檔）
const EVF = new Map();
async function evFile(env, request, code) {
  if (!env.ASSETS || !/^[0-9A-Za-z]{2,7}$/.test(code) || code === 't00' || code === 'o00') return null;
  if (EVF.has(code)) return EVF.get(code);
  try { const r = await env.ASSETS.fetch(new URL(`/hist/ev/${code}.json`, request.url));
    if (!r.ok) { if (r.status !== 404) return null; EVF.set(code, null); return null; }
    const ct = r.headers.get('Content-Type') || ''; if (!/json/.test(ct) && ct) { EVF.set(code, null); return null; } // 找不到檔案時 Pages 可能回首頁（200 text/html）
    const j = await r.json(); EVF.set(code, j); if (EVF.size > 500) EVF.delete(EVF.keys().next().value); return j; } catch (e) { return null; }
}
async function paged(D, q) { const out = []; for (let f = 0; f < 6000; f += 1000) { const r = await D.get(`${q}&offset=${f}&limit=1000`); out.push(...r); if (r.length < 1000) break; } return out; }

// 歷史相似情況（統計資料只放在伺服器）
import { fcKey } from '../../shared/forecast.js';
import FP from '../../shared/data/forecast_paths.json';
// 「歷史上一個類似例子」：從這一格的歷史走勢裡隨機抽一條（avoid＝上一次抽到的，不要重複；pick＝指定同一條、只改天數），套到現在的價格上。不是預測。
function ghost(rows, P, k, n) {
  const a = P[k];
  const last = rows.at(-1); const c0 = last.c, rc0 = last.rc ?? last.c; const v20 = rows.slice(-20).reduce((x, r) => x + (+r.v || 0), 0) / 20;
  const out = []; let t = Date.parse(String(last.d).slice(0, 10) + 'T00:00:00Z');
  for (let j = 0; j < Math.min(n, a.length / 5); j++) { do { t += 864e5; } while ([0, 6].includes(new Date(t).getUTCDay()));
    const [o, h, l, c, v] = a.slice(j * 5, j * 5 + 5).map((x, m) => m < 4 ? x / 1000 : x / 10);
    out.push({ d: new Date(t).toISOString().slice(0, 10), o: c0 * (1 + o), h: c0 * (1 + h), l: c0 * (1 + l), c: c0 * (1 + c), ro: rc0 * (1 + o), rh: rc0 * (1 + h), rl: rc0 * (1 + l), rc: rc0 * (1 + c), v: v * v20, ref: null, adj: 0, fa: last.fa ?? 1, ghost: true }); }
  return out;
}

// 精簡格式（網頁送 z=1 才用；web/linesapi.js 的 LinesUnpack 還原成原本的格式）：
//   數值欄改成「整數的差分」，日期改成「隔幾天」，還原價用「原始價 × 還原因子」推回（raw:2，見 packRows）。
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
//   raw:2（比例還原，2026-12 起）：傳原始價 ro rh rl rc 和還原因子 fa（只記變的地方），還原價 o h l c＝r2(原始價 × fa)、adj＝r2(rc − c) 在網頁算回來；
//   raw:1（舊版減法還原）：傳還原價和 adj，原始價＝r2(還原價 ＋ adj)。兩種都把算不回原值的那幾根原樣附在 x。
const zRuns = A => { const r = []; A.forEach((v, i) => { if (!r.length || r[r.length - 1][1] !== v) r.push([i, v]); }); return { rl: r }; };
function packRows(RO) {
  const k = Object.keys(RO[0]).filter(q => q !== 'ghost'); const sig = k.join(',');
  if (!RO.every(r => Object.keys(r).filter(q => q !== 'ghost').join(',') === sig)) return null;
  const col = q => RO.map(r => r[q]); const c = {}, x = {}, g = [];
  const RAW = [['ro', 'o'], ['rh', 'h'], ['rl', 'l'], ['rc', 'c']], has = q => k.includes(q);
  const mode = RAW.every(([a, b]) => has(a) && has(b)) && has('adj') ? (has('fa') && RO.every(r => Number.isFinite(r.fa) && r.fa > 0) ? 2 : 1) : 0;
  for (const q of k) {
    if (q === 'd') c.d = zDate(col('d'));
    else if (mode === 1 && RAW.some(([a]) => a === q)) continue;
    else if (mode === 2 && (RAW.some(([, b]) => b === q) || q === 'adj')) continue;
    else if (mode === 2 && q === 'fa') c.fa = zRuns(col('fa'));
    else if (q === 'v') c.v = zNum(col('v'), [[0, 1000], [0, 1]]);
    else if (q === 'ref') c.ref = mode ? zRef(col('ref'), col('rc')) : zSparse(col('ref'));
    else c[q] = zNum(col(q), P2);
  }
  RO.forEach((r, i) => { if (r.ghost) g.push(i);
    if (mode === 1) { const e = RAW.map(([a, b]) => (r[b] === null || r.adj === null) ? null : zr2(r[b] + r.adj)); if (RAW.some(([a], j) => e[j] !== r[a])) x[i] = RAW.map(([a]) => r[a]); }
    if (mode === 2) { const e = RAW.map(([a]) => r[a] === null ? null : zr2(r[a] * r.fa)); const ad = e[3] === null || r.rc === null ? null : zr2(r.rc - e[3]);
      if (RAW.some(([, b], j) => e[j] !== r[b]) || ad !== r.adj) x[i] = [...RAW.map(([, b]) => r[b]), r.adj]; } });
  return { n: RO.length, k, raw: mode, c, x, g, gv: RO.find(r => r.ghost)?.ghost ?? null };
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
// 即時報價讀不到時的降級：日 K／週 K 照樣用資料庫的日線回傳（沒有今天盤中那一根），回應多一個 liveErr，而且只快取 15 秒
const DEG_TTL = 15;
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
  const ck = linesCacheKey(P);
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
      const [db0, ix0, H, HX, EV] = await Promise.all([dbRows(D, code, from, until), paged(D, `index_daily?select=d,c&d=gte.${from}${until ? `&d=lte.${until}` : ''}&order=d`), hist(env, request, code), hist(env, request, 't00'), evFile(env, request, code)]);
      const inR = d => d >= from && (!until || d <= until);
      let raw = mergeDb({ code, H, db0, inR }); const IX = mergeIx(HX, ix0, inR); let mkSym = null; // mkSym：Yahoo 代號（.TW 上市、.TWO 上櫃），事件表和靜態檔都沒有市場時用
      if (!until) { // 最新的日子（今天盤中、資料庫還沒有的）用 Yahoo 補；官方日線不到 30 根的才把較早的日子也補在前面（applyLive）
        let Q = null; try { Q = await Y.quotes([code]); } catch (e) { liveErr = LIVE_ERR; } // 報價被限流（Yahoo 999）或失敗：不要整個失敗，下面改用資料庫的日線
        const q = Q && Q[code]; if (q) { symPut(code, q.symbol, waitUntil); mkSym = q.symbol; }
        if (liveErr) { // 降級：資料庫沒有的日子仍用 Yahoo 日線補（知道代號、而且讀得到才補），但今天這根一律不放
          try { const sy = await symGet(code) || await symDb(D, code); mkSym = sy;
            if (sy) { const YD = await Y.charts([sy, '^TWII'], 'd'); raw = applyLive(raw, IX, { code, bars: YD[code], ixBars: YD.t00, today: tw.toISOString().slice(0, 10) }); } } catch (e) { /* 補不到就只用資料庫的 */ } }
        if (q) { const YD = await Y.charts([q.symbol, '^TWII'], 'd'); raw = applyLive(raw, IX, { code, q, bars: YD[code], ixBars: YD.t00 }); }
      }
      if (raw.length < 30) return json({ error: '資料不足', n: raw.length }, 200);
      // 市場＝事件表／靜態檔／Yahoo 代號；外部事件表＝官方除權息、減資表
      if (!(EV && EV.m) && !(H && H.market) && !mkSym && code !== 't00') mkSym = await symGet(code) || await symDb(D, code);
      ({ rows, idx, dayRows, dayIdx } = toRows(raw, IX, { code, tf, market: marketOf(EV, H, mkSym), ev: EV && EV.e }));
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
      return out({ code, tf, until, basic: 1, rows: rs.map(r => ({ d: r.d, o: r2(r.o), h: r2(r.h), l: r2(r.l), c: r2(r.c), v: Math.round(r.v || 0), ro: r2(r.ro), rh: r2(r.rh), rl: r2(r.rl), rc: r2(r.rc), fa: rfa(r.fa), adj: adjOf(r) })), idx: idx.slice(-nMax), chips }, until ? 'private, max-age=3600' : 'private, max-age=60');
    }
    // 歷史類似例子（sim=rand）：走勢檔只放在伺服器
    const sim = P.get('sim') !== 'rand' ? null : (rows, state, mom, above) => { const key = fcKey(state, mom, above, FP.cells), PP = key && FP.cells[key]; if (!PP || !PP.length) return null;
      const av = +P.get('avoid'), kp = P.get('pick'); let pk = Math.floor(Math.random() * PP.length); if (kp != null && /^\d+$/.test(kp) && +kp < PP.length) pk = +kp; else if (PP.length > 1 && pk === av) pk = (pk + 1 + Math.floor(Math.random() * (PP.length - 1))) % PP.length;
      return { G: ghost(rows, PP, pk, Math.min(60, +P.get('simn') || 20)), pick: pk }; };
    const F = calcAll({ code, tf, until, rows, idx, dayRows, dayIdx, sim });
    // 分 K 的買賣點：另外呼叫 tf=d（有邊緣快取），標到那一天的第一根上
    if (tf !== 'd' && tf !== 'w' && code !== 't00' && code !== 'o00' && !until) { try {
      const J = await (await fetch(new URL(`/api/lines?code=${encodeURIComponent(code)}&tf=d&n=5`, request.url), { headers: { Authorization: request.headers.get('Authorization') || '' } })).json();
      if (J && J.liveErr) deg = true; // 日 K 是降級的（沒有今天那一根）：這份分 K 也只快取 15 秒
      if (J && J.brk) F.brk = brkOnto(rows, tf, J.brk); } catch (e) { } }
    return out(cutOut(F, nMax), until ? 'private, max-age=3600' : 'private, max-age=20');
  } catch (e) { return json({ error: e.message }, 502); }
}
