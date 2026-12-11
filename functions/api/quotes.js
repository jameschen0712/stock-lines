// Cloudflare Pages Function：GET /api/quotes?codes=2330,2317,t00
// 轉抓證交所「基本市況報導」即時行情（mis.twse.com.tw），上市、上櫃都查。t00 = 加權指數。
// 需要登入：帶 Authorization: Bearer <Supabase access token>。Supabase 網址與 anon key（公開值，和 web/config.js 相同）可用
// Cloudflare 環境變數 SUPABASE_URL、SUPABASE_ANON_KEY 覆蓋。
const MIS = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp';
const HDR = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Referer: 'https://mis.twse.com.tw/stock/index.jsp', Accept: 'application/json' };
const num = x => { const v = parseFloat(String(x ?? '').split('_')[0]); return Number.isFinite(v) && v > 0 ? v : null; };

const DEFAULT_URL = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const DEFAULT_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0';
async function authorized(request, env) {
  const url = env.SUPABASE_URL || DEFAULT_URL, anon = env.SUPABASE_ANON_KEY || DEFAULT_ANON;
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } });
  return r.ok;
}

let LAST = '';
async function fetchChunk(chs, cookie) {
  const q = `?ex_ch=${encodeURIComponent(chs.join('|'))}&json=1&delay=0&_=${Date.now()}`;
  // 先試 https，再試 http（證交所這台主機有時拒絕 Cloudflare 的 https 連線）
  for (const base of [MIS, MIS.replace('https://', 'http://')]) {
    try {
      const r = await fetch(base + q, { headers: cookie ? { ...HDR, Cookie: cookie } : HDR });
      const t = await r.text(); LAST += ` [${base.slice(0, 5)} ${r.status} ${t.slice(0, 120)}]`;
      try { return JSON.parse(t); } catch (e) { /* 換下一個 */ }
    } catch (e) { LAST += ` [${base.slice(0, 5)} error ${e.message}]`; }
  }
  return null;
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
  const res = json({ at: new Date().toISOString(), failed, ...(failed ? { debug: LAST } : {}), quotes: out }, 200, { 'Cache-Control': 'max-age=15' });
  waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
