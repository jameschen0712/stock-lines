// Cloudflare Pages Function：GET /api/pulse            → 我所有持股的病歷卡 + 大盤 + 整體持股
//                           GET /api/pulse?codes=2330 → 另外加看這些代號（沒持有也可以）
// 需要登入（Authorization: Bearer <Supabase access token>），用使用者自己的權限讀持股（RLS）。
import { checkup } from '../../shared/gather.js';
import stats from '../../web/data/stats.json';
import { fromPulse } from '../../shared/order.js';

const DEFAULT_URL = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const DEFAULT_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0';

export async function onRequestGet({ request, env }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  const url = env.SUPABASE_URL || DEFAULT_URL, anon = env.SUPABASE_ANON_KEY || DEFAULT_ANON;
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: '請先登入' }, 401);
  const H = { apikey: anon, Authorization: auth };
  const get = async p => { const r = await fetch(`${url}/rest/v1/${p}`, { headers: H }); if (!r.ok) throw new Error(`${r.status} ${await r.text()}`); return r.json(); };
  try {
    const u = new URL(request.url);
    const extra = (u.searchParams.get('codes') || '').split(',').map(s => s.trim()).filter(s => /^[0-9A-Za-z]{2,7}$/.test(s)).slice(0, 10);
    const [pos, planRow, setRow] = await Promise.all([
      get('positions?select=*&sell_date=is.null'),
      get('daily_plan?select=d,data&order=d.desc&limit=1').catch(() => []),
      get('settings?select=capital,cash&limit=1').catch(() => []), // 「開盤的單」算參考股數用（只讀自己的那一列）
    ]);
    const plan = planRow[0] ? { ...planRow[0].data, d: planRow[0].d } : null;
    const r = await checkup(pos, extra, { stats, plan });
    let order = null, orderErr = null; try { order = fromPulse({ plan, cards: r.cards, advice: r.advice, funds: setRow[0] || null }); } catch (e) { order = null; orderErr = String(e && e.stack || e).slice(0, 600); } // 「明天開盤的單」（shared/order.js，和 Telegram 同一份）
    return json({ ...r, order, orderErr, plan: plan ? { d: plan.d, buys: plan.buys, rules: plan.rules, market: plan.market, strong: plan.strong || [] } : null });
  } catch (e) {
    if (/401|JWT/.test(e.message)) return json({ error: '請先登入' }, 401);
    return json({ error: '把脈失敗：' + e.message }, 500);
  }
}
