// GET /api/wlive?codes=2454,2330,...
// 自選股每秒更新用：一次回傳「即時價格＋三條線（三顆星）＋今天這根 K 棒的顏色」，讓網頁的價格、星星、K 線同時更新。
// 做法：每檔「到昨天為止」的 K 線每天只算一次（快取），之後每秒只把即時報價接成今天這根，再算最後幾百根（很快）。
// 公式只在伺服器；網頁只拿結果。
import { authorized } from '../../shared/edgeauth.js';
import { compute } from '../../shared/calc.js';
import { liveFactor, VOL_LO, VOL_HI } from '../../shared/adjust2.js';
import { stockList } from '../../shared/yahoo.js';

const SPECIAL = { t00: '^TWII', o00: '^TWOII' }, BACK = { '^TWII': 't00', '^TWOII': 'o00' };
const num = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
const tpe = ms => new Date(ms + 8 * 3600e3).toISOString();
const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null, r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null;
const BASE = new Map(); // 同一個 isolate 內的記憶體快取：日期|代號 → 到昨天為止的 K 線
const MEMO = new Map(); // 代號 → 上一次算的結果（鍵：日期、代號、報價的每個欄位；基礎 K 線同一份）
const BASE_NEW = 12; // 一次最多去拿幾檔記憶體裡沒有的基礎 K 線

// 報價：同一組代號（排序後）2 秒內只打 Yahoo 一次，所有使用者、所有分頁共用；Yahoo 限流（999）或失敗時用上一份成功的（最多 5 分鐘前），標 stale
async function quotes(codes, waitUntil) {
  const out = {}; let stale = false, err = null, at = 0; const sorted = codes.slice().sort();
  for (let i = 0; i < sorted.length; i += 50) {
    const syms = sorted.slice(i, i + 50).map(c => SPECIAL[c] || `${c}.TW`);
    const R = await stockList(syms, { fresh: 2, keep: 300, waitUntil }); const j = R.list; // Yahoo 限流時用 5 分鐘內的上一份（標 stale、qAt）
    if (!j) { err = R.err || '讀不到'; continue; } if (R.stale) { stale = true; at = at ? Math.min(at, R.at) : R.at; }
    for (const m of j) {
      const code = BACK[m.symbol] || String(m.symbol).split('.')[0]; const ms = Date.parse(m.regularMarketTime); const t = Number.isFinite(ms) ? tpe(ms) : '';
      out[code] = { price: num(m.price), prev: num(m.regularMarketPreviousClose), open: num(m.regularMarketOpen), high: num(m.regularMarketDayHigh), low: num(m.regularMarketDayLow),
        vol: num(m.volumeK) ?? Math.round((parseFloat(typeof m.volume === 'object' ? m.volume.raw : m.volume) || 0) / 1000), date: t.slice(0, 10), time: t.slice(11, 19) };
    }
  }
  return { Q: out, stale, err, at };
}

async function base(request, code, today) {
  const key = today + '|' + code; if (BASE.has(key)) return BASE.get(key);
  const ck = new Request(`https://cache.local/wbase/v2/${today}/${code}`); const cache = caches.default;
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
    const { Q, stale, err, at: qAt } = await quotes(codes, p => waitUntil(p));
    const S = {}; let budget = BASE_NEW;
    await Promise.all(codes.map(async code => {
      const q = Q[code]; if (!q || !q.price || code === 't00' || code === 'o00') return;
      // 記憶體裡沒有「到昨天為止的 K 線」的，這一次最多去拿 BASE_NEW 檔（邊緣快取或 /api/lines），其他的下一次再拿：
      //   一次 60 檔全部去拿會超過免費方案一次呼叫 50 個子請求的上限，也會同時叫起幾十個 /api/lines（每個都很吃 CPU）
      if (!BASE.has(today + '|' + code)) { if (budget <= 0) return; budget--; }
      const B = await base(request, code, today).catch(() => null); if (!B || !B.length) return;
      const last = B[B.length - 1]; if (!(q.date && q.date > last.d && q.open && q.high && q.low)) return;
      // 同一份基礎 K 線＋同一筆報價，算出來的一定一樣：直接用上一次的結果（自選股每幾秒問一次，多數股票這幾秒報價沒變）
      const mk = today + '|' + code + '|' + q.price + '|' + q.prev + '|' + q.open + '|' + q.high + '|' + q.low + '|' + q.vol + '|' + q.date, hit = MEMO.get(code);
      if (hit && hit.k === mk && hit.B === B) { S[code] = hit.v; return; }
      // 今天除權息、減資：參考價（Yahoo 平盤價）≠ 昨收 → 昨天以前全部乘上因子 f＝參考價 ÷ 昨收（比例還原，和 /api/lines 盤中那一根的判斷相同，見 shared/adjust2.js liveFactor）
      const f = last.rc ? liveFactor(last.rc, q.prev, q.open, q.price, q.date, B.length) : 1, vf = f < VOL_LO || f > VOL_HI ? f : 1, g = f !== 1 ? last.rc - last.rc * f : 0;
      const rows = B.map(r => f !== 1 ? { ...r, o: r.o * f, h: r.h * f, l: r.l * f, c: r.c * f, v: r.v / vf } : r);
      const bar = { d: q.date, o: q.open, h: Math.max(q.high, q.price), l: Math.min(q.low, q.price), c: q.price, v: (q.vol || 0) * 1000 };
      // 自選股清單的「即時強弱」用：昨天的高低、前 20 個交易日的最高收盤（和今天的價格同一個尺度）
      const y = rows[rows.length - 1]; let h20 = -Infinity; for (let i = Math.max(0, rows.length - 20); i < rows.length; i++) h20 = Math.max(h20, rows[i].c);
      rows.push(bar);
      const L = compute(rows); const k = rows.length - 1;
      const v = S[code] = { d: bar.d, o: r2(bar.o), h: r2(bar.h), l: r2(bar.l), c: r2(bar.c), v: Math.round(bar.v), g: r2(g), f: +f.toPrecision(10), yh: r2(y.h), yl: r2(y.l), h20: r2(h20),
        trend: r4(L.trend[k]), flow: r4(L.flow[k]), mom: r4(L.mom[k]), state: L.state[k], m26: r2(L.m26[k]) };
      MEMO.set(code, { k: mk, B, v }); if (MEMO.size > 400) MEMO.delete(MEMO.keys().next().value);
    }));
    // stale：這份報價是稍早的（Yahoo 這一秒讀不到），qAt 是它抓到的時間；liveErr：完全讀不到（q、s 是空的，網頁保留畫面上原本的數字）
    return json({ at: new Date().toISOString(), q: Q, s: S, ...(stale ? { stale: true, qAt: new Date(qAt).toISOString() } : {}), ...(err && !Object.keys(Q).length ? { liveErr: '即時報價暫時讀不到' } : {}) });
  } catch (e) { return json({ error: e.message }, 502); }
}
