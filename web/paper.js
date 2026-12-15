// 模擬投資：虛擬資金練習買賣（和真實持股完全分開）。成交一律由伺服器 /api/paper 決定。
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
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
  function ask(title, html, okText = '確定', danger) {
    return new Promise(res => {
      const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">${html}</div><div class="vtbtns"><button class="ghost" data-x="0">取消</button><button class="${danger ? 'danger' : ''}" data-x="1">${esc(okText)}</button></div></div>`;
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

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  const api = async (method, body, qs = '') => {
    const { data } = await sb.auth.getSession();
    const r = await fetch('/api/paper' + qs, { method, headers: { Authorization: 'Bearer ' + (data.session ? data.session.access_token : ''), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j;
  };
  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

  let TQC = '', S = null, STOCKS = [], T = { code: '', side: 'buy', unit: 'lot', qty: 1, note: '' }, TQ = null, ADMIN = null;
  const pre = new URLSearchParams(location.search); if (pre.get('buy')) T.code = pre.get('buy'); if (pre.get('sell')) { T.code = pre.get('sell'); T.side = 'sell'; } if (pre.get('short')) { T.code = pre.get('short'); T.side = 'short'; }

  let PAT = 0;
  async function load(force) {
    const keepPulse = S && S.pulse;
    try { S = await api('GET'); } catch (e) { $('#vt').innerHTML = `<p class="err block">${esc(e.message)}</p>`; return; }
    if (keepPulse && S.positions && S.positions.length) S.pulse = keepPulse; // 先用上一次的建議，背景再更新
    render(); if (T.code) quote(T.code);
    // 慢的部分之後再補：模擬持股的導師建議、管理者的學員成績
    if (S.account && S.positions && S.positions.length && (!keepPulse || Date.now() - PAT > 350e3 || force)) api('GET', null, '?pulse=1').then(r => { S.pulse = r.pulse; PAT = Date.now(); rerenderToday(); }).catch(() => {});
    if (S.admin) api('GET', null, '?all=1').then(r => { ADMIN = r; const el = $('#adminBox'); if (el) el.outerHTML = adminHtml(); else if (!S.account) render(); }).catch(() => {});
  }

  // ---- 開始／重新開始 ----
  function startHtml(again) {
    return `<section class="block"><div class="vtstart"><h2>${again ? '開新的一期' : '開始模擬投資'}</h2>
      <p class="muted">選一個起始資金。${again ? '目前這一期的成績會保留成紀錄，未成交的預約單會取消。' : '之後可以隨時開新的一期，舊的成績會保留。'}</p>
      <div class="caps">${[100000, 500000, 1000000].map(v => `<button data-cap="${v}">${v / 10000} 萬</button>`).join('')}<label>自訂 <input id="capx" type="number" min="10000" step="10000" placeholder="例如 300000"></label><button id="capgo" class="ghost">用自訂金額</button></div>
      <div class="vtimp"><b>或：帶入我目前的真實持股</b><p class="muted small">把首頁「我的持股」裡還沒賣的股票複製一份到模擬帳戶（真實持股不會被改動），再加上一筆模擬現金，練習接下來怎麼調整。損益照你原本的買進成本算（和真實帳上一樣），大盤比較從你最早買進那天起算。</p>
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
      if (!await ask('帶入真實持股開始？', `<p>會把首頁「我的持股」裡還沒賣的股票<b>複製一份</b>到模擬帳戶（真實持股不會被改動），另外放模擬現金 <b>${fmt(v, 0)}</b> 元。</p><p>損益照原本買進成本算。</p>${again ? '<p>目前這一期會結束並保留成紀錄。</p>' : ''}`, '帶入並開始')) return;
      $('#capmsg').textContent = '帶入中…'; try { const r = await api('POST', { action: 'open', start_cash: v, import_real: true }); if (!r.imported) { $('#capmsg').textContent = '首頁「我的持股」目前沒有持股，已用現金開始。'; } load(); } catch (e) { $('#capmsg').textContent = e.message; } };
    $('#capgo').onclick = () => go(+$('#capx').value); const c = $('#capcancel'); if (c) c.onclick = render;
  }

  // ---- 主畫面 ----
  function render() {
    const now = S.now || {}; const A0 = S.account;
    $('#status').innerHTML = `<span><b>${esc((now.date || '').slice(5).replace('-', '/'))} ${esc(now.hm || '')}</b> <span class="tag ph-open">${S.marketOpen ? '盤中：用即時價成交' : '收盤後：用最新成交價成交'}</span></span><button id="rf" class="ghost small">更新</button>`;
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
    const pending = (S.orders || []).filter(o => o.status === 'pending');
    const cards = (S.pulse && S.pulse.cards) || [];
    $('#vt').innerHTML = `
      <section class="block"><div class="vtsum">
        <div><span class="muted small">總資產</span><b>${fmt(total, 0)}</b><span class="muted small">起始 ${fmt(+A0.start_cash, 0)}</span></div>
        <div><span class="muted small">報酬</span><b class="${cls(ret)}">${pct(ret, 2)}</b><span class="muted small">同期加權 ${pct(ixRet, 2)}</span></div>
        <div><span class="muted small">現金</span><b>${fmt(+A0.cash, 0)}</b><span class="muted small">股票 ${fmt(val, 0)}</span></div>
        <div><span class="muted small">今天</span><b class="${cls(today)}">${Number.isFinite(today) ? fmt(today, 0) : '—'}</b><span class="muted small">已實現 ${fmt(sells.reduce((a, o) => a + +o.pnl, 0), 0)}</span></div>
      </div>${eq.length >= 2 ? `<div id="eqc" class="eqc"></div><p class="muted small">紫線：模擬總資產；灰虛線：同樣的錢放加權指數（不含息）。</p>` : ''}</section>

      ${todayHtml(total)}

      <section class="block" id="ticket"><h2>下單</h2>
        <div class="tk">
          <div class="seg"><button data-side="buy" class="${T.side === 'buy' ? 'on buy' : ''}">買進</button><button data-side="sell" class="${T.side === 'sell' ? 'on sell' : ''}">賣出</button><button data-side="short" class="${T.side === 'short' ? 'on sell' : ''}" title="融券賣出：先賣後買，跌了才賺">放空</button><button data-side="cover" class="${T.side === 'cover' ? 'on buy' : ''}" title="融券買回：把放空的股票買回來">回補</button></div>
          <div class="search tks"><input id="tcode" value="${esc(T.code)}" placeholder="代號或名稱" autocomplete="off"><ul id="wsugg" class="hidden"></ul></div>
          <label class="tq">數量 <input id="tqty" type="number" min="1" step="1" value="${T.qty}"><select id="tunit" class="sel"><option value="lot" ${T.unit === 'lot' ? 'selected' : ''}>張</option><option value="share" ${T.unit === 'share' ? 'selected' : ''}>股（零股）</option></select></label>
          <input id="tnote" class="tnote" value="${esc(T.note)}" placeholder="為什麼買／賣？（選填，之後回頭看很有用）" maxlength="200">
          <button id="tgo">${SIDE[T.side][0]}</button>
        </div>
        <div id="tinfo" class="muted small"></div><p id="tmsg" class="small"></p>
      </section>

      <section class="block"><h2>模擬持股 <span class="count">${P.length ? P.length + ' 檔' : ''}</span></h2>
        ${P.length ? `<div class="scroll"><table class="tbl vtt mct"><tr><th>股票</th><th>股數</th><th>平均成本</th><th>現價</th><th>損益</th><th>買進時</th><th></th></tr>${P.map(p => { const q = Q[p.code] || {}; const avg = +p.cost / +p.shares; const pl = q.price ? (q.price * +p.shares) / +p.cost - 1 : NaN; const s = SIG[p.signal || 'none'] || SIG.none;
          return `<tr><td><a href="chart.html#${esc(p.code)}">${esc(p.name)} ${esc(p.code)}</a></td><td>${fmt(+p.shares, 0)}</td><td>${fmt(avg)}</td><td>${fmt(q.price)}</td><td class="${cls(pl)}">${pct(pl)}（${q.price ? fmt(q.price * +p.shares - +p.cost, 0) : '—'}）</td><td><span class="tag" style="background:${s[1]};color:#fff">${s[0]}</span></td><td><button class="ghost small" data-sellc="${esc(p.code)}" data-sh="${+p.shares}">賣出</button></td></tr>`; }).join('')}</table></div>
          <div id="pulseBox">${pulseCards()}</div>` : '<p class="muted">還沒有模擬持股。可以從「今日買點」或「自選股」按「模擬買進」，或在上面下單。</p>'}
      </section>

      ${SP.length ? `<section class="block vtshort"><h2>放空部位 <span class="count">${SP.length} 檔</span></h2><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>放空股數</th><th>賣出均價</th><th>現價</th><th>損益</th><th>擔保維持率</th><th></th></tr>${SP.map(p => { const q = Q[p.code] || {}; const sh = -p.shares; const avg = +p.cost / sh; const pl = q.price ? +p.cost - q.price * sh - fee(q.price * sh) : NaN; const k = q.price ? +p.cost * (1 + MARGIN) / (q.price * sh) : NaN;
        return `<tr><td><a href="chart.html#${esc(p.code)}">${esc(p.name)} ${esc(p.code)}</a></td><td>${fmt(sh, 0)}</td><td>${fmt(avg)}</td><td>${fmt(q.price)}</td><td class="${cls(pl)}">${Number.isFinite(pl) ? fmt(pl, 0) : '—'}（${pct(pl / +p.cost)}）</td><td class="${k < 1.45 ? 'err' : ''}">${Number.isFinite(k) ? Math.round(k * 100) + '%' : '—'}</td><td><button class="ghost small" data-coverc="${esc(p.code)}" data-sh="${sh}">回補</button></td></tr>`; }).join('')}</table></div>
        <p class="muted small">放空是股價跌了才賺、漲了就賠，理論上虧損沒有上限。擔保維持率（保證金＋賣出所得 ÷ 現在市值）低於 130% 會被強制回補，大約是股價比你放空時漲了 46%。回測中沒有找到放空有效的訊號，網站不提供放空建議。</p></section>` : ''}
      ${pending.length ? `<section class="block"><h2>舊的預約單</h2><div class="scroll"><table class="tbl mct"><tr><th>下單時間</th><th>股票</th><th>買賣</th><th>股數</th><th></th></tr>${pending.map(o => `<tr><td>${esc(new Date(o.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, -3))}</td><td>${esc(o.name)} ${esc(o.code)}</td><td>${o.side === 'buy' ? '買' : '賣'}</td><td>${fmt(+o.shares, 0)}</td><td><button class="ghost small" data-cancel="${o.id}">取消</button></td></tr>`).join('')}</table></div></section>` : ''}

      <section class="block"><h2>成績分析：照系統買點 vs 自己判斷</h2>
        ${sells.length ? `<div class="scroll"><table class="tbl mct"><tr><th>買進時是</th><th>已賣出</th><th>賺錢比例</th><th>損益合計</th></tr>${Object.entries(SIG).filter(([k]) => bySig[k]).map(([k, s]) => `<tr><td><span class="tag" style="background:${s[1]};color:#fff">${s[0]}</span></td><td>${bySig[k].n} 筆</td><td>${Math.round(bySig[k].w / bySig[k].n * 100)}%</td><td class="${cls(bySig[k].pnl)}">${fmt(bySig[k].pnl, 0)}</td></tr>`).join('')}</table></div>
          <p class="muted small">買進時系統有沒有出現買點，是下單當下自動記錄的。累積越多筆越準，可以看出自己的判斷和系統比起來如何。</p>` : '<p class="muted">賣出幾筆之後，這裡會比較「照系統買點買的」和「自己判斷買的」各自賺賠。</p>'}
      </section>

      <section class="block"><h2>交易紀錄</h2>${done.length || (S.orders || []).some(o => o.status === 'cancelled') ? `<div class="scroll"><table class="tbl mct"><tr><th>時間</th><th>股票</th><th>買賣</th><th>股數</th><th>成交價</th><th>費用</th><th>損益</th><th>當時</th><th>備註／說明</th></tr>${(S.orders || []).filter(o => o.status !== 'pending').map(o => { const s = o.side === 'buy' ? (SIG[o.signal || 'none'] || SIG.none) : null;
        return `<tr class="${o.status === 'cancelled' ? 'dim' : ''}"><td>${esc(new Date(o.filled_at || o.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }).slice(0, -3))}</td><td>${esc(o.name)} ${esc(o.code)}</td><td>${o.status === 'cancelled' ? '取消' : o.side === 'buy' ? '<b class="upc">買</b>' : o.side === 'short' ? '<b class="dnc">放空</b>' : o.side === 'cover' ? '<b class="upc">回補</b>' : '<b class="dnc">賣</b>'}</td><td>${fmt(+o.shares, 0)}</td><td>${o.price ? fmt(+o.price) : '—'}</td><td>${o.fee != null ? fmt(+o.fee + +(o.tax || 0), 0) : '—'}</td><td class="${cls(+o.pnl)}">${o.pnl != null ? fmt(+o.pnl, 0) : ''}</td><td>${s ? `<span class="tag" style="background:${s[1]};color:#fff">${s[0]}</span>` : ''}</td><td class="muted">${esc([o.note, o.reason].filter(Boolean).join('｜'))}</td></tr>`; }).join('')}</table></div>` : '<p class="muted">還沒有交易。</p>'}</section>

      <section class="block"><h2>各期紀錄</h2><div class="scroll"><table class="tbl mct"><tr><th>期別</th><th>開始</th><th>結束</th><th>起始資金</th><th>結束資金</th><th>報酬</th>${S.admin ? '<th></th>' : ''}</tr>${(S.seasons || []).map(x => { const end = x.active ? total : x.end_total; const r = Number.isFinite(end) ? end / +x.start_cash - 1 : NaN;
        return `<tr><td>第 ${x.season} 期</td><td>${esc(String(x.started_at).slice(0, 10))}</td><td>${x.ended_at ? esc(String(x.ended_at).slice(0, 10)) : '進行中'}</td><td>${fmt(+x.start_cash, 0)}</td><td>${Number.isFinite(end) ? fmt(end, 0) + (x.active ? '<span class="muted small">（目前）</span>' : '') : '—'}</td><td class="${cls(r)}">${pct(r, 2)}</td>${S.admin ? `<td><button class="ghost small dangerlink" data-delseason="${x.id}" data-label="自己的第 ${x.season} 期">刪除</button></td>` : ''}</tr>`; }).join('')}</table></div>
        <button id="newseason" class="ghost small">開新的一期</button></section>
      ${adminHtml()}`;
    bind(); drawEq(); if (T.code) showInfo();
  }

  // 今天建議的操作：導師對模擬持股的建議＋今天的波段買點（照系統練習）
  function todayHtml(total) {
    const A = S.pulse && S.pulse.advice; const TD = S.today; const Q = S.quotes || {}; const P = S.positions || [];
    const per = Math.max(10000, Math.min(total * 0.1, 100000)); // 每筆約總資產 10%，最多 10 萬（和回測一樣）
    const lots = px => Math.max(1, Math.floor(per / (px * 1000)));
    // 模擬操作只講「今天要做什麼」，一句話＋一鍵帶入
    const todayAct = x => { const q = Q[x.code] || {}; const px = q.price; const p = P.find(y => y.code === x.code);
      // 一句話用 shared/doctor.js 算好的 x.short（和「今日」頁同一句）；「偏集中」只是提醒、盤中還沒收盤確認的賣點：都沒有「帶入賣出」
      if (x.kind === 'conc' || x.kind === 'trim') return { t: x.short || '這檔占你持股比例偏高（提醒，不用賣）' };
      if (x.pending) return { t: x.short || '盤中暫時碰到賣點，收盤還成立才算數' };
      if (x.short) return { t: x.short, sell: x.kind === 'sellsig' ? [x.code, x.sh] : x.kind === 'brksell' && p ? [x.code, +p.shares] : null };
      if (x.kind === 'sellsig') return { t: `出現賣點，今天賣一半（${fmt(x.sh, 0)} 股）`, sell: [x.code, x.sh] };
      if (x.kind === 'switch') return { t: `今天賣出${p ? ` ${fmt(+p.shares, 0)} 股` : ''}，錢換到強勢股`, sell: p ? [x.code, +p.shares] : null };
      if (x.kind === 'switch-wait') return { t: '今天續抱，不換股' };
      if (x.kind === 'brksell') return { t: x.sub === 'weak2' ? '賺過 30% 後 K 棒連 2 天多頭整理，賣出' : x.sub === 'weakma' ? '賺過 50% 後連 2 天收在 20 日線下，賣出' : '月線跌破季線，賣出', sell: p ? [x.code, +p.shares] : null };
      if (x.kind === 'mkstop') return { t: '大盤跌破 120 日線 3%，全部出場' };
      if (x.kind === 'dipbuy') return { t: '大盤急跌：空手的錢平均買成交值前 10 大' };
      if (x.kind === 'dipsell') return { t: '大盤站回季線：急跌買的股票全部賣', sell: null };
      return { t: '今天不用動' }; };
    // 沒有需要動作的模擬持股也列出來（綠燈）
    const PC = ((S.pulse && S.pulse.cards) || []).filter(c => !c.error && c.hold); const listed = new Set(((A && A.items) || []).map(x => x.code).filter(Boolean)); const totV = PC.reduce((a, c) => a + c.hold.value, 0);
    const extra = PC.filter(c => !listed.has(c.code)).map(c => { const lo = (c.levels || []).find(l => l.key === 'lo20'); const w = totV ? c.hold.value / totV : 0;
      return { kind: 'hold', level: 'green', code: c.code, name: c.name, title: `${c.name}：今天不用動`, why: `占持股 ${Math.round(w * 100)}%，沒有出現照規則的賣點。${lo ? `防守價 ${fmt(lo.price)}（近 20 個交易日低點），收盤跌破再處理。` : ''}` }; });
    const AI = A && A.items ? A.items.filter(x => !(x.kind === 'ok' && extra.length)).concat(extra) : extra;
    const adv = AI.length ? AI.map(x => { const d = x.kind === 'hold' ? { t: '今天不用動，續抱' } : todayAct(x);
      return `<div class="adv a-${x.level}"><div class="at">${x.level === 'red' ? '🔴' : x.level === 'yellow' ? '🟡' : '🟢'} ${esc(x.name || '')}${x.name ? '：' : ''}<b>${esc(d.t)}</b>${d.sell ? ` <button class="small" data-qsell="${esc(d.sell[0])}" data-sh="${d.sell[1]}">帶入賣出</button>` : ''}</div>${(() => { const c = x.code && PC.find(c => c.code === x.code); return c && c.hold.refTxt ? `<div class="small muted">${esc(c.hold.refTxt)}</div>` : ''; })()}${x.caveat ? `<div class="small muted">※ ${esc(x.caveat)}</div>` : ''}<details><summary>為什麼？</summary><p>${esc(x.title)}。${x.action ? esc(x.action) : ''}${esc(x.why)}</p>${x.history ? `<p class="small muted">${esc(x.history)}</p>` : ''}</details></div>`; }).join('') + '<p class="muted small">以上是照規則算出來的提示，不是針對你個人的投資建議。</p>' : (P.length ? '<p class="muted small">模擬持股今天不用動。</p>' : '');
    // 波段持有到期提醒（波段買點抱 40 個交易日，約 8 週）
    // 抱了幾個交易日：用加權指數有交易的日子來數（含國定假日、颱風假），不是日曆天
    const due = P.filter(p => p.signal === 'swing' && p.first_buy).map(p => ({ p, days: tdays(p.first_buy) })).filter(x => x.days != null);
    const dueH = due.length ? `<p class="small">${due.map(({ p, days }) => `${esc(p.name)}：波段已抱 ${days} 個交易日${days >= 40 ? '，<b class="dnc">已到 40 個交易日，照規則可以賣出</b>' : `，還有約 ${40 - days} 個交易日`}`).join('<br>')}</p>` : '';
    const sw = TD && TD.swing.length ? `<div class="scroll"><table class="tbl mct"><tr><th>波段買點</th><th>${esc(TD.d.slice(5).replace('-', '/'))} 收盤</th><th>現價</th><th>建議買</th><th></th></tr>${TD.swing.map(x => { const q = Q[x.code] || {}; const px = q.price || x.close; const has = P.some(p => p.code === x.code);
      return `<tr><td><a href="chart.html#${esc(x.code)}">${esc(x.name)} ${esc(x.code)}</a> <span class="tag" style="background:#ff1f1f;color:#fff">${x.rules.includes('P') ? '恐慌日' : ''}${x.rules.includes('A') ? '強勢急殺' : ''}</span></td><td>${fmt(x.close)}</td><td>${q.price ? fmt(q.price) : '—'}</td><td>${has ? '已持有' : `${lots(px)} 張（約 ${fmt(lots(px) * px * 1000, 0)}）`}</td><td>${has ? '' : `<button class="small" data-qbuy="${esc(x.code)}" data-lots="${lots(px)}">帶入下單</button>`}</td></tr>`; }).join('')}</table></div>
      <p class="muted small">系統規則：下午 1 點左右進場，抱 40 個交易日。每筆約總資產 10%（最多 10 萬），最多同時 10 檔。回測勝率約 85%，但也出現過單筆 −37%。</p>` : `<p class="muted small">${TD ? `${esc(TD.d)} 收盤沒有波段買點。` : '計畫還沒產生。'}沒有買點時，照回測把閒置資金放在大盤（例如 0050）表現最好。</p>`;
    return `<section class="block vttoday" id="vttoday"><h2>今天建議的操作 <span class="muted small">${TD ? `大盤${TD.bull ? '在季線上（多頭）' : TD.bull === false ? '在季線下（空頭）' : ''}` : ''}</span></h2>
      ${P.length ? `<h3>模擬持股怎麼調整</h3><p class="muted small">燈號是這檔持股今天要你注意的程度（不是漲跌）：🔴 紅燈＝照規則已經出現賣點（以收盤為準），句子裡會寫是哪一天出現的、什麼時候賣；🟡 黃燈＝提醒，還不用賣（盤中暫時碰到賣點但還沒收盤、或某一檔占持股比例偏高）；🟢 綠燈＝今天不用動。</p>${S.pulse ? adv : '<p class="muted small">導師建議計算中…</p>'}${dueH}${perHold()}` : ''}
      <p class="muted small">波段／短線買點已拿掉：重新回測後，選股本身的好處很小（勝率高主要是大跌後的時機）。</p>
      <div id="buyList" class="hidden"></div></section>`;
  }

  // ---- 今日買點（全部，盤中即時；和「今日買點」頁同一套） ----
  const BT = { swing: ['波段買點', '#ff1f1f', 1], short: ['短線買點', '#fb923c', 1] }; // 其他四種回測和隨便買差不多，已拿掉
  let BF = (() => { try { const v = (JSON.parse(localStorage.getItem('vtBF')) || []).filter(k => BT[k]); return v.length ? v : Object.keys(BT); } catch (e) { return Object.keys(BT); } })();
  let PLANS = null, BQ = {}, BQAT = 0, BMORE = 30, BMODE = (() => { try { return localStorage.getItem('vtBMode') || 'any'; } catch (e) { return 'any'; } })();
  let BHTML = '', BINFO = '', BRUN = null;
  const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + '逾時')), ms))]);
  function loadBuys() {
    const show = () => { const b = $('#buyList'); if (b && BHTML) { b.innerHTML = BHTML; b.querySelectorAll('[data-qbuy]').forEach(qbuy); const m = $('#blmore'); if (m) m.onclick = () => { BMORE += 30; BRUN = null; loadBuys(); }; const r = $('#blretry'); if (r) r.onclick = () => { BQAT = 0; PLANS = null; loadBuys(); }; } const i = $('#blInfo'); if (i) i.textContent = BINFO; };
    show(); // 先顯示上一次的結果，避免一直「讀取中」
    if (BRUN) return BRUN.then(show);
    BRUN = loadBuys0().finally(() => { BRUN = null; }).then(show);
    return BRUN;
  }
  async function loadBuys0() {
    try {
      const t = S.now;
      if (!PLANS) { const { data, error } = await withTimeout(sb.from('daily_plan_public').select('d,signals:data->signals,market:data->market,r20cut:data->r20cut,panicN:data->panicN').order('d', { ascending: false }).limit(2), 20000, '讀取買點'); if (error) throw error; PLANS = data || []; }
      const P = PLANS.find(p => p.d < t.date), todayPlan = PLANS.find(p => p.d === t.date);
      const trading = t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && !todayPlan;
      const LV = trading ? await withTimeout(authFetch(sb, '/api/live').then(r => r.json()), 25000, '盤中買點').catch(() => null) : null; // 盤中買點由伺服器算
      if (Date.now() - BQAT > 100e3) { const codes = ['t00', ...new Set([...(LV && LV.list ? LV.list.map(x => x.code) : []), ...((todayPlan || PLANS[0] || {}).signals || []).map(s => s.code)])];
        const r = await withTimeout(authFetch(sb, '/api/quotes?codes=' + codes.slice(0, 1200).join(',')), 25000, '即時報價'); if (!r.ok) throw new Error('即時報價 ' + r.status); BQ = (await r.json()).quotes || {}; BQAT = Date.now(); }
      let list = [], when = '';
      if (trading && LV && LV.live && LV.date === t.date) {
        list = LV.list.map(x => ({ ...x, price: (BQ[x.code] && BQ[x.code].price) || x.price })); when = t.hm < '13:31' ? `盤中即時 ${t.hm}` : '今天收盤';
      } else { const P1 = todayPlan || PLANS[0]; if (P1) { list = (P1.signals || []).map(s => ({ code: s.code, name: s.name, price: s.close, prev: s.close / (1 + s.chg), val20: s.val20, types: s.types.slice() })); when = `${P1.d} 收盤`; } }
      const total = +S.account.cash + (S.positions || []).reduce((a, p) => a + pv(p, ((S.quotes || {})[p.code] || {}).price), 0);
      const per = Math.max(10000, Math.min(total * 0.1, 100000));
      const rank = x => (x.types.includes('swing') ? 2 : 0) + (x.types.includes('short') ? 1 : 0);
      const F = list.filter(x => BMODE === 'all' ? BF.length && BF.every(k => x.types.includes(k)) : x.types.some(k => BF.includes(k))).sort((a, b) => rank(b) - rank(a) || b.val20 - a.val20);
      BINFO = `${when}｜${F.length} 檔`;
      BHTML = F.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>買點</th><th>現價</th><th>漲跌</th><th>建議買</th><th></th></tr>${F.slice(0, BMORE).map(x => { const q = BQ[x.code] || {}; const px = q.price || x.price; const chg = (q.prev || x.prev) ? px / (q.prev || x.prev) - 1 : NaN; const lots = Math.max(1, Math.floor(per / (px * 1000))); const has = (S.positions || []).some(p => p.code === x.code);
        return `<tr><td><a href="chart.html#${esc(x.code)}">${esc(x.name)} ${esc(x.code)}</a></td><td>${x.types.filter(k => BT[k]).map(k => `<span class="tag" style="background:${BT[k][1]};color:#fff">${BT[k][0]}</span>`).join(' ')}</td><td>${fmt(px)}</td><td class="${cls(chg)}">${pct(chg, 2)}</td><td>${has ? '已持有' : `${lots} 張`}</td><td><button class="small ghost" data-qbuy="${esc(x.code)}" data-lots="${lots}" data-note="照系統${esc(x.types.filter(k => BT[k]).map(k => BT[k][0]).join('＋'))}">帶入下單</button></td></tr>`; }).join('')}</table></div>
        ${F.length > BMORE ? `<button id="blmore" class="ghost small">再顯示 30 檔（共 ${F.length}）</button>` : ''}
        <p class="muted small">灰色買點回測和隨便買差不多，列出來給你練習判斷；紅、橘兩種是回測有效的。完整說明和 K 線在「今日買點」頁。</p>` : '<p class="muted small">目前選的買點類型今天沒有股票。</p>';
    } catch (e) { BHTML = `<p class="err small">買點讀取失敗：${esc(e.message || e)} <button id="blretry" class="ghost small">重試</button></p>`; BINFO = ''; }
  }
  const qsell = b => b.onclick = () => { T.side = 'sell'; T.code = b.dataset.qsell; const sh = +b.dataset.sh; if (sh % 1000 === 0) { T.unit = 'lot'; T.qty = sh / 1000; } else { T.unit = 'share'; T.qty = sh; } T.note = '照導師建議'; render(); quote(T.code); $('#ticket').scrollIntoView({ behavior: 'smooth' }); };
  const qbuy = b => b.onclick = () => { T.side = 'buy'; T.code = b.dataset.qbuy; T.unit = 'lot'; T.qty = +b.dataset.lots; T.note = b.dataset.note || '照系統波段買點'; render(); quote(T.code); $('#ticket').scrollIntoView({ behavior: 'smooth' }); };

  // 每一檔模擬持股今天怎麼做
  function perHold() {
    const P = S.positions || []; if (!P.length) return ''; const Q = S.quotes || {}; const A = (S.pulse && S.pulse.advice && S.pulse.advice.items) || []; const cards = (S.pulse && S.pulse.cards) || [];
    const tot = +S.account.cash + P.reduce((a, p) => a + pv(p, (Q[p.code] || {}).price), 0);
    const rows = P.map(p => { const q = Q[p.code] || {}; const px = q.price || +p.cost / +p.shares; const g = px * +p.shares / +p.cost - 1; const w = px * +p.shares / tot; const a = A.find(x => x.code === p.code); const c = cards.find(x => x.code === p.code);
      let act; if (a) { const t = a.short || { sellsig: `出現賣點，賣一半（${fmt(a.sh, 0)} 股）`, switch: '偏弱，可以賣出換強勢股', 'switch-wait': '偏弱，但先續抱不殺低' }[a.kind] || a.title; act = t; }
      else { const lv = c && c.levels ? c.levels.find(l => l.key === 'lo20') : null; act = '續抱' + (lv ? `：跌破 ${fmt(lv.price)} 再處理` : ''); if (c && (c.sells || []).length && window.SellSig && !SellSig.good(c.sells).length) act += `（有${c.sells.map(t => SellSig.TYPES[t].name).join('、')}，回測沒用）`; }
      return `<tr><td><a href="chart.html#${esc(p.code)}">${esc(p.name)}</a></td><td class="${cls(g)}">${pct(g)}</td><td>${Math.round(w * 100)}%</td><td>${c ? esc(c.ind.stateName) : '—'}</td><td><b>${esc(act)}</b></td><td>${a && a.sh && !a.pending && /sell/.test(a.kind) ? `<button class="small" data-qsell="${esc(p.code)}" data-sh="${a.sh}">帶入賣出</button>` : ''}</td></tr>`; });
    return `<h3>每一檔今天怎麼做</h3><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>損益</th><th>占總資產</th><th>狀態</th><th>今天</th><th></th></tr>${rows.join('')}</table></div>${S.pulse ? '' : '<p class="muted small">建議計算中…</p>'}`;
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
  function bindToday() {
    bindToday();
  }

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
    document.querySelectorAll('[data-sellc]').forEach(b => b.onclick = () => { T.side = 'sell'; T.code = b.dataset.sellc; const sh = +b.dataset.sh; if (sh % 1000 === 0) { T.unit = 'lot'; T.qty = sh / 1000; } else { T.unit = 'share'; T.qty = sh; } render(); quote(T.code); $('#ticket').scrollIntoView({ behavior: 'smooth' }); });
    document.querySelectorAll('[data-qbuy]').forEach(qbuy); document.querySelectorAll('[data-qsell]').forEach(qsell);
    document.querySelectorAll('[data-bt]').forEach(c => c.onchange = () => { BF = [...document.querySelectorAll('[data-bt]:checked')].map(x => x.dataset.bt); try { localStorage.setItem('vtBF', JSON.stringify(BF)); } catch (e) {} c.closest('label').classList.toggle('on', c.checked); BMORE = 30; BHTML = ''; loadBuys(); });
    loadBuys();
    document.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => { if (!await ask('取消這筆預約單？', '<p>取消後不會成交。</p>', '取消預約單', true)) return; try { await api('POST', { action: 'cancel', id: +b.dataset.cancel }); load(); } catch (e) { alert(e.message); } });
    const ns = $('#newseason'); if (ns) ns.onclick = () => { $('#vt').insertAdjacentHTML('afterbegin', startHtml(true)); bindStart(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  }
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
    el.innerHTML = `${lim}<b>${esc(TQ.name)} ${esc(T.code)}</b> 現價 <b class="${cls(chg)}">${fmt(TQ.price)}</b>（${pct(chg, 2)}）｜${fmt(sh, 0)} 股約 <b>${fmt(amt, 0)}</b> 元，手續費約 ${fmt(fee(amt), 0)}${T.side === 'sell' ? `、證交稅約 ${fmt(Math.round(amt * 0.003), 0)}` : ''} 元｜${S.marketOpen ? '現在下單用即時價馬上成交' : '現在下單用最新成交價（最後一筆）馬上成交'}${T.side === 'sell' ? `｜持有 ${pos ? fmt(+pos.shares, 0) : 0} 股` : `｜現金 ${fmt(+S.account.cash, 0)}`}`;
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
        ${T.note ? `<tr><td>備註</td><td>${esc(T.note)}</td></tr>` : ''}</table>${T.side === 'short' ? '<p class="err small">放空是股價跌了才賺；漲了就賠，而且理論上虧損沒有上限。股價漲約 46% 會被強制回補。回測中沒有找到有效的放空訊號。</p>' : ''}<p class="muted small">這是模擬投資，不會動到真的錢。</p>`, T.side === 'short' ? '確認放空' : '確認回補', T.side === 'short');
      if (!ok2) { msg.textContent = '已取消，沒有下單。'; return; }
      $('#tgo').disabled = true; msg.textContent = '送出中…';
      try { const r = await api('POST', { action: 'order', code: T.code, side: T.side, shares: sh, note: T.note }); T.note = ''; await load(true); $('#tmsg').innerHTML = `✅ 已成交：${SIDE[T.side][1]} ${esc(r.order.name)} ${fmt(sh, 0)} 股 @ ${fmt(+r.order.price)}`; }
      catch (e) { msg.innerHTML = `<span class="err">${esc(e.message)}</span>`; } finally { const b = $('#tgo'); if (b) b.disabled = false; }
      return;
    }
    const ok = await ask(`確認${buy ? '模擬買進' : '模擬賣出'}？`, `<table class="tbl vtconf">
      <tr><td>股票</td><td><b>${esc(TQ ? TQ.name : '')} ${esc(T.code)}</b></td></tr>
      <tr><td>${buy ? '買進' : '賣出'}</td><td><b class="${buy ? 'upc' : 'dnc'}">${fmt(sh, 0)} 股</b>${sh % 1000 === 0 ? `（${sh / 1000} 張）` : '（零股）'}</td></tr>
      <tr><td>參考價</td><td>${px ? fmt(px) : '—'}（${S.marketOpen ? '盤中即時價' : '最新成交價'}，實際以送出當下為準）</td></tr>
      <tr><td>${buy ? '約需付' : '約可拿回'}</td><td><b>${Number.isFinite(cost) ? fmt(cost, 0) : '—'}</b> 元（含手續費${buy ? '' : '、證交稅'}）</td></tr>
      <tr><td>${buy ? '買後現金' : '賣後持有'}</td><td>${buy ? (Number.isFinite(cost) ? fmt(+S.account.cash - cost, 0) + ' 元' : '—') : fmt(Math.max(0, (pos ? +pos.shares : 0) - sh), 0) + ' 股'}</td></tr>
      ${T.note ? `<tr><td>備註</td><td>${esc(T.note)}</td></tr>` : ''}</table><p class="muted small">這是模擬投資，用虛擬資金，不會動到真的錢和真實持股。</p>`, buy ? '確認買進' : '確認賣出');
    if (!ok) { msg.textContent = '已取消，沒有下單。'; return; }
    $('#tgo').disabled = true; msg.textContent = '送出中…';
    try { const r = await api('POST', { action: 'order', code: T.code, side: T.side, shares: sh, note: T.note }); msg.innerHTML = r.filled || true ? `✅ 已成交：${r.order.side === 'buy' ? '買進' : '賣出'} ${esc(r.order.name)} ${fmt(sh, 0)} 股 @ ${fmt(+r.order.price)}` : `🕘 已送出預約單，下個交易日開盤價成交`; T.note = ''; await load(true); $('#tmsg').innerHTML = msg.innerHTML; }
    catch (e) { msg.innerHTML = `<span class="err">${esc(e.message)}</span>`; }
    finally { const b = $('#tgo'); if (b) b.disabled = false; }
  }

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

  async function start() {
    try { const s = JSON.parse(sessionStorage.getItem('vtT')); if (s && !pre.get('buy') && !pre.get('sell')) T = { ...T, ...s }; } catch (e) {}
    STOCKS = await cachedStocks(() => all(() => sb.from('stocks').select('code,name,market').order('code'))).catch(() => []);
    await load();
    setInterval(() => { const t = new Date(Date.now() + 8 * 3600e3); const hm = t.toISOString().slice(11, 16), w = t.getUTCDay(); if (!document.hidden && w > 0 && w < 6 && hm >= '09:00' && hm < '13:31') load(); }, 120000);
  }
  boot();
})();
