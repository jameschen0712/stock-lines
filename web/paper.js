// 模擬投資：虛擬資金練習買賣（和真實持股完全分開）。成交一律由伺服器 /api/paper 決定。
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey); LinesAPI.local = true; // 日 K 在瀏覽器自己算（算不出來自動改問伺服器，見 linesapi.js）
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const SIG = { swing: ['波段買點', '#ff1f1f'], short: ['短線買點', '#fb923c'], other: ['其他買點', '#64748b'], none: ['自己判斷', '#334155'], real: ['帶入的真實持股', '#0e7490'], shortsell: ['放空', '#0f766e'] };
  const FEE = 0.001425, fee = a => Math.max(20, Math.round(a * FEE));
  // 放空（融券）：保證金九成、借券費 0.08%，擔保維持率低於 130% 會被強制回補
  const MARGIN = 0.9, BORROW = 0.0008;
  const pv = (p, px) => +p.shares >= 0 ? (px || +p.cost / +p.shares) * +p.shares : +p.cost * (1 + MARGIN) - (px || +p.cost / -p.shares) * -p.shares;
  const SIDE = { buy: ['模擬買進', '買進', 'upc'], sell: ['模擬賣出', '賣出', 'dnc'], short: ['模擬放空', '放空（融券賣出）', 'dnc'], cover: ['模擬回補', '回補（融券買回）', 'upc'] };

  // 每個操作前都先確認
  function ask(title, html, okText = '確定', danger, o = {}) {
    return new Promise(res => {
      const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox${o.wide ? ' vtwide' : ''}" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">${html}</div><div class="vtbtns">${o.single ? '' : '<button class="ghost" data-x="0">取消</button>'}<button class="${danger ? 'danger' : ''}" data-x="1">${esc(okText)}</button></div></div>`;
      const done = v => { d.remove(); document.removeEventListener('keydown', key); res(v); };
      const key = e => { if (e.key === 'Escape') done(false); };
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); else if (e.target === d) done(false); };
      document.addEventListener('keydown', key); document.body.appendChild(d); d.querySelector('[data-x="1"]').focus();
    });
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-delseason]'); if (!b) return;
    if (!await ask('刪除這一期？', `<p>要刪除 <b>${esc(b.dataset.label)}</b>。</p><p>這一期的交易、持股和資產紀錄會<b>全部刪除，無法復原</b>，也不會再列入統計。</p>`, '永久刪除', true)) return;
    try { await api('POST', { action: 'delete_season', id: +b.dataset.delseason }); ADMIN = null; load(true); } catch (err) { alert(err.message); }
  });

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); LinesAPI.warm(); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  const api = async (method, body, qs = '') => {
    const { data } = await sb.auth.getSession();
    const r = await fetch('/api/paper' + qs, { method, headers: { Authorization: 'Bearer ' + (data.session ? data.session.access_token : ''), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j;
  };
  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

  let TQC = '', S = null, STOCKS = [], T = { code: '', side: 'buy', unit: 'lot', qty: 1, note: '', when: 'open' }, TQ = null, ADMIN = null, OCWHEN = 'open', OCRE = null;
  // 開盤預約單：平日 13:30 收盤後到下個交易日 09:00 前（含週末、假日）下的單，預設下個交易日開盤價成交（伺服器 shared/vtrade.js）；也可以選「現在用最新成交價成交」
  const nxt = () => S && S.nextOpen ? md(S.nextOpen) : '下個交易日';
  const RES = () => (S && S.reserve) || { out: 0, in: 0, sell: {}, cover: {}, n: 0 };
  const later = w => !!(S && !S.marketOpen && w !== 'now');
  const whenHtml = (name, cur) => S && !S.marketOpen ? `<div class="vwhen" role="radiogroup" aria-label="成交方式"><span class="muted small">成交方式</span><label><input type="radio" name="${name}" value="open" ${cur !== 'now' ? 'checked' : ''}> <b>${nxt()} 開盤成交</b><span class="muted small">（照規則，預設）</span></label><label><input type="radio" name="${name}" value="now" ${cur === 'now' ? 'checked' : ''}> 現在用最新成交價成交</label></div>` : '';
  document.addEventListener('change', e => { const t = e.target; if (!t || t.type !== 'radio') return;
    if (t.name === 'twhen') { T.when = t.value; showInfo(); } else if (t.name === 'ocwhen') { OCWHEN = t.value; if (OCRE) OCRE(OCWHEN); } });
  { const st = document.createElement('style'); st.textContent = `.vwhen{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;margin:8px 0 4px;padding:6px 10px;border:1px solid #3b3561;border-radius:8px;background:#1a1630}.vwhen label{display:inline-flex;gap:4px;align-items:center;cursor:pointer;font-size:14px}.vwhen input{margin:0}
    .vtpend td{vertical-align:top}.tagpend{display:inline-block;font-size:11px;padding:0 5px;border-radius:4px;background:#1e3a8a;color:#dbeafe;margin-top:2px;white-space:nowrap}`; document.head.appendChild(st); }
  const pre = new URLSearchParams(location.search); if (pre.get('buy')) T.code = pre.get('buy'); if (pre.get('sell')) { T.code = pre.get('sell'); T.side = 'sell'; } if (pre.get('short')) { T.code = pre.get('short'); T.side = 'short'; }

  let PAT = 0;
  // K 線圖彈窗（StockViewer）裡用小下單視窗成交後，最上層會收到 paperorder 事件：重讀帳戶，持股和現金馬上更新
  addEventListener('paperorder', () => { setTimeout(() => load(true), 300); });
  async function load(force) {
    const keepPulse = S && S.pulse;
    try { S = await api('GET'); } catch (e) { $('#vt').innerHTML = `<p class="err block">${esc(e.message)}</p>`; return; }
    if (keepPulse && S.account) S.pulse = keepPulse; // 先用上一次的建議，背景再更新
    render(); if (T.code) quote(T.code);
    // 慢的部分之後再補：模擬持股的導師建議、管理者的學員成績
    // 沒有模擬持股也要算：開盤的單（要買哪幾檔、用模擬現金算股數）、大盤濾網、急跌買進
    if (S.account && (!keepPulse || Date.now() - PAT > 350e3 || force)) loadPulse();
    if (S.admin) api('GET', null, '?all=1').then(r => { ADMIN = r; const el = $('#adminBox'); if (el) el.outerHTML = adminHtml(); else if (!S.account) render(); }).catch(() => {});
  }

  function loadPulse() { const id = S.account && S.account.id; return api('GET', null, '?pulse=1').then(r => { if (!S.account || S.account.id !== id) return; S.pulse = r.pulse || { error: '沒有拿到資料' }; PAT = Date.now(); rerenderToday(); if (window.PaperHold && PaperHold.repaint) PaperHold.repaint(); }).catch(e => { if (S.account && !S.pulse) { S.pulse = { error: e.message || String(e) }; rerenderToday(); } }); }

  // ---- 開始／重新開始 ----
  function startHtml(again) {
    return `<section class="block"><div class="vtstart"><h2>${again ? '開新的一期' : '開始模擬投資'}</h2>
      <p class="muted">選一個起始資金。${again ? '目前這一期的成績會保留成紀錄，未成交的預約單會取消。' : '之後可以隨時開新的一期，舊的成績會保留。'}</p>
      <div class="caps">${[100000, 500000, 1000000].map(v => `<button data-cap="${v}">${v / 10000} 萬</button>`).join('')}<label>自訂 <input id="capx" type="number" min="10000" step="10000" placeholder="例如 300000"></label><button id="capgo" class="ghost">用自訂金額</button></div>
      <div class="vtimp"><b>或：帶入我目前的真實持股</b><p class="muted small">把首頁「我的持股」裡還沒賣的股票複製一份到模擬帳戶（真實持股不會被改動），再加上一筆模擬現金，練習接下來怎麼調整。成本用<b>你在券商的真實成本</b>（起始資金＝模擬現金＋持股的真實成本合計），帶入前已經賺的、賠的也算在模擬成績裡。大盤比較從帶入那天起算。</p>
        <label>另外再放模擬現金 <input id="impcash" type="number" min="0" step="10000" value="100000"> 元</label> <button id="impgo">帶入真實持股開始</button></div>
      ${again ? '<button id="capcancel" class="ghost small">取消</button>' : ''}<p id="capmsg" class="muted small"></p></div></section>`;
  }
  function bindStart() {
    const again = !!(S && S.account);
    const go = async v => { if (!(v >= 10000)) { $('#capmsg').textContent = '至少 1 萬'; return; }
      if (!await ask(again ? '開新的一期？' : '開始模擬投資？', `<p>起始資金 <b>${fmt(v, 0)}</b> 元（虛擬資金）。</p>${again ? '<p>目前這一期會結束並保留成紀錄，之後不能再在那一期下單。</p>' : ''}`, again ? '開新的一期' : '開始')) return;
      $('#capmsg').textContent = '建立中…'; try { await api('POST', { action: 'open', start_cash: v }); load(); } catch (e) { $('#capmsg').textContent = e.message; } };
    document.querySelectorAll('[data-cap]').forEach(b => b.onclick = () => go(+b.dataset.cap));
    $('#impgo').onclick = async () => { const v = Math.max(0, +$('#impcash').value || 0);
      if (!await ask('帶入真實持股開始？', `<p>會把首頁「我的持股」裡還沒賣的股票<b>複製一份</b>到模擬帳戶（真實持股不會被改動），另外放模擬現金 <b>${fmt(v, 0)}</b> 元。</p><p>成本用你在券商的真實成本，起始資金＝模擬現金＋持股的真實成本合計；帶入前已經賺的、賠的也算在模擬成績裡。</p>${again ? '<p>目前這一期會結束並保留成紀錄。</p>' : ''}`, '帶入並開始')) return;
      $('#capmsg').textContent = '帶入中…'; try { const r = await api('POST', { action: 'open', start_cash: v, import_real: true }); if (!r.imported) { $('#capmsg').textContent = '首頁「我的持股」目前沒有持股，已用現金開始。'; } load(); } catch (e) { $('#capmsg').textContent = e.message; } };
    $('#capgo').onclick = () => go(+$('#capx').value); const c = $('#capcancel'); if (c) c.onclick = render;
  }

  // ---- 帶入真實持股（shared/vimport.js 整理好的 account.import；mode='real'＝成本用券商真實成本，'price'＝帶入那天的價格當成本）----
  const md = d => { const s = String(d || ''); return +s.slice(5, 7) + '/' + +s.slice(8, 10); };
  function impHtml(A0) { const I = A0.import; if (!I) return '';
    if (I.error) return `<p class="muted small vtimpn">這一期有帶入真實持股，但${esc(I.error)}。</p>`;
    const n = I.items.length, rc = I.realCost;
    if (I.mode === 'real') return `<p class="muted small vtimpn">這一期 ${md(I.day)} 帶入 ${n} 檔真實持股，成本用你在券商的真實成本（帶入前的損益也算在模擬成績裡）。</p>`;
    return `<p class="muted small vtimpn">這一期 ${md(I.day)} 帶入 ${n} 檔真實持股：模擬成本用${I.items.some(x => x.pxFrom === 'mark') ? '帶入當下的價格' : `帶入那天（${md(I.day)}${I.early ? ' 開盤前，用前一個交易日' : ''}）的收盤價`}，起始資金 <b>${fmt(+A0.start_cash, 0)}</b> ＝ 帶入時現金 ${fmt(I.cash0, 0)} ＋ 持股市值 ${fmt(I.value0, 0)}；大盤比較也從那天起算。${rc != null ? `你在券商的真實成本合計 ${fmt(rc, 0)}（只當參考，不算進模擬成績）。` : ''}${A0.start_cash_real && Math.abs(A0.start_cash_real - A0.start_cash) >= 1 ? `<br>（舊算法把起始資金記成 ${fmt(A0.start_cash_real, 0)}、用真實成本算損益，已改成上面的算法；資料庫沒有改動，畫面讀取時換算。）` : ''}</p>`; }
  function impRows(A0) { const I = A0.import; if (!I || I.error) return '';
    if (I.mode === 'real') return I.items.map(x => `<tr class="vtimprow"><td>${esc(md(I.day))}</td><td>${esc(x.name)} ${esc(x.code)}</td><td><b style="color:#0e7490">帶入</b></td><td>${fmt(x.shares, 0)}</td><td>${x.px != null ? fmt(x.px) : '—'}</td><td>—</td><td></td><td><span class="tag" style="background:${SIG.real[1]};color:#fff">${SIG.real[0]}</span></td><td class="muted">帶入真實持股｜成本用你在券商的真實成本</td></tr>`).join('');
    return I.items.map(x => `<tr class="vtimprow"><td>${esc(md(I.day))}</td><td>${esc(x.name)} ${esc(x.code)}</td><td><b style="color:#0e7490">帶入</b></td><td>${fmt(x.shares, 0)}</td><td>${fmt(x.px)}</td><td>—</td><td></td><td><span class="tag" style="background:${SIG.real[1]};color:#fff">${SIG.real[0]}</span></td><td class="muted">模擬成本用${x.pxFrom === 'mark' ? '帶入當下的價格' : '帶入那天的收盤價'} ${fmt(x.px)}${x.realCost != null ? `｜你的真實成本 ${fmt(x.realCost, 0)}（均價 ${fmt(x.realCost / x.shares)}，只當參考）` : ''}</td></tr>`).join(''); }

  // ---- 主畫面 ----
  function render() {
    const now = S.now || {}; const A0 = S.account;
    $('#status').innerHTML = `<span><b>${esc((now.date || '').slice(5).replace('-', '/'))} ${esc(now.hm || '')}</b> <span class="tag ph-open">${S.marketOpen ? '盤中：用即時價成交' : `收盤後：下單預設 ${nxt()} 開盤成交`}</span></span><button id="rf" class="ghost small">更新</button>`;
    $('#rf').onclick = () => load(true);
    if (!A0) { $('#vtSeason').textContent = ''; $('#vt').innerHTML = startHtml(false) + adminHtml(); bindStart(); return; }
    $('#vtSeason').textContent = `｜第 ${A0.season} 期，${String(A0.started_at).slice(0, 10)} 開始`;
    const Q = S.quotes || {}; const PA = S.positions || []; const P = PA.filter(p => +p.shares > 0), SP = PA.filter(p => +p.shares < 0);
    const val = PA.reduce((a, p) => a + pv(p, Q[p.code] && Q[p.code].price), 0);
    const total = +A0.cash + val, ret = total / +A0.start_cash - 1, ixRet = A0.start_ix && Q.t00 ? Q.t00.price / +A0.start_ix - 1 : NaN;
    const eq = S.equity || []; const prevE = eq.length > 1 ? eq[eq.length - 2] : null; const today = prevE ? total - +prevE.total : NaN;
    const done = (S.orders || []).filter(o => o.status === 'filled');
    const sells = done.filter(o => o.side === 'sell');
    // 照系統買點 vs 自己判斷：用賣出那筆對應的買進標記（同代號最近一次買進）
    const covers = done.filter(o => o.side === 'cover'); sells.push(...covers.map(o => ({ ...o, _short: 1 })));
    const bySig = {}; for (const s of sells) { if (s._short) { const g = bySig.shortsell || (bySig.shortsell = { n: 0, w: 0, pnl: 0 }); g.n++; if (+s.pnl > 0) g.w++; g.pnl += +s.pnl; continue; } const b = done.filter(o => o.side === 'buy' && o.code === s.code && o.filled_at <= s.filled_at).sort((x, y) => x.filled_at < y.filled_at ? 1 : -1)[0]; const k = b ? (b.signal || 'none') : 'real'; const g = bySig[k] || (bySig[k] = { n: 0, w: 0, pnl: 0 }); g.n++; if (+s.pnl > 0) g.w++; g.pnl += +s.pnl; }
    const pending = (S.orders || []).filter(o => o.status === 'pending' || o.status === 'filling').reverse();
    const cards = (S.pulse && S.pulse.cards) || [];
    $('#vt').innerHTML = `
      <section class="block"><div class="vtsum">
        <div><span class="muted small">總資產</span><b>${fmt(total, 0)}</b><span class="muted small">起始 ${fmt(+A0.start_cash, 0)}</span></div>
        <div><span class="muted small">報酬</span><b class="${cls(ret)}">${pct(ret, 2)}</b><span class="muted small">同期加權 ${pct(ixRet, 2)}</span></div>
        <div><span class="muted small">現金</span><b>${fmt(+A0.cash, 0)}</b><span class="muted small">股票 ${fmt(val, 0)}${RES().out ? `｜預約單保留 ${fmt(RES().out, 0)}` : ''}</span></div>
        <div><span class="muted small">今天</span><b class="${cls(today)}">${Number.isFinite(today) ? fmt(today, 0) : '—'}</b><span class="muted small">已實現 ${fmt(sells.reduce((a, o) => a + +o.pnl, 0), 0)}</span></div>
      </div>${impHtml(A0)}${eq.length >= 2 ? `<div id="eqc" class="eqc"></div><p class="muted small">紫線：模擬總資產；灰虛線：同樣的錢放加權指數（不含息）。</p>` : ''}</section>

      ${todayHtml(total)}

      <section class="block" id="ticket"><h2>下單</h2>
        <div class="tk">
          <div class="seg"><button data-side="buy" class="${T.side === 'buy' ? 'on buy' : ''}">買進</button><button data-side="sell" class="${T.side === 'sell' ? 'on sell' : ''}">賣出</button><button data-side="short" class="${T.side === 'short' ? 'on sell' : ''}" title="融券賣出：先賣後買，跌了才賺">放空</button><button data-side="cover" class="${T.side === 'cover' ? 'on buy' : ''}" title="融券買回：把放空的股票買回來">回補</button></div>
          <div class="search tks"><input id="tcode" value="${esc(T.code)}" placeholder="代號或名稱" autocomplete="off"><ul id="wsugg" class="hidden"></ul></div>
          <label class="tq">數量 <input id="tqty" type="number" min="1" step="1" value="${T.qty}"><select id="tunit" class="sel"><option value="lot" ${T.unit === 'lot' ? 'selected' : ''}>張</option><option value="share" ${T.unit === 'share' ? 'selected' : ''}>股（零股）</option></select></label>
          <input id="tnote" class="tnote" value="${esc(T.note)}" placeholder="為什麼買／賣？（選填，之後回頭看很有用）" maxlength="200">
          <button id="tgo">${SIDE[T.side][0]}</button>
        </div>
        ${whenHtml('twhen', T.when)}<div id="tinfo" class="muted small"></div><p id="tmsg" class="small"></p>
      </section>

      <section class="block"><h2>模擬持股 <span class="count">${P.length ? P.length + ' 檔' : ''}</span></h2>
        ${P.length ? `${PaperHold.html(PaperBuy.html())}
          <div id="pulseBox">${pulseCards()}</div>` : `<p class="muted">還沒有模擬持股。可以從下面的「今日買點」按「帶入下單」，或在上面下單。</p>${PaperBuy.html()}`}
      </section>

      ${SP.length ? `<section class="block vtshort"><h2>放空部位 <span class="count">${SP.length} 檔</span></h2><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>放空股數</th><th>賣出均價</th><th>現價</th><th>損益</th><th>擔保維持率</th><th></th></tr>${SP.map(p => { const q = Q[p.code] || {}; const sh = -p.shares; const avg = +p.cost / sh; const pl = q.price ? +p.cost - q.price * sh - fee(q.price * sh) : NaN; const k = q.price ? +p.cost * (1 + MARGIN) / (q.price * sh) : NaN;
        return `<tr><td><a href="chart.html#${esc(p.code)}">${esc(p.name)} ${esc(p.code)}</a></td><td>${fmt(sh, 0)}</td><td>${fmt(avg)}</td><td>${fmt(q.price)}</td><td class="${cls(pl)}">${Number.isFinite(pl) ? fmt(pl, 0) : '—'}（${pct(pl / +p.cost)}）</td><td class="${k < 1.45 ? 'err' : ''}">${Number.isFinite(k) ? Math.round(k * 100) + '%' : '—'}</td><td><button class="ghost small" data-coverc="${esc(p.code)}" data-sh="${sh}">回補</button></td></tr>`; }).join('')}</table></div>
        <p class="muted small">放空是股價跌了才賺、漲了就賠，理論上虧損沒有上限。擔保維持率（保證金＋賣出所得 ÷ 現在市值）低於 130% 會被強制回補，大約是股價比你放空時漲了 46%。回測中沒有找到放空有效的訊號，網站不提供放空建議。</p></section>` : ''}
      ${pending.length ? `<section class="block vtpend" id="vtpend"><h2>開盤預約單 <span class="count">${pending.length} 筆</span></h2><div class="scroll"><table class="tbl mct"><tr><th>下單時間</th><th>股票</th><th>買賣</th><th>股數</th><th>參考價</th><th>預估金額</th><th>成交</th><th></th></tr>${pending.map(o => { const amt = +o.price * +o.shares;
        return `<tr><td>${esc(new Date(o.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, -3))}</td><td>${esc(o.name)} ${esc(o.code)}</td><td>${o.side === 'buy' ? '<b class="upc">買</b>' : o.side === 'short' ? '<b class="dnc">放空</b>' : o.side === 'cover' ? '<b class="upc">回補</b>' : '<b class="dnc">賣</b>'}</td><td>${fmt(+o.shares, 0)}</td><td>${o.price ? fmt(+o.price) : '—'}</td><td>${o.price ? (o.side === 'buy' ? `保留 ${fmt(amt + fee(amt), 0)}` : o.side === 'sell' ? `約收回 ${fmt(amt - fee(amt) - Math.round(amt * 0.003), 0)}` : `約 ${fmt(amt, 0)}`) : '—'}</td><td class="small">${esc((/開盤預約單：(\d+\/\d+)/.exec(o.reason || '') || [])[1] || nxt())} 開盤價</td><td>${o.status === 'filling' ? '<span class="muted small">成交處理中</span>' : `<button class="ghost small" data-cancel="${o.id}">取消</button>`}</td></tr>`; }).join('')}</table></div>
        <p class="muted small">收盤後到開盤前下的單，照規則在下個交易日（遇到休市順延）用<b>開盤價</b>成交；開盤漲停買不到、跌停賣不掉會自動取消，原因寫在交易紀錄。買單的錢先從可用現金保留（參考價＝下單時的最新成交價）；同一批先賣後買，賣單預估收回的錢可以拿來排買單。開盤價比參考價高、現金不夠時，改買買得起的股數（整張的單維持整張）。</p></section>` : ''}

      <section class="block"><h2>成績分析：照系統買點 vs 自己判斷</h2>
        ${sells.length ? `<div class="scroll"><table class="tbl mct"><tr><th>買進時是</th><th>已賣出</th><th>賺錢比例</th><th>損益合計</th></tr>${Object.entries(SIG).filter(([k]) => bySig[k]).map(([k, s]) => `<tr><td><span class="tag" style="background:${s[1]};color:#fff">${s[0]}</span></td><td>${bySig[k].n} 筆</td><td>${Math.round(bySig[k].w / bySig[k].n * 100)}%</td><td class="${cls(bySig[k].pnl)}">${fmt(bySig[k].pnl, 0)}</td></tr>`).join('')}</table></div>
          <p class="muted small">買進時系統有沒有出現買點，是下單當下自動記錄的。累積越多筆越準，可以看出自己的判斷和系統比起來如何。${bySig.real && A0.import && !A0.import.error && A0.import.mode !== 'real' ? `<br>「帶入的真實持股」以帶入那天的價格當成本；同樣這幾筆用你的真實成本算是 ${fmt(sells.filter(o => o.imported).reduce((a, o) => a + +(o.pnl_real || 0), 0), 0)} 元（只當參考，不算進模擬成績）。` : ''}</p>` : '<p class="muted">賣出幾筆之後，這裡會比較「照系統買點買的」和「自己判斷買的」各自賺賠。</p>'}
      </section>

      <section class="block"><h2>交易紀錄</h2>${done.length || (S.orders || []).some(o => o.status === 'cancelled') ? `<div class="scroll"><table class="tbl mct"><tr><th>時間</th><th>股票</th><th>買賣</th><th>股數</th><th>成交價</th><th>費用</th><th>損益</th><th>當時</th><th>備註／說明</th></tr>${(S.orders || []).filter(o => o.status !== 'pending' && o.status !== 'filling').map(o => { const s = o.side === 'buy' ? (SIG[o.signal || 'none'] || SIG.none) : null; const opn = /開盤預約/.test(o.reason || '');
        return `<tr class="${o.status === 'cancelled' ? 'dim' : ''}"><td>${esc(new Date(o.filled_at || o.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, -3))}</td><td>${esc(o.name)} ${esc(o.code)}</td><td>${o.status === 'cancelled' ? '取消' : o.side === 'buy' ? '<b class="upc">買</b>' : o.side === 'short' ? '<b class="dnc">放空</b>' : o.side === 'cover' ? '<b class="upc">回補</b>' : '<b class="dnc">賣</b>'}${opn ? `<br><span class="tagpend">${o.status === 'cancelled' ? '開盤預約取消' : '開盤預約成交'}</span>` : ''}</td><td>${fmt(+o.shares, 0)}</td><td>${o.price && o.status !== 'cancelled' ? fmt(+o.price) : '—'}</td><td>${o.fee != null ? fmt(+o.fee + +(o.tax || 0), 0) : '—'}</td><td class="${cls(+o.pnl)}">${o.pnl != null ? fmt(+o.pnl, 0) : ''}${o.imported && o.pnl_real != null ? `<br><small class="muted" title="用你在券商的真實成本算的損益，只當參考">真實 ${fmt(+o.pnl_real, 0)}</small>` : ''}</td><td>${s ? `<span class="tag" style="background:${s[1]};color:#fff">${s[0]}</span>` : ''}</td><td class="muted">${esc([o.note, o.reason].filter(Boolean).join('｜'))}</td></tr>`; }).join('')}${impRows(A0)}</table></div>` : A0.import && A0.import.items ? `<div class="scroll"><table class="tbl mct"><tr><th>時間</th><th>股票</th><th>買賣</th><th>股數</th><th>成交價</th><th>費用</th><th>損益</th><th>當時</th><th>備註／說明</th></tr>${impRows(A0)}</table></div>` : '<p class="muted">還沒有交易。</p>'}</section>

      <section class="block"><h2>各期紀錄</h2><div class="scroll"><table class="tbl mct"><tr><th>期別</th><th>開始</th><th>結束</th><th>起始資金</th><th>結束資金</th><th>報酬</th>${S.admin ? '<th></th>' : ''}</tr>${(S.seasons || []).map(x => { const end = x.active ? total : x.end_total; const r = Number.isFinite(end) ? end / +x.start_cash - 1 : NaN;
        return `<tr><td>第 ${x.season} 期</td><td>${esc(String(x.started_at).slice(0, 10))}</td><td>${x.ended_at ? esc(String(x.ended_at).slice(0, 10)) : '進行中'}</td><td>${fmt(+x.start_cash, 0)}${x.imported && x.start_cash_real ? `<br><small class="muted" title="舊算法（帶入的持股用真實成本）">原本記 ${fmt(+x.start_cash_real, 0)}</small>` : ''}</td><td>${Number.isFinite(end) ? fmt(end, 0) + (x.active ? '<span class="muted small">（目前）</span>' : '') : '—'}</td><td class="${cls(r)}">${pct(r, 2)}</td>${S.admin ? `<td><button class="ghost small dangerlink" data-delseason="${x.id}" data-label="自己的第 ${x.season} 期">刪除</button></td>` : ''}</tr>`; }).join('')}</table></div>
        <button id="newseason" class="ghost small">開新的一期</button></section>
      ${adminHtml()}`;
    bind(); drawEq(); if (T.code) showInfo(); PaperHold.after(); PaperBuy.after();
  }

  // 開盤的單＋導師建議（和「今日」頁同一份畫面 web/ordui.js；持股、現金換成模擬帳戶的，由 /api/paper?pulse=1 算好）
  const nowT = () => { const s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }); return { date: s.slice(0, 10), hm: s.slice(11, 16) }; };
  const isWd = d => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  // 「明天開盤／今天開盤」：和今日頁同一個判斷（平日但加權今天沒有成交＝休市）
  const closedT = (P, now) => { const ix = (P.quotes && P.quotes.t00) || (S.quotes || {}).t00; return isWd(now.date) && !!(ix && ix.date && String(ix.date).replace(/-/g, '') !== now.date.replace(/-/g, '') && now.hm >= '09:05'); };
  const lotTxt = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
  // 導師建議每一檔下面多一行：損益、占總資產、K 棒狀態（原本「每一檔今天怎麼做」表格的內容，合併進來）
  function holdInfo(code) {
    const p = (S.positions || []).find(y => y.code === code && +y.shares > 0); if (!p) return ''; const Q = S.quotes || {}; const q = Q[p.code] || {};
    const px = q.price || +p.cost / +p.shares, g = px * +p.shares / +p.cost - 1;
    const tot = +S.account.cash + (S.positions || []).reduce((a, y) => a + pv(y, (Q[y.code] || {}).price), 0);
    const c = ((S.pulse && S.pulse.cards) || []).find(x => x.code === code);
    const weak = ''; // 過熱／過熱後轉弱已不是有效訊號（回測不是賣點），副標不再顯示；有效的風險提醒由導師建議的 notes 顯示
    return `<div class="small muted">模擬持有 ${fmt(+p.shares, 0)} 股｜損益 <b class="${cls(g)}">${pct(g)}</b>｜占總資產 ${Math.round(px * +p.shares / tot * 100)}%${c && c.ind ? `｜K 棒 ${esc(c.ind.stateName)}` : ''}${weak}</div>`;
  }
  function todayHtml(total) {
    const P = S.pulse, PS = S.positions || [];
    // 波段持有到期提醒（舊的波段買點抱 40 個交易日，約 8 週）；抱了幾個交易日用加權指數有交易的日子來數
    const due = PS.filter(p => p.signal === 'swing' && p.first_buy && +p.shares > 0).map(p => ({ p, days: tdays(p.first_buy) })).filter(x => x.days != null);
    const dueH = due.length ? `<p class="small">${due.map(({ p, days }) => `${esc(p.name)}：波段已抱 ${days} 個交易日${days >= 40 ? '，<b class="dnc">已到 40 個交易日，照規則可以賣出</b>' : `，還有約 ${40 - days} 個交易日`}`).join('<br>')}</p>` : '';
    let body;
    if (!P) body = '<p class="muted small">開盤的單和導師建議計算中…（第一次約 5 秒）</p>';
    else if (P.error) body = `<p class="err small">導師建議暫時算不出來：${esc(P.error)} <button id="vtPRefresh" class="ghost small">重新計算</button></p>`;
    else {
      // 頂端一句話、開盤的單、導師建議：伺服器 shared/advice.js 算好的同一份（P.mentor，和今日頁、Telegram 相同）
      const hl = OrdUI.headline(P);
      body = OrdUI.topHtml(P, hl, 'vtPRefresh', '重新計算') + oneClickHtml(P) + OrdUI.watchHtml(P) +
        OrdUI.ordHtml(P, { fill: true, noHold: '（還沒有模擬持股）', noPer: '模擬帳戶的現金和持股都是 0，所以沒寫股數。', noCash: O => `模擬帳戶的現金${O.avail0 != null ? `（先賣出後可用約 ${Math.max(0, O.avail0).toLocaleString('zh-TW')} 元）` : ''}不夠買，股數算不出來。` }) +
        OrdUI.mentorHtml(P, { info: holdInfo, cls: true, noHold: '還沒有模擬持股' }) +
        `<p class="muted small">「帶入下單」只會把股票、買賣和股數填進下面的下單區，不會自動成交；確認後按下單才算。收盤後到開盤前，帶入下單／一鍵照做預設是開盤預約單（隔天開盤價成交，照規則）；盤中則用即時價成交。</p>`;
    }
    return `<section class="block vttoday" id="vttoday"><h2>開盤的單＋導師建議 <span class="muted small">模擬帳戶</span></h2>
      ${body}${dueH}</section>`;
  }

  // ---- 一鍵照導師建議做（模擬帳戶專用；不碰真實持股） ----
  let OCBUSY = false;
  const ocKey = O => `vtOC:${S.account.id}:${O ? O.d : 'none'}`;
  const REFON = new Set(); // 「參考（不是照規則買的持股）」裡你勾了要一起賣的（預設不勾）
  const ocDone = O => { try { return JSON.parse(localStorage.getItem(ocKey(O))); } catch (e) { return null; } };
  function oneClickHtml(P) {
    const O = P.mentor && P.mentor.order; const refs = O ? O.ref : []; for (const c of [...REFON]) if (!refs.some(x => x.code === c)) REFON.delete(c);
    const L = OrdUI.todo(P, REFON);
    const refBox = refs.length ? `<div class="vtocref small"><span class="muted">參考（不是照規則買的持股，預設不做）：</span>${refs.map(x => `<label><input type="checkbox" data-ocref="${esc(x.code)}"${REFON.has(x.code) ? ' checked' : ''}> 也賣 ${esc(x.name)}</label>`).join(' ')}</div>` : '';
    if (!L.length) return refBox ? `<div class="vtoc">${refBox}</div>` : '';
    const nS = L.filter(x => x.fs === 'sell').length, nB = L.length - nS, done = ocDone(O);
    return `<div class="vtoc"><button id="vtOneClick" class="${done ? 'ghost' : ''}" ${OCBUSY ? 'disabled' : ''}>${OCBUSY ? '送出中…' : `⚡ 一鍵照導師建議做（${[nS ? `賣 ${nS} 筆` : '', nB ? `買 ${nB} 筆` : ''].filter(Boolean).join('、')}）`}</button>
      <span class="muted small">${done ? `<b class="ordwarn">這份建議（${esc(O ? O.d.slice(5).replace('-', '/') : '')} 收盤）在 ${esc(done.at)} 已經照做過一次</b>，再按會先提醒你。` : '先跳確認視窗、逐筆列出會怎麼改，按「確認送出」才下單。'}</span>${refBox}</div>`;
  }
  // 漲跌停價：Yahoo 有給就用；沒有就照台股規則自己算（昨收 ±10%，漲停往下、跌停往上取到升降單位）
  const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const limOf = q => { const pv0 = q && q.prev; if (!pv0) return { up: (q && q.limitUp) || null, dn: (q && q.limitDown) || null };
    const u = pv0 * 1.1, d = pv0 * 0.9; return { up: q.limitUp || +(Math.floor(u / tick(u) + 1e-9) * tick(u)).toFixed(2), dn: q.limitDown || +(Math.ceil(d / tick(d) - 1e-9) * tick(d)).toFixed(2) }; };
  // 一鍵照做的試算（確認視窗顯示時、按下送出時各算一次）：先賣後買，費用和伺服器 shared/vtrade.js 一樣（手續費 0.1425% 最低 20 元、賣出證交稅 0.3%）
  //   跌停賣不掉：那筆的錢沒有進來，後面要靠它的買進改用實際現金重算（減少股數或跳過，寫清楚是因為哪一檔）
  //   漲停買不到：那筆原本要花的錢留在現金，不拿去買別檔
  //   開盤預約（收盤後預設）：現在的漲跌停不算（開盤時伺服器再判斷）；可用現金先扣掉已經保留給其他預約單的錢
  function ocPlan(L, Q, when) {
    const POS = S.positions || []; const lat = later(when); const R = RES(); const cash0 = +S.account.cash - R.out + (lat ? R.in : 0); let cash = cash0, budget = cash0; const n0 = POS.filter(p => +p.shares > 0).length; let n1 = n0, inS = 0, outB = 0; const lost = [];
    const rows = L.map(x => { const q = Q[x.code] || (S.quotes || {})[x.code] || {}; const px = q.price || q.prev || null; return { ...x, name: q.name || x.name, px, q, lim: limOf(q), sh0: x.sh }; });
    for (const r of rows.filter(r => r.fs === 'sell')) { const p = POS.find(y => y.code === r.code && +y.shares > 0);
      const left = p ? +p.shares - (R.sell[r.code] || 0) : 0;
      if (!r.px) r.skip = '查不到成交價'; else if (!lat && r.lim.dn && r.px <= r.lim.dn) r.skip = `跌停（${fmt(r.lim.dn)}），賣不掉`; else if (!p || left < r.sh) r.skip = `模擬持股不夠（現在 ${p ? fmt(+p.shares, 0) : 0} 股${R.sell[r.code] ? `，其中 ${fmt(R.sell[r.code], 0)} 股已經有預約賣單` : ''}）`;
      if (r.skip) { if (r.px) lost.push(r.name); continue; } r.amt = r.px * r.sh; r.fee = fee(r.amt); r.tax = Math.round(r.amt * 0.003); r.net = r.amt - r.fee - r.tax; cash += r.net; budget += r.net; inS += r.net; if (+p.shares === r.sh) n1--; }
    for (const r of rows.filter(r => r.fs === 'buy')) {
      if (!r.px) { r.skip = '查不到成交價'; continue; }
      if (!lat && r.lim.up && r.px >= r.lim.up) { r.skip = `漲停（${fmt(r.lim.up)}），買不到；這筆的錢留在現金`; budget -= r.px * r.sh + fee(r.px * r.sh); continue; } // 漲停那筆的錢不拿去買別檔
      const cost = sh => sh * r.px + fee(sh * r.px); let sh = r.sh;
      if (cost(sh) > Math.min(cash, budget)) { const can = Math.max(0, Math.min(cash, budget)); sh = Math.floor(can / (r.px * (1 + 0.001425))); while (sh > 0 && cost(sh) > can) sh--;
        const why = lost.length ? `因為 ${lost.join('、')} 跌停賣不掉，錢不夠` : R.out ? '可用現金不夠（有一部分保留給之前的預約單）' : '現金不夠';
        if (sh < 1) { r.skip = `${why}（要 ${fmt(cost(r.sh), 0)}，剩 ${fmt(Math.max(0, Math.min(cash, budget)), 0)}）`; continue; }
        r.note = `${why}，改買 ${lotTxt(sh)}（原本 ${lotTxt(r.sh)}）`; r.sh = sh; }
      r.amt = r.px * r.sh; r.fee = fee(r.amt); r.tax = 0; r.net = r.amt + r.fee; cash -= r.net; budget -= r.net; outB += r.net; if (!POS.some(y => y.code === r.code && +y.shares > 0)) n1++; }
    return { rows, cash0, cash, inS, outB, n0, n1, go: rows.filter(r => !r.skip) };
  }
  // fresh：送出前再查一次。多帶 t00 讓代號組合不同，避開 /api/quotes 那 15 秒的快取（拿到的是最新價）
  //   確認視窗：和「開盤的單」每一筆的現價共用 OrdUI 那一份快取（15 秒內的直接用，和伺服器 /api/quotes 的快取一樣新），缺的才去拿
  const pxFetch = async codes => { const r = await authFetch(sb, '/api/quotes?codes=' + encodeURIComponent(codes.join(','))); if (!r.ok) throw new Error('即時報價 ' + r.status); return r.json(); };
  const ocQuotes = async (L, fresh) => { try { if (!fresh) return await OrdUI.pxGet(L.map(x => x.code), 15e3);
    const Q = (await pxFetch([...L.map(x => x.code), 't00'])).quotes || {}; OrdUI.pxPut(Q); OrdUI.pxPaint(); return Q; } catch (e) { return {}; } };
  async function oneClick() {
    if (OCBUSY) return; const P = S.pulse; if (!P || P.error) return; const O = (P.mentor && P.mentor.order) || null; const L = OrdUI.todo(P, REFON); if (!L.length) return;
    OCBUSY = true; const btn = $('#vtOneClick'); if (btn) { btn.disabled = true; btn.textContent = '計算中…'; }
    try {
      OCWHEN = 'open'; const W0 = S.marketOpen ? 'now' : 'open'; const Q0 = await ocQuotes(L);
      let A = ocPlan(L, Q0, W0); const done = ocDone(O), how = S.marketOpen ? '盤中即時價' : '最新成交價（收盤後是今天最後一筆）';
      // 一筆一張小卡（手機不用左右捲）：股票＋買賣＋股數／價格＋金額或「會跳過」／原因
      const tr = r => `<div class="ocr${r.skip ? ' dim' : ''}"><div class="ocr1"><span>${r.fs === 'sell' ? '<b class="dnc">賣</b>' : '<b class="upc">買</b>'} <b>${esc(r.name)}</b> <span class="muted">${esc(r.code)}</span></span><b>${lotTxt(r.skip ? r.sh0 : r.sh)}</b></div>
        <div class="ocr2"><span class="muted">${esc(r.src)}：${esc(r.why || '')}</span><span>${r.px ? `約 ${fmt(r.px)}` : '—'}${r.skip ? '' : `｜${fmt(r.amt, 0)} 元<span class="muted">（費 ${fmt(r.fee, 0)}${r.tax ? `＋稅 ${fmt(r.tax, 0)}` : ''}）</span>`}</span></div>
        ${r.note ? `<div class="ocr3 ordwarn">${esc(r.note)}</div>` : ''}${r.skip ? `<div class="ocr3"><b class="err">會跳過</b>：${esc(r.skip)}</div>` : ''}</div>`;
      const mk = (A, w) => `${done ? `<p class="err small">這份建議（${esc(O ? O.d : '')} 收盤）在 ${esc(done.at)} 已經照做過一次，再送出會再下一次單。</p>` : ''}
        ${S.marketOpen ? `<p class="small"><b>成交方式：</b>盤中，按「確認送出」就用${how}<b>馬上成交</b>。下面的價格是現在查到的，按送出時會再查一次價格、再檢查一次漲跌停，實際以送出當下為準。順序是先賣後買，賣出的錢可以拿來買；跌停賣不掉、漲停買不到的不會送出（漲停那筆的錢留在現金，不會拿去買別檔）。</p>`
          : `${whenHtml('ocwhen', w)}${w !== 'now' ? `<p class="small"><b>${nxt()} 開盤成交（預設，照規則）：</b>按「確認送出」會變成一批<b>開盤預約單</b>，${nxt()} 用開盤價成交（先賣後買，賣出的錢可以拿來買）；開盤漲停買不到、跌停賣不掉的會自動取消，送出後也可以在「開盤預約單」取消。下面的價格是現在的最新成交價，只當參考，實際以開盤價為準。</p>`
            : `<p class="small"><b>現在成交：</b>按「確認送出」就用${how}<b>馬上成交，不是等明天開盤</b>。按送出時會再查一次價格、再檢查一次漲跌停。順序是先賣後買；現在跌停賣不掉、漲停買不到的不會送出（漲停那筆的錢留在現金，不會拿去買別檔）。</p>`}`}
        <div class="ocl">${A.rows.filter(r => r.fs === 'sell').concat(A.rows.filter(r => r.fs === 'buy')).map(tr).join('')}</div>
        <table class="tbl vtconf occsum"><tr><td>賣出收回</td><td><b>${fmt(A.inS, 0)}</b> 元（已扣手續費、證交稅）</td></tr><tr><td>買進花費</td><td><b>${fmt(A.outB, 0)}</b> 元（含手續費）</td></tr>
          <tr><td>現金</td><td>${fmt(A.cash0, 0)} → <b>${fmt(A.cash, 0)}</b> 元</td></tr><tr><td>持股檔數</td><td>${A.n0} → <b>${A.n1}</b> 檔</td></tr></table>
        ${A.rows.some(r => r.skip) ? `<p class="small">標「會跳過」的 ${A.rows.filter(r => r.skip).length} 筆不會送出。</p>` : ''}
        <details class="why small muted"><summary>轉成急跌持股的不賣也不重買；只是提醒的沒有列進來。<span class="whyq">為什麼？</span></summary><p>轉成急跌持股的不賣也不重買；「參考（不是照規則買的持股）」只有你勾的才列進來；「偏集中」「風險提醒」、盤中還沒收盤確認的賣點只是提醒，沒有列進來。這是模擬投資（虛擬資金），不會動到真的錢和真實持股。照規則算出來的提示，不是針對你個人的投資建議。</p></details>`;
      if (!A.go.length) { await ask('一鍵照導師建議做', mk(A, W0) + '<p><b>這次沒有可以送出的單。</b></p>', '知道了', false, { wide: true, single: true }); return; }
      // 收盤後在視窗裡改「成交方式」：用同一份報價重算、就地重畫清單（現在成交才看得到現在的漲跌停）
      OCRE = w => { A = ocPlan(L, Q0, w); const bd = document.querySelector('.vtmodal .vtbody'); if (bd) bd.innerHTML = mk(A, w); const h = document.querySelector('.vtmodal h3'); if (h) h.textContent = `確認送出 ${A.go.length} 筆模擬單？`; };
      const go = await ask(`確認送出 ${A.go.length} 筆模擬單？`, mk(A, W0), '確認送出', false, { wide: true }); OCRE = null; if (!go || !A.go.length) return;
      if (btn) btn.textContent = '送出中…';
      // 按下送出時再查一次價格、再算一次（中間價格可能變）；和視窗不一樣的地方寫在結果裡
      const W = S.marketOpen ? 'now' : OCWHEN; const B = ocPlan(L, await ocQuotes(L, true), W); const diff = [];
      for (const r of B.rows) { const a = A.rows.find(x => x.fs === r.fs && x.code === r.code); if (!a) continue;
        if (!a.skip && r.skip) diff.push(`${r.name}：送出時${r.skip}，這筆沒有送出`); else if (a.skip && !r.skip) diff.push(`${r.name}：視窗裡是「會跳過」，送出時已經可以${r.fs === 'sell' ? '賣' : '買'}，但沒有經過你確認，所以也沒有送出`);
        else if (!a.skip && !r.skip && a.sh !== r.sh) diff.push(`${r.name}：送出時改成 ${lotTxt(r.sh)}（視窗是 ${lotTxt(a.sh)}）${r.note ? '，' + r.note : ''}`); }
      const okSet = new Set(A.go.map(r => r.fs + r.code)); const res = [];
      for (const r of B.go.filter(r => okSet.has(r.fs + r.code))) { // 一筆一筆送（先賣後買），每一筆照模擬帳戶原本的下單規則成交（伺服器也會再擋一次漲跌停、現金不夠）
        try { const j = await api('POST', { action: 'order', code: r.code, side: r.fs, shares: r.sh, when: W, note: '一鍵照導師建議' + (r.why === '急跌買進' ? '（急跌買進）' : r.ref ? '（參考，自己勾的）' : '') }); res.push({ r, ok: true, o: j.order, pend: j.pending, day: j.day }); }
        catch (e) { res.push({ r, ok: false, err: e.message || String(e) }); } }
      try { localStorage.setItem(ocKey(O), JSON.stringify({ at: nowT().hm, n: res.filter(x => x.ok).length })); } catch (e) {}
      OCBUSY = false; await load(true);
      await ask('一鍵照導師建議：結果', `${diff.length ? `<p class="small ordwarn"><b>送出時和確認視窗不一樣：</b><br>${diff.map(esc).join('<br>')}</p>` : ''}<div class="scroll"><table class="tbl occ occr"><tr><th>股票</th><th>買賣</th><th>股數</th><th>結果</th></tr>${res.map(x => `<tr><td>${esc(x.r.name)} <span class="muted">${esc(x.r.code)}</span></td><td>${x.r.fs === 'sell' ? '賣' : '買'}</td><td>${lotTxt(x.r.sh)}</td><td>${x.ok ? x.pend ? `🕘 已預約，${md(x.day)} 開盤價成交` : `✅ 成交 ${fmt(+x.o.price)}` : `<span class="err">❌ ${esc(x.err)}</span>`}</td></tr>`).join('')}</table></div>
        <p class="small">${res.some(x => x.pend) ? `已預約 ${res.filter(x => x.ok && x.pend).length} 筆（${nxt()} 開盤成交，列在「開盤預約單」，可以取消）、` : ''}成功 ${res.filter(x => x.ok).length} 筆、失敗 ${res.filter(x => !x.ok).length} 筆。現在現金 <b>${fmt(+S.account.cash, 0)}</b> 元。交易紀錄的備註寫「一鍵照導師建議」。</p>`, '知道了', false, { wide: true, single: true });
    } finally { OCBUSY = false; OCRE = null; const b = $('#vtOneClick'); if (b && b.disabled) rerenderToday(); }
  }

  let TD = null, TDL = false;
  function tdays(from) { // 從買進日之後到今天的交易日數
    if (!TD) { if (!TDL) { TDL = true; sb.from('index_daily').select('d').gte('d', new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10)).order('d').limit(1000).then(({ data }) => { TD = (data || []).map(r => r.d); rerenderToday(); }); } return null; }
    let n = TD.filter(d => d > from && d <= S.now.date).length; if (S.marketOpen && !TD.includes(S.now.date)) n++; return n;
  }
  function rerenderToday() {
    const el = $('#vttoday'); if (!el) return; const total = +S.account.cash + (S.positions || []).reduce((a, p) => a + pv(p, ((S.quotes || {})[p.code] || {}).price), 0);
    el.outerHTML = todayHtml(total); bindToday();
    const pc = $('#pulseBox'); if (pc) pc.innerHTML = pulseCards();
  }
  function pulseCards() { const cards = (S.pulse && S.pulse.cards) || []; return cards.length ? `<details class="vtpulse"><summary>看模擬持股的病歷卡與導師建議</summary><div class="pcs">${cards.filter(c => !c.error).map(c => PulseUI.card(c)).join('')}</div></details>` : ''; }
  function bindToday() { // 「開盤的單＋導師建議」重畫後重新綁按鈕
    const el = $('#vttoday'); if (!el) return;
    el.querySelectorAll('[data-ord]').forEach(r => r.onclick = () => { if (window.StockViewer) StockViewer.open(r.dataset.ord, OrdUI.list()); else location.href = 'chart.html#' + encodeURIComponent(r.dataset.ord); });
    el.querySelectorAll('[data-fill]').forEach(b => b.onclick = e => { e.stopPropagation(); fillT(b.dataset.fill, b.dataset.fs, +b.dataset.sh, b.dataset.note); });
    const rf = $('#vtPRefresh'); if (rf) rf.onclick = () => { rf.disabled = true; rf.textContent = '計算中…'; loadPulse(); };
    const oc = $('#vtOneClick'); if (oc) oc.onclick = oneClick;
    const P = S && S.pulse; if (P && !P.error) OrdUI.bindWatch(sb, P, nowT());
    el.querySelectorAll('[data-ocref]').forEach(b => b.onchange = () => { if (b.checked) REFON.add(b.dataset.ocref); else REFON.delete(b.dataset.ocref); rerenderToday(); });
    OrdUI.bindCls(el, (code, k) => api('POST', { action: 'setclass', code, cls: k }), () => { S.pulse = null; rerenderToday(); return loadPulse(); }); // 「改」持股類別：寫在這檔模擬買單的備註
    OrdUI.pxAfter(); // 每一筆買賣右邊的現價（盤中每 60 秒更新，頁面在背景就停）
  }
  // 「帶入下單」：只把代號、買賣、股數（整張用張、否則零股）、備註填進下單區並捲過去，不會成交
  function fillT(code, side, sh, note) { T.side = side === 'sell' ? 'sell' : 'buy'; T.code = code; if (sh >= 1000 && sh % 1000 === 0) { T.unit = 'lot'; T.qty = sh / 1000; } else { T.unit = 'share'; T.qty = sh; } T.note = note || ''; save(); render(); quote(T.code); $('#ticket').scrollIntoView({ behavior: 'smooth' }); }

  function adminHtml() {
    if (!ADMIN || !ADMIN.rows) return S && S.admin ? '<section class="block" id="adminBox"><h2>學員成績（只有管理者看得到）</h2><p class="muted small">讀取中…</p></section>' : '';
    const R = ADMIN.rows.slice().sort((a, b) => (b.active - a.active) || b.ret - a.ret);
    return `<section class="block" id="adminBox"><h2>學員成績（只有管理者看得到）</h2>${R.length ? `<div class="scroll"><table class="tbl mct"><tr><th>學員</th><th>期別</th><th>開始</th><th>起始資金</th><th>總資產</th><th>報酬</th><th>同期加權</th><th>交易</th><th>已賣出賺錢</th><th>照系統買點買</th><th></th></tr>${R.map(r => `<tr class="${r.active ? '' : 'dim'}"><td>${esc(r.email)}</td><td>${r.season}${r.active ? '' : '（已結束）'}</td><td>${esc(String(r.started_at).slice(0, 10))}</td><td>${fmt(r.start_cash, 0)}</td><td>${fmt(r.total, 0)}</td><td class="${cls(r.ret)}">${pct(r.ret, 2)}</td><td>${pct(r.ixRet, 2)}</td><td>${r.trades}</td><td>${r.closed ? `${r.wins}/${r.closed}` : '—'}</td><td>${r.sys}</td><td><button class="ghost small dangerlink" data-delseason="${r.id}" data-label="${esc(r.email)} 的第 ${r.season} 期">刪除</button></td></tr>`).join('')}</table></div><p class="muted small">打錯或測試用的期別可以刪除，刪掉後交易紀錄一起消失，不列入統計。灰色是已結束的期別。</p>` : '<p class="muted">還沒有學員開始模擬投資。</p>'}</section>`;
  }

  function bind() {
    document.querySelectorAll('[data-side]').forEach(b => b.onclick = () => { T.side = b.dataset.side; save(); render(); });
    $('#tqty').oninput = e => { T.qty = Math.max(1, Math.round(+e.target.value || 1)); showInfo(); };
    $('#tunit').onchange = e => { T.unit = e.target.value; showInfo(); };
    $('#tnote').oninput = e => { T.note = e.target.value; };
    $('#tgo').onclick = submit;
    const inp = $('#tcode'); let list = [];
    inp.oninput = () => { const q = inp.value.trim(); const ul = $('#wsugg'); if (!q) { ul.classList.add('hidden'); return; } list = STOCKS.filter(s => s.code.startsWith(q.toUpperCase()) || (s.name || '').includes(q)).slice(0, 8);
      ul.innerHTML = list.map((s, i) => `<li data-i="${i}"><span class="code">${esc(s.code)}</span><span>${esc(s.name)}</span></li>`).join(''); ul.classList.toggle('hidden', !list.length); };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); pick(list[0] ? list[0].code : inp.value.trim()); } };
    $('#wsugg').onclick = e => { const li = e.target.closest('li[data-i]'); if (li) pick(list[+li.dataset.i].code); };
    inp.onblur = () => setTimeout(() => { $('#wsugg').classList.add('hidden'); if (inp.value.trim() && inp.value.trim() !== T.code && /^[0-9A-Za-z]{4,6}$/.test(inp.value.trim())) pick(inp.value.trim()); }, 200);
    document.querySelectorAll('[data-coverc]').forEach(b => b.onclick = () => { T.side = 'cover'; T.code = b.dataset.coverc; const sh = +b.dataset.sh; if (sh % 1000 === 0) { T.unit = 'lot'; T.qty = sh / 1000; } else { T.unit = 'share'; T.qty = sh; } render(); quote(T.code); $('#ticket').scrollIntoView({ behavior: 'smooth' }); });
    document.querySelectorAll('[data-sellc]').forEach(b => b.onclick = () => sellc(b.dataset.sellc, +b.dataset.sh));
    bindToday();
    document.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => { if (!await ask('取消這筆預約單？', '<p>取消後不會成交。</p>', '取消預約單', true)) return; try { await api('POST', { action: 'cancel', id: +b.dataset.cancel }); load(); } catch (e) { alert(e.message); } });
    const ns = $('#newseason'); if (ns) ns.onclick = () => { $('#vt').insertAdjacentHTML('afterbegin', startHtml(true)); bindStart(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  }
  // 模擬持股的「賣出」：帶入下單區
  function sellc(code, sh) { T.side = 'sell'; T.code = code; if (sh % 1000 === 0) { T.unit = 'lot'; T.qty = sh / 1000; } else { T.unit = 'share'; T.qty = sh; } render(); quote(T.code); $('#ticket').scrollIntoView({ behavior: 'smooth' }); }
  const save = () => { try { sessionStorage.setItem('vtT', JSON.stringify(T)); } catch (e) {} };
  function pick(code) { T.code = code.toUpperCase(); $('#tcode').value = T.code; $('#wsugg').classList.add('hidden'); quote(T.code); }
  async function quote(code) {
    TQ = null; showInfo('查詢報價…');
    try { const r = await authFetch(sb, '/api/quotes?codes=' + encodeURIComponent(code)); const j = await r.json(); TQ = (j.quotes || {})[code] || null; TQC = code; } catch (e) { TQ = null; }
    showInfo();
  }
  function showInfo(msg) {
    const el = $('#tinfo'); if (!el) return; if (msg) { el.textContent = msg; return; }
    if (!T.code) { el.textContent = ''; return; }
    if (!TQ || !TQ.price) { el.textContent = `查不到 ${T.code} 的報價`; return; }
    const sh = T.unit === 'lot' ? T.qty * 1000 : T.qty; const amt = TQ.price * sh; const pos = (S.positions || []).find(p => p.code === T.code);
    const chg = TQ.prev ? TQ.price / TQ.prev - 1 : NaN;
    const bs = T.side === 'buy' || T.side === 'cover';
    const lim = bs && TQ.limitUp && TQ.price >= TQ.limitUp ? '<b class="err">漲停中，買不到</b>｜' : !bs && TQ.limitDown && TQ.price <= TQ.limitDown ? '<b class="err">跌停中，賣不掉</b>｜' : '';
    if (T.side === 'short' || T.side === 'cover') { const sp = pos && +pos.shares < 0 ? -pos.shares : 0; const N = amt - fee(amt) - Math.round(amt * 0.003) - Math.round(amt * BORROW);
      el.innerHTML = `${lim}<b>${esc(TQ.name)} ${esc(T.code)}</b> 現價 <b class="${cls(chg)}">${fmt(TQ.price)}</b>（${pct(chg, 2)}）｜${fmt(sh, 0)} 股約 ${fmt(amt, 0)} 元｜${T.side === 'short' ? `要付保證金約 <b>${fmt(N * MARGIN, 0)}</b> 元（九成），扣手續費、證交稅、借券費 0.08%｜現金 ${fmt(+S.account.cash, 0)}` : `目前放空 ${fmt(sp, 0)} 股`}`; return; }
    el.innerHTML = `${lim}<b>${esc(TQ.name)} ${esc(T.code)}</b> 現價 <b class="${cls(chg)}">${fmt(TQ.price)}</b>（${pct(chg, 2)}）｜${fmt(sh, 0)} 股約 <b>${fmt(amt, 0)}</b> 元，手續費約 ${fmt(fee(amt), 0)}${T.side === 'sell' ? `、證交稅約 ${fmt(Math.round(amt * 0.003), 0)}` : ''} 元｜${S.marketOpen ? '現在下單用即時價馬上成交' : later(T.when) ? `<b>${nxt()} 開盤價成交</b>（現價只當參考）` : '現在下單用最新成交價（最後一筆）馬上成交'}${T.side === 'sell' ? `｜持有 ${pos ? fmt(+pos.shares, 0) : 0} 股` : `｜現金 ${fmt(+S.account.cash, 0)}`}`;
  }
  async function submit() {
    const msg = $('#tmsg'); if (!T.code) { msg.textContent = '請先輸入股票'; return; }
    const sh = T.unit === 'lot' ? T.qty * 1000 : T.qty;
    if (!TQ || TQC !== T.code) await quote(T.code);
    const px = TQ && TQ.price; const amt = px ? px * sh : NaN; const buy = T.side === 'buy';
    const cost = Number.isFinite(amt) ? (buy ? amt + fee(amt) : amt - fee(amt) - Math.round(amt * 0.003)) : NaN;
    const pos = (S.positions || []).find(p => p.code === T.code);
    if (T.side === 'short' || T.side === 'cover') {
      const N = amt - fee(amt) - Math.round(amt * 0.003) - Math.round(amt * BORROW); const sp = pos && +pos.shares < 0 ? -pos.shares : 0;
      const pl = T.side === 'cover' && sp ? +pos.cost * sh / sp - amt - fee(amt) : NaN;
      const ok2 = await ask(`確認${SIDE[T.side][0]}？`, `<table class="tbl vtconf"><tr><td>股票</td><td><b>${esc(TQ ? TQ.name : '')} ${esc(T.code)}</b></td></tr>
        <tr><td>${SIDE[T.side][1]}</td><td><b>${fmt(sh, 0)} 股</b></td></tr><tr><td>參考價</td><td>${px ? fmt(px) : '—'}</td></tr>
        ${T.side === 'short' ? `<tr><td>保證金</td><td><b>${fmt(N * MARGIN, 0)}</b> 元（先從現金扣，回補時退回）</td></tr><tr><td>費用</td><td>手續費、證交稅、借券費約 ${fmt(amt - N, 0)} 元</td></tr>` : `<tr><td>這次回補損益</td><td class="${cls(pl)}"><b>${Number.isFinite(pl) ? fmt(pl, 0) : '—'}</b> 元（約）</td></tr><tr><td>回補後還放空</td><td>${fmt(Math.max(0, sp - sh), 0)} 股</td></tr>`}
        ${T.note ? `<tr><td>備註</td><td>${esc(T.note)}</td></tr>` : ''}</table>${T.side === 'short' ? '<p class="err small">放空是股價跌了才賺；漲了就賠，而且理論上虧損沒有上限。股價漲約 46% 會被強制回補。回測中沒有找到有效的放空訊號。</p>' : ''}${later(T.when) ? `<p class="small">🕘 <b>開盤預約單</b>：${nxt()} 開盤價成交（現價只當參考；開盤${T.side === 'short' ? '跌停賣不掉' : '漲停買不到'}會取消）。</p>` : ''}<p class="muted small">這是模擬投資，不會動到真的錢。</p>`, (later(T.when) ? '預約' : '確認') + (T.side === 'short' ? '放空' : '回補'), T.side === 'short');
      if (!ok2) { msg.textContent = '已取消，沒有下單。'; return; }
      $('#tgo').disabled = true; msg.textContent = '送出中…';
      try { const r = await api('POST', { action: 'order', code: T.code, side: T.side, shares: sh, note: T.note, when: T.when }); T.note = ''; await load(true); $('#tmsg').innerHTML = doneMsg(r, sh); }
      catch (e) { msg.innerHTML = `<span class="err">${esc(e.message)}</span>`; } finally { const b = $('#tgo'); if (b) b.disabled = false; }
      return;
    }
    const ok = await ask(`確認${buy ? '模擬買進' : '模擬賣出'}？`, `<table class="tbl vtconf">
      <tr><td>股票</td><td><b>${esc(TQ ? TQ.name : '')} ${esc(T.code)}</b></td></tr>
      <tr><td>${buy ? '買進' : '賣出'}</td><td><b class="${buy ? 'upc' : 'dnc'}">${fmt(sh, 0)} 股</b>${sh % 1000 === 0 ? `（${sh / 1000} 張）` : '（零股）'}</td></tr>
      <tr><td>${later(T.when) ? '成交' : '參考價'}</td><td>${later(T.when) ? `<b>${nxt()} 開盤價</b>（開盤預約單）<br><span class="muted small">參考價 ${px ? fmt(px) : '—'}（最新成交價）；開盤${buy ? '漲停買不到' : '跌停賣不掉'}會自動取消</span>` : `${px ? fmt(px) : '—'}（${S.marketOpen ? '盤中即時價' : '最新成交價'}，實際以送出當下為準）`}</td></tr>
      <tr><td>${buy ? '約需付' : '約可拿回'}</td><td><b>${Number.isFinite(cost) ? fmt(cost, 0) : '—'}</b> 元（含手續費${buy ? '' : '、證交稅'}）</td></tr>
      <tr><td>${buy ? '買後現金' : '賣後持有'}</td><td>${buy ? (Number.isFinite(cost) ? fmt(+S.account.cash - cost, 0) + ' 元' : '—') : fmt(Math.max(0, (pos ? +pos.shares : 0) - sh), 0) + ' 股'}</td></tr>
      ${T.note ? `<tr><td>備註</td><td>${esc(T.note)}</td></tr>` : ''}</table>${buy && RES().out ? `<p class="small muted">已有開盤預約買單保留 ${fmt(RES().out, 0)} 元。</p>` : ''}<p class="muted small">這是模擬投資，用虛擬資金，不會動到真的錢和真實持股。</p>`, (later(T.when) ? '預約' : '確認') + (buy ? '買進' : '賣出'));
    if (!ok) { msg.textContent = '已取消，沒有下單。'; return; }
    $('#tgo').disabled = true; msg.textContent = '送出中…';
    try { const r = await api('POST', { action: 'order', code: T.code, side: T.side, shares: sh, note: T.note, when: T.when }); msg.innerHTML = doneMsg(r, sh); T.note = ''; await load(true); $('#tmsg').innerHTML = msg.innerHTML; }
    catch (e) { msg.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
    finally { const b = $('#tgo'); if (b) b.disabled = false; }
  }

  function doneMsg(r, sh) { const o = r.order || {};
    return r.pending ? `🕘 已預約：${SIDE[o.side] ? SIDE[o.side][1] : ''} ${esc(o.name)} ${fmt(sh, 0)} 股，<b>${md(r.day)} 開盤價成交</b>（列在下面「開盤預約單」，可以取消）` : `✅ 已成交：${SIDE[o.side] ? SIDE[o.side][1] : ''} ${esc(o.name)} ${fmt(sh, 0)} 股 @ ${fmt(+o.price)}`; }
  // 資產曲線（模擬 vs 加權同額）
  function drawEq() {
    const el = $('#eqc'); if (!el) return; const E = (S.equity || []).filter(e => +e.total > 0); if (E.length < 2) return;
    const W = el.clientWidth || 600, H = 180, m = { l: 8, r: 52, t: 8, b: 18 };
    const ix0 = +S.account.start_ix || +E[0].ix; const base = +S.account.start_cash;
    const pts = E.map((e, i) => ({ i, d: e.d, a: +e.total, b: e.ix && ix0 ? base * +e.ix / ix0 : null }));
    const vals = pts.flatMap(p => [p.a, p.b]).filter(Number.isFinite); const lo = Math.min(...vals) * 0.995, hi = Math.max(...vals) * 1.005;
    const X = i => m.l + (W - m.l - m.r) * i / (pts.length - 1), Yv = v => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo || 1));
    const line = k => pts.filter(p => Number.isFinite(p[k])).map((p, j) => `${j ? 'L' : 'M'}${X(p.i).toFixed(1)},${Yv(p[k]).toFixed(1)}`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="模擬總資產與加權指數同額比較">
      <path d="${line('b')}" fill="none" stroke="#64748b" stroke-dasharray="4 3" stroke-width="1.4"/><path d="${line('a')}" fill="none" stroke="#a78bfa" stroke-width="2.2"/>
      <text x="${W - m.r + 4}" y="${Yv(pts.at(-1).a) + 4}" fill="#c4b5fd" font-size="11">${(pts.at(-1).a / 10000).toFixed(1)}萬</text>
      <text x="${m.l}" y="${H - 4}" fill="#8391a3" font-size="10">${esc(pts[0].d)}</text><text x="${W - m.r}" y="${H - 4}" fill="#8391a3" font-size="10" text-anchor="end">${esc(pts.at(-1).d)}</text></svg>`;
  }

  // 給持股總覽（paperhold.js）對帳用：和頁首「總資產／已實現」同一套算法
  function acctSum() { const A0 = S && S.account; if (!A0) return null; const Q = S.quotes || {}, PA = S.positions || [];
    const short = PA.filter(p => +p.shares < 0).reduce((a, p) => a + pv(p, Q[p.code] && Q[p.code].price), 0), val = PA.reduce((a, p) => a + pv(p, Q[p.code] && Q[p.code].price), 0);
    const realized = (S.orders || []).filter(o => o.status === 'filled' && (o.side === 'sell' || o.side === 'cover')).reduce((a, o) => a + +o.pnl, 0);
    return { cash: +A0.cash, start: +A0.start_cash, total: +A0.cash + val, short, realized, imp: A0.import || null }; }
  async function start() {
    try { const s = JSON.parse(sessionStorage.getItem('vtT')); if (s && !pre.get('buy') && !pre.get('sell')) T = { ...T, ...s, when: 'open' }; } catch (e) {}
    STOCKS = await cachedStocks(() => all(() => sb.from('stocks').select('code,name,market').order('code'))).catch(() => []);
    OrdUI.pxBind({ get: pxFetch, auto: true });
    PaperHold.init({ sb, positions: () => (S && S.positions) || [], quotes: () => (S && S.quotes) || {}, sell: sellc, sig: SIG, account: acctSum, advice: code => { const P = S && S.pulse; if (!P) return undefined; const M = P.mentor; return M ? (M.rows.find(r => r.code === code) || null) : null; } }); // 持股卡片的規則標籤以導師的結論為準
    // 模擬持股裡的「今日買點」（web/paperbuy.js；和雷達同一套判斷）：帶入下單＝填代號、買進、股數、備註，不成交
    PaperBuy.init({ sb, total: () => { const a = acctSum(); return a ? a.total : 0; }, held: code => ((S && S.positions) || []).some(p => p.code === code && +p.shares > 0), fill: (code, sh, note) => fillT(code, 'buy', sh, note) });
    await load();
    setInterval(() => { const t = new Date(Date.now() + 8 * 3600e3); const hm = t.toISOString().slice(11, 16), w = t.getUTCDay(); if (!document.hidden && w > 0 && w < 6 && hm >= '09:00' && hm < '13:31') load(); }, 120000);
  }
  boot();
  // 頁面上其他「chart.html#代號」連結也在這頁打開 K 線圖（模擬持股的名稱由 paperhold.js 處理，上一檔／下一檔照持股順序）
  if (window.StockViewer) StockViewer.bindLinks(() => null);
})();
