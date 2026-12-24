// GET /api/livescan → 雷達範圍（約 560 檔）的即時價，加上盤中即時的多空星星（雷達「選股篩選」的多頭／空頭五星、六星）
//   日三線跟著現價算（每日更新存好的 carry ＋ 今天的高、低、現價、累計量，公式見 shared/livestar.js，和 K 線圖同一套）；週三線看本週到現在（也跟著現價）
//   所有使用者共用：盤中以 Cloudflare 邊緣快取 60 秒（同一分鐘內只打一次 Yahoo）；收盤後、假日回最後一份（不再打 Yahoo）
//   Yahoo 讀不到（999 限流等）：回上一份並標 stale；完全沒有上一份就回空的 q（網頁照上一個收盤的星星），不報錯
// 回傳：{ date（台北日期）, md（報價的交易日）, plan（carry 的日期）, qAt, qHm, stale?, err?, done?, nocarry?, after?,
//         q: { 代號: [現價, 高, 低, 量（張）, 時間 HH:MM, 星星, 參考價（平盤價）] } }
//   星星：和 scan 第 27 欄同一套位元（1/2/4 日趨勢/資金/動能、8/16/32 週、64 新股）＋128 今天除權息、減資（已照參考價比例還原）＋256 日三線算不出來（讀不到參考價，網頁顯示「—」）；
//         null＝沒有即時星星（每日更新已經跑完 done、還沒有 carry nocarry、今天沒成交）
import { stockList } from '../../shared/yahoo.js';
import { authorized } from '../../shared/edgeauth.js';
import { vdb, taipei } from '../../shared/vtrade.js';
import { liveStar, weekOfCarry } from '../../shared/livestar.js';
const URL_ = 'https://diifvlgkysbikxqkvnxc.supabase.co';
const BATCH = 50; // 一次查 50 檔（和 /api/quotes 相同）；560 檔＝12 次，依序打、第一次失敗後面就不打
const num = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) ? v : null; };
const pos = x => { const v = num(x); return v != null && v > 0 ? v : null; };
const tpe = ms => new Date(ms + 8 * 3600e3).toISOString();

// 每個 isolate 自己記住：carry（10 分鐘）、最後一份成功的結果
let CARRY = null, LAST = null;
export function __reset() { CARRY = null; LAST = null; } // 測試用
const LASTKEY = 'https://cache.local/livescan/v2/last';

async function loadCarry(D) {
  if (CARRY && CARRY.exp > Date.now()) return CARRY;
  const r = (await D.get('daily_plan?select=d,sc:data->scarry&order=d.desc&limit=1'))[0];
  let c = null;
  if (r && r.sc && r.sc.c && Object.keys(r.sc.c).length) c = { d: r.d, cd: r.sc.d || r.d, c: r.sc.c, codes: Object.keys(r.sc.c).sort(), nocarry: false };
  else { // 每日更新還沒跑過新版：只有雷達的代號，沒有 carry（只給報價，星星照上一個收盤）
    const s = (await D.get('daily_plan?select=d,scan:data->scan&order=d.desc&limit=1'))[0];
    c = { d: s ? s.d : null, cd: null, c: {}, codes: s && Array.isArray(s.scan) ? s.scan.map(x => x[0]).sort() : [], nocarry: true }; }
  CARRY = { ...c, exp: Date.now() + 600e3 }; return CARRY;
}

// 依序打 Yahoo：每批 50 檔，第一批失敗後面就不打（不要越打越兇），失敗的批次用上一份補
async function fetchAll(codes, waitUntil) {
  const out = {}; let failed = null, stale = false, at = Date.now();
  for (let i = 0; i < codes.length; i += BATCH) {
    if (failed) break;
    const R = await stockList(codes.slice(i, i + BATCH).map(c => `${c}.TW`), { fresh: 20, keep: 90, retry: true, waitUntil }); // 上櫃股 Yahoo 會自動對應到 .TWO（和 /api/quotes 相同）
    if (!R.list) { failed = R.err || 'Yahoo 讀不到'; break; } if (R.stale) { stale = true; at = Math.min(at, R.at); }
    for (const m of R.list) { const code = m.systexId || String(m.symbol).split('.')[0]; const price = pos(m.price); if (!price) continue;
      const ms = Date.parse(m.regularMarketTime); if (!Number.isFinite(ms)) continue; const t = tpe(ms);
      out[code] = { p: price, h: pos(m.regularMarketDayHigh), l: pos(m.regularMarketDayLow), v: num(m.volumeK) ?? Math.round((num(m.volume) || 0) / 1000), prev: pos(m.regularMarketPreviousClose), d: t.slice(0, 10), hm: t.slice(11, 16) }; }
  }
  return { Q: out, failed, stale, at };
}

