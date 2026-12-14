// GET /api/live → 盤中即時買點（伺服器用昨天收盤的狀態＋現價算，公式不放在網頁上）；全站共用，快取 60 秒
import * as Y from '../../shared/yahoo.js';
import { authorized } from '../../shared/edgeauth.js';
import { vdb, taipei } from '../../shared/vtrade.js';
import '../../shared/livesig.js';
import { evalWatch } from '../../shared/watchsig.js';
const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';
export async function onRequestGet({ request, env, waitUntil }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=30' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  if (!env.SUPABASE_SERVICE_KEY) return json({ error: '伺服器還沒設定好' }, 503);
  const now = taipei(); const ck = new Request(new URL(request.url).origin + '/__live/' + now.date + '/' + now.hm.slice(0, 5));
  const hit = await caches.default.match(ck); if (hit) return new Response(hit.body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=30' } });
  try {
    const D = vdb(env.SUPABASE_URL || URL_, env.SUPABASE_SERVICE_KEY);
    const P = (await D.get(`daily_plan?select=d,state:data->state,watch:data->watch,market:data->market,r20cut:data->r20cut,panicN:data->panicN&d=lt.${now.date}&order=d.desc&limit=1`))[0];
    if (!P || !P.state) return json({ date: now.date, list: [], watch: null, note: '沒有前一天的計畫' });
    const Q = await Y.quotes([...new Set(['t00', ...Object.keys(P.state), ...(P.watch || []).map(w => w.code)])]);
    const live = Q.t00 && String(Q.t00.date).replace(/-/g, '') === now.date.replace(/-/g, '') && now.hm >= '09:00';
    const L = live ? globalThis.LiveSig.liveSignals(P, Q, now.hm > '13:30' ? '13:30' : now.hm, Q.t00.price) : { list: [] };
    const body = JSON.stringify({ date: now.date, hm: now.hm, live, plan: P.d, list: L.list.map(x => ({ ...x, types: [...x.types] })), panicCount: L.panicCount, isPanic: L.isPanic, deep: L.deep, gap: L.gap, watch: live ? evalWatch(P, Q) : null, watchN: (P.watch || []).length });
    const res = new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60' } });
    const w = caches.default.put(ck, res.clone()); if (waitUntil) waitUntil(w);
    return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=30' } });
  } catch (e) { return json({ error: e.message }, 502); }
}
