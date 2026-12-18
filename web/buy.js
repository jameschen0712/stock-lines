// 今日買點：波段（13:00 尾盤買、抱 40 個交易日）＋短線（隔天開盤買），點開直接看 K 線
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  if (window.innerWidth < 700) document.querySelectorAll('details.explain').forEach(d => d.removeAttribute('open')); // 手機：說明表先收起來
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const RN = { A: '強勢股急殺', B: '超跌跳空', P: '恐慌反轉日' };
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), dow: new Date(Date.now() + 8 * 3600e3).getUTCDay() }; };
  const addTD = (d, n) => { let t = Date.parse(d + 'T00:00:00Z'); while (n > 0) { t += 864e5; const w = new Date(t).getUTCDay(); if (w > 0 && w < 6) n--; } return new Date(t).toISOString().slice(5, 10).replace('-', '/'); };

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); if (window.WatchAdd) WatchAdd.init(sb); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  let PLANS = [], PLAN = null, Q = {}, QAT = '', LIVE = null;
  const quotes = async codes => { const r = await authFetch(sb, '/api/quotes?codes=' + codes.join(',')); if (!r.ok) throw new Error('即時行情 ' + r.status); return r.json(); };

  function card(x) {
    const chg = x.prev ? x.price / x.prev - 1 : NaN; const sw = x.types.has('swing'), sh = x.types.has('short');
    const tags = [...x.types].map(k => `<span class="tag" style="background:${TYPES[k].color};color:#fff" title="${esc(TYPES[k].stat)}">${TYPES[k].name}</span>`).join('');
    // 一句話講今天怎麼做；原因收在「為什麼選它」
    const extra = sw ? `<p class="act"><b>今天：</b>下午 1 點左右買進，抱 40 個交易日再賣</p>` : sh ? `<p class="act"><b>今天：</b>明天開盤買，漲 ${x.shortRule === 'B' ? 3 : 5}% 就賣</p>` : `<p class="muted small"><b>今天：</b>觀察就好（這類買點回測和隨便買差不多）</p>`;
    return `<article class="buyc ${sw ? 'swing' : sh ? 'short' : 'plain'}" data-code="${esc(x.code)}">
      <div class="row1 tap">${window.WatchAdd ? WatchAdd.rowStar(x.code, x.name) : ''}<span class="nm">${esc(x.name)} <span class="cd">${esc(x.code)}</span></span>${tags}<span class="tag" style="background:#1e2b3b;color:#cbd5e1">${esc(x.when)}</span>
        <span class="px ${cls(chg)}">${fmt(x.price)}</span><span class="${cls(chg)}">${pct(chg, 2)}</span><span class="chev">▾</span></div>
      ${extra}
      ${x.whys.length ? `<details class="whyd"><summary>為什麼選它</summary><p class="why">${x.whys.map(esc).join('')}</p></details>` : ''}
      <div class="mini hidden"><div class="mtitle muted small">讀取中…</div><canvas></canvas>
        <div class="btns"><a class="btnlink" href="chart.html#${esc(x.code)}">完整走勢</a><a class="btnlink ghostlink" href="pulse.html#${esc(x.code)}">把脈</a><a class="btnlink vtlink" href="paper.html?buy=${esc(x.code)}">模擬買進</a></div></div>
    </article>`;
  }

  // 買點類型：只留回測有效的兩種（三線翻多、短線翻多、帶量突破、多頭拉回轉強回測和隨便買差不多，已拿掉）
  const TYPES = {
    swing: { name: '波段買點', color: '#ff1f1f', good: true, stat: '13:00 尾盤買、抱 40 個交易日：回測 581 次、85% 賺錢、平均 +23%' },
    short: { name: '短線買點', color: '#fb923c', good: true, stat: '隔天開盤買、漲 3～5% 賣：回測勝率 95～97%，每筆平均 +2～4%' },
  };
  const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  let F = LS.get('buyFilter', { types: Object.keys(TYPES), a60: false, trend: false, val: false, price: '', sort: 'rank', q: '' });

  F.types = (F.types || []).filter(k => TYPES[k]); if (!F.types.length) F.types = Object.keys(TYPES);
  function items() {
    const t = now(); const open = t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && t.hm < '13:31';
    const todayPlan = PLANS.find(p => p.d === t.date) || null; const P0 = PLANS[0]; PLAN = PLANS.find(p => p.d < t.date) || null;
    const m = {};
    const put = (code, name, extra) => { const x = m[code] || (m[code] = { code, name, types: new Set(), whys: [], when: extra.when }); Object.assign(x, { ...extra, types: x.types, whys: x.whys }); return x; };
    let liveInfo = null;
    const trading = t.dow > 0 && t.dow < 6 && t.hm >= '09:00';
    if (!todayPlan && trading && LIVE && LIVE.live && LIVE.date === t.date) {
      // 盤中（或收盤後、今天的計畫還沒算好）：用昨天收盤的狀態＋現價，隨時算出今天的買點
      const L = LIVE; liveInfo = L;
      for (const h of L.list) { const x = put(h.code, h.name, { price: h.price, prev: h.prev, val20: h.val20, mom: h.mom, above60: h.above60, trendUp: h.trendUp, when: t.hm < '13:31' ? '盤中' : '今天' }); x.live = true; h.types.forEach(k => x.types.add(k)); x.whys.push(...h.whys); }
    } else {
      const P1 = todayPlan || P0;
      if (P1) for (const s of P1.signals || []) { const x = put(s.code, s.name, { price: s.close, prev: s.close / (1 + s.chg), val20: s.val20, mom: s.mom, above60: s.above60, trendUp: s.trendUp, when: P1.d }); s.types.forEach(k => x.types.add(k)); }
      if (P1) { for (const s of P1.swing || []) { const x = put(s.code, s.name, { price: m[s.code] ? m[s.code].price : s.close, val20: s.val20, mom: s.mom, when: P1.d }); x.types.add('swing'); x.whys.push(s.why); }
        for (const b of P1.buys || []) { const x = put(b.code, b.name, { price: m[b.code] ? m[b.code].price : b.close, val20: b.val20, mom: b.mom, when: P1.d }); x.types.add('short'); x.whys.push(b.why); x.shortRule = (x.shortRule || '') + b.rule; } }
    }
    // 現價
    for (const x of Object.values(m)) { const q = Q[x.code]; if (q && q.price && !x.live) { x.price = q.price; x.prev = q.prev; } }
    const list = Object.values(m); for (const x of list) for (const k of [...x.types]) if (!TYPES[k]) x.types.delete(k);
    return { list: list.filter(x => x.types.size), todayPlan, liveInfo, P0, open, t };
  }

  // ---------- 今日風險提醒（收盤後的計畫；高檔爆量長黑等，不是賣點） ----------
  let SF = LS.get('sellFilter2', ['top']);
  function renderSells() {
    const P0 = PLANS[0]; const box = $('#slist'); if (!box) return; const T = window.SellSig ? SellSig.TYPES : {};
    const L = (P0 && P0.sells) || [];
    $('#ssub').innerHTML = P0 ? `${esc(P0.d)} 收盤後算出來的（上市股票）。橘色是回測有效的風險提醒（<b>不是賣點</b>，買賣規則不會因為它賣出），灰色是常見但回測沒用的。` : '';
    const cnt = {}; for (const x of L) for (const t of x.types) cnt[t] = (cnt[t] || 0) + 1;
    $('#stypes').innerHTML = Object.entries(T).map(([k, t]) => `<label class="tchip ${SF.includes(k) ? 'on' : ''}" style="--c:${t.good ? '#f59e0b' : '#64748b'}" title="${esc(t.stat)}"><input type="checkbox" data-st="${k}" ${SF.includes(k) ? 'checked' : ''}>${t.name}<b>${cnt[k] || 0}</b>${t.good ? '<i style="color:#fbbf24">風險提醒</i>' : ''}</label>`).join('');
    const F = L.filter(x => x.types.some(t => SF.includes(t)));
    $('#scnt').textContent = F.length ? F.length + ' 檔' : '';
    box.innerHTML = F.length ? `<div class="scroll"><table class="tbl"><tr><th>股票</th><th>訊號</th><th>收盤</th><th>漲跌</th><th>現價</th><th>20日均成交值</th><th></th></tr>${F.map(x => { const q = Q[x.code] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN;
      return `<tr><td><a href="chart.html#${esc(x.code)}">${esc(x.name)} ${esc(x.code)}</a></td><td>${x.types.map(t => `<span class="tag ${T[t] && T[t].good ? 'srisk' : 'sgray'}" title="${esc(T[t] ? T[t].stat : '')}">${T[t] && T[t].good ? '▽!' : '▼'} ${esc(T[t] ? T[t].name : t)}</span>`).join(' ')}</td><td>${fmt(x.close)}</td><td class="${cls(x.chg)}">${pct(x.chg, 2)}</td><td class="${cls(chg)}">${q.price ? `${fmt(q.price)}（${pct(chg, 2)}）` : '—'}</td><td>${(x.val20 / 1e8).toFixed(1)} 億</td><td><a class="btnlink ghostlink" href="pulse.html#${esc(x.code)}">把脈</a></td></tr>`; }).join('')}</table></div>`
      : `<p class="muted">${P0 && !P0.sells ? '風險提醒從下一次收盤更新後開始有資料。' : '目前選的類型今天沒有股票。'}</p>`;
    document.querySelectorAll('[data-st]').forEach(c => c.onchange = () => { SF = [...document.querySelectorAll('[data-st]:checked')].map(x => x.dataset.st); LS.set('sellFilter2', SF); renderSells(); });
  }

  // 今天的均線交叉（收盤後算）：可篩黃金／死亡、哪一組
  let XF = LS.get('crossFilter', { kind: 'g', pair: -1 });
  const XNM = [['月', '季'], ['月', '半年'], ['月', '年'], ['季', '半年'], ['季', '年'], ['半年', '年']];
  function renderCrosses() {
    const P0 = PLANS[0]; const box = $('#xlist'); if (!box) return; const L = (P0 && P0.crosses) || [];
    $('#xsub').innerHTML = P0 ? `${esc(P0.d)} 收盤後算出來的（上市股票、每天成交值 5,000 萬以上）。` : '';
    const has = x => (XF.kind === 'g' ? x.g : x.d).some(k => XF.pair < 0 || k === XF.pair);
    const F = L.filter(has); $('#xcnt').textContent = F.length ? F.length + ' 檔' : '';
    $('#xfilter').innerHTML = `<label class="tchip ${XF.kind === 'g' ? 'on' : ''}" style="--c:#dc2626"><input type="radio" name="xk" data-xk="g" ${XF.kind === 'g' ? 'checked' : ''}>黃金交叉<b>${L.filter(x => x.g.length).length}</b></label><label class="tchip ${XF.kind === 'd' ? 'on' : ''}" style="--c:#16a34a"><input type="radio" name="xk" data-xk="d" ${XF.kind === 'd' ? 'checked' : ''}>死亡交叉<b>${L.filter(x => x.d.length).length}</b></label>
      <select id="xpair" class="sel"><option value="-1">全部 6 種</option>${XNM.map(([a, b], k) => `<option value="${k}" ${XF.pair === k ? 'selected' : ''}>${a}${XF.kind === 'g' ? '突破' : '跌破'}${b}</option>`).join('')}</select>`;
    box.innerHTML = F.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>交叉</th><th>長期格局</th><th>收盤</th><th>漲跌</th><th>20日均成交值</th></tr>${F.map(x => `<tr><td><a href="chart.html#${esc(x.code)}">${esc(x.name)} ${esc(x.code)}</a></td><td>${x.g.map(k => `<span class="tag" style="background:#dc2626;color:#fff">${XNM[k][0]}突破${XNM[k][1]}</span>`).join(' ')} ${x.d.map(k => `<span class="tag" style="background:#16a34a;color:#fff">${XNM[k][0]}跌破${XNM[k][1]}</span>`).join(' ')}</td><td>${'<span style="color:#ef4444">★</span>'.repeat(x.score)}${'<span style="color:#22c55e">★</span>'.repeat(6 - x.score)} ${x.score}/6</td><td>${fmt(x.close)}</td><td class="${cls(x.chg)}">${pct(x.chg)}</td><td>${(x.val20 / 1e8).toFixed(1)} 億</td></tr>`).join('')}</table></div>`
      : `<p class="muted">${P0 && !P0.crosses ? '均線交叉從下一次收盤更新後開始有資料。' : '今天沒有符合的股票。'}</p>`;
    document.querySelectorAll('[data-xk]').forEach(c => c.onchange = () => { XF = { kind: c.dataset.xk, pair: -1 }; LS.set('crossFilter', XF); renderCrosses(); });
    const sp = $('#xpair'); if (sp) sp.onchange = () => { XF.pair = +sp.value; LS.set('crossFilter', XF); renderCrosses(); };
  }

  // 策略選擇：三種回測過的策略，各自的規則、成績和今天的名單
  let SK = LS.get('strat', 'gm'); let CHF = LS.get('stratChips', { who: [], p: 1 });
  const CHN = [['all', '三大法人'], ['fi', '外資'], ['it', '投信'], ['dl', '自營商']];
  const chv = (x, w, p) => { if (!x.ch) return null; const o = p === 5 ? 3 : 0; return w === 'all' ? x.ch[o] + x.ch[o + 1] + x.ch[o + 2] : x.ch[o + ['fi', 'it', 'dl'].indexOf(w)]; };
  function renderStrat() {
    const box = $('#sbody'); if (!box || !window.STRATS) return; if (!STRATS[SK]) SK = 'brk'; const P0 = PLANS[0]; const S = STRATS[SK];
    $('#stabs').innerHTML = Object.entries(STRATS).map(([k, x]) => `<label class="tchip ${k === SK ? 'on' : ''}" style="--c:${x.color}"><input type="radio" name="sk" data-sk="${k}" ${k === SK ? 'checked' : ''}>${esc(x.name)}<b>風險${esc(x.risk)}</b></label>`).join('');
    const li = a => a.map(t => `<li>${esc(t)}</li>`).join('');
    let today = '';
    if (SK === 'safe') {
      const sw = (P0 && P0.swing || []).length, bu = (P0 && P0.buys || []).length;
      today = `<p>${P0 ? esc(P0.d) : ''} 收盤：波段買點 <b>${sw}</b> 檔、短線買點 <b>${bu}</b> 檔。名單在下面的「今日買點」（篩選選「波段」或「短線」）。</p>`;
    } else {
      const st = P0 && P0.strat; const L0 = (st && st[SK]) || []; const hasCh = L0.some(x => x.ch);
      const PR = S.preset; const fitOn = PR && LS.get('fitOn', true);
      const fitOk = x => !fitOn || ((PR.mk !== 'TWSE' || !x.otc) && (!PR.val || x.val20 >= PR.val * 1e8) && (PR.who || []).every(w => (chv(x, w, PR.chp || 5) || 0) > 0));
      const L = L0.filter(x => CHF.who.every(w => (chv(x, w, CHF.p) || 0) > 0) && fitOk(x));
      const chBar = false && hasCh ? // 籌碼篩選回測沒有穩定加分，已拿掉
         `<div class="fl" style="margin:6px 0"><span class="muted small">籌碼篩選：</span>${CHN.map(([w, n]) => `<label class="tchip ${CHF.who.includes(w) ? 'on' : ''}" style="--c:#a78bfa"><input type="checkbox" data-chw="${w}" ${CHF.who.includes(w) ? 'checked' : ''}>${n}買超</label>`).join('')}<select id="chp" class="sel"><option value="1" ${CHF.p === 1 ? 'selected' : ''}>今天</option><option value="5" ${CHF.p === 5 ? 'selected' : ''}>近 5 日合計</option></select></div>` : (L0.length ? '<p class="muted small">籌碼篩選從下一次收盤更新後開始可以用。</p>' : '');
      const mk = st && st.mkt;
      const note = !st ? '<p class="muted">策略名單從下一次收盤更新後開始有資料。</p>' :
        mk && (mk.stop120 || !mk.above60) ? `<p class="warnbox">${mk.stop120 ? `大盤 ${fmt(mk.close, 0)} 已經跌破 120 日線 ${fmt(mk.ma120, 0)} 的 3%：這個策略<b>不買，手上的持股全部明天開盤賣掉</b>，等大盤站回再開始。` : `大盤 ${fmt(mk.close, 0)} 在 60 日線 ${fmt(mk.ma60, 0)} 下，這個策略<b>今天不買</b>（手上持股照個股賣點處理）。`}</p>` : '';
      const fitBar = PR ? `<label class="chk small"><input type="checkbox" id="fitOn" ${fitOn ? 'checked' : ''}> 只看建議的股票類型（${esc([PR.mk === 'TWSE' ? '上市' : '', PR.val ? `成交值 ${PR.val} 億以上` : '', (PR.who || []).length ? '外資近 5 日買超' : ''].filter(Boolean).join('、') || '—')}）</label>` : '';
      today = note + fitBar + chBar + (L.length ? `<p class="muted small">${esc(P0.d)} 收盤符合條件 ${L.length} 檔，${SK === 'brk' ? '成交值大的排前面' : '排越前面越強'}（照順序補滿 10 檔）。<span class="tag" style="background:${S.color};color:#000">新</span> = 今天才符合。</p><div class="scroll"><table class="tbl mct"><tr><th>#</th><th>股票</th><th>收盤</th><th>漲跌</th><th>${SK === 'gm' ? '三個月漲幅' : '半年漲幅'}</th><th>強度排名</th>${hasCh ? `<th>法人買賣超（張，${CHF.p === 5 ? '近5日' : '今天'}）</th>` : ''}<th></th></tr>${L.slice(0, 30).map((x, i) => `<tr><td>${i + 1}</td><td><a href="chart.html#${esc(x.code)}">${esc(x.name)} ${esc(x.code)}</a> ${x.new ? `<span class="tag" style="background:${S.color};color:#000">新</span>` : ''}${SK === 'brk' && window.HighBuy ? ' ' + HighBuy.chip(x.hi) : ''}</td><td>${fmt(x.close)}</td><td class="${x.chg > 0 ? 'upc' : x.chg < 0 ? 'dnc' : ''}">${pct(x.chg)}</td><td>${pct(SK === 'gm' ? x.r60 : x.r120)}</td><td>前 ${((SK === 'gm' ? x.rk60 : x.rk) * 100).toFixed(1)}%</td>${hasCh ? `<td class="small">${x.ch ? ['fi', 'it', 'dl'].map((w, j) => { const v = chv(x, w, CHF.p); return `${['外', '投', '自'][j]} <span class="${v > 0 ? 'upc' : v < 0 ? 'dnc' : ''}">${fmt(v, 0)}</span>`; }).join('　') : '—'}</td>` : ''}<td><a class="small" href="playback.html#${esc(x.code)}:${SK}">回放</a></td></tr>`).join('')}</table></div>` : (st && !note ? `<p class="muted">${L0.length && CHF.who.length ? `符合策略的 ${L0.length} 檔裡，沒有同時符合籌碼篩選的。` : '今天沒有符合條件的股票。'}</p>` : ''));
    }
    box.innerHTML = `<div class="stratcard" style="--c:${S.color}"><p><b>${esc(S.idea)}</b></p>
      <div class="stratgrid"><div><h4>什麼時候買</h4><ul>${li(S.buy)}</ul></div><div><h4>什麼時候賣</h4><ul>${li(S.sell)}</ul></div></div>
      ${S.fit ? `<h4>適合配合的股票類型</h4><ul class="fitlist">${S.fit.map(([k, t]) => `<li class="fit-${k}">${k === 'good' ? '✅' : k === 'plus' ? '➕' : '⛔'} ${esc(t)}</li>`).join('')}</ul>` : ''}
      <table class="tbl vtconf">${S.stats.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>
      <p class="muted small">回測 2015/09–2026/12，同期大盤年報酬約 15%（指數不含股息）、最大回檔 −32%。${esc(S.warn)}</p>
      <p><a class="btnlink ghostlink" href="playback.html#:${SK}">用操作回放看這個策略怎麼做</a></p></div>
      <h3 class="small">今天的名單</h3>${today}`;
    document.querySelectorAll('[data-sk]').forEach(c => c.onchange = () => { SK = c.dataset.sk; LS.set('strat', SK); renderStrat(); });
    document.querySelectorAll('[data-chw]').forEach(c => c.onchange = () => { const w = c.dataset.chw; CHF.who = c.checked ? [...new Set([...CHF.who, w])] : CHF.who.filter(x => x !== w); LS.set('stratChips', CHF); renderStrat(); });
    const fo = $('#fitOn'); if (fo) fo.onchange = () => { LS.set('fitOn', fo.checked); renderStrat(); };
    const cp = $('#chp'); if (cp) cp.onchange = () => { CHF.p = +cp.value; LS.set('stratChips', CHF); renderStrat(); };
  }

  function render() {
    renderSells(); renderCrosses(); renderStrat();
    const { list, todayPlan, liveInfo, P0, open, t } = items(); PLAN = PLANS.find(p => p.d < t.date) || null;
    $('#status').innerHTML = `<span><b>${t.date.slice(5).replace('-', '/')} ${t.hm}</b> <span class="tag ph-${open ? 'open' : 'closed'}">${open ? '盤中' : '非盤中'}</span></span><span class="muted small">收盤資料 ${P0 ? P0.d : '—'}｜行情 ${QAT || '—'}</span><button id="rf" class="ghost small">更新</button>`;
    $('#rf').onclick = () => load(true);
    { const g = LIVE && LIVE.deep ? LIVE.gap : (P0 && P0.market && P0.market.deep ? P0.market.gap60 : null);
      let dn = document.getElementById('deepnote'); if (g != null) { if (!dn) { dn = document.createElement('p'); dn.id = 'deepnote'; dn.className = 'act deepnote'; $('#sub').before(dn); }
        dn.innerHTML = `⏸ <b>大跌市況，波段買點暫停</b>：加權比季線低 ${(-g * 100).toFixed(1)}%（超過 10% 就暫停）。大盤低於季線 14% 以上的歷史樣本只有 2015/08、2020/03、2025/04 三次 V 型反彈，強勢股急殺在那時候平均還比大盤少賺 1.2%，等於押大盤反彈；一路跌的空頭沒有樣本。`; } else if (dn) dn.remove(); }
    $('#sub').innerHTML = todayPlan ? `今天（${todayPlan.d}）收盤確認的買點。波段買點的尾盤時機已過；短線買點明天開盤買。` :
      liveInfo ? `用即時股價隨時更新（每分鐘），把現價當成今天收盤來算。條件到收盤前可能改變：波段買點 ${t.hm < '13:00' ? '13:00 前先觀察，13:00～13:25 仍成立才尾盤買' : '13:00～13:25 仍成立就尾盤買'}。恐慌計數 ${liveInfo.panicCount} / ${PLAN ? PLAN.panicN : 30}。` : `${P0 ? P0.d : ''} 收盤出現的買點。`;
    // 類型篩選
    const cnt = {}; for (const x of list) for (const k of x.types) cnt[k] = (cnt[k] || 0) + 1;
    $('#ftypes').innerHTML = Object.entries(TYPES).map(([k, T]) => `<label class="tchip ${F.types.includes(k) ? 'on' : ''}" style="--c:${T.color}" title="${esc(T.stat)}"><input type="checkbox" data-type="${k}" ${F.types.includes(k) ? 'checked' : ''}>${T.name}<b>${cnt[k] || 0}</b>${T.good ? '<i>回測有效</i>' : ''}</label>`).join('') +
      `<button class="ghost small" id="tAll">全選</button><select id="tMode" class="sel"><option value="any" ${F.mode !== 'all' ? 'selected' : ''}>勾的符合任一種</option><option value="all" ${F.mode === 'all' ? 'selected' : ''}>勾的都要有</option></select>`;
    document.querySelectorAll('[data-type]').forEach(c => c.onchange = () => { F.types = [...document.querySelectorAll('[data-type]:checked')].map(x => x.dataset.type); save(); });
    $('#tMode').onchange = e => { F.mode = e.target.value; save(); };
    $('#tAll').onclick = () => { F.types = Object.keys(TYPES); save(); };
    $('#f60').checked = F.a60; $('#ftrend').checked = F.trend; $('#fval').checked = F.val; $('#fprice').value = F.price; $('#fsort').value = F.sort; if (document.activeElement !== $('#fq')) $('#fq').value = F.q;
    // 套用
    const [pLo, pHi] = F.price ? F.price.split('-').map(v => v === '' ? null : +v) : [null, null];
    const q = F.q.trim();
    const rank = x => (x.types.has('swing') ? 100 : 0) + (x.types.has('short') ? 50 : 0) + x.types.size;
    let L = list.filter(x => F.mode === 'all' ? F.types.length && F.types.every(k => x.types.has ? x.types.has(k) : x.types.includes(k)) : [...x.types].some(k => F.types.includes(k)))
      .filter(x => !F.a60 || x.above60 !== false).filter(x => !F.trend || x.trendUp !== false).filter(x => !F.val || (x.val20 || 0) >= 1e8)
      .filter(x => (pLo == null || x.price >= pLo) && (pHi == null || x.price < pHi)).filter(x => !q || x.code.startsWith(q) || (x.name || '').includes(q));
    const chg = x => x.prev ? x.price / x.prev - 1 : -9;
    L.sort(F.sort === 'val' ? (a, b) => (b.val20 || 0) - (a.val20 || 0) : F.sort === 'chg' ? (a, b) => chg(b) - chg(a) : F.sort === 'mom' ? (a, b) => (a.mom ?? 9) - (b.mom ?? 9) : (a, b) => rank(b) - rank(a) || (b.val20 || 0) - (a.val20 || 0));
    $('#cnt').textContent = `${L.length} / ${list.length} 檔`;
    const SHOW = 120;
    $('#list').innerHTML = L.length ? L.slice(0, SHOW).map(x => card(x)).join('') + (L.length > SHOW ? `<p class="muted">還有 ${L.length - SHOW} 檔，請用篩選縮小範圍。</p>` : '') : '<p class="muted">沒有符合篩選條件的股票。</p>';
    // 歷史
    const H = []; for (const p of PLANS) { if (p.d === t.date) continue; for (const s of p.swing || []) H.push({ d: p.d, ...s }); }
    $('#hist').innerHTML = H.length ? `<div class="scroll"><table class="tbl"><tr><th>日期</th><th>股票</th><th>規則</th><th>當天收盤</th><th>現價</th><th>之後漲跌</th><th>到期日</th></tr>${H.map(h => { const qq = Q[h.code] || {}; const ch = qq.price ? qq.price / h.close - 1 : NaN;
      return `<tr><td>${esc(h.d.slice(5).replace('-', '/'))}</td><td><a href="chart.html#${esc(h.code)}">${esc(h.name)} ${esc(h.code)}</a></td><td>${[...h.rules].map(r => RN[r]).join('＋')}</td><td>${fmt(h.close)}</td><td>${fmt(qq.price)}</td><td class="${cls(ch)}">${pct(ch)}</td><td>${addTD(h.d, 40)}</td></tr>`; }).join('')}</table></div>` : '<p class="muted">最近 10 個交易日沒有波段買點。</p>';
    bindCards();
  }
  function save() { LS.set('buyFilter', F); render(); }
  ['f60', 'ftrend', 'fval'].forEach(id => $('#' + id).addEventListener('change', e => { F[{ f60: 'a60', ftrend: 'trend', fval: 'val' }[id]] = e.target.checked; save(); }));
  $('#fprice').addEventListener('change', e => { F.price = e.target.value; save(); });
  $('#fsort').addEventListener('change', e => { F.sort = e.target.value; save(); });
  $('#fq').addEventListener('input', e => { F.q = e.target.value; LS.set('buyFilter', F); render(); });

  // 點開：直接畫 K 線
  function bindCards() {
    document.querySelectorAll('.buyc .tap').forEach(row => row.onclick = () => { const c = row.closest('.buyc'); const m = c.querySelector('.mini'); const opening = m.classList.contains('hidden'); m.classList.toggle('hidden'); c.classList.toggle('open', opening); if (opening && !m.dataset.done) { m.dataset.done = '1'; mini(c.dataset.code, m); } });
  }
  const mini = (code, box) => MiniChart(sb, code, box, PLANS);

  async function load(force) {
    try {
      if (!PLANS.length || force) { const { data, error } = await sb.from('daily_plan_public').select('d,generated:data->generated,market:data->market,rules:data->rules,r20cut:data->r20cut,panicN:data->panicN,buys:data->buys,strong:data->strong,swing:data->swing,signals:data->signals,sells:data->sells,crosses:data->crosses,strat:data->strat').order('d', { ascending: false }).limit(10); if (error) throw error; PLANS = data || []; }
      const t = now(); const P = PLANS.find(p => p.d < t.date);
      const trading = t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && !PLANS.find(p => p.d === t.date);
      LIVE = trading ? await authFetch(sb, '/api/live').then(r => r.json()).catch(() => null) : null; // 盤中買點由伺服器算
      const codes = ['t00', ...new Set([...(LIVE && LIVE.list ? LIVE.list.map(x => x.code) : []), ...PLANS.flatMap(p => (p.swing || []).map(s => s.code)), ...(PLANS[0] ? PLANS[0].buys.map(b => b.code) : []), ...(PLANS[0] ? (PLANS[0].signals || []).map(s => s.code) : []), ...(PLANS[0] ? (PLANS[0].sells || []).map(s => s.code) : [])])];
      const r = await quotes(codes.slice(0, 1200)); Q = r.quotes || {}; QAT = r.at ? new Date(r.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '';
    } catch (e) { $('#status').innerHTML = `<span class="err">讀取失敗：${esc(e.message || e)}</span>`; }
    render();
  }
  function start() { load(); setInterval(() => { const t = now(); if (!document.hidden && t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && t.hm < '13:31') load(); }, 60000); }
  boot();
})();
