// 小下單視窗：在 K 線圖（單獨開或在別頁的 K 線圖視窗裡）、自選股、今日買點按「模擬買進」「模擬放空」，就地跳出下單視窗，不換頁。
//   成交一律由伺服器 /api/paper 決定（POST {action:'order'}，和模擬投資頁同一支）；系統買點標記由伺服器 signalOf 自動記錄。
//   頁面上的 <a href="paper.html?buy=代號"> / ?short= / ?sell= 連結會自動改成打開這個視窗；沒有登入連線時照原本連結走（在 K 線圖視窗裡一律開在最上層頁面）。
//   QuickOrder.open(code, side, { note, name })；QuickOrder.sb = 登入連線（可省略：用 window.__sb）
//   收盤後到下個交易日開盤前：預設「開盤預約單」（下個交易日開盤價成交，伺服器 shared/vtrade.js），可以改選「現在用最新成交價成交」；
//   可用現金＝現金－已經保留給其他預約單的錢（伺服器 GET 回傳 reserve）。
(function (G) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 2) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  // 費用和模擬投資頁（paper.js）同一套：手續費 0.1425%（最低 20 元）、證交稅 0.3%；放空保證金九成、借券費 0.08%
  const FEE = 0.001425, fee = a => Math.max(20, Math.round(a * FEE)), tax = a => Math.round(a * 0.003), MARGIN = 0.9, BORROW = 0.0008;
  const pv = (p, px) => +p.shares >= 0 ? (px || +p.cost / +p.shares) * +p.shares : +p.cost * (1 + MARGIN) - (px || +p.cost / -p.shares) * -p.shares;
  const SIDE = { buy: ['買進', 'upc'], sell: ['賣出', 'dnc'], short: ['放空', 'dnc'], cover: ['回補', 'upc'] };
  const SIG = { swing: '波段買點', short: '短線買點', other: '其他買點' };
  const embed = document.documentElement.classList.contains('embed');
  const PAGE_NOTE = /chart\.html/.test(location.pathname) ? '從 K 線圖下單' : /watch\.html/.test(location.pathname) ? '從自選股下單' : /buy\.html/.test(location.pathname) ? '從今日買點下單' : '快速下單';
  let own = null;
  const sbOf = () => QO.sb || G.__sb || (() => { try { const P = G.parent; return P !== G && P.__sb ? P.__sb : null; } catch (e) { return null; } })()
    || (G.supabase && G.APP && G.APP.supabaseUrl ? (own = own || G.supabase.createClient(G.APP.supabaseUrl, G.APP.supabaseAnonKey)) : null);
  async function call(method, qs, body) {
    const sb = sbOf(); const tok = async () => { const { data } = await sb.auth.getSession(); return data.session ? data.session.access_token : ''; };
    const go = t => fetch('/api/paper' + (qs || ''), { method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let r = await go(await tok());
    if (r.status === 401) { const { data } = await sb.auth.refreshSession(); if (data && data.session) r = await go(data.session.access_token); }
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ('錯誤 ' + r.status)); return j;
  }
  async function quote(code) {
    const sb = sbOf(); const { data } = await sb.auth.getSession();
    const r = await fetch('/api/quotes?codes=' + encodeURIComponent(code), { headers: { Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') } });
    const j = await r.json().catch(() => ({})); return (j.quotes || {})[code] || null;
  }
  // 漲跌停：報價有給就用，沒給照昨收 ±10%（伺服器會再判斷一次）
  const limUp = q => q.limitUp || (q.prev ? q.prev * 1.1 : null), limDn = q => q.limitDown || (q.prev ? q.prev * 0.9 : null);

  // 視窗樣式（外框沿用 today.css 的 .vtmodal／.vtbox）
  const css = document.createElement('style'); css.textContent = `.qobox .qorow{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:6px 0}.qobox .qorow>.muted:first-child{min-width:64px}
    .qobox .qotabs{display:flex;gap:6px;margin:0 0 8px;flex-wrap:wrap}.qobox #qoQty{width:90px}.qobox #qoNote{flex:1;min-width:160px}.qobox input,.qobox select{font-size:16px}
    .qobox .vtbtns{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:10px}.qobox .vtbtns .btnlink{margin:0}
    .qobox .qowhen{display:flex;flex-direction:column;gap:4px;margin:6px 0;padding:6px 10px;border:1px solid #3b3561;border-radius:8px;background:#1a1630}.qobox .qowhen label{display:flex;gap:6px;align-items:center;cursor:pointer;font-size:14px}.qobox .qowhen input{margin:0}`;
  document.head.appendChild(css);
  let box = null, ST = null;
  function close() { if (!box) return; box.remove(); box = null; ST = null; document.removeEventListener('keydown', onKey, true); }
  function onKey(e) { if (e.key === 'Escape' && box) { e.stopPropagation(); e.preventDefault(); close(); } }
  function shell(title, html) {
    if (!box) { box = document.createElement('div'); box.className = 'vtmodal qo'; document.body.appendChild(box);
      box.addEventListener('click', e => { if (e.target === box || e.target.closest('[data-qx]')) close(); });
      box.addEventListener('keydown', e => { if (['ArrowLeft', 'ArrowRight'].includes(e.key)) e.stopPropagation(); }); // 方向鍵不要切到上一檔／下一檔
      document.addEventListener('keydown', onKey, true); }
    box.innerHTML = `<div class="vtbox qobox" role="dialog" aria-modal="true"><h3>${title}</h3><div class="vtbody">${html}</div></div>`;
  }
  const topA = (href, txt, c = 'btnlink') => `<a class="${c}" href="${esc(href)}" target="_top">${txt}</a>`;

  // 建議股數：模擬總資產的 1/10（和模擬投資頁「今日買點」帶入的算法一樣：每份 1 萬～10 萬），買得起整張就用張，不夠一張改零股
  function suggest(S, px) {
    const total = +S.account.cash + (S.positions || []).reduce((a, p) => a + pv(p, ((S.quotes || {})[p.code] || {}).price), 0);
    const per = Math.max(10000, Math.min(total * 0.1, 100000)); const lots = Math.floor(per / (px * 1000));
    return lots >= 1 ? { unit: 'lot', qty: lots, per } : { unit: 'share', qty: Math.max(1, Math.floor(per / px)), per };
  }
  function setQty(sh) { if (sh >= 1000 && sh % 1000 === 0) { ST.unit = 'lot'; ST.qty = sh / 1000; } else { ST.unit = 'share'; ST.qty = Math.max(1, sh); } }
  function pickSide(side) {
    ST.side = side; const { S, q, pos } = ST; const px = q.price || q.prev;
    if (side === 'sell') setQty(pos && +pos.shares > 0 ? +pos.shares : 1000);
    else if (side === 'cover') setQty(pos && +pos.shares < 0 ? -pos.shares : 1000);
    else { const s = suggest(S, px); ST.unit = s.unit; ST.qty = s.qty; ST.per = s.per; }
  }

  async function open(code, side = 'buy', o = {}) {
    code = String(code || '').trim().toUpperCase(); if (!code) return;
    ST = { code, side, note: o.note || PAGE_NOTE, busy: false, when: 'open' };
    shell(`模擬${SIDE[side] ? SIDE[side][0] : '下單'}　${esc(o.name || '')} ${esc(code)}`, '<p class="muted">讀取模擬帳戶和報價…</p><div class="vtbtns"><button class="ghost" data-qx>取消</button></div>');
    const me = ST;
    try {
      const [S, q] = await Promise.all([call('GET'), quote(code)]); if (ST !== me) return;
      if (!S.account) { shell('還沒有模擬帳戶', `<p>你還沒有開始模擬投資。先到模擬投資頁選起始資金（例如 100 萬），就能在這裡直接下單。</p><div class="vtbtns"><button class="ghost" data-qx>取消</button>${topA('paper.html', '到模擬投資頁開始')}</div>`); return; }
      if (!q || !(q.price || q.prev)) { shell(`模擬下單　${esc(code)}`, `<p class="err">查不到 ${esc(code)} 的報價，請稍後再試。</p><div class="vtbtns"><button class="ghost" data-qx>關閉</button></div>`); return; }
      ST.S = S; ST.q = q; ST.pos = (S.positions || []).find(p => p.code === code) || null;
      if (side === 'sell' && !(ST.pos && +ST.pos.shares > 0)) side = 'buy';
      pickSide(side); render();
    } catch (e) { if (ST === me) shell(`模擬下單　${esc(code)}`, `<p class="err">讀取失敗：${esc(e.message || e)}</p><div class="vtbtns"><button class="ghost" data-qx>關閉</button>${topA('paper.html', '到模擬投資頁')}</div>`); }
  }

  function calc() {
    const { q, S, pos, side } = ST; const px = q.price || q.prev; const sh = ST.unit === 'lot' ? ST.qty * 1000 : ST.qty; const amt = px * sh; const lat = later();
    const RV = S.reserve || { out: 0, in: 0, sell: {}, cover: {} }; const cash = +S.account.cash - (RV.out || 0) + (lat ? RV.in || 0 : 0); // 可用現金：扣掉保留給預約單的錢
    const r = { px, sh, amt, fee: fee(amt), tax: 0, cash, block: '', warn: '' };
    const up = limUp(q), dn = limDn(q);
    if (!lat && (side === 'buy' || side === 'cover') && up && px >= up - 1e-9) r.block = `漲停中（${fmt(up)}），買不到`;
    if (!lat && (side === 'sell' || side === 'short') && dn && px <= dn + 1e-9) r.block = `跌停中（${fmt(dn)}），賣不掉`;
    const held = (pos ? +pos.shares : 0) - (side === 'sell' ? (RV.sell || {})[ST.code] || 0 : 0) + (side === 'cover' ? (RV.cover || {})[ST.code] || 0 : 0);
    if (side === 'buy') { r.total = amt + r.fee; r.after = cash - r.total; if (r.after < 0) r.warn = '現金不夠'; }
    else if (side === 'sell') { r.tax = tax(amt); r.total = amt - r.fee - r.tax; r.after = cash + r.total; if (sh > held) r.warn = `只有 ${fmt(held, 0)} 股可以賣`; }
    else if (side === 'short') { r.tax = tax(amt); r.borrow = Math.round(amt * BORROW); const N = amt - r.fee - r.tax - r.borrow; r.total = N * MARGIN; r.after = cash - r.total; if (r.after < 0) r.warn = '現金不夠付保證金'; }
    else { const sp = held < 0 ? -held : 0; r.total = amt + r.fee; r.pl = sp ? +pos.cost * sh / sp - amt - r.fee : NaN; if (sh > sp) r.warn = `只放空 ${fmt(sp, 0)} 股`; }
    return r;
  }
  const later = () => !!(ST && ST.S && !ST.S.marketOpen && ST.when !== 'now');
  const md = d => { const s = String(d || ''); return s ? +s.slice(5, 7) + '/' + +s.slice(8, 10) : '下個交易日'; };
  function render() {
    if (!ST || !ST.q) return; const { q, S, pos, side, code } = ST; const name = q.name || code; const held = pos ? +pos.shares : 0;
    const chg = q.prev ? (q.price || q.prev) / q.prev - 1 : NaN; const r = calc();
    const sides = ['buy', ...(held > 0 ? ['sell'] : []), ...(side === 'short' || side === 'cover' || held < 0 ? ['short'] : []), ...(held < 0 ? ['cover'] : [])];
    const tabs = sides.length > 1 ? `<div class="qotabs">${sides.map(k => `<button class="${k === side ? '' : 'ghost'} small" data-qs="${k}">模擬${SIDE[k][0]}</button>`).join('')}</div>` : '';
    const lots = held ? `<div class="qorow"><span class="muted">目前${held > 0 ? '持有' : '放空'}</span><b>${fmt(Math.abs(held), 0)} 股</b>${Math.abs(held) % 1000 === 0 ? `<span class="muted">（${Math.abs(held) / 1000} 張）</span>` : ''}</div>` : '';
    const sug = (side === 'buy' || side === 'short') && ST.per ? `<span class="muted small">建議約 ${fmt(ST.per, 0)} 元（模擬總資產 1/10，每份 1 萬～10 萬）</span>` : '';
    const est = estHtml(r);
    const dis = r.block || r.warn || ST.busy || !(r.sh >= 1);
    shell(`模擬${SIDE[side][0]}　${esc(name)} <span class="muted">${esc(code)}</span>`, `${tabs}
      <div class="qorow"><span class="muted">現價</span><b class="${cls(chg)}">${fmt(q.price || q.prev)}</b><span class="${cls(chg)}">${pct(chg)}</span>${r.block ? `<b class="err">${esc(r.block)}</b>` : ''}</div>
      <div class="qorow"><span class="muted">可用現金</span><b>${fmt(r.cash, 0)} 元</b>${S.reserve && S.reserve.out ? `<span class="muted small">（已保留 ${fmt(S.reserve.out, 0)} 元給開盤預約單${later() && S.reserve.in ? `，含預約賣單預估收回 ${fmt(S.reserve.in, 0)}` : ''}）</span>` : ''}</div>${lots}
      ${S.marketOpen ? '' : `<div class="qowhen" role="radiogroup" aria-label="成交方式"><label><input type="radio" name="qowhen" value="open" ${ST.when !== 'now' ? 'checked' : ''}> <span><b>${md(S.nextOpen)} 開盤成交</b><span class="muted small">（照規則，預設；開盤${side === 'buy' || side === 'cover' ? '漲停買不到' : '跌停賣不掉'}會取消）</span></span></label><label><input type="radio" name="qowhen" value="now" ${ST.when === 'now' ? 'checked' : ''}> <span>現在用最新成交價成交</span></label></div>`}
      <div class="qorow"><span class="muted">數量</span><input id="qoQty" type="number" min="1" step="1" value="${ST.qty}" inputmode="numeric"><select id="qoUnit" class="sel"><option value="lot" ${ST.unit === 'lot' ? 'selected' : ''}>張</option><option value="share" ${ST.unit === 'share' ? 'selected' : ''}>股（零股）</option></select>${held > 0 && side === 'sell' ? '<button class="ghost small" data-qall>全部</button>' : ''}</div>
      ${sug ? `<div class="qorow">${sug}</div>` : ''}
      <div id="qoEst">${est}</div>
      <div class="qorow"><span class="muted">備註</span><input id="qoNote" maxlength="200" value="${esc(ST.note)}"></div>
      ${side === 'short' ? '<p class="err small">放空是股價跌了才賺；漲了就賠，理論上虧損沒有上限。股價漲約 46% 會被強制回補。回測中沒有找到有效的放空訊號。</p>' : ''}
      <p class="muted small">${S.marketOpen ? '盤中用即時價馬上成交，實際以送出當下為準' : later() ? `收盤後下的單照規則是<b>開盤預約單</b>：${md(S.nextOpen)}（遇到休市順延）用開盤價成交，上面的金額用現在的最新成交價估，可以在模擬投資頁取消` : '現在用最新成交價（最後一筆）馬上成交，實際以送出當下為準'}；今天如果是系統買點，會自動記錄在這筆單上。這是模擬投資（虛擬資金），不會動到真的錢。</p>
      <p id="qoMsg" class="small"></p>
      <div class="vtbtns"><button class="ghost" data-qx>取消</button><button id="qoGo" class="${side === 'short' ? 'danger' : ''}" ${dis ? 'disabled' : ''}>${ST.busy ? '送出中…' : `${later() ? '預約' : '確認'}${SIDE[side][0]}`}</button></div>`);
    bind();
  }
  // 改數量只更新預估金額和按鈕（不重畫整個視窗，輸入框不會跳）
  function refresh() { if (!box || !ST) return; const r = calc(); const e = box.querySelector('#qoEst'); if (e) e.innerHTML = estHtml(r); const g = box.querySelector('#qoGo'); if (g) g.disabled = !!(r.block || r.warn || ST.busy || !(r.sh >= 1)); }
  function estHtml(r) {
    const { side } = ST;
    return (side === 'short' ? `<div class="qorow"><span class="muted">保證金</span><b>${fmt(r.total, 0)} 元</b><span class="muted small">（九成，先從現金扣；手續費、證交稅、借券費約 ${fmt(r.fee + r.tax + r.borrow, 0)} 元）</span></div>`
      : `<div class="qorow"><span class="muted">金額</span><b>${fmt(r.amt, 0)} 元</b><span class="muted small">手續費約 ${fmt(r.fee, 0)}${r.tax ? `＋證交稅約 ${fmt(r.tax, 0)}` : ''} 元</span></div>
         <div class="qorow"><span class="muted">${side === 'sell' ? '約可拿回' : '約需付'}</span><b class="${SIDE[side][1]}">${fmt(r.total, 0)} 元</b>${side === 'cover' && Number.isFinite(r.pl) ? `<span class="small">這次回補損益約 <b class="${cls(r.pl)}">${fmt(r.pl, 0)}</b> 元</span>` : ''}</div>`) + (r.warn ? `<p class="err small">${esc(r.warn)}</p>` : '');
  }
  function bind() {
    box.querySelectorAll('[data-qs]').forEach(b => b.onclick = () => { ST.note = box.querySelector('#qoNote').value; pickSide(b.dataset.qs); render(); });
    const qi = box.querySelector('#qoQty'), un = box.querySelector('#qoUnit'), nt = box.querySelector('#qoNote');
    qi.oninput = () => { const v = Math.round(+qi.value); if (v >= 1) { ST.qty = v; refresh(); } };
    un.onchange = () => { ST.unit = un.value; refresh(); };
    nt.oninput = () => { ST.note = nt.value; };
    const all = box.querySelector('[data-qall]'); if (all) all.onclick = () => { setQty(+ST.pos.shares); render(); };
    box.querySelectorAll('input[name="qowhen"]').forEach(x => x.onchange = () => { ST.when = x.value; ST.note = box.querySelector('#qoNote').value; ST.qty = Math.max(1, Math.round(+box.querySelector('#qoQty').value) || ST.qty); render(); });
    box.querySelector('#qoGo').onclick = submit;
    if (G.matchMedia && G.matchMedia('(pointer:fine)').matches && !box.contains(document.activeElement)) qi.focus({ preventScroll: true }); // 手機不自動跳鍵盤
  }
  async function submit() {
    if (!ST || ST.busy) return; const r = calc(); if (r.block || r.warn) return;
    ST.busy = true; ST.note = box.querySelector('#qoNote').value; render(); const me = ST;
    try {
      const j = await call('POST', '', { action: 'order', code: ST.code, side: ST.side, shares: r.sh, note: ST.note, when: ST.when });
      if (ST !== me) return; const o = j.order || {};
      let cash = null; try { const S2 = await call('GET'); cash = S2.account ? +S2.account.cash - (j.pending && S2.reserve ? S2.reserve.out || 0 : 0) : null; } catch (e) { }
      if (ST !== me) return;
      try { G.dispatchEvent(new CustomEvent('paperorder', { detail: o })); if (G.top !== G) G.top.dispatchEvent(new CustomEvent('paperorder', { detail: o })); } catch (e) { }
      const sg = SIG[o.signal];
      if (j.pending) { shell('🕘 已預約：開盤成交', `<table class="tbl vtconf"><tr><td>股票</td><td><b>${esc(o.name || ST.q.name || '')} ${esc(ST.code)}</b></td></tr>
        <tr><td>${SIDE[ST.side][0]}</td><td><b class="${SIDE[ST.side][1]}">${fmt(+o.shares || r.sh, 0)} 股</b>${(+o.shares || r.sh) % 1000 === 0 ? `（${(+o.shares || r.sh) / 1000} 張）` : '（零股）'}</td></tr>
        <tr><td>成交</td><td><b>${md(j.day)} 開盤價</b> <span class="muted small">（參考價 ${fmt(+o.price)}；開盤${ST.side === 'buy' || ST.side === 'cover' ? '漲停買不到' : '跌停賣不掉'}會自動取消）</span></td></tr>
        <tr><td>可用現金</td><td><b>${cash != null ? fmt(cash, 0) + ' 元' : '—'}</b>${ST.side === 'buy' ? ' <span class="muted small">（這筆的錢先保留）</span>' : ''}</td></tr>
        ${sg ? `<tr><td>系統記錄</td><td>今天是 <b>${sg}</b></td></tr>` : ''}${o.note ? `<tr><td>備註</td><td>${esc(o.note)}</td></tr>` : ''}</table>
        <p class="muted small">在模擬投資頁的「開盤預約單」可以看到、也可以取消。</p>
        <div class="vtbtns">${topA('paper.html#vtpend', '到模擬投資頁看', 'btnlink ghostlink')}<button data-qx>關閉</button></div>`); return; }
      shell('✅ 已成交', `<table class="tbl vtconf"><tr><td>股票</td><td><b>${esc(o.name || ST.q.name || '')} ${esc(ST.code)}</b></td></tr>
        <tr><td>${SIDE[ST.side][0]}</td><td><b class="${SIDE[ST.side][1]}">${fmt(+o.shares || r.sh, 0)} 股</b>${(+o.shares || r.sh) % 1000 === 0 ? `（${(+o.shares || r.sh) / 1000} 張）` : '（零股）'}</td></tr>
        <tr><td>成交價</td><td><b>${fmt(+o.price)}</b>${o.reason ? ` <span class="muted small">${esc(o.reason)}</span>` : ''}</td></tr>
        <tr><td>剩餘現金</td><td><b>${cash != null ? fmt(cash, 0) + ' 元' : '—'}</b></td></tr>
        ${sg ? `<tr><td>系統記錄</td><td>今天是 <b>${sg}</b></td></tr>` : ''}${o.note ? `<tr><td>備註</td><td>${esc(o.note)}</td></tr>` : ''}</table>
        <div class="vtbtns">${topA('paper.html', '到模擬投資頁看', 'btnlink ghostlink')}<button data-qx>關閉</button></div>`);
    } catch (e) { if (ST !== me) return; ST.busy = false; render(); const m = box && box.querySelector('#qoMsg'); if (m) m.innerHTML = `<span class="err">下單失敗：${esc(e.message || e)}</span>`; }
  }

  // 頁面上的「模擬買進／放空／賣出」連結 → 打開這個視窗（沒有登入連線就照原本連結走；在 K 線圖視窗裡開在最上層）
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href^="paper.html?"]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    const P = new URLSearchParams(a.getAttribute('href').split('?')[1]); const side = P.get('buy') ? 'buy' : P.get('short') ? 'short' : P.get('sell') ? 'sell' : null;
    if (!side) { if (embed) a.target = '_top'; return; }
    let sb = null; try { sb = sbOf(); } catch (err) { } if (!sb) { if (embed) a.target = '_top'; return; }
    e.preventDefault(); e.stopPropagation(); open(P.get(side), side, { name: a.dataset.name || '' });
  }, true);

  const QO = G.QuickOrder = { open, close, sb: null };
})(window);
