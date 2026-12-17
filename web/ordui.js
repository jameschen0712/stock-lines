// 「開盤的單＋導師建議」共用畫面：今日頁（today.js）和模擬投資頁（paper.js）都用這一份。
// 資料都是伺服器算好的（/api/pulse、/api/paper?pulse=1 → order／orderErr／advice，shared/order.js、shared/doctor.js），這裡只負責畫。
// opt（可省略；今日頁不傳，畫面和以前完全一樣）：
//   fill: true        每一筆買、賣旁邊加「帶入下單」按鈕（data-fill 代號、data-fs buy/sell、data-sh 股數、data-note 備註），按鈕行為由頁面自己綁
//   noHold: '…'       沒有持股時的說明（預設「還沒有登記持股」）
//   noPer: '…'        沒有資金設定時的說明
//   info: code => html 導師建議每一檔下面多一行（模擬頁放損益、占比、K 棒狀態）
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();
  const isWeekday = d => weekday(d) > 0 && weekday(d) < 6;
  // ---------- 頂端一句話 ----------
  // 「開盤的單」（伺服器照 shared/order.js 算好，和 Telegram 同一份）：單子裡已經有的事，這一句和下面導師建議都不再重講一次
  //   P 把脈結果、O 開盤的單（可 null）、OT ordTitle 的結果；回傳 { level, text }，同時記下哪些已經列在單子裡（mentorHtml 用）
  function headline(P, O, OT) {
    const h = P.headline;
    const ACT = (P.advice && P.advice.items || []).filter(x => (x.level === 'red' || x.level === 'yellow') && x.kind !== 'ok' && x.kind !== 'hold' && x.kind !== 'conc' && !x.pending); // 「偏集中」只是提醒、盤中暫時碰到賣點還沒收盤確認：都不算要處理的事
    const PEND = [...new Set((P.advice && P.advice.items || []).filter(x => x.pending && x.name).map(x => x.name))];
    const pendTxt = PEND.length ? `${PEND.join('、')} 盤中暫時碰到賣點，收盤還成立才算數` : '';
    const sells = ACT.filter(x => /sell/.test(x.kind) && x.name).map(x => x.name), dipB = ACT.some(x => x.kind === 'dipbuy'), mkS = ACT.some(x => x.kind === 'mkstop');
    ORDSET = O ? { codes: new Set(O.sells.map(x => x.code)), why: new Map(O.sells.map(x => [x.code, x.why])), sells: O.sells.map(x => x.name), buys: O.dip ? O.dip.items.map(x => x.name) : [], dip: !!O.dip, day: OT.day } : null;
    const inOrd = x => !!ORDSET && (x.kind === 'mkstop' || x.kind === 'dipsell' || (x.kind === 'dipbuy' && ORDSET.dip) || (x.kind === 'brksell' && ORDSET.codes.has(x.code)));
    const ACT2 = ACT.filter(x => !inOrd(x)), nS = O ? O.sells.length : 0, nB = O ? O.stars.length + (O.dip ? O.dip.items.length : 0) : 0;
    const hl = O && (nS || nB) ? { level: 'red', text: `${OT.day}開盤：${[nS ? `賣 ${nS} 檔（${O.sells.slice(0, 4).map(x => x.name).join('、')}${nS > 4 ? '…' : ''}）` : '', nB ? `買 ${nB} 檔` : ''].filter(Boolean).join('、')}，單子在下面。${ACT2.length ? `另有 ${ACT2.length} 件提醒，看「導師建議」。` : ''}${pendTxt ? pendTxt + '。' : ''}` }
      : O && ACT2.length ? { level: 'red', text: `${OT.day}開盤沒有要賣、要買的；但有 ${ACT2.length} 件提醒（${ACT2.map(x => x.name || x.title).slice(0, 3).join('、')}），看下面「導師建議」。${pendTxt ? pendTxt + '。' : ''}` }
      : !O && ACT.length ? { level: 'red', text: `今天要處理 ${ACT.length} 件事：${[mkS ? '大盤跌破 120 日線 3%，持股全部出場' : '', sells.length ? `照規則該賣 ${[...new Set(sells)].join('、')}` : '', dipB ? '空手的錢可以買成交值前 10 大（急跌買進）' : '', ACT.filter(x => !/sell|stop|dipbuy/.test(x.kind)).map(x => x.title).slice(0, 2).join('、')].filter(Boolean).join('；')}。${pendTxt ? pendTxt + '。' : ''}細節看下面「導師建議」。` }
      : pendTxt ? { level: h.level, text: `${h.text}（${pendTxt}，細節看下面「導師建議」）` } : h;
    return hl;
  }
  // 頂端那一塊（一句話＋更新時間＋重新整理按鈕）
  function topHtml(P, hl, btnId = 'pRefresh', btnTxt = '重新把脈') {
    return `<div class="brief b-${hl.level}"><div class="bt">${hl.level === 'red' ? '🔔' : '✅'} ${esc(hl.text)}</div>
      <div class="bs">${liveNow(P) ? '盤中' : P.marketOpen ? '今天收盤' : '最近收盤'}｜更新 ${esc(new Date(P.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, 5))}<button id="${btnId}" class="ghost small">${esc(btnTxt)}</button></div></div>`;
  }

  // ---------- 明天開盤的單（收盤後看一張單、前一晚掛預約單、隔天開盤成交） ----------
  let ORDSET = null, ORDLIST = [];
  const lotTxt = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
  // 標題依時間變化。**和 shared/order.js 的 titleOf 是同一份（網頁讀不到 shared/），改的時候兩邊一起改。**
  function ordTitle(d, next, now, closed) {
    const WD = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'], md = x => `${+x.slice(5, 7)}/${+x.slice(8, 10)}`;
    const m = md(d), nx = `（${next.md} ${next.wd}）`, by = `照 ${m} 收盤算的`;
    if (now.date <= d) return next.tomorrow ? { title: `明天${nx}開盤的單`, sub: by, day: '明天' } : { title: `下一個交易日${nx}開盤的單`, sub: by, day: '下一個交易日' };
    let gap = 0; for (let t = Date.parse(d + 'T00:00:00Z') + 864e5; t < Date.parse(now.date + 'T00:00:00Z'); t += 864e5) if (isWeekday(new Date(t).toISOString().slice(0, 10))) gap++;
    if (gap > 0) return { title: `收盤更新落後了，下面還是照 ${m} 收盤算的`, note: '中間如果不是連假，代表收盤資料沒有更新，這張單可能已經過期。', day: '下一個交易日' };
    if (!isWeekday(now.date)) return { title: `下一個交易日${nx}開盤的單`, sub: by, day: '下一個交易日' };
    if (closed) return { title: '下一個交易日開盤的單', sub: by, day: '下一個交易日' };
    if (now.hm < '09:00') return { title: `今天（${md(now.date)} ${WD[weekday(now.date)]}）開盤的單`, sub: by, day: '今天' };
    if (now.hm < '14:30') return { title: `今天開盤的單（${by}）`, note: '盤中出現的新買點、賣點要等收盤確認，確認後這裡會更新成明天的單。', day: '今天' };
    return { title: `今天的收盤更新還沒完成，下面還是照 ${m} 收盤算的`, note: '收盤更新完成後（約 17:00～19:30），這裡會換成明天開盤的單。', day: '今天' };
  }
  // 「帶入下單」按鈕（只有 opt.fill 才畫）：只把代號、買賣、股數填進頁面的下單區，不會成交
  const fillBtn = (code, fs, sh, note) => ` <button type="button" class="small ordfill" data-fill="${esc(code)}" data-fs="${fs}" data-sh="${+sh}" data-note="${esc(note)}">帶入下單</button>`;
  // P.marketOpen 是「今天有開盤」（Telegram 也拿它判斷今天休市），收盤後仍是 true；畫面要的「現在是盤中」另外看伺服器算的時間
  const liveNow = P => !!(P && P.marketOpen && P.now && P.now.hm >= '09:00' && P.now.hm < '13:30');
  function ordHtml(P, O, T, opt = {}) {
    ORDLIST = []; if (!O) return P && P.orderErr ? `<section class="card"><b>🧾 開盤的單暫時算不出來</b><p class="small muted">已經記下原因，會盡快修好；賣點和導師建議照常看下面。</p><p class="small muted" style="word-break:break-all">${esc(P.orderErr)}</p></section>` : '';
    const tags = x => [x.since ? `<span class="muted">${x.since === 'earlier' ? '買點更早就出現，今天又創新高' : `買點在 ${+x.since.slice(5, 7)}/${+x.since.slice(8, 10)}，今天又創新高`}</span>` : '', x.lu ? '<b class="olu">今天收盤漲停</b>' : '', x.wk === 1 ? '<b class="upc">週三線✓</b>' : x.wk === 0 ? '<span class="dnc">週三線✗</span>' : '', x.nw || x.wk === -1 ? '<span class="onw">新股</span>' : '', x.held ? '<span class="muted">已持有</span>' : ''].filter(Boolean).join('｜');
    const put = x => { if (!ORDLIST.some(y => y.code === x.code)) ORDLIST.push({ code: x.code, name: x.name }); }; // 上一檔／下一檔照卡片由上到下：先賣後買
    // 右邊：股數、收盤（單子算的基準）、現價和比收盤漲跌（pxPaint 填，盤中每 60 秒更新）（不設「超過多少不要追」門檻：回測沒有一個門檻前後兩段都比較好）
    const row = (x, o) => { put(x); const fs = o.fs || 'buy', base = o.base;
      return `<div class="ordr" data-ord="${esc(x.code)}" role="button" tabindex="0"><span class="on">${o.star ? '<b class="upc">★</b> ' : ''}<b>${esc(x.name)}</b> <span class="cd">${esc(x.code)}</span>${o.sub ? `<span class="sub">${o.sub}</span>` : ''}</span><span class="oq">${o.qty ? `<b>${o.qty}</b>` : ''}<span class="sub">${o.px}</span><span class="sub opx" data-opx="${esc(x.code)}" data-ofs="${fs}"${Number.isFinite(base) ? ` data-ob="${base}"` : ''}>${pxCell(x.code, fs, base)}</span>${opt.fill && o.fill ? fillBtn(x.code, o.fill[0], o.fill[1], o.fill[2]) : ''}</span></div>`; };
    const sellRow = x => row(x, { fs: 'sell', base: liveNow(P) ? null : x.ref, sub: esc(x.why), qty: lotTxt(x.shares), px: liveNow(P) ? `<span class="opx0">現價 ${fmt(x.ref)}</span>` : `收盤 ${fmt(x.ref)}`, fill: ['sell', x.shares, '照開盤的單'] }); // 盤中伺服器的 ref 是把脈當時的價：改由現價那一格顯示（比昨收）
    const buyRow = (x, star) => row(x, { base: x.close, sub: tags(x), qty: x.shares ? '約 ' + lotTxt(x.shares) : '', px: `收盤 ${fmt(x.close)}`, fill: star && x.shares ? ['buy', x.shares, '照開盤的單'] : null });
    const names = L => L.map(x => esc(x.name)).join('、');
    // 開盤賣
    let sell = '';
    if (O.mk.stop120 && O.sells.length) sell += '<p class="ordwarn">大盤跌破 120 日線 3%，照規則持股全部賣出。</p>';
    sell += O.sells.length ? O.sells.map(sellRow).join('') : `<p class="muted ordnone">沒有要賣的${O.nHold ? '' : opt.noHold || '（還沒有登記持股）'}。</p>`;
    if (O.pend && O.pend.length) sell += `<p class="small ordwarn">今天收盤剛出現賣點：${O.pend.map(x => `${esc(x.name)}（${esc(x.why)}）`).join('、')}。照規則是明天開盤賣；收盤更新完成後會列進明天的單。</p>`;
    if (O.late.length) sell += `<p class="small muted">另有 ${O.late.length} 檔更早就該賣、到現在還沒賣（${names(O.late)}），不算這張單的，看下面「導師建議」。</p>`;
    // 開盤買
    let buy = '', nBuy = O.stars.length;
    if (!O.mk.known) buy = '<p class="muted ordnone">大盤資料還沒更新，先不列。</p>';
    else if (!O.mk.ok) buy = `<p class="ordwarn">${O.mk.stop120 ? '大盤濾網沒過（加權跌破 120 日線 3%）' : '大盤濾網沒過（加權在季線下）'}，照規則${T.day}不買。</p>` + (O.nRef ? `<details class="ordmore"><summary>只供參考的名單 ${O.nRef} 檔</summary>${O.refOnly.map(x => buyRow(x, false)).join('')}${O.nRef > O.refOnly.length ? `<p class="muted small">只列成交值最大的 ${O.refOnly.length} 檔。</p>` : ''}</details>` : '');
    else if (O.stars.length) buy = `<p class="muted small">照成交值大的先買，補到 10 檔；<b class="upc">★</b> 是照策略會買的。${O.per ? '' : opt.noPer || '還沒設定資金，所以沒寫股數（按右上角「資金」設定，每檔會照 1/10 算）。'}</p>` + O.stars.map(x => buyRow(x, true)).join('');
    else buy = `<p class="muted ordnone">${O.nNew ? `這次收盤有 ${O.nNew} 檔符合買進條件，但${O.full ? '你的 10 檔名額已經滿了' : '現金不夠再買一檔'}，照規則不買。` : '這次收盤沒有符合買進條件的股票。'}</p>`;
    if (O.dip) { nBuy += O.dip.items.length; buy += `<p class="ordwarn">但「急跌買進」的條件成立：大盤比季線低 10% 以上，空手的錢平均買成交值前 10 大，等大盤站回季線再全部賣。</p>` + O.dip.items.map(x => row(x, { base: x.close, sub: '急跌買進', qty: x.shares ? '約 ' + lotTxt(x.shares) : '', px: `收盤 ${fmt(x.close)}`, fill: x.shares ? ['buy', x.shares, '照開盤的單（急跌買進）'] : null })).join(''); }
    if (O.mk.ok && O.nRest) buy += `<details class="ordmore"><summary>其他符合買進條件的 ${O.nRest} 檔（名額滿了或已持有，照規則不買）</summary>${O.rest.map(x => buyRow(x, false)).join('')}${O.nRest > O.rest.length ? `<p class="muted small">只列成交值最大的 ${O.rest.length} 檔。</p>` : ''}</details>`;
    // 買進名單下方：現價漲多少只供參考（研究結論，取代原本「收盤漲停的買點…」那句）；手機上太長，原因收進「為什麼？」
    const anyBuyRow = O.stars.length || (O.dip && O.dip.items.length) || (O.mk.ok && O.nRest) || (!O.mk.ok && O.nRef);
    if (anyBuyRow) buy += `<details class="ordwhy small muted"><summary>現價比收盤漲多少只供參考，不是不買的理由；漲停買不到就放棄。<span class="ordwhyq">為什麼？</span></summary><p>現價比收盤漲多少只供參考，不是不買的理由：回測 2016–2026，隔天開盤比收盤高 1%～8% 就放棄的做法，沒有一個門檻在前後兩段（2016–20、2021–26）都比較好；開得越高的單比較常賠，但約兩成賺 50% 以上的大贏家也是開高 2% 以上買到的。收盤漲停的買點，隔天開盤平均再跳空約 2.4%～2.9%，約 7% 開盤就漲停買不到。漲停買不到就放棄。</p></details>`;
    return `<div class="ord"><h3 class="ordt">🧾 ${esc(T.title)}</h3>
      ${T.sub || O.per ? `<p class="muted small ordsub">${[T.sub ? esc(T.sub) : '', O.per ? `每檔約 ${fmt(O.per, 0)} 元（${O.cash != null ? '現金＋持股' : '總資金'} ${fmt(O.equity, 0)} 的 1/10）` : ''].filter(Boolean).join('｜')}</p>` : ''}
      ${T.note ? `<p class="small ordnote">${esc(T.note)}</p>` : ''}
      <h4>開盤賣${O.sells.length ? ` <span class="count">${O.sells.length} 檔</span>` : ''}</h4>${sell}
      <h4>開盤買${nBuy ? ` <span class="count">${nBuy} 檔</span>` : ''}</h4>${buy}
      ${!O.exact && O.nNew ? `<p class="muted small">${esc(O.txt.inexact)}</p>` : ''}
      <p class="muted small ordfoot">點任何一檔可以直接看 K 線圖。${esc(O.txt.foot)}</p></div>`;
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
    const lim = fs === 'buy' && isUp ? (live ? '<b class="olu">漲停買不到</b>' : today ? '<span class="olu">收盤漲停</span>' : '')
      : fs === 'sell' && isDn ? (live ? '<b class="odn">跌停賣不掉</b>' : today ? '<span class="odn">收盤跌停</span>' : '') : '';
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

  // ---------- 導師建議 ----------
  function mentorHtml(P, opt = {}) {
    const A = P.advice; if (!A || !A.items) return '';
    // 先講今天要做什麼（一句話），細節和原因收在「怎麼做、為什麼」
    const card = code => (P.cards || []).find(c => c.code === code);
    // 一句話由 shared/doctor.js 的 advise 產生（x.short），這裡不再自己拼，免得和詳細說明講的不一樣；下面是舊資料沒有 short 時的後備
    const inOrd = x => !!ORDSET && (x.kind === 'mkstop' || x.kind === 'dipsell' || (x.kind === 'dipbuy' && ORDSET.dip) || (x.kind === 'brksell' && !x.pending && ORDSET.codes.has(x.code)));
    // 同一件事不講第二次；原因和細節還是可以點開看。沒有股票名稱的那幾行（大盤全賣、急跌買進／出場）寫出是哪幾檔（超過 4 檔寫「…等 N 檔」）
    const nm = L => L.length > 4 ? `${L.slice(0, 4).join('、')}…等 ${L.length} 檔` : L.join('、');
    const ordWhy = c => { const w = ORDSET.why.get(c) || ''; return /120 日線/.test(w) ? `${w}，全部出場` : w; };
    const today = x => { if (x.ordSell) return `${ORDSET.day}開盤賣（${ordWhy(x.code)}）`;
      if (inOrd(x)) return x.kind === 'dipbuy' ? `已經列在上面的單（${ORDSET.day}開盤買${ORDSET.buys.length ? '：' + nm(ORDSET.buys) : ''}）` : !x.code && ORDSET.sells.length ? `已經列在上面的單（${ORDSET.day}開盤賣：${nm(ORDSET.sells)}）` : `已經列在上面的單（${ORDSET.day}開盤賣）`;
      if (x.short) return x.short;
      if (x.kind === 'conc' || x.kind === 'trim') return '這檔占你持股比例偏高（提醒，不用賣）';
      if (x.kind === 'risk' || x.kind === 'sellsig') return '風險提醒（高檔爆量長黑），不是賣點，照規則續抱';
      if (x.kind === 'switch') return '今天可以賣出，換到強勢股';
      if (x.kind === 'switch-wait') return '今天續抱，不殺低換股';
      if (x.kind === 'hold') return '今天不用動，續抱';
      if (x.kind === 'brksell') return x.sub === 'weak2' ? '賺過 30% 後 K 棒連 2 天多頭整理，明天開盤賣' : x.sub === 'weakma' ? '賺過 50% 後連 2 天收在 20 日線下，明天開盤賣' : '月線跌破季線，明天開盤賣';
      if (x.kind === 'mkstop') return '大盤跌破 120 日線 3%，全部出場';
      if (x.kind === 'dipbuy') return '大盤急跌：空手的錢平均買成交值前 10 大';
      if (x.kind === 'dipsell') return '大盤站回季線：急跌買的股票明天全部賣';
      return '今天不用動'; };
    // 沒有需要動作的持股也列出來（綠燈），讓每一檔都看得到今天要做什麼
    const listed = new Set(A.items.map(x => x.code).filter(Boolean)); const ST4 = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
    const HC = (P.cards || []).filter(c => !c.error && c.hold); const tot = HC.reduce((a, c) => a + c.hold.value, 0);
    const extra = HC.filter(c => !listed.has(c.code)).map(c => { const w = tot ? c.hold.value / tot : 0; const lv = k => (c.levels || []).find(l => l.key === k); const lo = lv('lo20'), m20 = lv('m20');
      const why = [`占持股 ${Math.round(w * 100)}%`, '沒有出現照規則的賣點'].filter(Boolean).join('，');
      return { kind: 'hold', level: 'green', code: c.code, name: c.name, title: `${c.name}：今天不用動`,
        action: `續抱。${lo ? `防守價 ${fmt(lo.price)}（近 20 個交易日低點），收盤跌破再處理。` : ''}${m20 ? `20 日線 ${fmt(m20.price)}。` : ''}`,
        why: why + (c.ind && c.ind.state != null ? `。K 棒目前是「${ST4[c.ind.state]}」。` : '。') }; });
    // 「帶入下單」（只有 opt.fill）：照規則已經確認的個股賣點、又沒列在上面的單（例如更早就該賣的），才有股數可以帶
    const mSell = x => x.kind === 'brksell' && !x.pending && x.code && x.sh > 0 && !inOrd(x);
    // 已經在開盤的單裡要賣的持股（大盤全賣、急跌出場、個股賣點，判斷用同一份 order）：個股那一行一律紅燈、寫「開盤賣（原因）」，不能再出現「今天不用動」
    const ITEMS = A.items.filter(x => !(x.kind === 'ok' && extra.length)).concat(extra).map(x => x.code && ORDSET && ORDSET.why.has(x.code) && x.kind !== 'dipbuy' ? { ...x, level: 'red', ordSell: true, ...(x.kind === 'hold' || x.kind === 'ok' ? { title: `${x.name}：${ORDSET.day}開盤賣`, action: `照上面開盤的單，${ORDSET.day}開盤賣出（${ordWhy(x.code)}）。`, why: `這檔本身沒有出現個股賣點，但${ordWhy(x.code)}是整體規則，持股都要出場。` } : {}) } : x);
    const it = ITEMS.map(x => `<div class="adv a-${x.level}">
      <div class="at">${x.level === 'red' ? '🔴' : x.level === 'yellow' ? '🟡' : '🟢'} ${x.name ? esc(x.name) + '：' : ''}<b>${esc(today(x))}</b>${opt.fill && mSell(x) ? fillBtn(x.code, 'sell', x.sh, '照導師建議') : ''}</div>${opt.info && x.code ? opt.info(x.code) : ''}${(() => { const c = x.code && HC.find(c => c.code === x.code); return c && c.hold.refTxt ? `<div class="small muted">${esc(c.hold.refTxt)}</div>` : ''; })()}${x.caveat ? `<div class="small muted">※ ${esc(x.caveat)}</div>` : ''}
      <details><summary>怎麼做、為什麼？</summary>
        <p><b>${esc(x.title)}</b></p><p><b>怎麼做：</b>${esc(x.action)}</p>
        <p><b>白話：</b>${esc(x.why)}</p>${x.history ? `<p><b>歷史上：</b>${esc(x.history)}</p>` : ''}${x.ifWrong ? `<p><b>如果判斷錯：</b>${esc(x.ifWrong)}</p>` : ''}
      </details></div>`).join('');
    const S = []; // 強勢股觀察名單（換股候選）沒有回測證明，已拿掉
    const st = S.length ? `<details class="strong"><summary>強勢股觀察名單（換股候選，${esc((P.plan && P.plan.d) || '')} 收盤）</summary>
      <div class="scroll"><table class="tbl"><tr><th>股票</th><th>收盤</th><th>半年漲幅</th><th>近 20 個交易日</th><th>20 日線</th></tr>${S.map(s => `<tr><td><a href="pulse.html#${esc(s.code)}">${esc(s.name)} ${esc(s.code)}</a></td><td>${fmt(s.close)}</td><td class="upc">${pct(s.r120, 0)}</td><td class="${cls(s.r20)}">${pct(s.r20)}</td><td>${fmt(s.m20)}</td></tr>`).join('')}</table></div>
      <p class="muted small">條件：半年漲幅最強、長線趨勢向上、在季線上、還沒過熱。<b>這不是買進訊號</b>：回測中這類股票平均報酬高，但一半以上 20 個交易日後是跌的，20 個交易日內跌逾 20% 的機率約 9%。換進去要設防守價（20 日線或近 20 個交易日低點），買點建議等拉回 20 日線附近。</p></details>` : '';
    const foot = `<p class="muted small advfoot">${esc(A.note || '以上是照規則算出來的提示，不是針對你個人的投資建議。')}</p>`;
    return `<div class="mentor"><h3>導師建議${A.bull == null ? '' : ` <span class="muted small">大盤${A.bull ? '在季線上（多頭）' : '在季線下（空頭）'}</span>`}</h3><p class="muted small advlegend">燈號是這檔持股今天要你注意的程度（不是漲跌）：🔴 <b>紅燈</b>＝照規則已經出現賣點（以收盤為準），句子裡會寫是哪一天出現的、什麼時候賣；🟡 <b>黃燈</b>＝提醒，還不用賣（盤中暫時碰到賣點但還沒收盤、或某一檔占持股比例偏高），大盤急跌時的買進提示也用黃燈；🟢 <b>綠燈</b>＝今天不用動，照防守價續抱。點「怎麼做、為什麼？」看價位和原因。</p>${it}${st}${foot}</div>`;
  }
  // 「一鍵照導師建議做」要做的每一筆（模擬頁用）：先賣後買。
  //   賣：開盤的單的賣＋導師建議裡已確認、沒列在單子裡的個股賣點（更早就該賣的）；買：單子裡 ★ 的和急跌買進（有股數的）
  //   「偏集中」、風險提醒、盤中還沒收盤確認的賣點都只是提醒，沒有股數，不列。開盤的單算不出來時只列導師建議裡的個股賣點。
  function todo(P, O) {
    const out = [], seen = new Set(), add = (code, name, fs, sh, why, src) => { if (!code || !(sh > 0) || seen.has(fs + code)) return; seen.add(fs + code); out.push({ code, name, fs, sh: +sh, why, src }); };
    if (O) for (const x of O.sells) add(x.code, x.name, 'sell', x.shares, x.why, '開盤的單');
    const sellCodes = new Set(O ? O.sells.map(x => x.code) : []);
    for (const x of (P && P.advice && P.advice.items) || []) if (x.kind === 'brksell' && !x.pending && !sellCodes.has(x.code)) add(x.code, x.name, 'sell', x.sh, x.short || x.title, '導師建議');
    if (O) { for (const x of O.stars) add(x.code, x.name, 'buy', x.shares, '照突破新高補名額', '開盤的單'); if (O.dip) for (const x of O.dip.items) add(x.code, x.name, 'buy', x.shares, '急跌買進', '開盤的單'); }
    return out;
  }
  // ---------- 加到自選股（新分頁「導師 M/D」）：今日頁、模擬頁都用 ----------
  // 要買、要賣的股票：開盤的單的賣／買（★）、急跌買進名單、導師建議裡已確認的個股賣點；只是提醒的不算。沒有股數也算（今日頁沒設定資金時）
  function picks(P, O) {
    const out = [], seen = new Set(), add = (code, name, fs) => { if (!code || seen.has(code)) return; seen.add(code); out.push({ code, name, fs }); };
    if (O) for (const x of O.sells) add(x.code, x.name, 'sell');
    for (const x of (P && P.advice && P.advice.items) || []) if (x.kind === 'brksell' && !x.pending) add(x.code, x.name, 'sell');
    if (O) { for (const x of O.stars) add(x.code, x.name, 'buy'); if (O.dip) for (const x of O.dip.items) add(x.code, x.name, 'buy'); }
    return out;
  }
  // 分頁名稱：「導師 M/D」，日期是這份建議要交易的那一天（開盤的單的下一個交易日；算不出單子時用今天）
  const wgName = (O, now) => `導師 ${O && O.next ? O.next.md : `${+now.date.slice(5, 7)}/${+now.date.slice(8, 10)}`}`;
  function watchHtml(P, O) { const L = picks(P, O); if (!L.length) return '';
    return `<div class="ordwl"><button type="button" class="ghost small" id="ordWatch">☆ 加到自選股（${L.length} 檔）</button><span class="muted small" id="ordWatchMsg"></span></div>`; }
  function modal(title, html, okText, cancelText) {
    return new Promise(res => { const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox vtwide" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">${html}</div><div class="vtbtns">${cancelText ? `<button class="ghost" data-x="0">${esc(cancelText)}</button>` : ''}<button data-x="1">${esc(okText)}</button></div></div>`;
      const done = v => { d.remove(); document.removeEventListener('keydown', key); res(v); }; const key = e => { if (e.key === 'Escape') done(false); };
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); else if (e.target === d) done(false); };
      document.addEventListener('keydown', key); document.body.appendChild(d); d.querySelector('[data-x="1"]').focus(); }); }
  // 綁「加到自選股」：先跳確認視窗（分頁名稱、會新增哪幾檔、已經在裡面會略過哪幾檔），確認後才寫入。只會新增／補上「導師 M/D」這一個分頁，不碰其他分頁
  let WBUSY = false;
  function bindWatch(sb, P, O, now) {
    const btn = document.querySelector('#ordWatch'), msg = document.querySelector('#ordWatchMsg'); if (!btn) return; const WG = window.WatchGroups;
    if (!sb || !WG) { btn.remove(); return; }
    btn.onclick = async () => { if (WBUSY) return; WBUSY = true; btn.disabled = true; msg.textContent = '';
      try {
        const L = picks(P, O), name = wgName(O, now); WG.reset(); const S = await WG.state(sb);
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
  window.OrdUI = { pxBind, pxGet, pxPut, pxPaint, pxAfter, pxReset: () => { PX.Q = {}; PX.T = {}; }, limits, picks, watchHtml, bindWatch, wgName, ordTitle, liveNow, headline, topHtml, ordHtml, mentorHtml, todo, lotTxt, list: () => ORDLIST, set: () => ORDSET };
})();
