// 模擬投資頁：「模擬持股」裡的「今日買點」小區，方便直接帶入下單。
//   名單和判斷都和雷達「今日買點」同一套（web/brkpts.js，雷達 radar.js 也用它）：
//     資料：daily_plan 的 strat.near（brkAll「還差一點」基準表、brkNew 上一個收盤的新買點、brkHeld 買點已過）和 strat.mkt（大盤濾網）
//     盤中：候選股的即時價用 /api/livescan（所有人共用、邊緣快取 60 秒）；livescan 沒有的、畫面上那幾檔的漲停價／昨收和加權指數，用 OrdUI 那一份報價快取（和「開盤的單」共用）
//     每檔 K 線圖的買賣點狀態（是不是早就買了、月線在季線上的價位、K 棒狀態）：/api/brkbatch，一檔只讀一次（和雷達一樣）
//   這裡不下任何新的判斷：分三類只是把雷達的結果換個排法——
//     ① 收盤已確認的買點：上一個收盤出現的新買點（brkNew、yday），收盤後（13:30 後）今天創新高成立的也算（照規則下個交易日開盤買）
//     ② 盤中暫時的買點：盤中現價符合條件，要看收盤
//     ③ 買點已過、離買進價 5% 以內的①類（雷達「歷史成績和準時買差不多」那一類），預設收起
//   建議股數：每檔＝模擬總資產 1/10，股數算法和 shared/mentor.js 的 fillBuys 一樣（金額 ÷（價格 ×（1＋手續費率）），無條件捨去）；帶入時整張用張、否則零股（paper.js 的 fillT）
(function () {
  const BP = window.BrkPts;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const sd = d => d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : '';
  const vv = v => v >= 1e8 ? fmt(v / 1e8, 1) + ' 億' : Math.round(v / 1e6) + ' 百萬';
  const FEE = 0.001425, SLOTS = 10, TOP = 10; // 和 shared/mentor.js 相同
  const tnow = () => { const t = new Date(Date.now() + 8 * 3600e3); return { hm: t.toISOString().slice(11, 16), wd: t.getUTCDay(), date: t.toISOString().slice(0, 10) }; };
  const mOpen = () => { const t = tnow(); return t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55' && t.hm <= '13:35'; }; // 和雷達相同
  const qd = q => q && q.date ? String(q.date).replace(/-/g, '') : '';

  let O = null, PLAN = null, PLANAT = 0, PERR = '', LIVE = null, QQ = {}, AT = '', BUSY = false, RUN = null, TIMER = null, ALL = false, OPEN3 = false, HTML = '', ORDER = [];
  const WK3 = {}, T2060 = {}, STL = {}, HOLD = {};
  const D = () => (PLAN && PLAN.d) || '';
  const liveOn = () => !!(LIVE && LIVE.q && LIVE.md && LIVE.md === tnow().date && LIVE.md > D() && !LIVE.done); // 和雷達相同：報價是今天的、每日更新還沒包含今天
  // 今天的即時價（沒有就 null，用收盤價）
  const lp = c => { if (liveOn()) { const z = LIVE.q[c]; if (z && z[0]) return z[0]; } const q = QQ[c]; return q && q.price && qd(q) === tnow().date.replace(/-/g, '') ? q.price : null; };

  // ---------- K 線圖的買賣點（/api/brkbatch，一批 12 檔、同時最多 3 批；讀不到批次就退回逐檔 /api/lines，和雷達相同） ----------
  const wkSet = (c, J) => { WK3[c] = J.brk && J.brk.wnow ? (J.brk.wnow.na ? 'na' : J.brk.wnow.done) : null; T2060[c] = J.brk && J.brk.t2060 != null ? J.brk.t2060 : NaN; STL[c] = J.brk ? J.brk.stl : null; HOLD[c] = J.brk ? BP.lastBS(J.brk) : null; };
  const wkFail = c => { WK3[c] = null; T2060[c] = NaN; HOLD[c] = null; };
  const WKQ = [], WKIN = new Set(); let wkAct = 0, wkRT = null;
  async function wkChunk(L) {
    let j = null; try { const r = await authFetch(O.sb, '/api/brkbatch?n=5&codes=' + L.join(',')); if (r.ok) j = await r.json(); } catch (e) { }
    if (j && j.r) { for (const c of L) { const x = j.r[c]; if (!x || x._s || x.error) wkFail(c); else wkSet(c, x); } return; }
    await Promise.all(L.map(async c => { try { wkSet(c, await LinesAPI(O.sb, c, { tf: 'd', n: 5 })); } catch (e) { wkFail(c); } }));
  }
  function wkPump() { while (wkAct < 3 && WKQ.length) { const L = WKQ.splice(0, 12); L.forEach(c => WKIN.add(c)); wkAct++;
    wkChunk(L).finally(() => { L.forEach(c => WKIN.delete(c)); wkAct--; clearTimeout(wkRT); wkRT = setTimeout(paint, wkAct ? 150 : 0); wkPump(); }); } }
  function loadWk(codes) { for (const c of codes) if (!(c in HOLD) && !WKIN.has(c) && !WKQ.includes(c)) WKQ.push(c); wkPump(); }

  // ---------- 資料 ----------
  async function loadPlan() {
    const { data, error } = await O.sb.from('daily_plan_public').select('d,mkt:data->strat->mkt,near:data->strat->near').order('d', { ascending: false }).limit(1);
    if (error) throw error; PLAN = (data && data[0]) || null; PLANAT = Date.now(); }
  async function tick(force) {
    if (RUN) return RUN; BUSY = true; if (force) paint();
    RUN = (async () => { try {
      if (!PLAN || force || (!mOpen() && Date.now() - PLANAT > 20 * 60e3)) await loadPlan(); // 收盤後每 20 分鐘看一次每日更新跑完沒（約 17:00）
      PERR = ''; if (!PLAN || !PLAN.near) return;
      const t = tnow(), near = PLAN.near, BN = BP.brkNew(near, D()) || [], C = BP.cands(near), H = BP.heldList(near) || [];
      // 盤中和收盤後（每日更新還沒包含今天）：候選股要今天的價格 → /api/livescan（共用、邊緣快取）
      if (t.date > D() && t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55') { try { const r = await authFetch(O.sb, '/api/livescan'); if (r.ok) LIVE = await r.json(); } catch (e) { } }
      // livescan 沒有的候選股、畫面上那幾檔（漲停價、昨收）、加權指數：OrdUI 的報價快取（55 秒內的直接用）
      const need = new Set(['t00', ...BN.map(z => z[0])]);
      if (t.date > D()) for (const z of C) if (!(liveOn() && LIVE.q[z[0]])) need.add(z[0]);
      QQ = await OrdUI.pxGet([...need], 55e3);
      const rows = build(); const show = new Set(rows.all.map(x => x.c));
      QQ = { ...QQ, ...(await OrdUI.pxGet([...show], 55e3)) };
      AT = t.hm;
    } catch (e) { PERR = e.message || String(e); } finally { BUSY = false; RUN = null; paint(); } })();
    return RUN;
  }

  // ---------- 分類（全部照雷達 brkView 的算法） ----------
  function build() {
    const t = tnow(), d0 = D(), near = PLAN.near, MK = PLAN.mkt || null;
    const BN = BP.brkNew(near, d0) || [], BNS = new Set(BN.map(z => z[0]));
    const q0 = QQ.t00, offDay = t.hm >= '09:05' && q0 && q0.date && qd(q0) !== t.date.replace(/-/g, ''); // 平日但加權報價不是今天的：休市
    const bToday = t.date > d0 && t.wd >= 1 && t.wd <= 5 && !offDay, open = mOpen();
    const fCl = BP.mkState(MK, MK && MK.close), ixL = lp('t00'), fLv = BP.mkState(MK, ixL || (MK && MK.close));
    const held = code => O.held(code);
    const pend = [];
    // 「還差一點」名單：今天的現價有沒有創新高、站上季線、月線在季線上、K 棒不是空頭反彈；K 線圖上是不是早就買了
    const L = BP.cands(near).filter(z => !BNS.has(z[0])).map(z => { const c = z[0], lv = lp(c), p = lv ?? z[5]; const t2 = z[4] != null ? z[4] : T2060[c];
      const { ok, pend: pd } = BP.candOk(z, p, t2, STL[c]); if (pd || (p > z[2] && p > z[3])) pend.push(c);
      return { z, c, p, lv, ok, val: z[6], hs: BP.holdState(HOLD[c], lv ? t.date : d0, d0) }; });
    const A = [], B = [];
    // 上一個收盤出現的新買點（brkNew）
    for (const z of BN) { const c = z[0], Hh = HOLD[c]; let tag, no = '';
      if (Hh && Hh.b && Hh.b !== d0) tag = `<span class="muted">K 線圖上最後的買點是 ${sd(Hh.b)}，以 K 線圖為準</span>`;
      else if (Hh && Hh.b === d0 && Hh.s && Hh.s > Hh.b) { tag = `<b class="pbw">${sd(Hh.s)} ${open && Hh.s === t.date ? '盤中出現賣點（收盤才確認）' : '收盤出現賣點'}</b>`; no = '已出現賣點'; }
      else tag = `<b class="upc">${sd(d0)} 收盤出現買點，照規則${bToday ? '今天' : '下個交易日'}開盤買</b>`;
      A.push({ z, c, name: z[1], p: lp(c) ?? z[2], val: z[3], f: fCl, tag, no, lu: z[5], wk: z[6] === -1 ? 'na' : z[6], nw: z[4] || z[6] === -1, hi: Hh && Hh.b && Hh.b !== d0 ? null : BP.hiNew(z) }); }
    // K 線圖上上一個收盤才出現買點（yday）的
    for (const x of L.filter(x => x.hs === 'yday')) A.push({ z: x.z, c: x.c, name: x.z[1], p: x.p, val: x.val, f: fCl, tag: `<b class="upc">${sd(HOLD[x.c].b)} 收盤出現買點，照規則${bToday ? '今天' : '下個交易日'}開盤買</b>`, wk: WK3[x.c], hi: HOLD[x.c].hi });
    // 今天的新買點：盤中是暫時的（要看收盤）；收盤後（13:30 後，報價已經是今天收盤）算收盤確認、照規則下個交易日開盤買
    const live = L.some(x => x.lv);
    for (const x of L.filter(x => x.ok && (x.hs === 'new' || x.hs === 'wait'))) { const wait = x.hs === 'wait';
      const r = { z: x.z, c: x.c, name: x.z[1], p: x.p, val: x.val, f: fLv, wk: WK3[x.c], no: wait ? '確認中' : '', hi: BP.hiLive(x.z, x.p) }; // 高檔買點：用現價算（收盤才確認）
      if (open) { r.tag = wait ? '<span class="muted">盤中突破，確認買點是不是早就過了…</span>' : '<b class="pbw">盤中突破，收盤還成立才算</b>'; B.push(r); }
      else if (live) { r.tag = wait ? '<span class="muted">今天收盤突破，確認買點是不是早就過了…</span>' : '<b class="upc">今天收盤出現買點，照規則下個交易日開盤買</b>'; A.push(r); } }
    // 買點已過、離買進價 5% 以內：只列①類（四條都符合、還沒出現賣點）
    const skip = new Set([...A, ...B].map(x => x.c).concat(L.filter(x => x.ok).map(x => x.c))), src = BP.heldList(near) || [], late = src.some(BP.hasLate);
    const Cc = []; if (late) for (const z of src) { const c = z[0]; if (skip.has(c)) continue; const p = lp(c) ?? z[4]; const k = BP.heldPick(z, p, HOLD[c], d0, late); if (!k || k.sold || k.why.length) continue;
      Cc.push({ z, c, name: z[1], p, val: z[5], f: fLv, nw: z[6], hi: k.hi, tag: `<span class="pbw">買點 ${sd(k.b)}，買進價 ${fmt(k.bp)}，現價比買進價 <b class="${cls(k.d)}">${pct(k.d, 1)}</b></span>` }); }
    const byV = (a, b) => b.val - a.val; A.sort(byV); B.sort(byV); Cc.sort(byV);
    loadWk([...new Set([...pend, ...BN.map(z => z[0]), ...src.filter(z => Math.abs((lp(z[0]) ?? z[4]) / z[3] - 1) <= 0.06).map(z => z[0])])]);
    return { A, B, C: Cc, all: [...A, ...B, ...Cc], fCl, fLv, bToday, open, live, ixL, held };
  }

  // ---------- 畫面 ----------
  function rowHtml(x, R, gAllBad) {
    const q = QQ[x.c] || {}, lv = lp(x.c), px = lv ?? x.p, prev = q.prev || (liveOn() && LIVE.q[x.c] && LIVE.q[x.c][6]) || null;
    const chg = lv && prev ? px / prev - 1 : null, lim = OrdUI.limits(q), up = !!(lim.up && q.price && q.price >= lim.up);
    const has = R.held(x.c), per = O.total() / SLOTS, sh = per > 0 && px > 0 ? Math.floor(per / (px * (1 + FEE))) : 0, bad = x.f && !x.f.ok;
    const note = bad ? '今日買點（大盤濾網沒過）' : '今日買點';
    const tags = [x.tag, BP.hiChip(x.hi), has ? '<b class="pbhas">已持有</b>' : '', up ? '<b class="pblu">漲停買不到</b>' : x.lu ? '<span class="dnc">收盤漲停</span>' : '',
      bad && !gAllBad ? '<span class="dnc">大盤濾網沒過</span>' : '', x.wk === 1 ? '<b class="upc">週三線✓</b>' : x.wk === 0 ? '<span class="dnc">週三線✗</span>' : '',
      x.nw || x.wk === 'na' ? '<span class="dnc">新股</span>' : '', `<span class="nw">成交值 ${vv(x.val)}</span>`].filter(Boolean).join('｜');
    const btn = has ? '<span class="pbx">已持有</span>' : up ? '<span class="pbx">漲停買不到</span>' : x.no ? `<span class="pbx">${esc(x.no)}</span>` : sh < 1 ? '<span class="pbx">買不到 1 股</span>'
      : `<button type="button" class="small pbgo" data-pbf="${esc(x.c)}" data-sh="${sh}" data-note="${esc(note)}">帶入下單</button>`;
    return `<div class="pbr${has ? ' pbheld' : ''}" data-pbc="${esc(x.c)}"><div class="pbl">${window.WatchAdd ? WatchAdd.rowStar(x.c, x.name) : ''}<button type="button" class="pbn" data-pbv="${esc(x.c)}"><b>${esc(x.name)}</b> <span class="cd">${esc(x.c)}</span></button><span class="sub">${tags}</span></div>
      <div class="pbp"><b>${fmt(px)}</b><span class="${cls(chg)}">${chg != null ? pct(chg, 2) : lv ? '' : '收盤'}</span></div>
      <div class="pbq"><span class="muted">${!has && !up && !x.no && sh >= 1 ? `建議 <b>${OrdUI.lotTxt(sh)}</b>` : ''}</span>${btn}</div></div>`;
  }
  function groupHtml(key, title, sub, L, R, fold) {
    if (!L.length) return '';
    const allBad = L.every(x => x.f && !x.f.ok), shown = ALL ? L : L.slice(0, TOP);
    if (fold && !OPEN3) return `<h4 class="pbh"><button type="button" class="hfold" data-pbopen aria-expanded="false"><span>${title} <span class="count">${L.length} 檔</span></span><span class="hfa">點開看 ▼</span></button></h4>`;
    shown.forEach(x => ORDER.push({ code: x.c, name: x.name }));
    return `<h4 class="pbh">${fold ? `<button type="button" class="hfold" data-pbopen aria-expanded="true"><span>${title} <span class="count">${L.length} 檔</span></span><span class="hfa">收起 ▲</span></button>` : `${title} <span class="count">${L.length} 檔</span>`}${allBad && !R.titleBad ? ' <span class="pbbad">大盤濾網沒過：照規則不買，以下只供參考</span>' : ''}</h4>
      <p class="muted small">${sub}</p>${shown.map(x => rowHtml(x, R, allBad)).join('')}${L.length > TOP ? `<p class="center"><button type="button" class="ghost small" data-pball>${ALL ? `只顯示前 ${TOP} 檔` : `顯示全部 ${L.length} 檔`}</button></p>` : ''}`;
  }
  function html() {
    ORDER = [];
    if (!PLAN) return PERR ? `<p class="err small">今日買點讀取失敗：${esc(PERR)} <button type="button" class="ghost small" data-pbretry>重試</button></p>` : '<p class="muted small">今日買點讀取中…</p>';
    if (!PLAN.near) return '<p class="muted small">今日買點會在下一次收盤更新後（約 17:00）出現。</p>';
    const R = build(), n = R.A.length + R.B.length;
    const main = [...R.A, ...R.B]; R.titleBad = main.length > 0 && main.every(x => x.f && !x.f.ok);
    const dd = sd(D()), stat = R.open && R.live ? `即時價 ${esc(AT)}｜每分鐘更新` : R.live && tnow().date > D() ? '今天收盤價（每日更新約 17:00 後正式確認）' : BUSY ? '讀取中…' : `用 ${dd} 收盤價`;
    const mk = R.fLv ? `加權 ${fmt(R.fLv.ix, 0)}${R.ixL ? '' : `（${dd} 收盤）`}：${R.fLv.stop ? '在 120 日線 3% 以下' : !R.fLv.up ? '在季線下' : '在季線上、濾網通過'}` : '';
    return `<div class="pbt"><h3>今日買點 <span class="count">${n} 檔</span>${R.titleBad ? ' <span class="pbbad">大盤濾網沒過：照規則不買，以下只供參考</span>' : ''}</h3><span class="muted small">${stat}${mk ? `｜${mk}` : ''}<button type="button" class="ghost small" data-pbretry>更新</button></span></div>
      ${PERR ? `<p class="err small">更新失敗：${esc(PERR)}</p>` : ''}
      ${n ? '' : `<p class="muted small">${R.open ? '目前沒有買點（盤中符合條件的會自動出現）。' : '目前沒有買點。'}</p>`}
      ${groupHtml('A', '收盤已確認的買點', `收盤才確認的新買點（和 K 線圖、雷達「今日買點」同一套），照規則開盤買${R.bToday ? '；開盤沒買到的話，中午前買也是可接受的替代做法' : ''}。成交值大的排前面。`, R.A, R)}
      ${groupHtml('B', '盤中暫時的買點（要看收盤）', '現在的價格符合條件（創 20 日新高、站上季線、月線在季線上、K 棒不是空頭反彈），收盤還成立才算，照規則下個交易日開盤買；接近收盤（13:20 後）再看最準。', R.B, R)}
      ${groupHtml('C', '買點已過、離買進價 5% 以內（①類）', '不是新買點：照規則的買點已經過了、還沒出現賣點；雷達「歷史成績和準時買差不多」那一類（買點後 20 個交易日內、收盤在月線上、K 棒多頭強、沒有漲過 10% 又跌回）。回測只驗證過「買點隔天開盤買」。', R.C, R, true)}
      <details class="why small muted pbnote"><summary>「帶入下單」只填進上面的下單區，不會成交。<span class="whyq">為什麼？</span></summary><p>建議股數＝模擬總資產（${fmt(O.total(), 0)}）的 1/10 ÷ 現價，整張用張、不足一張用零股。「帶入下單」只把代號、買進、股數填進上面的下單區，不會成交。完整說明和 K 線在「雷達 → 今日買點」。</p></details>`;
  }
  function paint() { const el = document.getElementById('pbuy'); if (!el || !O) return; const h = html(); if (h !== HTML || !el.childElementCount) { HTML = h; el.innerHTML = h; } }
  function bind(el) {
    if (el.__pb) return; el.__pb = 1;
    el.addEventListener('click', e => { const v = e.target.closest('[data-pbv]'), f = e.target.closest('[data-pbf]');
      if (v) { if (window.StockViewer) StockViewer.open(v.dataset.pbv, ORDER.slice()); else location.href = 'chart.html#' + encodeURIComponent(v.dataset.pbv); return; }
      if (f) { O.fill(f.dataset.pbf, +f.dataset.sh, f.dataset.note); return; }
      if (e.target.closest('[data-pball]')) { ALL = !ALL; paint(); return; }
      if (e.target.closest('[data-pbopen]')) { OPEN3 = !OPEN3; paint(); return; }
      if (e.target.closest('[data-pbretry]')) tick(true); });
  }
  // paper.js 每次重畫整頁之後呼叫：把上一次的結果放回去，必要時再更新
  function after() { const el = document.getElementById('pbuy'); if (!el) return; HTML = ''; bind(el); paint(); if (!PLAN && !RUN) tick(); }
  function init(opts) { O = opts; if (window.WatchAdd && O.sb) WatchAdd.init(O.sb); // 每一列的小星星（加入自選股）
    if (!TIMER) { TIMER = setInterval(() => { if (!document.hidden && (mOpen() || Date.now() - PLANAT > 20 * 60e3)) tick(); }, 60e3); /* 盤中每 60 秒、頁面在背景就停 */
      document.addEventListener('visibilitychange', () => { if (!document.hidden && mOpen()) tick(); }); } }
  window.PaperBuy = { init, after, html: () => '<div id="pbuy" class="pbuy"></div>', _build: () => PLAN && PLAN.near ? build() : null };
})();
