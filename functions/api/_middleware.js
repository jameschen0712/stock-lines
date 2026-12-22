// 所有 /api/* 共用（只套在 /api 底下：放在 functions/ 最上層的話，每個靜態檔也會變成 Functions 請求、吃掉每天的請求額度）
//   1. 每個回應加 X-Fn: 1 —— 這個回應真的是我們的程式回的。網頁收到 5xx 卻沒有 X-Fn，就是 Cloudflare 自己擋下來的
//      （Error 1102 超過 CPU／記憶體上限、Error 1027 今天的免費請求次數用完……），不是我們的程式出錯
//   2. 5xx 加 X-Err-Src：錯誤是哪裡來的（yahoo 行情來源、supabase 資料庫、fn 我們的程式本身、config 伺服器沒設定好）
//   3. 程式丟出沒接住的錯誤：回 500＋JSON（原本 Cloudflare 會回 Error 1101 的 HTML 頁）
const srcOf = msg => /Yahoo|即時報價|報價格式|行情/.test(msg) ? 'yahoo' : /SUPABASE_SERVICE_KEY|還沒設定好|還沒啟用/.test(msg) ? 'config'
  : /select |insert |upsert |patch |delete |rest\/v1|PGRST|JWT|supabase|^\d{3} /i.test(msg) ? 'supabase' : 'fn';
export async function onRequest(ctx) {
  let res;
  try { res = await ctx.next(); }
  catch (e) { const msg = String(e && e.message || e).slice(0, 300);
    return new Response(JSON.stringify({ error: '伺服器錯誤：' + msg }), { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Fn': '1', 'X-Err-Src': srcOf(msg) } }); }
  if (res.status >= 500 && !res.headers.has('X-Err-Src')) { // 5xx 很少：讀出內容判斷來源
    let t = ''; try { t = await res.text(); } catch (e) { }
    let msg = t; try { msg = (JSON.parse(t) || {}).error || t; } catch (e) { }
    const out = new Response(t, res); out.headers.set('X-Fn', '1'); out.headers.set('X-Err-Src', srcOf(String(msg))); return out;
  }
  const out = new Response(res.body, res); out.headers.set('X-Fn', '1');
  return out;
}
export { srcOf };
