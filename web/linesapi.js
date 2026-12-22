// 三條線、K 線顏色、賣點、歷史相似情況：
//   日 K／週 K（K 線圖、自選股）：登入後載入 calc/<雜湊>.js，在瀏覽器的 Web Worker 裡算（和伺服器同一份 shared/linescore.js，結果逐位相同），
//     行情讀靜態檔 hist/（不吃 Functions 額度、存在瀏覽器），只有今天那根向 /api/livebar 要；算不出來或缺檔就自動退回 /api/lines
//     **切回舊做法**：全站把下面 LOCAL_CALC 改成 false；自己的瀏覽器網址加 ?calc=server（改回 ?calc=browser），記在 localStorage calcMode
//   其他（分 K、一般模式、歷史練習、類似例子、還沒改的頁面）：照舊跟伺服器拿 /api/lines
// 傳輸用精簡格式（z=1，約原本的 1/4 大小），收到後在這裡還原成原本的 J.rows、J.L、J.idx，其他檔案照舊使用
(function (G) {
  const LOCAL_CALC = true; // 總開關：false＝全部用伺服器的 /api/lines
  const CALC_FILE = 'calc/8b2417e3987b.js'; // tools/build_calc.mjs 會改這一行，不要手動改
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
  async function fromServer(sb, code, o = {}) {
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
  }
  // ================= 瀏覽器自己算 =================
  try { const q = new URLSearchParams(location.search).get('calc'); if (q === 'server' || q === 'browser') localStorage.setItem('calcMode', q); } catch (e) { }
  const NUM = ['o', 'h', 'l', 'c', 'v', 'ro', 'rh', 'rl', 'rc', 'ref', 'fa', 'adj'], nn = v => v === v ? v : null;
  // Worker 傳回的欄式資料（shared/calcengine.js 的 toCols）→ 和 /api/lines 一樣的 J（欄位順序也一樣）
  function fromCols(m) { const n = m.n, C = NUM.map(k => m.c[k]), rows = new Array(n); const [o, h, l, c, v, ro, rh, rl, rc, ref, fa, adj] = C;
    for (let i = 0; i < n; i++) rows[i] = { d: m.d[i], o: nn(o[i]), h: nn(h[i]), l: nn(l[i]), c: nn(c[i]), v: v[i], ro: nn(ro[i]), rh: nn(rh[i]), rl: nn(rl[i]), rc: nn(rc[i]), ref: nn(ref[i]), fa: fa[i], adj: nn(adj[i]) };
    const col = a => Array.from(a, nn), sig = new Array(n).fill(null); for (let i = 0; i < m.sig.length; i += 2) sig[m.sig[i]] = m.sig[i + 1]; const R = JSON.parse(m.rest);
    return { code: R.code, tf: R.tf, until: R.until, ghostFrom: R.ghostFrom, rows, L: { trend: col(m.c.Ltrend), flow: col(m.c.Lflow), mom: col(m.c.Lmom), state: col(m.c.Lstate), sig, m26: col(m.c.Lm26) }, idx: col(m.c.idx), sells: R.sells, brk: R.brk, fc: R.fc, now: R.now }; }
  const tpe = () => { const t = new Date(Date.now() + 8 * 3600e3), s = t.toISOString(); return { d: s.slice(0, 10), hm: s.slice(11, 16), wd: t.getUTCDay() }; };
  const inHours = () => { const t = tpe(); return t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55' && t.hm <= '13:40'; };
  // 到現在為止「應該要有」的最後一個交易日（國定假日不管：頂多多問一次即時報價）；08:45 前＝上一個平日
  const expected = () => { const t = tpe(); let x = Date.parse(t.d + 'T00:00:00Z'); if (t.wd >= 1 && t.wd <= 5 && t.hm < '08:45') x -= 864e5; while ([0, 6].includes(new Date(x).getUTCDay())) x -= 864e5; return new Date(x).toISOString().slice(0, 10); };
  function makeLC() {
    const LS = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } } };
    let W = null, seq = 0, off = 0, fails = 0; const wait = new Map();
    const pref = () => { try { return localStorage.getItem('calcMode'); } catch (e) { return null; } };
    const on = () => LOCAL_CALC && typeof Worker !== 'undefined' && pref() !== 'server' && Date.now() >= off;
    const die = msg => { for (const w of wait.values()) { clearTimeout(w.t); w.no(new Error(msg)); } wait.clear(); if (W) W.terminate(); W = null; };
    function worker() { if (W) return W; W = new Worker(new URL(CALC_FILE, document.baseURI)); // 只有登入後的讀取會走到這裡
      W.onmessage = e => { const w = wait.get(e.data.id); if (!w) return; wait.delete(e.data.id); clearTimeout(w.t); w.ok(e.data); }; W.onerror = e => { if (e.preventDefault) e.preventDefault(); off = Date.now() + 600e3; die('計算程式載入失敗'); }; return W; }
    const post = (op, a) => new Promise((ok, no) => { const id = ++seq, w = worker(); wait.set(id, { ok, no, t: setTimeout(() => { wait.delete(id); no(new Error('計算逾時')); }, 15e3) }); w.postMessage({ id, op, a }); });
    // ---- 靜態檔版本（hist/t/_ver.json，約 150 bytes，每次開頁確認一次）----
    const okM = m => m && m.v === 1 && m.sh === 256 && m.h && m.r && m.t && m.to && m.R ? m : null; const vk = m => m.h + '.' + m.r + '.' + m.t;
    let M = null, Mat = 0, Mp = null; const M0 = okM(LS.get('lcVer'));
    function ver(force) { if (M && !force && Date.now() - Mat < (M.to >= expected() ? 1800e3 : 300e3)) return Promise.resolve(M);
      return Mp || (Mp = (async () => { try { const r = await fetch('hist/t/_ver.json', { cache: 'no-cache' }); const m = r.ok && /json/.test(r.headers.get('content-type') || '') ? okM(await r.json()) : null;
        if (!m) { if (r.status < 500) off = Date.now() + 600e3; throw new Error('還沒有靜態行情檔'); } M = m; Mat = Date.now(); LS.set('lcVer', m); return M; } catch (e) { if (M && !force) return M; throw e; } finally { Mp = null; } })()); }
    // ---- 即時那一根（/api/livebar）：25ms 內要的合成一次，一次最多 50 檔；盤中 15 秒、其他時間 5 分鐘內不重問 ----
    const LIVE = new Map(); let Q = new Map(), QT = null; const ttl = () => inHours() ? 15e3 : 300e3;
    const y6 = d => d.slice(2).replace(/-/g, ''), day0 = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const ixx = m => { const x = LS.get('lcIx'); return x && x.t === m.t ? x.a : null; }; // 這一份資料版本，Yahoo 加權指數日線的日子（補日曆缺的日子用；只要一次）
    async function flush(sb) { const L = [...Q.values()]; Q = new Map(); QT = null;
      for (let i = 0; i < L.length; i += 50) (async part => { const m = M || M0;
        try { const full = !ixx(m); const r = await authFetch(sb, `/api/livebar?l=${m.to}&codes=${part.map(x => x.code + x.rng).join(',')}${full ? '&ix=1' : ''}`); const j = r.ok ? await r.json() : null; if (!j || j.error) throw new Error((j && j.error) || 'livebar ' + r.status);
          if (full && j.ix.length && !j.liveErr) LS.set('lcIx', { t: m.t, a: j.ix.filter(b => b[0] <= m.to) });
          for (const x of part) { const b = j.b[x.code] || { n: 1 }; x.ok({ t: Date.now(), at: j.at, t0: j.t0, rng: x.rng, to: m.to, n: b.n, err: j.liveErr || null, v: { q: b.q || null, sym: b.s || null, bars: (b.y || []).map(a => ({ d: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] })), ixBars: (ixx(m) || []).concat(j.ix.filter(b => full ? b[0] > m.to || !ixx(m) : true)).map(b => ({ d: b[0], c: b[1] })), ...(j.liveErr ? { today: j.today } : {}), ...(b.x ? { skip: 1 } : {}) } }); }
        } catch (e) { for (const x of part) x.no(e); } })(L.slice(i, i + 50)); }
    function live(sb, code, rng = '') { const e = LIVE.get(code), m = M || M0; if (e && e.rng === rng && e.to === m.to && Date.now() - e.t < e.ttl) return e.p; const k = code + rng; if (Q.has(k)) return Q.get(k).p;
      const x = { code, rng }; x.p = new Promise((ok, no) => { x.ok = ok; x.no = no; }); Q.set(k, x); const ent = { rng, to: m.to, t: Date.now(), ttl: ttl(), p: x.p }; LIVE.set(code, ent); if (LIVE.size > 400) LIVE.delete(LIVE.keys().next().value);
      x.p.then(v => { ent.t = Date.now(); if (v.err) ent.ttl = 5e3; }, () => { if (LIVE.get(code) === ent) LIVE.delete(code); }); if (!QT) QT = setTimeout(() => flush(sb), 25); return x.p; }
    // 靜態檔已經有應該有的最後一天，而且這檔的資料範圍正常 → 不用問即時（和問了的結果相同）
    const may = m => !(m.to >= expected() && ixx(m)); const need = (meta, m) => may(m) || meta.last !== m.to || meta.first > day0(640) || !meta.market;
    const RNG = new Map(); // 資料範圍和大家不同的代號（上市不久、停牌）：下次直接帶範圍問，不用問兩次
    const rngOf = (meta, m) => meta.last !== m.to || meta.first > day0(640) ? `.${y6(meta.first)}.${y6(meta.last)}` : '';
    // 這份即時資料能不能用：同一個靜態檔版本問的，而且範圍對得上（上市滿一年半、沒停牌的不用帶範圍）
    const okLv = (lv, meta, m) => lv.to === m.to && (lv.rng === rngOf(meta, m) || (!lv.rng && meta.last === m.to && lv.t0 && meta.first <= lv.t0));
    // ---- 算好的結果（最近 60 份）----
    const RES = new Map(); const put = (k, e) => { RES.delete(k); RES.set(k, e); if (RES.size > 60) RES.delete(RES.keys().next().value); return e; };
    const fresh = e => !!e && e.final && M && e.vk === vk(M) && Date.now() - e.t < (e.live ? e.ttl : 1800e3) && (!!e.live || !may(M));
    const take = e => { const j = fromCols(e.r); return e.err ? { ...j, liveErr: e.err } : j; };
    const info = e => ({ final: !!e.final, to: e.meta.last, at: e.at || null, live: !!e.live, name: e.meta.name, market: e.meta.market });
    async function one(code, tf, n, m, lv) { const x = await post('calc', { code, tf, n, M: m, live: lv ? lv.v : null }); if (x.err && !x.meta) throw Object.assign(new Error(x.err), { local: x.local }); return x; }
    // 一檔：part（可省略）先拿到「到最近收盤」的結果，最後回傳接好即時那一根的
    async function run(sb, code, { tf = 'd', n = 3000 } = {}, part = null) {
      n = Math.min(3000, +n || 3000); const k = [code, tf, n].join('|'); let e = RES.get(k), shown = false, done = false; const show = x => { if (part && !done) { shown = true; part(take(x), info(x)); } };
      if (fresh(e)) { put(k, e); return [take(e), info(e)]; }
      try {
        if (part) { if (e) show(e); else if (!M && M0) one(code, tf, n, { ...M0, local: 1 }, null).then(x => { if (x.r && !shown && !done) { e = { r: x.r, meta: x.meta, vk: vk(M0) }; show(e); } }, () => { }); } // 上次看過的：不等版本確認，先畫本機的
        let lp = null, lv = null, s = null, x = null, meta = null; const ask = rng => { const p = live(sb, code, rng); p.catch(() => { }); return p; };
        if ((M || M0) && may(M || M0)) { lp = ask(RNG.get(code) || ''); lp.then(v => { lv = v; }, () => { }); }
        let m = await ver(); const calc = async v => { try { return await one(code, tf, n, m, v); } catch (err) { if (!/版本不合|不完整/.test(err.message)) throw err; m = await ver(true); return one(code, tf, n, m, v); } }; // 部署換檔的瞬間新舊檔混在一起：版本重讀一次再試
        if (!part && lp) await lp.then(() => { }, () => { }); // 不用先畫的（自選股、小圖）：等即時的到了只算一次
        if (lv && lv.to === m.to && !lv.n) { x = await calc(lv); meta = x.meta; if (!okLv(lv, meta, m)) x = null; } // 即時的已經到了：直接算最後的
        else { s = await calc(null); meta = s.meta; if (s.r && !lv && !(e && e.vk === vk(m) && e.live)) { e = { r: s.r, meta, vk: vk(m) }; if (!RES.has(k)) put(k, e); show(e); } }
        const rng = rngOf(meta, m); if (rng) RNG.set(code, rng);
        if (!x) {
          if (need(meta, m)) { try { lv = await (lp || ask(rng)); if (!okLv(lv, meta, m)) lv = await ask(rng); }
            catch (err) { if (!s) s = await calc(null); if (!s.r) throw new Error(s.err); done = true; const f = { r: s.r, meta: s.meta, vk: vk(m), err: '即時報價暫時讀不到' }; return [take(f), info({ ...f, final: 1 })]; } // 即時報價讀不到：圖照畫到最近收盤、標明，不要再去打更重的 /api/lines
            if (lv.n) throw new Error('日線補不齊'); }
          else lv = { t: Date.now(), v: { q: null, bars: [], ixBars: (ixx(m) || []).map(b => ({ d: b[0], c: b[1] })) }, none: 1 };
          x = await calc(lv); }
        done = true; if (x.err) throw Object.assign(new Error(x.err), { data: x.err === '資料不足' }); fails = 0;
        e = put(k, { r: x.r, meta: x.meta, vk: vk(m), final: 1, live: !lv.none, t: lv.t, ttl: lv.err ? 5e3 : ttl(), at: lv.at, err: lv.err }); return [take(e), info(e)];
      } catch (err) { done = true; if (!err.data && ++fails >= 3) { off = Date.now() + 600e3; fails = 0; } throw err; } }
    return { on, run, ver, live, may: () => { const m = M || M0; return !m || may(m); }, has: (code, tf) => fresh(RES.get([code, tf, 3000].join('|'))), warm: () => { if (on()) { ver().catch(() => { }); post('ping').catch(() => { }); } }, stat: () => ({ on: on(), M, fails, off, res: RES.size }) };
  }
  // 只有一份（一個 Worker、一份快取）：K 線圖視窗（iframe）用外面那一頁的
  const LC = (TOP !== window && TOP.__lc) || (window.__lc = window.__lc || makeLC());
  const canLocal = (sb, code, o) => sb && LC.on() && !o.sim && !o.until && !o.basic && (!o.tf || o.tf === 'd' || o.tf === 'w') && code !== 't00' && code !== 'o00';
  // LinesAPI.local＝true 的頁面（K 線圖、自選股）日 K／週 K 自己算；其他頁面照舊問伺服器
  G.LinesAPI = async function (sb, code, o = {}) {
    if (G.LinesAPI.local && canLocal(sb, code, o)) { try { return (await LC.run(sb, code, o))[0]; } catch (e) { if (e.data) throw e; } }
    return fromServer(sb, code, o);
  };
  // K 線圖用：part(J, 說明) 可能先被叫一次（到最近收盤、或稍早看過的），回傳 [J, 說明]（最後的結果）。說明：{ final, to 資料到哪天, at 即時價時間, live }
  G.LinesAPI.open = async function (sb, code, o = {}, part = null) {
    if (canLocal(sb, code, o)) { try { return await LC.run(sb, code, o, part); } catch (e) { if (e.data) throw e; } }
    return [await fromServer(sb, code, o), { final: true, api: true }];
  };
  // 一批（自選股）：use(代號, J, 說明)；early＝先給一次「到最近收盤」的。回傳沒算成的代號（呼叫端改問伺服器）
  G.LinesAPI.batch = async function (sb, codes, o, use, early = false) {
    const bad = []; if (!sb || !LC.on()) return codes.slice(); try { await LC.ver(); } catch (e) { return codes.slice(); }
    if (LC.may()) for (const c of codes) if (canLocal(sb, c, o)) LC.live(sb, c).catch(() => { }); // 即時報價一次問完
    let k = 0; await Promise.all([0, 1, 2].map(async () => { while (k < codes.length) { const c = codes[k++]; if (!canLocal(sb, c, o)) { bad.push(c); continue; }
      try { const [J, x] = await LC.run(sb, c, o, early ? (j, y) => use(c, j, y) : null); use(c, J, x); } catch (e) { if (!e.data) bad.push(c); } } })); return bad; };
  // 上一檔／下一檔先下載、先算好（K 線圖視窗用）：靜態檔不吃伺服器額度；即時的那一根和這一檔合成同一次問
  G.LinesAPI.near = async (sb, codes, tf = 'd') => { if (!sb || !LC.on()) return false; for (const c of codes) { if (!canLocal(sb, c, { tf })) continue; try { await LC.run(sb, c, { tf }, () => { }); } catch (e) { if (!LC.on()) return false; } } return true; };
  G.LinesAPI.warm = () => LC.warm(); G.LinesAPI.ready = (code, tf = 'd') => LC.has(code, tf); G.LinesAPI.stat = () => LC.stat();
  G.LinesAPI.fromCols = fromCols;
  // 先讀起來放著（同一份 20 秒內不重讀）；回傳讀完的 Promise（失敗也不丟錯）
  G.LinesAPI.prefetch = function (sb, code, o = {}) {
    if (!sb || !code) return Promise.resolve(); if (G.apiBusy && Date.now() < G.apiBusy.until && !canLocal(sb, code, o)) return Promise.resolve(); // 伺服器正忙（剛被 Cloudflare 擋過）：先不預讀，不要再加重負擔
    if (canLocal(sb, code, o)) return LC.run(sb, code, o).then(() => { }, () => { }); // 自己算好放著（靜態檔，不吃伺服器）
    const q = qOf(code, o); const e = preGet(q); if (e) return e.p.catch(() => { });
    const p = (async () => { const r = await authFetch(sb, '/api/lines?' + q + '&z=1'); return { ok: r.ok, status: r.status, text: await r.text() }; })();
    PRE.set(q, { t: Date.now(), p }); p.then(x => { if (!x.ok) PRE.delete(q); }, () => PRE.delete(q)); return p.catch(() => { });
  };
})(window);
