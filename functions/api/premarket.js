// GET /api/premarket → 盤前快報的市場數字：台指期夜盤、昨晚美股、台積電 ADR、匯率，以及預估加權開盤
// 研究（2024/11–2026/12，488 天）：夜盤漲跌超過 0.5% 時，加權開盤 98% 同方向；開盤點位≈昨收×(1＋夜盤漲跌×1.02)，誤差中位 0.2%。
import { authorized } from '../../shared/edgeauth.js';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const SYMS = { fut: 'WTX&', sox: '^SOX', nas: '^IXIC', dji: '^DJI', tsm: 'TSM', twii: '^TWII', fx: 'USDTWD=X' };
const num = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
export async function onRequestGet({ request, env }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=30' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  try {
    const out = {};
    // 匯率要單獨查（和其他代號放在同一批，Yahoo 有時候會回空的）
    for (const batch of [Object.values(SYMS).filter(s => s !== SYMS.fx), [SYMS.fx]]) {
      const r = await fetch(`https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;fields=avgPrice;symbols=${encodeURIComponent(batch.join(','))}`, { headers: UA });
      const j = await r.json().catch(() => []);
      for (const m of Array.isArray(j) ? j : []) { const k = Object.keys(SYMS).find(k => SYMS[k] === m.symbol); if (!k) continue; const p = num(m.price), pv = num(m.regularMarketPreviousClose);
        out[k] = { price: p, prev: pv, chg: p && pv ? p / pv - 1 : null, t: Number.isFinite(Date.parse(m.regularMarketTime)) ? new Date(Date.parse(m.regularMarketTime) + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : null }; }
    }
    const tw = out.twii, f = out.fut; const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const ixPrev = tw ? (tw.t && tw.t.slice(0, 10) === today && tw.t.slice(11) >= '09:00' ? tw.prev : tw.price) : null;
    const est = ixPrev && f && Number.isFinite(f.chg) ? ixPrev * (1 + f.chg * 1.02) : null;
    return json({ at: new Date().toISOString(), q: out, ixPrev, estOpen: est });
  } catch (e) { return json({ error: e.message }, 502); }
}
