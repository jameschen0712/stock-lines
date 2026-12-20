// Cloudflare Pages Function：GET /api/pulse            → 我所有持股的病歷卡 + 大盤 + 整體持股
//                           GET /api/pulse?codes=2330 → 另外加看這些代號（沒持有也可以）
// 需要登入（Authorization: Bearer <Supabase access token>），用使用者自己的權限讀持股（RLS）。
import { checkup } from '../../shared/gather.js';
import stats from '../../web/data/stats.json';
import { PLAN_SEL } from '../../shared/order.js';
import { loadPlanHist } from '../../shared/advice.js';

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
      get(`daily_plan_public?select=${PLAN_SEL}&order=d.desc&limit=1`).catch(e => { planErr = '讀取最新計畫失敗：' + String(e && e.message || e).slice(0, 300); return []; }),
      get('settings?select=cash&limit=1').catch(() => []), // 帳戶現金：「開盤的單」股數＝（現金＋持股市值）÷ 10（只讀自己的那一列；capital 已不用）
    ]);
    const plan = planRow[0] || null; // 欄位已經在 select 裡攤平成 { d, buys, rules, market, strong, strat }
    if (!plan && !planErr) planErr = '找不到最新的收盤計畫（daily_plan_public 沒有資料）';
    // 歷史計畫：持股分類（急跌期間買的 → 急跌持股；買進那天大盤濾網沒過 → 自己判斷）、急跌觸發日（空手也要讀：只有觸發後第一天才列成要買的單）
    //   daily_plan 本表只有伺服器金鑰讀得到；沒設定伺服器金鑰就用使用者權杖讀 daily_plan_public（同樣的欄位）
    let planHist = null; const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    if (env.SUPABASE_SERVICE_KEY) { const SK = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` };
      planHist = await loadPlanHist(async p => { const r = await fetch(`${url}/rest/v1/${p}`, { headers: SK }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); }, pos.map(p => p.buy_date), today).catch(() => null); }
    if (!planHist) planHist = await loadPlanHist(get, pos.map(p => p.buy_date), today, 'daily_plan_public').catch(() => null);
    // 導師建議（shared/advice.js，和模擬頁、Telegram 同一份）：每檔持股要賣／續抱／轉成急跌持股、開盤的單、頂端一句話
    const r = await checkup(pos, extra, { stats, plan, planHist, planErr, funds: setRow[0] && setRow[0].cash != null ? { cash: +setRow[0].cash } : null });
    return json({ ...r, plan: plan ? { d: plan.d, buys: plan.buys, rules: plan.rules, market: plan.market, strong: plan.strong || [] } : null });
  } catch (e) {
    if (/401|JWT/.test(e.message)) return json({ error: '請先登入' }, 401);
    return json({ error: '把脈失敗：' + e.message }, 500);
  }
}
