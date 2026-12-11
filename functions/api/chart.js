// Cloudflare Pages Function：GET /api/chart?code=2454 → Yahoo 日線（約一年半，含今天盤中）＋加權指數日線
// 個股走勢頁用它補上資料庫還沒有的最近日子（資料庫的長歷史由每日更新程式寫入）。
import * as Y from '../../shared/yahoo.js';
const DEFAULT_URL = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const DEFAULT_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0';
export async function onRequestGet({ request, env }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=30' } });
  const auth = request.headers.get('Authorization') || '';
  const r = auth.startsWith('Bearer ') ? await fetch(`${env.SUPABASE_URL || DEFAULT_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY || DEFAULT_ANON, Authorization: auth } }) : null;
  if (!r || !r.ok) return json({ error: '請先登入' }, 401);
  const code = new URL(request.url).searchParams.get('code') || '';
  if (!/^[0-9A-Za-z]{2,7}$/.test(code)) return json({ error: '代號不對' }, 400);
  try {
    const Q = await Y.quotes([code]); const q = Q[code]; if (!q) return json({ error: '查不到這個代號' }, 404);
    const D = await Y.charts([q.symbol, '^TWII'], 'd');
    return json({ code, name: q.name, exchange: q.exchange, bars: D[code] || [], index: (D.t00 || []).map(b => ({ d: b.d, c: b.c })) });
  } catch (e) { return json({ error: e.message }, 502); }
}
