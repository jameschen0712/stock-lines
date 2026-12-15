// GET /api/wlive?codes=2454,2330,...
// 自選股每秒更新用：一次回傳「即時價格＋三條線（三顆星）＋今天這根 K 棒的顏色」，讓網頁的價格、星星、K 線同時更新。
// 做法：每檔「到昨天為止」的 K 線每天只算一次（快取），之後每秒只把即時報價接成今天這根，再算最後幾百根（很快）。
// 公式只在伺服器；網頁只拿結果。
import { authorized } from '../../shared/edgeauth.js';
import { compute } from '../../shared/calc.js';

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const SPECIAL = { t00: '^TWII', o00: '^TWOII' }, BACK = { '^TWII': 't00', '^TWOII': 'o00' };
const num = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
const tpe = ms => new Date(ms + 8 * 3600e3).toISOString();
const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null, r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null;
const BASE = new Map(); // 同一個 isolate 內的記憶體快取：日期|代號 → 到昨天為止的 K 線

async function quotes(codes) {
  const out = {};
  for (let i = 0; i < codes.length; i += 50) {
    const syms = codes.slice(i, i + 50).map(c => SPECIAL[c] || `${c}.TW`);
    const r = await fetch(`https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;fields=avgPrice;symbols=${encodeURIComponent(syms.join(','))}`, { headers: UA });
    const j = await r.json().catch(() => null); if (!Array.isArray(j)) continue;
    for (const m of j) {
      const code = BACK[m.symbol] || String(m.symbol).split('.')[0]; const ms = Date.parse(m.regularMarketTime); const t = Number.isFinite(ms) ? tpe(ms) : '';
      out[code] = { price: num(m.price), prev: num(m.regularMarketPreviousClose), open: num(m.regularMarketOpen), high: num(m.regularMarketDayHigh), low: num(m.regularMarketDayLow),
        vol: num(m.volumeK) ?? Math.round((parseFloat(typeof m.volume === 'object' ? m.volume.raw : m.volume) || 0) / 1000), date: t.slice(0, 10), time: t.slice(11, 19) };
    }
  }
  return out;
}

async function base(request, code, today) {
  const key = today + '|' + code; if (BASE.has(key)) return BASE.get(key);
  const ck = new Request(`https://cache.local/wbase/${today}/${code}`); const cache = caches.default;
  let rows = null; const hit = await cache.match(ck); if (hit) rows = await hit.json();
  if (!rows) {
    const until = new Date(Date.parse(today + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
    const r = await fetch(new URL(`/api/lines?code=${encodeURIComponent(code)}&tf=d&until=${until}&n=260`, request.url), { headers: { Authorization: request.headers.get('Authorization') || '' } });
    const j = await r.json().catch(() => null); if (!j || !Array.isArray(j.rows) || j.rows.length < 160) return null;
    rows = j.rows.map(x => ({ d: x.d, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v, rc: x.rc }));
    await cache.put(ck, new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=21600' } }));
  }
  BASE.set(key, rows); if (BASE.size > 400) BASE.delete(BASE.keys().next().value);
  return rows;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const codes = [...new Set((new URL(request.url).searchParams.get('codes') || '').split(',').map(s => s.trim()).filter(s => /^[0-9A-Za-z]{2,7}$/.test(s)))].slice(0, 60);
  if (!codes.length) return json({ error: '沒有代號' }, 400);
  const now = tpe(Date.now()); const today = now.slice(0, 10);
  try {
    // 報價：同一組代號 1 秒內共用一次（好幾個人同時開也不會一直打行情來源）
    const qk = new Request(`https://cache.local/wq/${Math.floor(Date.now() / 1000)}/${codes.slice().sort().join(',')}`);
    let Q; const qh = await caches.default.match(qk);
    if (qh) Q = await qh.json(); else { Q = await quotes(codes); waitUntil(caches.default.put(qk, new Response(JSON.stringify(Q), { headers: { 'Cache-Control': 'max-age=2' } }))); }
    const S = {};
    await Promise.all(codes.map(async code => {
      const q = Q[code]; if (!q || !q.price || code === 't00' || code === 'o00') return;
      const B = await base(request, code, today).catch(() => null); if (!B || !B.length) return;
      const last = B[B.length - 1]; if (!(q.date && q.date > last.d && q.open && q.high && q.low)) return;
      // 今天除權息：參考價比昨收低 → 昨天以前全部往下調（和還原的做法相同）
      const g = last.rc && q.prev && last.rc - q.prev > 0.011 ? last.rc - q.prev : 0;
      const rows = B.map(r => g ? { ...r, o: r.o - g, h: r.h - g, l: r.l - g, c: r.c - g } : r);
      const bar = { d: q.date, o: q.open, h: Math.max(q.high, q.price), l: Math.min(q.low, q.price), c: q.price, v: (q.vol || 0) * 1000 };
      // 自選股清單的「即時強弱」用：昨天的高低、前 20 個交易日的最高收盤（和今天的價格同一個尺度）
      const y = rows[rows.length - 1]; let h20 = -Infinity; for (let i = Math.max(0, rows.length - 20); i < rows.length; i++) h20 = Math.max(h20, rows[i].c);
      rows.push(bar);
      const L = compute(rows); const k = rows.length - 1;
      S[code] = { d: bar.d, o: r2(bar.o), h: r2(bar.h), l: r2(bar.l), c: r2(bar.c), v: Math.round(bar.v), g: r2(g), yh: r2(y.h), yl: r2(y.l), h20: r2(h20),
        trend: r4(L.trend[k]), flow: r4(L.flow[k]), mom: r4(L.mom[k]), state: L.state[k], m26: r2(L.m26[k]) };
    }));
    return json({ at: new Date().toISOString(), q: Q, s: S });
  } catch (e) { return json({ error: e.message }, 502); }
}
