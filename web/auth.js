// 帶登入憑證呼叫網站自己的 /api：憑證失效（例如在別的裝置改了密碼）就先換新一次，還是不行就登出回登入畫面
window.authFetch = async function (sb, url) {
  if (sb && !window.__sb) window.__sb = sb; // 給共用元件（病歷卡的小 K 線）用
  const call = s => fetch(url, { headers: { Authorization: 'Bearer ' + (s ? s.access_token : '') } });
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
