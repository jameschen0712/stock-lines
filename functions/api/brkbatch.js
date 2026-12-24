// GET /api/brkbatch?codes=2330,2317,...&n=5          一次讀多檔的「突破新高買賣點」摘要（雷達「今日買點」用）
// GET /api/brkbatch?codes=2330,2317,...&n=61&full=1  一次讀多檔，每檔是和 /api/lines?code=…&tf=d&n=61&z=1 一模一樣的回應（自選股用）
// 每一檔都是 /api/lines（tf=d、z=1、同一個 n）的結果，規則完全沒有另外寫一份：
//   1. 先直接讀 /api/lines 存在邊緣的同一份快取（同一個鍵，見 shared/lineskey.js）
//   2. 沒有的才在伺服器內部呼叫 /api/lines（同時最多 6 檔；Cloudflare 一次呼叫同時只能開 6 個連線）
//      不在這支程式裡直接算：免費方案一次呼叫的子請求最多 50 個、CPU 時間也很短，一檔就要讀好幾次資料庫和 Yahoo，十幾檔放在一起會超過
// 回傳 { r: { 代號: 摘要或完整回應 } }；某一檔讀不到或資料不足：{ _s: 狀態碼, error }（網頁當成那一檔讀取失敗，和逐檔讀的時候一樣）
// 摘要：brk 只留雷達用得到的部分，形狀和原本的 brk 相同（b／s 只留最後一個買點／賣點日、bp／sw／hi（高檔買點離季線多少）只留那一天，st 只留 hold，wnow、t2060、tday、stl、pend 照原樣）
import { authorized } from '../../shared/edgeauth.js';
import { linesCacheKey } from '../../shared/lineskey.js';
const MAX = 12, CONC = 6;
const last = M => Object.keys(M || {}).sort().pop() || null;
function brief(B) {
  if (!B) return null; const lb = last(B.b), ls = last(B.s); const o = { b: lb ? { [lb]: 1 } : {}, s: ls ? { [ls]: 1 } : {}, bp: {}, sw: {} };
  if (lb && B.bp && lb in B.bp) o.bp[lb] = B.bp[lb]; if (lb && B.hi && lb in B.hi) o.hi = { [lb]: B.hi[lb] }; // 高檔買點（只有最後一個買點） if (ls && B.sw && ls in B.sw) o.sw[ls] = B.sw[ls];
  if (B.st) o.st = { hold: B.st.hold ?? null };
  if (B.ov) o.ov = { k: B.ov.k, p: B.ov.p, nx: B.ov.nx }; // 上方套牢（最後一根）
  for (const k of ['wnow', 't2060', 'tday', 'stl', 'pend']) if (k in B) o[k] = B[k];
  return o;
}
export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (!(await authorized(request, env))) return json({ error: '請先登入' }, 401);
  const P = new URL(request.url).searchParams;
  const codes = [...new Set((P.get('codes') || '').split(',').filter(Boolean))];
  if (!codes.length || codes.length > MAX || !codes.every(c => /^[0-9A-Za-z]{2,7}$/.test(c))) return json({ error: `代號不對（一次最多 ${MAX} 檔）` }, 400);
  const n = /^\d{1,4}$/.test(P.get('n') || '') ? P.get('n') : '5', full = P.get('full') === '1';
  const qs = c => new URLSearchParams({ code: c, tf: 'd', n, z: '1' }); // 和網頁逐檔呼叫時的參數相同（快取鍵也就相同）
  const cache = typeof caches !== 'undefined' ? caches.default : null; const got = {};
  await Promise.all(codes.map(async c => { if (!cache) return; try { const h = await cache.match(linesCacheKey(qs(c))); if (h) got[c] = { s: 200, t: await h.text(), le: !!h.headers.get('X-Live-Err') }; } catch (e) { } }));
  const miss = codes.filter(c => !got[c]); let k = 0;
  await Promise.all(Array.from({ length: Math.min(CONC, miss.length) }, async () => { while (k < miss.length) { const c = miss[k++];
    try { const r = await fetch(new URL('/api/lines?' + qs(c), request.url), { headers: { Authorization: request.headers.get('Authorization') || '' } }); got[c] = { s: r.status, t: await r.text(), le: !!r.headers.get('X-Live-Err') }; }
    catch (e) { got[c] = { s: 502, t: '' }; } } }));
  let short = false; const parts = [];
  for (const c of codes) { const g = got[c]; let J = null; try { J = JSON.parse(g.t); } catch (e) { }
    if (g.le || (J && J.liveErr)) short = true;
    const bad = g.s !== 200 || !J || J.error; let v;
    if (bad) v = JSON.stringify({ _s: g.s, error: (J && J.error) || `讀取失敗 ${g.s}` });
    else if (full) v = g.t; // 原封不動
    else v = JSON.stringify({ brk: brief(J.brk), ...(J.liveErr ? { liveErr: J.liveErr } : {}) });
    parts.push(JSON.stringify(c) + ':' + v); }
  return new Response('{"r":{' + parts.join(',') + '}}', { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': short ? 'private, max-age=5' : 'private, max-age=20' } });
}
