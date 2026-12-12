// GET /api/rank?d=2024-03-15 → 那天的排行榜（漲幅、跌幅、成交值、外資／投信買賣超），歷史練習一般模式用
import { authorized } from '../../shared/edgeauth.js';
import { vdb } from '../../shared/vtrade.js';
const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';
export async function onRequestGet({ request, env }) {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=86400' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const d = new URL(request.url).searchParams.get('d') || ''; if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return json({ error: '日期不對' }, 400);
  const D = vdb(env.SUPABASE_URL || URL_, env.SUPABASE_SERVICE_KEY);
  const all = async q => { const out = []; for (let f = 0; f < 5000; f += 1000) { const r = await D.get(`${q}&offset=${f}&limit=1000`); out.push(...r); if (r.length < 1000) break; } return out; };
  try {
    const [pv] = await D.get(`index_daily?select=d&d=lt.${d}&order=d.desc&limit=1`); if (!pv) return json({ error: '沒有前一天的資料' }, 404);
    // 比較舊的日子：資料庫已經清掉，改讀靜態月檔
    const asset = async p => { try { const r = await env.ASSETS.fetch(new URL(p, request.url)); return r.ok ? r.json() : null; } catch (e) { return null; } };
    const mpx = async day => { const M = await asset(`/hist/m/${day.slice(0, 7)}.json`); if (!M) return []; const k = M.d.indexOf(+day.slice(8)); if (k < 0) return []; return Object.entries(M.s).filter(([, a]) => a[k]).map(([code, a]) => ({ code, c: a[k][3], v: a[k][4] })); };
    const mch = async day => { const M = await asset(`/hist/cm/${day.slice(0, 7)}.json`); if (!M) return []; const k = M.d.indexOf(+day.slice(8)); if (k < 0) return []; return Object.entries(M.s).filter(([, a]) => a[k]).map(([code, a]) => ({ code, fi: a[k][0], it: a[k][1], dl: a[k][2] })); };
    let [now, prev, ch] = await Promise.all([all(`prices?select=code,c,v&d=eq.${d}&order=code`), all(`prices?select=code,c&d=eq.${pv.d}&order=code`), all(`chips?select=code,fi,it,dl&d=eq.${d}&order=code`).catch(() => [])]);
    if (!now.length) now = await mpx(d); if (!prev.length) prev = await mpx(pv.d); if (!ch.length) ch = await mch(d);
    const P = Object.fromEntries(prev.map(r => [r.code, +r.c])), Cm = Object.fromEntries(ch.map(r => [r.code, r]));
    const rows = now.filter(r => /^\d{4}$/.test(r.code) && +r.c > 0 && P[r.code]).map(r => { const c = +r.c, x = Cm[r.code]; return [r.code, c, +(c / P[r.code] - 1).toFixed(4), Math.round(c * +r.v / 1e6), x ? x.fi : null, x ? x.it : null, x ? x.dl : null]; });
    const top = (f, n = 50) => rows.slice().sort(f).slice(0, n);
    return json({ d, prev: pv.d, n: rows.length, chips: ch.length > 0,
      up: top((a, b) => b[2] - a[2]), dn: top((a, b) => a[2] - b[2]), val: top((a, b) => b[3] - a[3]),
      fiB: top((a, b) => (b[4] ?? -1e12) - (a[4] ?? -1e12)), fiS: top((a, b) => (a[4] ?? 1e12) - (b[4] ?? 1e12)), itB: top((a, b) => (b[5] ?? -1e12) - (a[5] ?? -1e12)) });
  } catch (e) { return json({ error: e.message }, 502); }
}
