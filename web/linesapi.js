// 跟伺服器拿算好的三條線、K 線顏色、賣點、歷史相似情況（公式在伺服器，網頁只畫圖）
// 傳輸用精簡格式（z=1，約原本的 1/4 大小），收到後在這裡還原成原本的 J.rows、J.L、J.idx，其他檔案照舊使用
(function (G) {
  const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null; // 和伺服器的 r2 同一個算式
  function un(c) {
    if (Array.isArray(c) || c == null || typeof c !== 'object') return c;
    if (Array.isArray(c.z)) { const out = new Array(c.z.length), x = c.x || {}; let p = 0;
      for (let i = 0; i < c.z.length; i++) { if (i in x) { out[i] = x[i]; continue; } const m = c.z[i]; if (m === null) { out[i] = null; continue; } p += m; out[i] = c.u ? p * c.u : p / c.s; }
      return out; }
    if (Array.isArray(c.g)) { let t = Date.parse(c.t0 + 'T00:00:00Z'); return c.g.map(k => { t += k * 864e5; return new Date(t).toISOString().slice(0, 10); }); }
    if (c.sp != null) { const out = new Array(c.sp).fill(null); for (const i of Object.keys(c.m)) out[+i] = c.m[i]; return out; }
    if (c.st != null) return [...c.st].map(ch => ch === '-' ? null : +ch);
    return c;
  }
  const BASE = { ro: 'o', rh: 'h', rl: 'l', rc: 'c' }, RAWK = ['ro', 'rh', 'rl', 'rc'];
  function unRows(R) {
    const C = {}; for (const q of Object.keys(R.c)) if (!(R.c[q] && R.c[q].pr != null)) C[q] = un(R.c[q]); const X = R.x || {}, GH = new Set(R.g || []); const rows = new Array(R.n);
    if (R.raw) RAWK.forEach((q, j) => { C[q] = new Array(R.n); for (let i = 0; i < R.n; i++) { const b = C[BASE[q]][i], a = C.adj[i]; C[q][i] = X[i] ? X[i][j] : (b === null || a === null) ? null : r2(b + a); } });
    const F = R.c.ref; if (F && F.pr != null) C.ref = [...F.pr].map((ch, i) => ch === '-' ? null : ch === 'p' ? C.rc[i - 1] : F.m[i]); // 參考價：p＝前一根原始收盤
    for (let i = 0; i < R.n; i++) { const r = {}; for (const q of R.k) r[q] = C[q][i]; if (GH.has(i)) r.ghost = R.gv; rows[i] = r; }
    return rows;
  }
  G.LinesUnpack = function (J) {
    if (!J || J.z !== 1 || !J.R) return J; const o = {};
    for (const key of Object.keys(J)) { if (key === 'z') continue;
      if (key === 'R') o.rows = unRows(J.R);
      else if (key === 'idx') o.idx = un(J.idx);
      else if (key === 'L' && J.L && typeof J.L === 'object') { const L = {}; for (const q of Object.keys(J.L)) L[q] = un(J.L[q]); o.L = L; }
      else o[key] = J[key]; }
    return o;
  };
  const cache = new Map();
  G.LinesAPI = async function (sb, code, o = {}) {
    const q = new URLSearchParams({ code, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '')) }).toString();
    if (!o.sim && cache.has(q) && Date.now() - cache.get(q).t < 20e3) return cache.get(q).j;
    const r = sb ? await authFetch(sb, '/api/lines?' + q + '&z=1') : await fetch('/api/lines?demo=1&' + q + '&z=1');
    let j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.status);
    j = G.LinesUnpack(j);
    if (!o.sim && !j.liveErr) cache.set(q, { t: Date.now(), j }); return j; // liveErr：伺服器這次沒拿到即時報價（圖只到上一個交易日），不留在記憶體，下次重新問
  };
})(window);
