// 股票旁邊的提醒小標籤：「處置中」「內部人賣股」（只是提醒，不改買賣規則、排序）。資料：data/warn.json（tools/warn/build.mjs，平日晚上自動更新）
//   Warn.chips(代號, 前面的分隔)：回 HTML（沒有就空字串）；Warn.ready：資料讀完（讀不到也會完成，只是不顯示）。點標籤跳說明，不會打開 K 線圖
(function (G) {
  let W = null; const day = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), sd = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`, esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ago = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  // t：今天（測試用）。處置：到結束日為止；內部人：申報後約 20 個交易日（28 天）內
  function of(code, J = W, t = day()) { const L = []; if (!J || J.v !== 1) return L; const p = (J.pun || {})[code], i = (J.ins || {})[code];
    if (p && p[1] >= t) L.push({ k: 'pun', t: p[0] > t ? `${sd(p[0])} 起處置` : `處置中到 ${sd(p[1])}`, tip: `處置期間 ${sd(p[0])}～${sd(p[1])}：改成約每 2 分鐘撮合一次，下單前可能要先付款或先圈存股票。2016～2026 年，處置中才出現的買點，約每 4 筆有 1 筆賠超過 20%；其他買點約每 13 筆 1 筆。只是提醒，買賣規則不變。` });
    if (i && ago(i[0], t) <= 28 && ago(i[0], t) >= 0) L.push({ k: 'ins', t: `內部人賣股 ${sd(i[0])}`, tip: `近一個月有大股東、董監或經理人申報要在市場賣出，共 ${i[1].toLocaleString('zh-TW')} 張（${i[2] >= 200 ? `約平常一天成交量的 ${Math.round(i[2] / 100).toLocaleString('zh-TW')} 倍` : `約平常一天成交量的 ${i[2]}%`}），最近一次 ${sd(i[0])}。申報不一定會全部賣完。2016～2026 年，這類申報後 20 個交易日，平均比同一天其他股票少 1.6～2.4 個百分點。贈與和信託不算。只是提醒，買賣規則不變。` });
    return L; }
  const chips = (code, sep = '') => of(code).map(x => `${sep}<span class="wnc" data-wntip="${esc(x.tip)}" title="${esc(x.tip)}">⚠ ${esc(x.t)}</span>`).join('');
  const api = { of, chips, ready: Promise.resolve() }; if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  api.ready = fetch('data/warn.json?d=' + new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 13)).then(r => r.ok ? r.json() : null).then(j => { W = j; }).catch(() => { });
  const close = () => { const o = document.getElementById('wnpop'); if (o) o.remove(); };
  document.addEventListener('click', e => { const t = e.target && e.target.closest && e.target.closest('[data-wntip]'); close(); if (!t) return; e.preventDefault(); e.stopPropagation();
    const d = document.createElement('div'); d.id = 'wnpop'; d.className = 'hbpop'; d.setAttribute('role', 'dialog'); d.textContent = t.dataset.wntip; document.body.appendChild(d); const b = t.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
    d.style.width = w + 'px'; d.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.left)) + 'px'; d.style.top = (b.bottom + 6 + scrollY) + 'px'; }, true);
  document.addEventListener('scroll', close, { passive: true }); G.Warn = api;
})(typeof window !== 'undefined' ? window : globalThis);