function build(C, Q, today) {
  // 報價的交易日：多數股票的日期（盤前是上一個交易日）
  const cnt = {}; for (const c in Q) cnt[Q[c].d] = (cnt[Q[c].d] || 0) + 1; const md = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || (a < b ? 1 : -1))[0] || null;
  const done = !!(md && C.cd && md <= C.cd); // 每日更新已經包含這一天：星星改看 scan
  const q = {}; let nStar = 0;
  for (const c of C.codes) { const x = Q[c]; if (!x || x.d !== md) continue;
    let s = null; const e = C.c[c];
    if (!done && e && x.h && x.l) { const h = Math.max(x.h, x.p), l = Math.min(x.l, x.p); // 和 K 線圖今天那一根相同：高低包含現價
      if (x.prev) s = liveStar(e, C.cd, md, { h, l, c: x.p, v: (x.v || 0) * 1000, ref: x.prev, d: md }); // 參考價：Yahoo 的昨收／平盤價（除權息日是除權息後的參考價，和 /api/wlive 相同）
      else { const w = weekOfCarry(e, C.cd, md); if (Number.isInteger(w)) s = w | 256; } } // 讀不到參考價：不知道今天有沒有除權息，日三線不算
    if (s != null) nStar++;
    q[c] = [x.p, x.h, x.l, x.v, x.hm, s, x.prev]; }
  return { date: today, md, plan: C.cd || C.d, done, nocarry: C.nocarry, nStar, q };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx; const waitUntil = p => { try { ctx.waitUntil(p); } catch (e) { } };
  const hdr = cc => ({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cc });
  const json = (o, s = 200, cc = 'no-store') => new Response(JSON.stringify(o), { status: s, headers: hdr(cc) });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  if (!env.SUPABASE_SERVICE_KEY) return json({ error: '伺服器還沒設定好' }, 503);
  const now = taipei(); const wd = now.dow >= 1 && now.dow <= 5; const session = wd && now.hm >= '08:55' && now.hm < '13:35';
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const ck = 'https://cache.local/livescan/v2/b/' + now.date + '/' + now.hm; // 盤中：每分鐘一份，所有人共用
  const getLast = async () => { if (LAST) return LAST; if (!cache) return null; try { const h = await cache.match(LASTKEY); if (h) { LAST = await h.json(); return LAST; } } catch (e) { } return null; };
  // 最近一次收盤（13:31，平日）的時間：最後一份比它新，就是收盤後的最終版，盤後不必再打 Yahoo
  const lastClose = (() => { let t = Date.parse(now.date + 'T13:31:00+08:00'); if (!(wd && now.hm >= '13:31')) t -= 864e5; for (let k = 0; k < 7; k++) { const dw = new Date(t + 8 * 3600e3).getUTCDay(); if (dw >= 1 && dw <= 5) break; t -= 864e5; } return t; })();
  try {
    if (session && cache) { try { const hit = await cache.match(ck); if (hit) return new Response(hit.body, { headers: { ...hdr('private, max-age=20'), 'X-Livescan': 'hit' } }); } catch (e) { } }
    const D = vdb(env.SUPABASE_URL || URL_, env.SUPABASE_SERVICE_KEY);
    if (!session) { const L = await getLast(); if (L && L.at >= lastClose && !L.stale) { let o = L;
      if (!L.done) { const C = await loadCarry(D).catch(() => null); if (C && C.cd && L.md && C.cd >= L.md) o = { ...L, done: true, nStar: 0, q: Object.fromEntries(Object.entries(L.q).map(([c, z]) => [c, [...z.slice(0, 5), null, z[6]]])) }; } // 每日更新已經包含這一天：星星改看 scan
      return json({ ...o, date: now.date, after: true }, 200, 'private, max-age=300'); } }
    const C = await loadCarry(D); if (!C.codes.length) return json({ date: now.date, q: {}, nocarry: true, err: '還沒有雷達名單' });
    const F = await fetchAll(C.codes, waitUntil);
    const prev = await getLast();
    if (F.failed || !Object.keys(F.Q).length) { // Yahoo 讀不到：用上一份補（同一天的才補）
      const keep = prev && prev.q ? prev : null; const Q2 = { ...F.Q };
      if (keep) for (const c of C.codes) if (!Q2[c] && keep.q[c] && keep.md) { const z = keep.q[c]; Q2[c] = { p: z[0], h: z[1], l: z[2], v: z[3], hm: z[4], prev: z[6], d: keep.md }; }
      const o = { ...build(C, Q2, now.date), at: Date.now(), qAt: keep ? keep.qAt : null, qHm: keep ? keep.qHm : null, stale: true, err: keep ? `即時價暫時讀不到，先顯示 ${keep.qHm} 的價格和星星` : '即時價暫時讀不到，星星照上一個收盤' };
      if (!keep) { o.q = {}; o.nStar = 0; }
      const body = JSON.stringify(o); if (session && cache) waitUntil(cache.put(ck, new Response(body, { headers: hdr('public, max-age=15') })).catch(() => { }));
      return new Response(body, { headers: hdr('private, max-age=10') });
    }
    const o = { ...build(C, F.Q, now.date), at: Date.now(), qAt: F.at, qHm: tpe(F.at).slice(11, 16), ...(F.stale ? { stale: true } : {}) };
    const body = JSON.stringify(o);
    if (cache) { if (session) waitUntil(cache.put(ck, new Response(body, { headers: hdr('public, max-age=60') })).catch(() => { }));
      if (!F.stale) { LAST = o; waitUntil(cache.put(LASTKEY, new Response(body, { headers: hdr('public, max-age=604800') })).catch(() => { })); } }
    return new Response(body, { headers: hdr(session ? 'private, max-age=20' : 'private, max-age=300') });
  } catch (e) { return json({ error: e.message, q: {}, stale: true, err: '即時價暫時讀不到，星星照上一個收盤' }, 200, 'no-store'); }
}
