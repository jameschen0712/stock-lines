// 瀏覽器端的 K 線計算（和 /api/lines 同一份 shared/linescore.js）。load(kind, code, M) 由呼叫端給：瀏覽器用 fetch＋本機快取（calcworker.js），測試用讀檔
import { applyLive, marketOf, toRows, calcAll, cutOut } from './linescore.js';
import { joinIx, joinCode, shardOf } from './calcstatic.js';
import { wone, wready, wkey, wbase, WMIN, WN } from './wlivecore.js';
const lru = (M, k, max) => { if (M.size > max) M.delete(M.keys().next().value); return M.get(k); };
export function makeEngine(load) {
  const BASE = new Map(), IXS = new Map(), FULL = new Map(); const vk = M => M.h + '.' + M.r + '.' + M.t;
  async function base(code, M) {
    const done = vk(M) + '|' + code; if (BASE.has(done)) return BASE.get(done); const key = done + (M.local ? '~' : ''); if (BASE.has(key)) return BASE.get(key); // M.local：只用本機快取（先畫上次看過的），沒有就算了，不能讓正常的讀取接到它的失敗
    const p = (async () => { const sh = shardOf(code);
      const T = load('t', sh, M), known = await (M.local ? T : Promise.race([T, new Promise(f => setTimeout(f, 12, null))])); // 分檔在手上或在本機快取（幾毫秒就到）：照旗標只讀有的檔；要從網路拿就不等它、一起讀（少等一趟）
      const f = known ? known.f[code] : 7; if (known && f == null) throw new Error('靜態檔沒有這一檔');
      const [tail, ix, r, hist, ev] = await Promise.all([T, load('ix', '_ix', M), f & 1 ? load('r', code, M) : null, f & 2 ? load('h', code, M) : null, f & 4 ? load('ev', code, M) : null]);
      if (!tail) throw new Error('沒有靜態檔'); if (tail.to !== M.to || tail.R !== M.R) throw new Error('靜態檔版本不合');
      const ik = vk(M); if (!IXS.has(ik)) { IXS.set(ik, joinIx(ix, tail)); lru(IXS, ik, 2); }
      return { ...joinCode(code, { hist, ev, r, tail }), IX: IXS.get(ik) }; })();
    BASE.set(key, p); lru(BASE, key, 80); p.then(() => { if (M.local) { BASE.delete(key); BASE.set(done, p); } }, () => BASE.delete(key)); return p;
  }
  // live：null＝只算到靜態檔最後一天；{ q, bars, ixBars, sym, today（降級時）, skip（Yahoo 沒有這檔）}
  async function calc({ code, tf = 'd', n = 3000, M, live = null }) {
    const B = await base(code, M); const key = [vk(M), code, tf, live ? JSON.stringify(live) : ''].join('|'); let F = FULL.get(key);
    if (!F) {
      let raw = B.raw; const IX = new Map(B.IX);
      if (live && !live.skip) raw = applyLive(raw, IX, { code, q: live.q || null, bars: live.bars || [], ixBars: live.ixBars || [], today: live.today || null });
      if (raw.length < 30) return { meta: metaOf(B), err: '資料不足' };
      const market = marketOf(B.EV, B.H, live && live.sym); if (!market) return { meta: metaOf(B), err: 'NOMARKET' };
      F = calcAll({ code, tf, ...toRows(raw, IX, { code, tf, market, ev: B.EV && B.EV.e }) });
      FULL.set(key, F); lru(FULL, key, 24);
    }
    return { meta: metaOf(B), out: cutOut(F, n) };
  }
  // 自選股「今天這根」（和 /api/wlive 相同）：q＝{ 代號: 報價 }；回傳 { s: 算好的, miss: 算不出來的代號（沒有靜態檔…，呼叫端改問伺服器） }
  //   到昨天為止的 K 線＝/api/lines?until=昨天&n=260 那一份（同一套計算，不接即時價），一天只算一次
  const WB = new Map(), WMEMO = new Map(); const before = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
  async function wbaseOf(code, M, today) { const key = vk(M) + '|' + today + '|' + code; if (WB.has(key)) return WB.get(key);
    const p = (async () => { const B = await base(code, M), until = before(today, 1), from = before(until, 900), inR = d => d >= from && d <= until; const raw = B.raw.filter(r => inR(r.d)); if (raw.length < WMIN) return null;
      const market = marketOf(B.EV, B.H, null); if (!market) throw new Error('NOMARKET'); const rows = cutOut(calcAll({ code, tf: 'd', until, ...toRows(raw, new Map([...B.IX].filter(x => inR(x[0]))), { code, tf: 'd', market, ev: B.EV && B.EV.e }) }), WN).rows;
      return rows.length < WMIN ? null : wbase(rows); })();
    WB.set(key, p); lru(WB, key, 200); p.catch(() => WB.delete(key)); return p; }
  async function wlive({ q, M, today }) { const s = {}, miss = [];
    for (const [code, x] of Object.entries(q)) { if (!x || !x.price || code === 't00' || code === 'o00') continue; try { const B = await wbaseOf(code, M, today); if (!B || !wready(B, x)) continue; const k = wkey(x), h = WMEMO.get(code); if (h && h.B === B && h.k === k) { s[code] = h.v; continue; } const v = wone(B, x); WMEMO.set(code, { B, k, v }); s[code] = v; } catch (e) { miss.push(code); } }
    return { s, miss }; }
  const metaOf = B => ({ first: B.first, last: B.last, n: B.raw.length, name: B.name, market: marketOf(B.EV, B.H, null) });
  return { calc, base, wlive };
}
// 給 postMessage 用的欄式格式（數值用 Float64Array 直接轉移，不用複製三千個物件）；web/linesapi.js 的 fromCols 還原
const NUM = ['o', 'h', 'l', 'c', 'v', 'ro', 'rh', 'rl', 'rc', 'ref', 'fa', 'adj'], LN = ['trend', 'flow', 'mom', 'state', 'm26'];
const f64 = (n, get) => { const a = new Float64Array(n); for (let i = 0; i < n; i++) { const v = get(i); a[i] = v == null ? NaN : v + 0; } return a; }; // −0 → 0（和 JSON 相同）
export function toCols(o) {
  const n = o.rows.length, c = {}; for (const k of NUM) c[k] = f64(n, i => o.rows[i][k]); for (const k of LN) c['L' + k] = f64(n, i => o.L[k][i]); c.idx = f64(n, i => o.idx[i]);
  const sig = []; o.L.sig.forEach((s, i) => { if (s) sig.push(i, s); }); const { rows, L, idx, ...rest } = o;
  return { msg: { n, d: rows.map(r => r.d), c, sig, rest: JSON.stringify(rest) }, tr: Object.values(c).map(a => a.buffer) };
}
