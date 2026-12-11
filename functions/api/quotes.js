// Cloudflare Pages Function：GET /api/quotes?codes=2330,2317,t00
// 轉抓證交所「基本市況報導」即時行情（mis.twse.com.tw），上市、上櫃都查。t00 = 加權指數。
// 需要登入：帶 Authorization: Bearer <Supabase access token>；Cloudflare 環境變數要設 SUPABASE_URL、SUPABASE_ANON_KEY。
const MIS = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp';
const HDR = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Referer: 'https://mis.twse.com.tw/stock/index.jsp', Accept: 'application/json' };
const num = x => { const v = parseFloat(String(x ?? '').split('_')[0]); return Number.isFinite(v) && v > 0 ? v : null; };

async function authorized(request, env) {
  if (!env.SUPABASE_URL) return true; // 尚未設定（本機測試）
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: auth } });
  return r.ok;
}

async function fetchChunk(chs, cookie) {
  const url = `${MIS}?ex_ch=${encodeURIComponent(chs.join('|'))}&json=1&delay=0&_=${Date.now()}`;
  const r = await fetch(url, { headers: cookie ? { ...HDR, Cookie: cookie } : HDR });
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { return null; }
}
async function getCookie() {
  const r = await fetch('https://mis.twse.com.tw/stock/index.jsp', { headers: HDR });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

function parse(m) {
  const last = num(m.z), bid = num(m.b), ask = num(m.a);
  const price = last ?? (bid && ask ? (bid + ask) / 2 : bid ?? ask ?? num(m.y));
  return { code: m.c, name: m.n, market: m.ex === 'otc' ? 'TPEx' : 'TWSE', price, traded: last != null,
    open: num(m.o), high: num(m.h), low: num(m.l), prev: num(m.y), vol: parseInt(m.v) || 0,
    limitUp: num(m.u), limitDown: num(m.w), time: m.t || null, date: m.d || null };
}

export async function onRequestGet({ request, env, waitUntil }) {
  const json = (o, s = 200, extra = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const u = new URL(request.url);
  const codes = [...new Set((u.searchParams.get('codes') || '').split(',').map(s => s.trim()).filter(s => /^[0-9A-Za-z]{2,7}$/.test(s)))].slice(0, 600);
  if (!codes.length) return json({ error: '沒有代號' }, 400);
  // 15 秒快取：同時有好幾個人開網頁，也不會一直打證交所
  const cacheKey = new Request(`https://cache.local/quotes?c=${codes.slice().sort().join(',')}`);
  const cache = caches.default; const hit = await cache.match(cacheKey); if (hit) return hit;
  const chs = codes.flatMap(c => c === 't00' ? ['tse_t00.tw'] : [`tse_${c}.tw`, `otc_${c}.tw`]);
  const out = {}; let cookie = null, failed = 0;
  for (let i = 0; i < chs.length; i += 80) {
    const part = chs.slice(i, i + 80);
    let j = await fetchChunk(part, cookie);
    if (!j || !j.msgArray) { cookie = cookie || await getCookie(); j = await fetchChunk(part, cookie); }
    if (!j || !j.msgArray) { failed++; continue; }
    for (const m of j.msgArray) { const q = parse(m); if (q.code) out[q.code] = q; }
  }
  const res = json({ at: new Date().toISOString(), failed, quotes: out }, 200, { 'Cache-Control': 'max-age=15' });
  waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
