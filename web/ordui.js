// 「開盤的單＋導師建議」共用畫面：今日頁（today.js）和模擬投資頁（paper.js）都用這一份。
// **這裡沒有任何判斷**：每檔要賣／續抱／轉成急跌持股／只當參考、要買哪幾檔、頂端一句話，全部由伺服器的 shared/advice.js 算好（P.mentor，和 Telegram 同一份），這裡只負責畫。
// opt（可省略）：
//   fill: true        每一筆買、賣旁邊加「帶入下單」按鈕（data-fill 代號、data-fs buy/sell、data-sh 股數、data-note 備註），按鈕行為由頁面自己綁
//   noHold: '…'       沒有持股時的說明（預設「還沒有登記持股」）
//   noPer: '…'        沒有資金設定時的說明
//   noCash: O => html 股數算不出來（現金沒設定／不夠買）時的說明；預設是今日頁的「到『導師模式設定』填現金」＋連結（模擬頁自己給）
//   info: code => html 導師建議每一檔下面多一行（模擬頁放損益、占比、K 棒狀態）
//   cls: true         每一檔類別旁邊加「改」（頁面用 bindCls 綁儲存方式）
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();
  const isWeekday = d => weekday(d) > 0 && weekday(d) < 6;
  const CLSN = { brk: '突破持股', dip: '急跌持股', own: '自己判斷' };
  const LIGHTI = { red: '🔴', yellow: '🟡', green: '🟢' };
  // ---------- 頂端一句話（伺服器算好：檔數和單子一樣） ----------
  const headline = P => (P && P.mentor && P.mentor.headline) || { level: 'yellow', text: P && P.error ? '導師建議暫時算不出來' : '導師建議計算中…' };
  function topHtml(P, hl, btnId = 'pRefresh', btnTxt = '重新把脈') {
    return `<div class="brief b-${hl.level === 'green' ? 'green' : 'red'}"><div class="bt">${hl.level === 'red' ? '🔔' : hl.level === 'yellow' ? '📌' : '✅'} ${esc(hl.text)}</div>
      <div class="bs">${liveNow(P) ? '盤中' : P.marketOpen ? '今天收盤' : '最近收盤'}｜更新 ${esc(new Date(P.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, 5))}<button id="${btnId}" class="ghost small">${esc(btnTxt)}</button></div></div>`;
  }

  // ---------- 開盤的單（收盤後看一張單、前一晚掛預約單、隔天開盤成交） ----------
  let ORDLIST = [], PLAND = ''; // PLAND：這張單的計畫日（YYYYMMDD），行情日＝計畫日時現價就是單子上的收盤，不再重複
  const lotTxt = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
  // 「帶入下單」按鈕（只有 opt.fill 才畫）：只把代號、買賣、股數填進頁面的下單區，不會成交
  const fillBtn = (code, fs, sh, note) => ` <button type="button" class="small ordfill" data-fill="${esc(code)}" data-fs="${fs}" data-sh="${+sh}" data-note="${esc(note)}">帶入下單</button>`;
  // P.marketOpen 是「今天有開盤」（Telegram 也拿它判斷今天休市），收盤後仍是 true；畫面要的「現在是盤中」另外看伺服器算的時間
  const liveNow = P => !!(P && P.marketOpen && P.now && P.now.hm >= '09:00' && P.now.hm < '13:30');
  // 今日頁頁首的「總資產」（帳戶現金＝settings.cash，和導師模式設定的現金同一個值）：點了就地打開現金輸入，不換頁
  const GOSET = '<a href="#capBtn" class="gomentor">最上面的「總資產」</a>';
  const cashFix = (O, why) => why === 'unset' ? `你還沒填帳戶現金，股數算不出來：到${GOSET}填帳戶現金。`
    : `帳戶現金${O.avail0 != null ? `（先賣出後可用約 ${fmt(Math.max(0, O.avail0), 0)} 元）` : ''}不夠買，股數算不出來：如果現金不對，到${GOSET}更新。`;
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('click', e => { const a = e.target && e.target.closest && e.target.closest('a.gomentor'); if (!a) return;
    const b = document.getElementById('capBtn'); if (!b) return; e.preventDefault(); b.scrollIntoView({ behavior: 'smooth', block: 'start' }); b.click(); });
  function ordHtml(P, opt = {}) {
    ORDLIST = []; PLAND = P && P.mentor && P.mentor.order && P.mentor.order.d ? String(P.mentor.order.d).replace(/-/g, '') : ''; const M = P && P.mentor; if (!M || !M.order) return P && P.error ? `<section class="card"><b>🧾 開盤的單暫時算不出來</b><p class="small muted" style="word-break:break-all">${esc(P.error)}</p></section>` : '';
    const O = M.order, T = M.T, day = M.day;
    const tags = x => [x.since ? `<span class="muted">${x.since === 'earlier' ? '買點更早就出現，今天又創新高' : `買點在 ${+x.since.slice(5, 7)}/${+x.since.slice(8, 10)}，今天又創新高`}</span>` : '', x.lu ? '<b class="olu">今天收盤漲停</b>' : '', x.wk === 1 ? '<b class="upc">週三線✓</b>' : x.wk === 0 ? '<span class="dnc">週三線✗</span>' : '', x.nw || x.wk === -1 ? '<span class="onw">新股</span>' : '', window.HighBuy ? HighBuy.chip(x.hi) : '', window.Warn ? Warn.chips(x.code) : ''].filter(Boolean).join('｜'); // 高檔買點：伺服器給 hi（離季線多少），字在 web/highbuy.js
    const put = x => { if (!ORDLIST.some(y => y.code === x.code)) ORDLIST.push({ code: x.code, name: x.name }); }; // 上一檔／下一檔照卡片由上到下：先賣後買
    // 右邊：股數、收盤（單子算的基準）、現價和比收盤漲跌（pxPaint 填，盤中每 60 秒更新）
    const row = (x, o) => { put(x); const fs = o.fs || 'buy', base = o.base;
      return `<div class="ordr" data-ord="${esc(x.code)}" data-act="${o.act || fs}" role="button" tabindex="0"><span class="on">${o.star ? '<b class="upc">★</b> ' : ''}<b>${esc(x.name)}</b> <span class="cd">${esc(x.code)}</span>${o.sub ? `<span class="sub">${o.sub}</span>` : ''}</span><span class="oq">${o.qty ? `<b>${o.qty}</b>` : ''}<span class="sub">${o.px}</span><span class="sub opx" data-opx="${esc(x.code)}" data-ofs="${fs}"${Number.isFinite(base) ? ` data-ob="${base}"` : ''}>${pxCell(x.code, fs, base)}</span>${opt.fill && o.fill ? fillBtn(x.code, o.fill[0], o.fill[1], o.fill[2]) : ''}</span></div>`; };
    const pxRef = x => liveNow(P) ? `<span class="opx0">現價 ${fmt(x.ref)}</span>` : `收盤 ${fmt(x.ref)}`;
    const sellRow = (x, act = 'sell', note = '照開盤的單') => row(x, { fs: 'sell', act, base: liveNow(P) ? null : x.ref, sub: esc(x.why), qty: lotTxt(x.shares), px: pxRef(x), fill: ['sell', x.shares, note] });
    const buyRow = (x, star) => row(x, { base: x.close, sub: tags(x), qty: x.shares ? '約 ' + lotTxt(x.shares) : '', px: `收盤 ${fmt(x.close)}`, act: star ? 'buy' : 'list', fill: star && x.shares ? ['buy', x.shares, '照開盤的單'] : null });
    // 開盤賣（照規則的賣，和紅燈一一對應）
    const S0 = O.sells.filter(x => !x.afterPlan), S1 = O.sells.filter(x => x.afterPlan);
    let sell = '';
    if (O.mk.stop120 && O.sells.length) sell += '<p class="ordwarn">大盤跌破 120 日線 3%，照規則突破持股全部賣出（急跌持股不受影響）。</p>';
    sell += S0.length ? S0.map(x => sellRow(x)).join('') : `<p class="muted ordnone">沒有要賣的${O.nHold ? '' : opt.noHold || '（還沒有登記持股）'}。</p>`;
    if (S1.length) sell += `<p class="small ordwarn">今天收盤剛出現賣點，${esc(S1[0].day)}開盤賣：</p>` + S1.map(x => sellRow(x)).join('');
    // 轉成急跌持股（不賣、不重買）；參考（不是照規則買的持股，預設不做）
    const toDip = O.toDip.length ? `<h4>轉成急跌持股 <span class="count">${O.toDip.length} 檔</span></h4><p class="small muted">要賣，但這幾檔在今天急跌買進的成交值前 10 大裡：照回測是賣掉又買回，等於續抱，所以<b>不賣、不重買</b>；之後照急跌的賣法，大盤站回季線才賣。</p>` + O.toDip.map(x => row(x, { fs: 'sell', act: 'toDip', base: null, sub: esc(x.why), qty: lotTxt(x.shares), px: pxRef(x) })).join('') : '';
    const ref = O.ref.length ? `<h4>參考（不是照規則買的持股） <span class="count">${O.ref.length} 檔</span></h4><p class="small muted">照規則屬於要出場的情況，但這幾檔不是照規則買的，只當參考；要不要賣自己決定（一鍵照做預設不勾）。</p>` + O.ref.map(x => sellRow(x, 'ref', '參考（不是照規則買的持股）')).join('') : '';
    // 開盤買：突破買點、急跌買進分兩區；標題檔數只算實際要買的
    let brk = '', nBuy = O.stars.length + (O.dip ? O.dip.items.length : 0);
    if (!O.mk.known) brk = `<p class="muted ordnone">${O.noPlan ? '最新收盤計畫讀不到，先不列。' : '大盤資料還沒更新，先不列。'}</p>`;
    else if (!O.mk.ok) brk = `<p class="ordwarn">${O.mk.stop120 ? '大盤濾網沒過（加權跌破 120 日線 3%）' : '大盤濾網沒過（加權在季線下）'}，照規則${esc(day)}不買突破買點。</p>` + (O.nRef ? `<details class="ordmore"><summary>只供參考的名單 ${O.nRef} 檔（不買）</summary>${O.refOnly.map(x => buyRow(x, false)).join('')}${O.nRef > O.refOnly.length ? `<p class="muted small">只列成交值最大的 ${O.refOnly.length} 檔。</p>` : ''}</details>` : '');
    else if (O.stars.length) brk = `<p class="muted small">照成交值大的先買，補到 10 檔；<b class="upc">★</b> 是照策略會買的。${O.per ? '' : opt.noPer || `還沒填帳戶現金，所以沒寫股數：到${GOSET}填帳戶現金，每檔會照（現金＋持股市值）的 1/10 算。`}</p>` + O.stars.map(x => buyRow(x, true)).join('');
    else brk = `<p class="muted ordnone">${O.nNew ? `這次收盤有符合買進條件的股票，但${O.full ? '你的 10 檔名額已經滿了' : '現金不夠再買一檔'}，照規則不買。` : '這次收盤沒有符合買進條件的股票。'}</p>`;
    if (O.mk.ok && O.nRest) brk += `<details class="ordmore"><summary>其他符合買進條件的 ${O.nRest} 檔（名額滿了，照規則不買）</summary>${O.rest.map(x => buyRow(x, false)).join('')}${O.nRest > O.rest.length ? `<p class="muted small">只列成交值最大的 ${O.rest.length} 檔。</p>` : ''}</details>`;
    // 股數算不出來時說清楚原因（不默默不給股數）：現金沒設定 → 到導師模式設定填；設定了但賣完後可用現金不夠 → 提醒確認現金
    const cashMsg = why => opt.noCash ? opt.noCash(O, why) : cashFix(O, why);
    if (O.mk.ok && !O.stars.length && O.nNew && !O.full && O.cashSet) brk += `<p class="small ordwarn">${cashMsg('low')}</p>`;
    let buy = `<h5 class="ordsub2">突破買點${O.stars.length ? ` <span class="count">${O.stars.length} 檔</span>` : ''}</h5>${brk}`;
    if (O.dip) buy += `<h5 class="ordsub2">急跌買進 <span class="count">${O.dip.items.length} 檔</span></h5>${O.dip.fill ? `<p class="ordwarn">急跌買進第一天：補滿名單，已持有 ${O.dip.nHeld} 檔（${O.dip.start ? +O.dip.start.slice(5, 7) + '/' + +O.dip.start.slice(8, 10) + ' 收盤觸發，' : ''}第一天之後不再加買）。</p>` : ''}<p class="small muted">大盤比季線低 10% 以上：空手的錢平均買成交值前 10 大${O.dip.nToDip ? `（其中 ${O.dip.nToDip} 檔已持有、轉成急跌持股，不重買）` : ''}，等大盤站回季線再全部賣。</p>` + (O.dip.noCash ? `<p class="ordwarn ordnocash">${cashMsg(O.dip.noCash)}</p>` : '') + O.dip.items.map(x => row(x, { base: x.close, sub: '急跌買進', qty: x.shares ? '約 ' + lotTxt(x.shares) : '', px: `收盤 ${fmt(x.close)}`, act: 'buy', fill: x.shares ? ['buy', x.shares, '照開盤的單（急跌買進）'] : null })).join('');
    // 急跌期間第 2 天之後（空手）：名單只供參考（不寫股數、不進一鍵照做）
    if (O.dipRef) buy += `<h5 class="ordsub2">急跌買進 <span class="muted small">只供參考</span></h5><p class="ordwarn ordref">${esc(O.dipRef.txt)}。</p>` + (O.dipRef.items.length ? `<details class="ordmore"><summary>急跌名單 ${O.dipRef.items.length} 檔（不買）</summary>${O.dipRef.items.map(x => row(x, { base: x.close, sub: '急跌名單（只供參考）', qty: '', px: `收盤 ${fmt(x.close)}`, act: 'list' })).join('')}</details>` : '');
    const anyBuyRow = O.stars.length || (O.dip && O.dip.items.length) || (O.mk.ok && O.nRest) || (!O.mk.ok && O.nRef);
    if (anyBuyRow) buy += `<details class="ordwhy small muted"><summary>現價比收盤漲多少只供參考，不是不買的理由；漲停買不到就放棄。<span class="ordwhyq">為什麼？</span></summary><p>現價比收盤漲多少只供參考，不是不買的理由：回測 2016–2026，隔天開盤比收盤高 1%～8% 就放棄的做法，沒有一個門檻在前後兩段（2016–20、2021–26）都比較好；開得越高的單比較常賠，但約兩成賺 50% 以上的大贏家也是開高 2% 以上買到的。收盤漲停的買點，隔天開盤平均再跳空約 2.4%～2.9%，約 7% 開盤就漲停買不到。漲停買不到就放棄。</p></details>`;
    return `<div class="ord"><h3 class="ordt">🧾 ${esc(T.title)}</h3>
      ${T.sub || O.per ? `<p class="muted small ordsub">${[T.sub ? esc(T.sub) : '', O.per ? `每檔約 ${fmt(O.per, 0)} 元（現金＋持股 ${fmt(O.equity, 0)} 的 1/10）` : ''].filter(Boolean).join('｜')}</p>` : ''}
      ${T.note ? `<p class="small ordnote">${esc(T.note)}</p>` : ''}
      <h4>開盤賣${O.sells.length ? ` <span class="count">${O.sells.length} 檔</span>` : ''}</h4>${sell}${toDip}${ref}
      <h4>開盤買${nBuy ? ` <span class="count">${nBuy} 檔</span>` : ''}</h4>${buy}
      ${!O.exact && O.nNew ? `<p class="muted small">${esc(O.txt.inexact)}</p>` : ''}
      ${O.txt.foot ? `<details class="why small muted ordfoot"><summary>點任何一檔可以直接看 K 線圖；照規則都是隔天開盤成交。<span class="whyq">為什麼？</span></summary><p>${esc(O.txt.foot)}</p></details>` : '<p class="muted small ordfoot">點任何一檔可以直接看 K 線圖。</p>'}</div>`; /* 長說明收起來（2026-12-21 頁面整併），內容不刪 */
  }

  // ---------- 每一筆買賣的現價（今日頁、模擬頁共用一份報價快取；一鍵照做的確認視窗也從這裡拿，不重複打 /api/quotes） ----------
  //   pxBind({ get: codes => Promise<{ quotes, at }>, auto }) 由頁面給取價方式（今日頁 api.quotes、模擬頁 authFetch('/api/quotes')）
  //   auto：盤中（平日 09:00～13:35）每 60 秒自己更新、頁面在背景就停；今日頁自己的 60 秒更新會順便帶這些代號、用 pxPut 餵進來，所以 auto=false
  //   漲跌停價：Yahoo 有給（limitUp／limitDown）就用；沒有就照台股規則昨收 ±10% 取到升降單位（和 shared/vtrade.js 的 limits 同一個算法，網頁讀不到 shared/）
  const PX = { Q: {}, T: {}, get: null, auto: false, timer: null, run: null };
  const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  function limits(q) { const pv = q && q.prev, u = pv * 1.1, d = pv * 0.9;
    return { up: (q && q.limitUp) || (pv ? +(Math.floor(u / tick(u) + 1e-9) * tick(u)).toFixed(2) : null), dn: (q && q.limitDown) || (pv ? +(Math.ceil(d / tick(d) - 1e-9) * tick(d)).toFixed(2) : null) }; }
  const tpe = () => { const s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }); return { date: s.slice(0, 10), hm: s.slice(11, 16) }; };
  const inSession = (t = tpe()) => isWeekday(t.date) && t.hm >= '09:00' && t.hm < '13:35';
  const qDate = q => q && q.date ? String(q.date).replace(/-/g, '') : '';
  // 一格的內容：盤中「現價 X 比收盤 +x.xx%」；其他時間「M/D 收盤 X」或「今天收盤 X」；漲停買不到／跌停賣不掉（盤中才標，收盤後標「收盤漲停／跌停」）
  function pxCell(code, fs, base) {
    const q = PX.Q[code]; if (!q) return '';
    const t = tpe(), today = qDate(q) === t.date.replace(/-/g, ''), live = today && inSession(t);
    const px = q.price || null; if (!px && !q.prev) return '';
    if (!px) return `<span class="muted">昨收 ${fmt(q.prev)}（還沒成交）</span>`;
    const b = Number.isFinite(base) && base > 0 ? base : q.prev, ch = b ? px / b - 1 : NaN, L = limits(q);
    const isUp = L.up && px >= L.up - 1e-9, isDn = L.dn && px <= L.dn + 1e-9;
    const d = qDate(q), lab = live ? '現價' : today ? '今天收盤' : d ? `${+d.slice(4, 6)}/${+d.slice(6, 8)} 收盤` : '最新';
    const vs = Number.isFinite(base) && base > 0 ? '比收盤' : '比昨收';
    // 收盤後：行情日就是計畫日（或價格和單子上的收盤一樣）→ 單子那一格已經寫「收盤 X」，這裡不再重複、也不寫「比收盤 +0.00%」，只留漲停／跌停標示
    const same = !live && Number.isFinite(base) && base > 0 && ((PLAND && d === PLAND) || Math.abs(px - base) < 1e-9);
    const lim = fs === 'buy' && isUp ? (live ? '<b class="olu">漲停買不到</b>' : today || same ? '<span class="olu">收盤漲停</span>' : '')
      : fs === 'sell' && isDn ? (live ? '<b class="odn">跌停賣不掉</b>' : today || same ? '<span class="odn">收盤跌停</span>' : '') : '';
    if (same) return lim;
    return `${lab} <b>${fmt(px)}</b> <span class="${cls(ch)}">${vs} ${pct(ch, 2)}</span>${lim ? ' ' + lim : ''}`;
  }
  function pxPaint(root = document) { root.querySelectorAll('[data-opx]').forEach(e => { const h = pxCell(e.dataset.opx, e.dataset.ofs, e.dataset.ob != null ? +e.dataset.ob : null); if (e.innerHTML !== h) e.innerHTML = h; }); }
  function pxPut(quotes) { const now = Date.now(); for (const [c, q] of Object.entries(quotes || {})) { PX.Q[c] = q; PX.T[c] = now; } }
  // 拿報價：快取裡每一檔都在 maxAge 以內就不打 API；否則只問缺的或太舊的（一次批次）。同時間只會有一個請求在跑
  async function pxGet(codes, maxAge = 55e3) {
    codes = [...new Set(codes.filter(Boolean))]; const now = Date.now(), need = codes.filter(c => !PX.Q[c] || now - (PX.T[c] || 0) > maxAge);
    if (need.length && PX.get) { if (PX.run) await PX.run.catch(() => {}); const need2 = need.filter(c => !PX.Q[c] || Date.now() - (PX.T[c] || 0) > maxAge);
      if (need2.length) { PX.run = PX.get(need2).then(r => pxPut(r && r.quotes)).finally(() => { PX.run = null; }); await PX.run.catch(() => {}); } }
    return Object.fromEntries(codes.filter(c => PX.Q[c]).map(c => [c, PX.Q[c]]));
  }
  const pxCodes = () => [...new Set([...document.querySelectorAll('[data-opx]')].map(e => e.dataset.opx))];
  async function pxRefresh(maxAge) { const L = pxCodes(); if (!L.length) return; await pxGet(L, maxAge); pxPaint(); }
  function pxBind(o) { PX.get = o.get; PX.auto = !!o.auto;
    if (PX.auto && !PX.timer) { PX.timer = setInterval(() => { if (!document.hidden && inSession()) pxRefresh(50e3); }, 60e3);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) pxRefresh(inSession() ? 50e3 : 30 * 60e3); }); } }
  // 畫完單子之後呼叫：先用快取填，缺的再去拿（盤中 55 秒、其他時間 30 分鐘內的都算新）
  function pxAfter() { pxPaint(); if (PX.get) pxRefresh(inSession() ? 55e3 : 30 * 60e3); }

  // ---------- 導師建議：每一檔持股一行（伺服器 shared/advice.js 算好的 rows；一檔一個燈、一個動作） ----------
  function mentorHtml(P, opt = {}) {
    const M = P && P.mentor; if (!M || !M.rows) return '';
    const mk = (M.market || []).map(x => `<div class="adv a-info"><div class="at">📌 <b>${esc(x.short)}</b></div><details><summary>怎麼做、為什麼？</summary><p><b>${esc(x.title)}</b></p><p><b>怎麼做：</b>${esc(x.how)}</p><p><b>白話：</b>${esc(x.why)}</p>${x.history ? `<p><b>歷史上：</b>${esc(x.history)}</p>` : ''}</details></div>`).join('');
    const it = M.rows.map(x => `<div class="adv a-${x.level}" data-madv="${esc(x.code)}" data-mact="${esc(x.action)}">
      <div class="at">${LIGHTI[x.level]} ${esc(x.name)}：<b>${esc(x.short)}</b></div>
      <div class="small mcls"><span class="mclsb mcls-${esc(x.cls)}">${esc(CLSN[x.cls])}</span> <span class="muted">${esc(x.classWhy)}${x.classSrc === 'manual' ? '' : ''}</span>${opt.cls ? ` <button type="button" class="ghost small mclsfix" data-cls="${esc(x.code)}" data-cur="${esc(x.classSrc === 'manual' ? x.cls : 'auto')}" data-nm="${esc(x.name)}">改</button>` : ''}</div>
      ${x.hiTxt ? `<div class="small mhi"><span class="hbw" data-hbtip="${Math.floor(x.hi * 100 + 1e-6)}" title="${esc(x.hiTip || '')}">${esc(x.hiTxt)}</span></div>` : ''}
      ${x.notes && x.notes.length ? `<div class="small mnotes">${x.notes.map(n => `<span>⚠︎ ${esc(n)}</span>`).join('')}</div>` : ''}${opt.info ? opt.info(x.code) : ''}${x.refTxt ? `<div class="small muted">${esc(x.refTxt)}</div>` : ''}${x.caveat ? `<div class="small muted">※ ${esc(x.caveat)}</div>` : ''}
      <details><summary>怎麼做、為什麼？</summary>
        <p><b>${esc(x.title)}</b></p><p><b>怎麼做：</b>${esc(x.how)}</p>
        <p><b>白話：</b>${esc(x.why)}</p>${x.history ? `<p><b>歷史上：</b>${esc(x.history)}</p>` : ''}${x.ifWrong ? `<p><b>如果判斷錯：</b>${esc(x.ifWrong)}</p>` : ''}
      </details></div>`).join('');
    const foot = `<p class="muted small advfoot">${esc(M.note || '以上是照規則算出來的提示，不是針對你個人的投資建議。')}</p>`;
    return `<div class="mentor"><h3>導師建議${M.bull == null ? '' : ` <span class="muted small">大盤${M.bull ? '在季線上（多頭）' : '在季線下（空頭）'}</span>`}</h3><details class="why small muted advlegend"><summary>🔴 開盤賣｜🟡 不用賣（參考、提醒）｜🟢 今天不用動<span class="whyq">為什麼？</span></summary><p>每一檔持股只有一個結論，和上面開盤的單、頂端那一句同一份：🔴 <b>紅燈</b>＝照規則開盤賣（就是單子裡的「開盤賣」）；🟡 <b>黃燈</b>＝轉成急跌持股、只當參考、盤中暫時碰到賣點（還沒收盤）或有提醒（偏集中、風險提醒），都不用賣；🟢 <b>綠燈</b>＝今天不用動。每檔下面寫它是哪一類持股（突破持股照突破新高的賣法、急跌持股抱到大盤站回季線、自己判斷的只當參考）和原因，可以按「改」。<a class="helpref" href="help.html#lights">名詞說明 ›</a></p></details>${mk}${it || `<p class="muted small">${esc(opt.noHold || '還沒有登記持股')}。</p>`}${foot}</div>`;
  }
  // 「一鍵照導師建議做」要做的每一筆（模擬頁用）：先賣後買。賣＝開盤的單的賣（和紅燈相同）；參考（不是照規則買的）預設不做，refOn 裡有勾的才加；買＝★ 和急跌買進（有股數的）
  //   轉成急跌持股、盤中還沒收盤確認的賣點、偏集中、風險提醒都不做。
  function todo(P, refOn) {
    const M = P && P.mentor, O = M && M.order; if (!O) return [];
    const out = [], seen = new Set(), add = (code, name, fs, sh, why, src, ref) => { if (!code || !(sh > 0) || seen.has(fs + code)) return; seen.add(fs + code); out.push({ code, name, fs, sh: +sh, why, src, ref }); };
    for (const x of O.sells) add(x.code, x.name, 'sell', x.shares, x.why, '開盤的單');
    for (const x of O.ref) if (refOn && refOn.has(x.code)) add(x.code, x.name, 'sell', x.shares, x.why, '參考（你勾的）', true);
    for (const x of O.stars) add(x.code, x.name, 'buy', x.shares, '照突破新高補名額', '開盤的單'); if (O.dip) for (const x of O.dip.items) add(x.code, x.name, 'buy', x.shares, '急跌買進', '開盤的單');
    return out;
  }
  // ---------- 加到自選股（新分頁「導師 M/D」）：今日頁、模擬頁都用 ----------
  // 要買、要賣的股票：開盤的單的賣（★ 和急跌買進的買）；轉成急跌持股、參考、只是提醒的不算。沒有股數也算（今日頁沒設定資金時）
  function picks(P) {
    const O = P && P.mentor && P.mentor.order; if (!O) return [];
    const out = [], seen = new Set(), add = (code, name, fs) => { if (!code || seen.has(code)) return; seen.add(code); out.push({ code, name, fs }); };
    for (const x of O.sells) add(x.code, x.name, 'sell'); for (const x of O.stars) add(x.code, x.name, 'buy'); if (O.dip) for (const x of O.dip.items) add(x.code, x.name, 'buy');
    return out;
  }
  // 分頁名稱：「導師 M/D」，日期是這份建議要交易的那一天（開盤的單的下一個交易日；算不出單子時用今天）
  const wgName = (P, now) => { const O = P && P.mentor && P.mentor.order; return `導師 ${O && O.next ? O.next.md : `${+now.date.slice(5, 7)}/${+now.date.slice(8, 10)}`}`; };
  function watchHtml(P) { const L = picks(P); if (!L.length) return '';
    return `<div class="ordwl"><button type="button" class="ghost small" id="ordWatch">☆ 加到自選股（${L.length} 檔）</button><span class="muted small" id="ordWatchMsg"></span></div>`; }
  // 頁內確認視窗。read(d)：按確定時從視窗讀值（例如選了哪一個），沒給就回 true／false
  function modal(title, html, okText, cancelText, read) {
    return new Promise(res => { const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox vtwide" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">${html}</div><div class="vtbtns">${cancelText ? `<button class="ghost" data-x="0">${esc(cancelText)}</button>` : ''}<button data-x="1">${esc(okText)}</button></div></div>`;
      const done = v => { const out = v && read ? read(d) : v; d.remove(); document.removeEventListener('keydown', key); res(out); }; const key = e => { if (e.key === 'Escape') done(false); };
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); else if (e.target === d) done(false); };
      document.addEventListener('keydown', key); document.body.appendChild(d); d.querySelector('[data-x="1"]').focus(); }); }
  // 「改」持股類別：三選一（＋改回自動判斷），頁內確認視窗；save(code, cls|null) 由頁面給（今日頁寫 positions.note、模擬頁寫 vt_orders.note）
  let CBUSY = false;
  function bindCls(root, save, after) {
    (root || document).querySelectorAll('[data-cls]').forEach(b => b.onclick = async e => { e.stopPropagation(); if (CBUSY) return; CBUSY = true;
      try { const code = b.dataset.cls, cur = b.dataset.cur, nm = b.dataset.nm;
        const opt = [['brk', '突破持股', '照突破新高的賣法：月線跌破季線、賺過 30%／50% 後轉弱、大盤跌破 120 日線 3% 才賣'], ['dip', '急跌持股', '急跌時買的：大盤站回季線才賣，個股賣點和大盤全賣都不適用'], ['own', '自己判斷', '不是照規則買的：規則要賣時只當參考，一鍵照做預設不做'], ['auto', '改回自動判斷', '照買進日、急跌名單、買點區間自動分類']];
        const html = `<p>${esc(nm)} ${esc(code)} 要算哪一類持股？會改變導師對這檔的賣法。</p>${opt.map(([k, t, w]) => `<label class="mclsopt"><input type="radio" name="mcls" value="${k}"${k === cur ? ' checked' : ''}> <b>${t}</b><br><span class="muted small">${w}</span></label>`).join('')}<p class="muted small">記在這檔的買進紀錄備註裡（〔分類:…〕），不會動到股數和成本。</p>`;
        const v = await modal('改持股類別', html, '確定修改', '取消', d => { const x = d.querySelector('input[name=mcls]:checked'); return x ? x.value : null; });
        if (!v || v === cur) return; b.textContent = '儲存中…'; await save(code, v === 'auto' ? null : v); if (after) await after();
      } catch (err) { await modal('改持股類別', `<p class="err">儲存失敗：${esc(err.message || err)}</p>`, '知道了'); }
      finally { CBUSY = false; } }); }
  // 綁「加到自選股」：先跳確認視窗（分頁名稱、會新增哪幾檔、已經在裡面會略過哪幾檔），確認後才寫入。只會新增／補上「導師 M/D」這一個分頁，不碰其他分頁
  let WBUSY = false;
  function bindWatch(sb, P, now) {
    const btn = document.querySelector('#ordWatch'), msg = document.querySelector('#ordWatchMsg'); if (!btn) return; const WG = window.WatchGroups;
    if (!sb || !WG) { btn.remove(); return; }
    btn.onclick = async () => { if (WBUSY) return; WBUSY = true; btn.disabled = true; msg.textContent = '';
      try {
        const L = picks(P), name = wgName(P, now); WG.reset(); const S = await WG.state(sb);
        if (!S.multi) { await modal('加到自選股', '<p>自選股還是舊版的單一清單（資料庫還沒升級成可以分組），沒辦法另外開「導師」分頁。請先請管理者執行自選股分組的升級。</p>', '知道了'); return; }
        const isNew = !S.groups.includes(name), had = new Set(S.rows.filter(r => r.grp === name).map(r => r.code));
        const add = L.filter(x => !had.has(x.code)), skip = L.filter(x => had.has(x.code));
        const li = x => `<li>${x.fs === 'sell' ? '<b class="dnc">賣</b>' : '<b class="upc">買</b>'} ${esc(x.name)} <span class="muted">${esc(x.code)}</span></li>`;
        const html = `<p>分頁：<b>${esc(name)}</b>${isNew ? '（新開一個分頁）' : '（今天已經有這個分頁，只補上還沒有的）'}</p>
          ${add.length ? `<p>會新增 ${add.length} 檔：</p><ul class="ordwll">${add.map(li).join('')}</ul>` : '<p><b>這些股票都已經在這個分頁裡了，不用再加。</b></p>'}
          ${skip.length ? `<p class="muted small">已經在「${esc(name)}」裡、會略過的 ${skip.length} 檔：${skip.map(x => esc(x.name)).join('、')}</p>` : ''}
          <p class="muted small">只會${isNew ? '新增' : '補上'}「${esc(name)}」這一個分頁，你的其他自選股分頁都不會動。買／賣是照規則算出來的提示，不是針對你個人的投資建議。</p>`;
        if (!add.length) { await modal('加到自選股', html, '知道了'); return; }
        if (!await modal(`加到自選股「${name}」？`, html, `加入 ${add.length} 檔`, '取消')) return;
        msg.textContent = '加入中…';
        if (isNew) { const e = await WG.saveGroups(sb, [...S.groups, name]); if (e) throw new Error('新增分頁失敗：' + (e.message || e)); }
        const { error } = await sb.from('watchlist').insert(add.map(x => ({ code: x.code, name: x.name || '', grp: name })));
        if (error && !/duplicate/i.test(error.message || '')) throw new Error(error.message);
        WG.reset();
        msg.innerHTML = `已加入 ${add.length} 檔到「${esc(name)}」 <a href="watch.html?g=${encodeURIComponent(name)}">去看</a>`;
      } catch (e) { msg.innerHTML = `<span class="err">加到自選股失敗：${esc(e.message || e)}</span>`; }
      finally { WBUSY = false; btn.disabled = false; } };
  }
  window.OrdUI = { pxBind, pxGet, pxPut, pxPaint, pxAfter, pxReset: () => { PX.Q = {}; PX.T = {}; }, limits, picks, watchHtml, bindWatch, bindCls, modal, wgName, liveNow, headline, topHtml, ordHtml, mentorHtml, todo, lotTxt, CLSN, list: () => ORDLIST };
})();
