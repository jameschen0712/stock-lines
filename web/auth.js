// 帶登入憑證呼叫網站自己的 /api：憑證失效（例如在別的裝置改了密碼）就先換新一次，還是不行就登出回登入畫面
window.authFetch = async function (sb, url) {
  const call = s => fetch(url, { headers: { Authorization: 'Bearer ' + (s ? s.access_token : '') } });
  let { data } = await sb.auth.getSession(); let r = await call(data.session);
  if (r.status === 401) {
    const { data: d2, error } = await sb.auth.refreshSession();
    if (!error && d2.session) r = await call(d2.session);
    if (r.status === 401) { await sb.auth.signOut({ scope: 'local' }); alert('登入已失效（可能在別的裝置改過密碼），請重新登入。'); location.reload(); }
  }
  return r;
};
