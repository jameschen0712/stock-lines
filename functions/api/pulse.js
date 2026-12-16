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
    let planErr = null;
    const [pos, planRow, setRow] = await Promise.all([
      get('positions?select=*&sell_date=is.null'),
      // 一般使用者的權杖讀不到 daily_plan 本表（schema.sql 已收回權限，只開放 daily_plan_public 這個 view）；
      // 以前讀本表失敗又被吞掉 → plan 一直是 null → 開盤的單不見、導師建議也少了大盤濾網／急跌買進。改讀 view，只拿用得到的欄位。
      get('daily_plan_public?select=d,buys:data->buys,rules:data->rules,market:data->market,strong:data->strong,strat:data->strat&order=d.desc&limit=1').catch(e => { planErr = '讀取最新計畫失敗：' + String(e && e.message || e).slice(0, 300); return []; }),
      get('settings?select=capital,cash&limit=1').catch(() => []), // 「開盤的單」算參考股數用（只讀自己的那一列）
    ]);
    const plan = planRow[0] || null; // 欄位已經在 select 裡攤平成 { d, buys, rules, market, strong, strat }
    const r = await checkup(pos, extra, { stats, plan });
    let order = null, orderErr = null; try { order = fromPulse({ plan, cards: r.cards, advice: r.advice, funds: setRow[0] || null }); } catch (e) { order = null; orderErr = String(e && e.stack || e).slice(0, 600); } // 「明天開盤的單」（shared/order.js，和 Telegram 同一份）
    if (!order && !orderErr) orderErr = planErr || '找不到最新的收盤計畫（daily_plan_public 沒有資料）'; // 算不出來一定附原因，不再整張默默消失
    return json({ ...r, order, orderErr, plan: plan ? { d: plan.d, buys: plan.buys, rules: plan.rules, market: plan.market, strong: plan.strong || [] } : null });
  } catch (e) {
    if (/401|JWT/.test(e.message)) return json({ error: '請先登入' }, 401);
    return json({ error: '把脈失敗：' + e.message }, 500);
  }
}
