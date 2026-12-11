// Cloudflare Pages Function：GET /api/quotes?codes=2330,2317,t00,o00
// 即時行情。來源：Yahoo 奇摩股市的批次報價（證交所基本市況報導會擋 Cloudflare 的機器，回 520）。
// t00 = 加權指數、o00 = 櫃買指數。代號一律加 .TW 查詢，上櫃股 Yahoo 會自動對應到 .TWO。
// 需要登入：帶 Authorization: Bearer <Supabase access token>。Supabase 網址與 anon key（公開值，和 web/config.js 相同）可用
// Cloudflare 環境變數 SUPABASE_URL、SUPABASE_ANON_KEY 覆蓋。
const DEFAULT_URL = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const DEFAULT_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const SPECIAL = { t00: '^TWII', o00: '^TWOII' };
const BACK = { '^TWII': 't00', '^TWOII': 'o00' };

async function authorized(request, env) {
  const url = env.SUPABASE_URL || DEFAULT_URL, anon = env.SUPABASE_ANON_KEY || DEFAULT_ANON;
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } });
  return r.ok;
}
const raw = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
// UTC 時間 → 台北日期 YYYYMMDD、時間 HH:MM:SS
const taipei = iso => { if (!iso) return [null, null]; const t = new Date(Date.parse(iso) + 8 * 3600e3).toISOString(); return [t.slice(0, 10).replace(/-/g, ''), t.slice(11, 19)]; };

async function yahoo(codes, log) {
  const out = {};
  for (let i = 0; i < codes.length; i += 50) {
    const part = codes.slice(i, i + 50); const syms = part.map(c => SPECIAL[c] || `${c}.TW`);
    try {
      const r = await fetch(`https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;fields=avgPrice;symbols=${encodeURIComponent(syms.join(','))}`, { headers: UA });
      const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { log.push(`yahoo ${r.status} ${t.slice(0, 100)}`); continue; }
      if (!Array.isArray(j)) { log.push('yahoo 格式不符'); continue; }
      for (const m of j) {
        const code = BACK[m.symbol] || m.systexId || String(m.symbol).split('.')[0];
        const price = raw(m.price); const [date, time] = taipei(m.regularMarketTime);
        out[code] = { code, name: m.symbolName, market: String(m.symbol).endsWith('.TWO') ? 'TPEx' : 'TWSE', price, traded: price != null,
          open: raw(m.regularMarketOpen), high: raw(m.regularMarketDayHigh), low: raw(m.regularMarketDayLow), prev: raw(m.regularMarketPreviousClose),
          vol: Math.round((parseFloat(m.volume) || 0) / 1000), limitUp: raw(m.limitUpPrice), limitDown: raw(m.limitDownPrice), date, time,
          inPct: m.inMarketPercentage || null, status: m.marketStatus || null };
      }
    } catch (e) { log.push('yahoo error ' + e.message); }
  }
  return out;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const json = (o, s = 200, extra = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const u = new URL(request.url);
  const codes = [...new Set((u.searchParams.get('codes') || '').split(',').map(s => s.trim()).filter(s => /^[0-9A-Za-z]{2,7}$/.test(s)))].slice(0, 1200);
  if (!codes.length) return json({ error: '沒有代號' }, 400);
  // 15 秒快取：同時有好幾個人開網頁，也不會一直打行情來源
  const cacheKey = new Request(`https://cache.local/quotes?c=${codes.slice().sort().join(',')}`);
  const cache = caches.default; const hit = await cache.match(cacheKey); if (hit) return hit;
  const log = []; const quotes = await yahoo(codes, log);
  const missing = codes.filter(c => !quotes[c]).length;
  const res = json({ at: new Date().toISOString(), source: 'yahoo', failed: log.length, missing, ...(log.length ? { debug: log.slice(0, 3) } : {}), quotes }, 200, { 'Cache-Control': 'max-age=15' });
  if (!log.length) waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
