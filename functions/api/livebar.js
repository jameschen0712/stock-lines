// GET /api/livebar?l=2026-12-21&codes=2330,2454,7771.260301.261221[&ix=1]
// 瀏覽器自己算 K 線時，跟伺服器要「即時的那一點點」：Yahoo 報價＋日線缺的日子（和 /api/lines 接上今天那根用的是同一份來源、同一份快取）
//   很輕：不讀股價資料庫、不算三條線；一次最多 50 檔只打 Yahoo 一次（15 秒內大家共用）
//   l：瀏覽器的靜態檔到哪一天；代號後面 .第一天.最後一天＝這檔的資料範圍和大家不同（官方日線不到 30 根、停牌）
//   ix=1：連加權指數一年半的日子都給（瀏覽器一份資料版本只要一次，用來補日曆缺的日子）
// 回傳 { at, today, t0, ix:[[日期,收盤]…], b:{ 代號:{ s:Yahoo 代號, q:報價|null, y:[[d,o,h,l,c,v]…] } } [, liveErr] }
//   x:1＝Yahoo 沒有這檔（/api/lines 這時也什麼都不接）；n:1＝這次來不及補日線（子請求上限），瀏覽器改用 /api/lines
//   上市櫃前的興櫃價只有官方日線不到 30 根時才用（shared/linescore.js applyLive），所以平常不用給更早的日子
import * as Y from '../../shared/yahoo.js';
import { authorized } from '../../shared/edgeauth.js';
import { vdb } from '../../shared/vtrade.js';
import { LIVE_ERR, symGet, symPut, symDb } from '../../shared/ysym.js';
const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const MAX = 50, CHARTS = 12; // 一次最多補幾檔日線（免費方案一次呼叫最多 50 個子請求，每檔日線含快取讀寫最多 3 個）
const day = y6 => `20${y6.slice(0, 2)}-${y6.slice(2, 4)}-${y6.slice(4)}`;
export async function onRequestGet(ctx) {
  const { request, env } = ctx; const waitUntil = p => ctx.waitUntil(p);
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const P = new URL(request.url).searchParams, l = P.get('l') || ''; if (!/^\d{4}-\d{2}-\d{2}$/.test(l)) return json({ error: '日期不對' }, 400);
  const want = new Map(); for (const x of (P.get('codes') || '').split(',')) { const m = x.match(/^([0-9A-Za-z]{2,7})(?:\.(\d{6})\.(\d{6}))?$/); if (m) want.set(m[1], { first: m[2] ? day(m[2]) : '', last: m[3] ? day(m[3]) : l }); }
  if (!want.size || want.size > MAX) return json({ error: `代號不對（一次最多 ${MAX} 檔）` }, 400);
  const codes = [...want.keys()], today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  try {
    let Q = null; try { Q = await Y.quotes(codes); } catch (e) { /* Yahoo 限流：和 /api/lines 一樣降級 */ }
    const out = { at: new Date().toISOString(), today, t0: '', ix: [], b: {}, ...(Q ? {} : { liveErr: LIVE_ERR }) };
    let TW = null; try { TW = (await Y.charts(['^TWII'], 'd')).t00 || []; } catch (e) { if (Q) throw e; } // 報價有、日線沒有：/api/lines 這時整個失敗，這裡也一樣
    if (TW) { out.t0 = TW.length ? TW[0].d : ''; out.ix = TW.filter(b => P.get('ix') === '1' || b.d > l).map(b => [b.d, b.c]); }
    const D = env.SUPABASE_SERVICE_KEY ? vdb(env.SUPABASE_URL || URL_, env.SUPABASE_SERVICE_KEY) : null; let budget = CHARTS;
    await Promise.all(codes.map(async code => {
      const { first, last } = want.get(code), o = out.b[code] = {}; const q = Q && Q[code];
      if (Q) { if (!q) { o.x = 1; return; } o.s = q.symbol; symPut(code, q.symbol, waitUntil);
        o.q = { traded: q.traded, date: q.date, open: q.open, high: q.high, low: q.low, price: q.price, prev: q.prev, vol: q.vol };
        // 不用讀這檔日線的情況：前面沒有要補的，而且（報價就是下一個交易日的那一根，或已經沒有新的日子）
        const bar = q.traded && q.date && q.open && q.high && q.low && q.date > last;
        const gap = TW.some(b => b.d > last && (!bar || b.d < q.date));
        if (first <= out.t0 && !gap && (bar || !(q.date > last))) return; }
      else { if (!TW) { o.x = 1; if (first) o.s = await symGet(code) || (D ? await symDb(D, code) : null); return; } /* 有帶範圍的（上市不久）多半沒有事件表，瀏覽器要靠 Yahoo 代號知道是上市還是上櫃 */ if (budget < 1) { o.n = 1; return; } const s = await symGet(code) || (D ? await symDb(D, code) : null); if (!s) { o.x = 1; return; } o.s = s; }
      if (budget-- < 1) { o.n = 1; return; }
      try { const B = (await Y.charts([o.s], 'd'))[code] || []; o.y = B.filter(b => b.d > last || (first && b.d < first)).map(b => [b.d, b.o, b.h, b.l, b.c, b.v]); } catch (e) { if (Q) o.n = 1; else o.x = 1; }
    }));
    return json(out);
  } catch (e) { return json({ error: e.message }, 502); }
}
