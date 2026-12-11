// 跟伺服器拿算好的三條線、K 線顏色、賣點、歷史相似情況（公式在伺服器，網頁只畫圖）
(function (G) {
  const cache = new Map();
  G.LinesAPI = async function (sb, code, o = {}) {
    const q = new URLSearchParams({ code, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '')) }).toString();
    if (!o.sim && cache.has(q) && Date.now() - cache.get(q).t < 60e3) return cache.get(q).j;
    const r = sb ? await authFetch(sb, '/api/lines?' + q) : await fetch('/api/lines?demo=1&' + q);
    const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.status);
    if (!o.sim) cache.set(q, { t: Date.now(), j }); return j;
  };
})(window);
