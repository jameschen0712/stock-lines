// 帶登入憑證呼叫網站自己的 /api：憑證失效（例如在別的裝置改了密碼）就先換新一次，還是不行就登出回登入畫面
//   伺服器忙碌保護：收到 Cloudflare 自己擋下來的錯誤（5xx 卻沒有我們程式加的 X-Fn 標頭：超過 CPU 上限 Error 1102、今天的免費請求次數用完 Error 1027 等；或 429），
//   背景輪詢（wlive、quotes、livescan、live、premarket）先停一下：10 秒起、連續再錯就加倍，最多 2 分鐘；成功一次就恢復。使用者自己按的（K 線、下單…）照常送
const POLL = /\/api\/(wlive|quotes|livescan|live|premarket|world)\b/;
window.apiBusy = window.apiBusy || { until: 0, n: 0 };
// 錯誤的說明文字：r＝fetch 的回應；what＝哪一個功能（例如「即時行情」）
window.apiErrText = function (r, what) {
  const st = r ? r.status : 0, src = r && r.headers ? r.headers.get('X-Err-Src') : null, fn = r && r.headers ? r.headers.get('X-Fn') : null;
  const pre = what ? what + '：' : '';
  if (r && r.headers && r.headers.get('X-Skip')) return pre + '伺服器忙碌，稍後自動再試';
  if (st >= 500 && !fn) return `${pre}伺服器暫時忙碌（${st}，Cloudflare 擋下），稍後再試`;
  if (src === 'yahoo') return `${pre}行情來源（Yahoo）暫時讀不到（${st}），稍後再試`;
  if (src === 'supabase') return `${pre}資料庫暫時讀不到（${st}），稍後再試`;
  return `${pre}讀取失敗（${st}）`;
};
window.authFetch = async function (sb, url) {
  if (sb && !window.__sb) window.__sb = sb; // 給共用元件（病歷卡的小 K 線）用
  const B = window.apiBusy;
  if (POLL.test(url) && Date.now() < B.until) return new Response(JSON.stringify({ error: '伺服器忙碌，稍後自動再試' }), { status: 503, headers: { 'Content-Type': 'application/json', 'X-Skip': '1' } });
  const call0 = s => fetch(url, { headers: { Authorization: 'Bearer ' + (s ? s.access_token : '') } });
  const call = async s => { const r = await call0(s);
    if ((r.status >= 500 && !r.headers.get('X-Fn')) || r.status === 429) { B.n++; B.until = Date.now() + Math.min(120e3, 10e3 * 2 ** Math.min(4, B.n - 1)); }
    else if (r.ok) B.n = 0;
    return r; };
  let { data } = await sb.auth.getSession(); let r = await call(data.session);
  if (r.status === 401) {
    const { data: d2, error } = await sb.auth.refreshSession();
    if (!error && d2.session) r = await call(d2.session);
    if (r.status === 401) { await sb.auth.signOut({ scope: 'local' }); alert('登入已失效（可能在別的裝置改過密碼），請重新登入。'); location.reload(); }
  }
  return r;
};

// 股票清單（代號、名稱）一天才變一次：存在瀏覽器 12 小時，不必每次開頁都從資料庫抓兩千筆
window.cachedStocks = async function (load) {
  const K = 'stocks_v1';
  try { const c = JSON.parse(localStorage.getItem(K)); if (c && c.exp > Date.now() && c.list && c.list.length > 500) return c.list; } catch (e) {}
  const list = await load();
  try { if (list && list.length > 500) localStorage.setItem(K, JSON.stringify({ exp: Date.now() + 12 * 3600e3, list })); } catch (e) {}
  return list;
};
