// Cloudflare Pages Function：GET /api/ver → { v }：網站前端目前的版本（給 web/verwatch.js 比對「這個分頁是不是舊版」）
//   版本＝所有頁面 HTML 內容的雜湊。每次改 JS／CSS 都會改 HTML 裡的 ?v=，所以前端一改版本就變；
//   每天的資料更新（web/data/…）不會改 HTML，版本不變，不會一直叫使用者重新整理。不需要 build、也不用手動改版本檔。
//   （Cloudflare Pages 的 CF_PAGES_COMMIT_SHA 是建置時的環境變數，官方文件沒有保證 Functions 執行時拿得到；有的話只附在 sha 當參考，
//    而且它每次 commit（包含每天的資料更新）都會變，不適合拿來判斷。）
//   不需要登入；同一個執行個體 60 秒內重用上一次算好的結果。
const PAGES = ['/', '/radar', '/watch', '/paper', '/chart', '/buy', '/pulse', '/help', '/playback', '/replay'];
let memo = null;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function page(env, base, p) {
  let r = await env.ASSETS.fetch(new URL(p, base), { redirect: 'manual' });
  for (let i = 0; i < 3 && r.status >= 300 && r.status < 400 && r.headers.get('location'); i++) r = await env.ASSETS.fetch(new URL(r.headers.get('location'), base), { redirect: 'manual' });
  return r.ok ? r.text() : '';
}
export async function version(env, url) {
  if (!env || !env.ASSETS) return null;
  const T = await Promise.all(PAGES.map(p => page(env, url, p).catch(() => '')));
  if (!T.some(Boolean)) return null;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(T.join('\u0000')));
  return [...new Uint8Array(h)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function onRequestGet({ request, env }) {
  try {
    if (!memo || Date.now() - memo.t > 60e3) memo = { t: Date.now(), v: await version(env, request.url) };
    return json({ v: memo.v, sha: (env && env.CF_PAGES_COMMIT_SHA) || null });
  } catch (e) { return json({ v: null, error: String(e && e.message || e).slice(0, 200) }); }
}
