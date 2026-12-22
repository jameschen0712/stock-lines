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
    const C = {}; for (const q of Object.keys(R.c)) if (!(R.c[q] && (R.c[q].pr != null || R.c[q].rl != null))) C[q] = un(R.c[q]); const X = R.x || {}, GH = new Set(R.g || []); const rows = new Array(R.n);
    if (R.raw === 2) { // 比例還原：還原價＝r2(原始價 × fa)、adj＝r2(rc − c)；fa 只記變的地方
      const FA = new Array(R.n), runs = (R.c.fa && R.c.fa.rl) || [[0, 1]]; for (let k = 0; k < runs.length; k++) { const e = k + 1 < runs.length ? runs[k + 1][0] : R.n; for (let i = runs[k][0]; i < e; i++) FA[i] = runs[k][1]; } C.fa = FA;
      RAWK.forEach((q, j) => { const b = BASE[q]; C[b] = new Array(R.n); for (let i = 0; i < R.n; i++) { const a = C[q][i]; C[b][i] = X[i] ? X[i][j] : a === null ? null : r2(a * FA[i]); } });
      C.adj = new Array(R.n); for (let i = 0; i < R.n; i++) C.adj[i] = X[i] ? X[i][4] : (C.rc[i] === null || C.c[i] === null) ? null : r2(C.rc[i] - C.c[i]); }
    else if (R.raw) RAWK.forEach((q, j) => { C[q] = new Array(R.n); for (let i = 0; i < R.n; i++) { const b = C[BASE[q]][i], a = C.adj[i]; C[q][i] = X[i] ? X[i][j] : (b === null || a === null) ? null : r2(b + a); } });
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
  // 預先讀（K 線圖還沒打開、手指剛按下、或上一檔／下一檔的鄰居）：放在最上層頁面，K 線圖的 iframe（同一個網站）直接拿來用，不用再問一次伺服器
  //   只放原始文字（每個頁面自己解開），20 秒內有效；沒拿到即時報價（liveErr）的用完就丟
  const TOP = (() => { try { if (window.parent !== window && window.parent.LinesAPI) return window.parent; } catch (e) { } return window; })();
  const PRE = TOP.__linesPre || (TOP.__linesPre = new Map());
  const qOf = (code, o) => new URLSearchParams({ code, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '')) }).toString();
  function preGet(q) { const e = PRE.get(q); if (e && Date.now() - e.t < 20e3) return e; if (e) PRE.delete(q); return null; }
  G.LinesAPI = async function (sb, code, o = {}) {
    const q = qOf(code, o);
    if (!o.sim && cache.has(q) && Date.now() - cache.get(q).t < 20e3) return cache.get(q).j;
    const pre = !o.sim && preGet(q); let x = null; if (pre) { try { x = await pre.p; } catch (e) { x = null; } }
    let j, ok, st = x ? x.status : 0;
    if (x && x.status >= 500) { PRE.delete(q); x = null; } // 預讀碰到伺服器暫時錯誤（502/503）：不用它，下面重新讀
    if (x) { ok = x.ok; try { j = JSON.parse(x.text); } catch (e) { PRE.delete(q); throw new Error(x.status); } }
    else {
      // 伺服器偶爾暫時回 502/503 或連線中斷（部署切換、上游忙）：等一下自動重試，最多 3 次
      for (let k = 0; ; k++) {
        try {
          const r = sb ? await authFetch(sb, '/api/lines?' + q + '&z=1') : await fetch('/api/lines?demo=1&' + q + '&z=1'); ok = r.ok; st = r.status;
          // 重試間隔 1 秒、2.5 秒（加一點亂數，很多分頁同時失敗時不要同一瞬間一起重打）
          if (st >= 500 && k < 2) { await new Promise(f => setTimeout(f, (k ? 2500 : 1000) + Math.random() * 500)); continue; }
          const t = await r.text(); try { j = JSON.parse(t); } catch (e) { j = { error: st >= 500 ? (G.apiErrText ? G.apiErrText(r) : `伺服器暫時忙碌（${st}），請稍後再試`) : String(st) }; } // 不是 JSON：多半是 Cloudflare 自己的錯誤頁（超過 CPU 上限等）
          break;
        } catch (e) { if (k < 2) { await new Promise(f => setTimeout(f, (k ? 2500 : 1000) + Math.random() * 500)); continue; } throw new Error('連線中斷，請稍後再試'); }
      }
    }
    if (!ok || j.error) { PRE.delete(q); throw new Error(j.error || st); }
    j = G.LinesUnpack(j);
    if (j.liveErr) PRE.delete(q);
    if (!o.sim && !j.liveErr) cache.set(q, { t: Date.now(), j }); return j; // liveErr：伺服器這次沒拿到即時報價（圖只到上一個交易日），不留在記憶體，下次重新問
  };
  // 先讀起來放著（同一份 20 秒內不重讀）；回傳讀完的 Promise（失敗也不丟錯）
  G.LinesAPI.prefetch = function (sb, code, o = {}) {
    if (!sb || !code) return Promise.resolve(); if (G.apiBusy && Date.now() < G.apiBusy.until) return Promise.resolve(); // 伺服器正忙（剛被 Cloudflare 擋過）：先不預讀，不要再加重負擔
    const q = qOf(code, o); const e = preGet(q); if (e) return e.p.catch(() => { });
    const p = (async () => { const r = await authFetch(sb, '/api/lines?' + q + '&z=1'); return { ok: r.ok, status: r.status, text: await r.text() }; })();
    PRE.set(q, { t: Date.now(), p }); p.then(x => { if (!x.ok) PRE.delete(q); }, () => PRE.delete(q)); return p.catch(() => { });
  };
})(window);
