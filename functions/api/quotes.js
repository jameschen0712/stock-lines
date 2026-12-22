// Cloudflare Pages Function：GET /api/quotes?codes=2330,2317,t00,o00
// 即時行情。來源：Yahoo 奇摩股市的批次報價（證交所基本市況報導會擋 Cloudflare 的機器，回 520）。
// t00 = 加權指數、o00 = 櫃買指數。代號一律加 .TW 查詢，上櫃股 Yahoo 會自動對應到 .TWO。
// 需要登入：帶 Authorization: Bearer <Supabase access token>。Supabase 網址與 anon key（公開值，和 web/config.js 相同）可用
// Cloudflare 環境變數 SUPABASE_URL、SUPABASE_ANON_KEY 覆蓋。
const DEFAULT_URL = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const DEFAULT_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0';
import { authorized } from '../../shared/edgeauth.js';
import { stockList } from '../../shared/yahoo.js';
const SPECIAL = { t00: '^TWII', o00: '^TWOII' };
const BACK = { '^TWII': 't00', '^TWOII': 'o00' };

const raw = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
// UTC 時間 → 台北日期 YYYYMMDD、時間 HH:MM:SS
const taipei = iso => { const ms = Date.parse(iso); if (!iso || !Number.isFinite(ms)) return [null, null]; /* 盤前 Yahoo 的時間可能是空的或不是日期 */ const t = new Date(ms + 8 * 3600e3).toISOString(); return [t.slice(0, 10).replace(/-/g, ''), t.slice(11, 19)]; };

// 每 50 檔一批（代號先排序，同一組代號的批次才會相同）：同一批 2 秒內只打 Yahoo 一次（和 /api/wlive 共用同一份）；
// Yahoo 限流（999）或失敗時用上一份成功的（最多 5 分鐘前）並記在 st.stale；一批失敗後，後面的批次不再重試（不要越打越兇）
async function yahoo(codes, log, st, waitUntil) {
  const out = {}; const sorted = codes.slice().sort(); let failed = false;
  for (let i = 0; i < sorted.length; i += 50) {
    const part = sorted.slice(i, i + 50); const syms = part.map(c => SPECIAL[c] || `${c}.TW`);
    try {
      const R = await stockList(syms, { fresh: 2, keep: 300, retry: !failed, waitUntil }) /* Yahoo 限流時用 5 分鐘內的上一份（標 stale）*/; const j = R.list;
      if (R.err) failed = true; if (!j) { log.push('yahoo ' + R.err); continue; } if (R.stale) st.stale++;
      for (const m of j) {
        const code = BACK[m.symbol] || m.systexId || String(m.symbol).split('.')[0];
        const price = raw(m.price); const [date, time] = taipei(m.regularMarketTime);
        out[code] = { code, name: m.symbolName, market: String(m.symbol).endsWith('.TWO') ? 'TPEx' : 'TWSE', price, traded: price != null,
          open: raw(m.regularMarketOpen), high: raw(m.regularMarketDayHigh), low: raw(m.regularMarketDayLow), prev: raw(m.regularMarketPreviousClose),
          sector: m.sectorName || null, vol: Math.round((parseFloat(m.volume) || 0) / 1000), limitUp: raw(m.limitUpPrice), limitDown: raw(m.limitDownPrice), date, time,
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
  const log = [], st = { stale: 0 }; const quotes = await yahoo(codes, log, st, p => waitUntil(p));
  const missing = codes.filter(c => !quotes[c]).length; const bad = log.length || st.stale;
  // 全部正常：快取 15 秒（和原本一樣）。有批次失敗或用了稍早的資料（stale）：只快取 3 秒，這 3 秒內同一組代號不再打 Yahoo，之後再試
  const res = json({ at: new Date().toISOString(), source: 'yahoo', failed: log.length, missing, ...(st.stale ? { stale: true } : {}), ...(log.length ? { debug: log.slice(0, 3) } : {}), quotes }, 200, { 'Cache-Control': bad ? 'max-age=3' : 'max-age=15' });
  waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
