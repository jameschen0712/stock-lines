// 歷史練習：選一段過去的期間，每天看系統的買點、建議和 K 線，自己決定買賣，一天一天過到結束再結算。
// 資料：data/replay/*.json（每天收盤後的買點，tools/gen_replay.js 產生）＋ Supabase prices（K 線、持股每天的收盤價）
// 練習紀錄存在這台裝置的 localStorage（rp:cur 進行中、rp:hist 已結算）。
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const LS = { get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const eok = v => Number.isFinite(v) ? (v >= 100 ? (v / 100).toFixed(v >= 1000 ? 0 : 1) + ' 億' : Math.round(v) + ' 百萬') : '—'; // 成交值（百萬元）
  const fee = a => Math.max(20, Math.round(a * 0.001425)), tax = a => Math.round(a * 0.003);
  const TY = { w: ['波段買點', '#ff1f1f', 1, '回測：下午 1 點買、抱 40 個交易日，85% 賺錢、平均 +23%'], s: ['短線買點', '#fb923c', 1, '回測：隔天開盤買、漲 3～5% 賣，勝率 95% 以上'], t: ['三線翻多', '#64748b', 0, '回測和隨便買差不多'], f: ['短線翻多', '#64748b', 0, '回測和隨便買差不多'], b: ['帶量突破', '#64748b', 0, '回測和隨便買差不多'], p: ['多頭拉回轉強', '#64748b', 0, '回測和隨便買差不多'] };
  const SLET = { T: 'top', F: 'fade', H: 'hot', d: 'flipdn', m: 'brk20', l: 'low20' };
  const sellsOf = (code, d) => { const M = dayData(d); const x = M && M.x && (M.x[d] || []).find(y => y[0] === code); if (x) return [...x[3]].map(k => SLET[k]); return []; };
  const SDL = { buy: '<b class="upc">買</b>', sell: '<b class="dnc">賣</b>', short: '<b class="dnc">放空</b>', cover: '<b class="upc">回補</b>' }, SDT = { buy: '買', sell: '賣', short: '放空', cover: '回補' };
  const BASIC = () => !!(R && R.mode === 'basic'); // 一般模式：不看股脈系統，只看一般的 K 線、均線、籌碼
  const SIGN = { w: '波段買點', s: '短線買點', o: '其他買點', n: '自己判斷', x: '放空' };

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  // ---------- 資料 ----------
  let IDX = null, NAMES = {}, MON = {}, PX = {}, R = null;
  const getJ = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
  async function month(ym) { if (!MON[ym]) MON[ym] = await getJ(`data/replay/${ym}.json`); return MON[ym]; }
  const dayData = d => MON[d.slice(0, 7)];
  async function allDays() { const out = []; for (const ym of IDX.months) { if (IDX.playFrom && ym < IDX.playFrom.slice(0, 7)) continue; out.push(...(await month(ym)).days.filter(d => !IDX.playFrom || d >= IDX.playFrom)); } return out; } // playFrom：資料庫股價夠舊的起點（K 線要有足夠歷史）
  // 持股每天的收盤：從資料庫拿（只拿到「今天」為止）
  async function loadPx(codes, D) {
    const need = codes.filter(c => !PX[c] || PX[c].to < D); if (!need.length) return;
    const from = new Date(Date.parse(D) - 130 * 864e5).toISOString().slice(0, 10);
    for (let k = 0; k < need.length; k += 8) {
      const part = need.slice(k, k + 8);
      const { data, error } = await sb.from('prices').select('code,d,o,h,l,c,v').in('code', part).gte('d', from).lte('d', D).order('d').limit(2000); if (error) throw error;
      for (const c of part) { const rows = (data || []).filter(r => r.code === c).map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v })); const old = PX[c] ? PX[c].rows.filter(r => r.d < from) : []; PX[c] = { rows: [...old, ...rows], to: D }; }
    }
  }
  const barAt = (code, D) => { const P = PX[code]; if (!P) return null; let b = null, p = null; for (const r of P.rows) { if (r.d > D) break; p = b; b = r; } return b ? { ...b, prev: p ? p.c : null, rows: P.rows.filter(r => r.d <= D) } : null; };

  // ---------- 伺服器 ----------
  async function tok() { const { data } = await sb.auth.getSession(); return data.session ? data.session.access_token : ''; }
  async function apiGet(qs) { const r = await fetch('/api/paper' + qs, { headers: { Authorization: 'Bearer ' + await tok() } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; }
  async function apiPost(body) { const r = await fetch('/api/paper', { method: 'POST', headers: { Authorization: 'Bearer ' + await tok(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; }
  let SYNC = null;
  function sync() { clearTimeout(SYNC); SYNC = setTimeout(async () => { if (!R || R.done) return; try { const j = await apiPost({ action: 'replay_progress', id: R.srvId || null, state: R }); if (j.id && R.srvId !== j.id) { R.srvId = j.id; LS.set('rp:cur', R); } } catch (e) {} }, 2500); }

  // ---------- 狀態 ----------
  const save = () => { LS.set('rp:cur', R); if (R && !R.done) sync(); };
  const dl = d => { if (!R || !R.blind || R.done) return d; const k = R.days.indexOf(d); return k >= 0 ? `第 ${k + 1} 個交易日` : '開始前'; }; // 盲測：不顯示日期
  const D = () => R.days[R.i];
  // 放空（融券）：保證金九成、借券費 0.08%；部位價值＝保證金＋賣出淨得－買回要花的錢；維持率低於 130% 強制回補
  const MARGIN = 0.9, BORROW = 0.0008, KEEP = 1.3;
  const shortVal = (x, px) => x.N * (1 + MARGIN) - px * x.sh;
  function valueAt() { let v = 0; for (const [c, p] of Object.entries(R.pos)) { const b = barAt(c, D()); v += (b ? b.c : p.cost / p.sh) * p.sh; } for (const [c, x] of Object.entries(R.shorts || {})) { const b = barAt(c, D()); v += shortVal(x, b ? b.c : x.N / x.sh); } return v; }
  const ixAt = d => { const M = dayData(d); return M && M.m[d] ? M.m[d][0] : null; };

  async function start() {
    try { IDX = await getJ('data/replay/index.json'); NAMES = await getJ('data/replay/names.json'); loadSectors().then(() => { if (R && !R.done && $('#blist')) renderDay(); }); } catch (e) { $('#rp').innerHTML = `<p class="err block">練習資料讀取失敗：${esc(e.message)}</p>`; return; }
    $('#rpRec').onclick = () => renderRecords();
    $('#rpHelp').onclick = () => tour(R && !R.done ? DAY_TOUR : INTRO_TOUR);
    R = LS.get('rp:cur', null);
    if (!R || R.done) { try { const j = await apiGet('?playing=1'); if (j.row && j.row.state && j.row.state.days) { R = { ...j.row.state, srvId: j.row.id }; LS.set('rp:cur', R); } } catch (e) {} } // 換裝置接著練
    if (R && !R.done) { await month(D().slice(0, 7)); await loadPx([...new Set([...Object.keys(R.pos), ...(R.watch || []), ...Object.keys(R.shorts || {})])], D()); renderDay(); }
    else if (R && R.done && R.result) { for (const d of [R.days[0], R.days[R.i]]) await month(d.slice(0, 7)); await loadPx(Object.keys(R.pos), D()).catch(() => {}); renderResult(); } // 剛結算完的那次：重新整理後還在，可以按「重新存檔」
    else { renderSetup(); if (!LS.get('rp:introSeen', false)) { LS.set('rp:introSeen', true); tour(INTRO_TOUR); } }
  }

  // ---------- 開始畫面 ----------
  function renderSetup() {
    $('#rpInfo').textContent = '';
    const H = LS.get('rp:hist', []); loadServerHist(); loadChallenges();
    const months = IDX.months;
    $('#rp').innerHTML = `<section class="block rpsetup"><h2>開始一段歷史練習</h2>
      <p>系統會帶你回到過去某一天。你每天看到的<b>買點、建議和 K 線都只到「那一天」為止</b>，就像真的在那天操作一樣。決定好了按「下一天」，一天一天過，到期後結算賺賠。</p>
      <div class="rpopt"><h3>用什麼看盤？</h3><div class="seg3" id="oMode0">${[['gm', '股脈系統', '三條線的 K 線顏色、每天的買點賣點和操作建議'], ['basic', '一般看盤', '一般的紅黑 K、均線、成交量、KD／MACD、三大法人、融資融券，全部自己判斷']].map(([k, t, d]) => `<button data-mode="${k}" class="${LS.get('rp:mode', 'gm') === k ? 'on' : ''}"><b>${t}</b><span>${d}</span></button>`).join('')}</div></div>
      <div class="rpopt"><h3>1. 練習多久？</h3><div class="seg3" id="oLen">${[[20, '1 個月', '約 20 個交易日，適合第一次'], [60, '3 個月', '約 60 個交易日'], [120, '6 個月', '約 120 個交易日，可以練完整的波段']].map(([n, t, d], k) => `<button data-len="${n}" class="${k === 0 ? 'on' : ''}"><b>${t}</b><span>${d}</span></button>`).join('')}</div></div>
      <div class="rpopt"><h3>2. 從什麼時候開始？</h3><div class="seg3" id="oWhen"><button data-when="rand" class="on"><b>隨機（推薦）</b><span>不知道之後的行情，最像真的</span></button><button data-when="pick"><b>自己選月份</b><span>想練某段行情（例如大跌）</span></button></div>
        <select id="oMonth" class="sel hidden">${months.filter(m => !IDX.playFrom || m >= IDX.playFrom.slice(0, 7)).map(m => `<option value="${m}">${m.replace('-', ' 年 ')} 月</option>`).join('')}</select></div>
      <div class="rpopt"><label class="rpblind"><input type="checkbox" id="oBlind"> <b>盲測模式</b>：隱藏日期（K 線也不顯示月份），避免想起當時的行情，結算時才揭曉</label></div>
      <div class="rpopt"><h3>3. 起始資金</h3><div class="seg3" id="oCap">${[[100000, '10 萬'], [500000, '50 萬'], [1000000, '100 萬']].map(([v, t], k) => `<button data-cap="${v}" class="${k === 0 ? 'on' : ''}"><b>${t}</b></button>`).join('')}</div></div>
      <button id="go" class="rpgo">開始練習 ▶</button> <button id="tut" class="ghost">先看新手教學</button> <button id="recs" class="ghost">看練習紀錄</button>
      <p class="muted small">可以練習的期間：${esc(IDX.playFrom || IDX.first)} ～ ${esc(IDX.last)}。</p></section>
      <div id="chBox"></div><div id="srvHist"></div>
      ${H.length ? `<section class="block" id="localHist"><h2>我的練習紀錄</h2><div class="scroll"><table class="tbl mct"><tr><th>結算日</th><th>期間</th><th>天數</th><th>起始資金</th><th>結束資金</th><th>報酬</th><th>同期大盤</th><th>交易</th></tr>${H.slice().reverse().map(h => `<tr><td>${esc(h.at.slice(0, 10))}</td><td>${esc(h.from)} ～ ${esc(h.to)}</td><td>${h.n}</td><td>${fmt(h.cash0, 0)}</td><td>${fmt(h.total, 0)}</td><td class="${cls(h.ret)}">${pct(h.ret, 2)}</td><td class="${cls(h.ixRet)}">${pct(h.ixRet, 2)}</td><td>${h.trades}</td></tr>`).join('')}</table></div></section>` : ''}`;
    const pickOne = (box, attr) => $(box).onclick = e => { const b = e.target.closest(`[data-${attr}]`); if (!b) return; $(box).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); if (attr === 'when') $('#oMonth').classList.toggle('hidden', b.dataset.when !== 'pick'); };
    pickOne('#oLen', 'len'); pickOne('#oWhen', 'when'); pickOne('#oCap', 'cap'); pickOne('#oMode0', 'mode'); $('#oMode0').addEventListener('click', () => { const b = $('#oMode0 .on'); if (b) LS.set('rp:mode', b.dataset.mode); });
    $('#tut').onclick = () => tour(INTRO_TOUR); $('#recs').onclick = () => renderRecords();
    $('#go').onclick = async () => {
      const n = +$('#oLen .on').dataset.len, cap = +$('#oCap .on').dataset.cap, when = $('#oWhen .on').dataset.when;
      $('#go').disabled = true; $('#go').textContent = '準備中…';
      try {
        const days = await allDays(); let s;
        if (when === 'pick') { s = days.findIndex(d => d.startsWith($('#oMonth').value)); } else { s = Math.floor(Math.random() * Math.max(1, days.length - n)); }
        s = Math.max(0, Math.min(s, days.length - n)); const span = days.slice(s, s + n);
        if (!await ask('開始練習？', `<p>期間：<b>${span.length}</b> 個交易日${when === 'pick' ? `（${esc(span[0])} 開始）` : '（隨機，開始後才知道日期）'}。</p><p>起始資金：<b>${fmt(cap, 0)}</b> 元（虛擬）。</p><p>看盤方式：<b>${LS.get('rp:mode', 'gm') === 'basic' ? '一般看盤（紅黑 K、均線、籌碼，自己判斷）' : '股脈系統'}</b></p>${LS.get('rp:cur', null) && !LS.get('rp:cur').done ? '<p class="err">你有一段還沒練完的練習，開始新的會把它放棄。</p>' : ''}`, '開始')) { $('#go').disabled = false; $('#go').textContent = '開始練習 ▶'; return; }
        await begin(span, cap, $('#oBlind').checked, null);
      } catch (e) { alert('開始失敗：' + e.message); $('#go').disabled = false; $('#go').textContent = '開始練習 ▶'; }
    };
  }

  async function loadServerHist() {
    try {
      const me = await apiGet('?replays=1'); const box = $('#srvHist'); if (!box) return;
      const row = (h, who) => `<tr><td>${who ? esc(h.email) + '</td><td>' : ''}${esc(String(h.created_at).slice(0, 10))}</td><td>${esc(h.from_d)} ～ ${esc(h.to_d)}${h.mode === 'basic' ? ' <span class="tag">一般</span>' : ''}</td><td>${h.n}</td><td>${fmt(+h.cash0, 0)}</td><td>${fmt(+h.total, 0)}</td><td class="${cls(+h.ret)}">${pct(+h.ret, 2)}</td><td class="${cls(+h.ix_ret)}">${pct(+h.ix_ret, 2)}</td><td class="${cls(+h.sys_ret)}">${h.sys_ret == null ? '—' : pct(+h.sys_ret, 2)}</td><td>${h.trades}</td><td>${h.sells ? `${h.wins}/${h.sells}` : '—'}</td><td><button class="ghost small" data-viewrp="${h.id}">看交易</button>${who ? ` <button class="ghost small dangerlink" data-delrp="${h.id}">刪除</button>` : ''}</td></tr>`;
      const head = who => `<tr>${who ? '<th>學員</th>' : ''}<th>結算日</th><th>期間</th><th>天數</th><th>起始</th><th>結束</th><th>報酬</th><th>同期大盤</th><th>照系統做</th><th>交易</th><th>賣出賺錢</th><th></th></tr>`;
      me.rows = me.rows.filter(h => h.status !== 'playing');
      let html = me.rows.length ? `<section class="block"><h2>我的練習紀錄</h2><div class="scroll"><table class="tbl mct">${head(false)}${me.rows.map(h => row(h, false)).join('')}</table></div></section>` : '';
      if (me.admin) { const all = await apiGet('?replays=all'); const playing = all.rows.filter(h => h.status === 'playing'); all.rows = all.rows.filter(h => h.status !== 'playing');
        if (playing.length) html += `<section class="block"><h2>學員練習中（只有管理者看得到）</h2><ul class="small">${playing.map(h => `<li>${esc(h.email)}：${esc(h.from_d)} 起共 ${h.n} 個交易日，進行到 ${esc(h.to_d || '')}，已交易 ${h.trades} 筆（${esc(String(h.updated_at).slice(5, 16).replace('T', ' '))} 更新） <a href="#" data-viewrp="${h.id}">看交易</a></li>`).join('')}</ul></section>`; html += `<section class="block"><h2>學員練習成績（只有管理者看得到）</h2>${all.rows.length ? `<div class="scroll"><table class="tbl mct">${head(true)}${all.rows.map(h => row(h, true)).join('')}</table></div><p class="muted small">打錯或測試的紀錄可以刪除。</p>` : '<p class="muted">還沒有人完成練習。</p>'}</section>`; }
      box.innerHTML = html; if (me.rows.length) { const l = $('#localHist'); if (l) l.remove(); }
      box.querySelectorAll('[data-viewrp]').forEach(b => b.onclick = e => { e.preventDefault(); viewReplay(+b.dataset.viewrp); });
      box.querySelectorAll('[data-delrp]').forEach(b => b.onclick = async () => { if (!await ask('刪除這筆練習紀錄？', '<p>刪除後無法復原，也不列入統計。</p>', '永久刪除', true)) return; try { await apiPost({ action: 'replay_delete', id: +b.dataset.delrp }); loadServerHist(); } catch (e) { alert(e.message); } });
    } catch (e) { /* 還沒建好資料表時，就只顯示這台裝置的紀錄 */ }
  }

  async function begin(span, cap, blind, challenge) {
    const old = LS.get('rp:cur', null); if (old && !old.done && old.srvId) apiPost({ action: 'replay_abandon', id: old.srvId }).catch(() => {});
    R = { id: Date.now(), mode: LS.get('rp:mode', 'gm') === 'basic' ? 'basic' : 'gm', days: span, i: 0, cash0: cap, cash: cap, pos: {}, orders: [], eq: [], watch: [], blind: !!blind, challenge: challenge || null, tasks: LS.get('rp:tasksDone', false) ? null : { chart: 0, buy: 0, next: 0, sell: 0 }, done: false };
    await month(span[0].slice(0, 7)); R.eq.push({ d: span[0], total: cap, ix: ixAt(span[0]) }); save(); renderDay(); window.scrollTo({ top: 0 });
    if (R.mode === 'basic') { if (!LS.get('rp:basicTourSeen', false)) { LS.set('rp:basicTourSeen', true); setTimeout(() => tour(BASIC_TOUR), 300); } }
    else if (!LS.get('rp:dayTourSeen', false)) { LS.set('rp:dayTourSeen', true); setTimeout(() => tour(DAY_TOUR), 300); }
  }

  // ---------- 老師出題 ----------
  async function loadChallenges() {
    let j; try { j = await apiGet('?challenges=1'); } catch (e) { return; } const box = $('#chBox'); if (!box) return;
    const act = j.rows.filter(c => c.active);
    let html = act.length ? `<section class="block rpch"><h2>🏆 老師出的挑戰題</h2><div class="chs">${act.map(c => `<div class="chc"><b>${esc(c.title)}</b><span class="muted small">${c.n} 個交易日｜起始 ${fmt(+c.cash0, 0)}${c.blind ? '｜盲測' : ''}｜已有 ${c.players} 人完成</span>${c.myRank ? `<span class="small">你的成績 <b class="${cls(c.myRet)}">${pct(c.myRet, 2)}</b>，排第 <b>${c.myRank}</b> / ${c.players}</span>` : ''}<button class="small" data-ch="${c.id}">${c.myRank ? '再挑戰一次' : '開始挑戰'}</button></div>`).join('')}</div><p class="muted small">大家練同一段行情，結算後看自己排第幾。</p></section>` : '';
    if (j.admin) {
      const days = await allDays().catch(() => []);
      html += `<section class="block"><h2>出題（只有管理者看得到）</h2><div class="chform"><input id="cTitle" placeholder="題目名稱，例如：2025 年 4 月大跌怎麼辦" maxlength="60">
        <label>開始日 <select id="cFrom" class="sel">${days.filter((d, k) => k % 5 === 0).map(d => `<option>${d}</option>`).join('')}</select></label>
        <label>天數 <select id="cN" class="sel"><option value="20">20（1 個月）</option><option value="60">60（3 個月）</option><option value="120">120（6 個月）</option></select></label>
        <label>資金 <select id="cCap" class="sel"><option value="100000">10 萬</option><option value="500000">50 萬</option><option value="1000000">100 萬</option></select></label>
        <label><input type="checkbox" id="cBlind" checked> 盲測</label><button id="cGo" class="small">出題</button></div>
        ${j.rows.length ? `<div class="scroll"><table class="tbl mct"><tr><th>題目</th><th>期間</th><th>完成人數</th><th>排名</th><th></th></tr>${j.rows.map(c => `<tr class="${c.active ? '' : 'dim'}"><td>${esc(c.title)}${c.blind ? ' <span class="muted small">盲測</span>' : ''}</td><td>${esc(c.from_d)} 起 ${c.n} 個交易日</td><td>${c.players}</td><td class="small">${(c.board || []).slice(0, 10).map((r, k) => `${k + 1}. ${esc(r.email.split('@')[0])} <b class="${cls(r.ret)}">${pct(r.ret, 1)}</b> <a href="#" data-view="${r.id}">看</a>`).join('<br>') || '—'}</td><td><button class="ghost small" data-chact="${c.id}" data-on="${c.active ? 0 : 1}">${c.active ? '收起' : '重新開放'}</button> <button class="ghost small dangerlink" data-chdel="${c.id}">刪除</button></td></tr>`).join('')}</table></div>` : ''}</section>`;
    }
    box.innerHTML = html;
    box.querySelectorAll('[data-ch]').forEach(b => b.onclick = async () => { const c = j.rows.find(x => x.id === +b.dataset.ch); const days = await allDays(); const s0 = days.findIndex(d => d >= c.from_d); const span = days.slice(s0, s0 + c.n);
      if (!await ask(`開始挑戰「${c.title}」？`, `<p>${span.length} 個交易日，起始資金 ${fmt(+c.cash0, 0)} 元${c.blind ? '，盲測（隱藏日期）' : ''}。</p>${LS.get('rp:cur', null) && !LS.get('rp:cur').done ? '<p class="err">你有一段還沒練完的練習，開始挑戰會把它放棄。</p>' : ''}`, '開始挑戰')) return; await begin(span, +c.cash0, c.blind, c.id); });
    const go = $('#cGo'); if (go) go.onclick = async () => { const body = { action: 'challenge_create', title: $('#cTitle').value.trim(), from_d: $('#cFrom').value, n: +$('#cN').value, cash0: +$('#cCap').value, blind: $('#cBlind').checked };
      if (!await ask('出這一題？', `<p><b>${esc(body.title || '練習挑戰')}</b><br>${esc(body.from_d)} 開始，${body.n} 個交易日，資金 ${fmt(body.cash0, 0)}${body.blind ? '，盲測' : ''}。</p><p>所有學員都會看到這題。</p>`, '出題')) return; try { await apiPost(body); loadChallenges(); } catch (e) { alert(e.message); } };
    box.querySelectorAll('[data-chact]').forEach(b => b.onclick = async () => { if (!await ask(b.dataset.on === '1' ? '重新開放這題？' : '收起這題？', '<p>收起後學員看不到這題，已完成的成績會保留。</p>', '確定')) return; await apiPost({ action: 'challenge_close', id: +b.dataset.chact, active: b.dataset.on === '1' }).catch(e => alert(e.message)); loadChallenges(); });
    box.querySelectorAll('[data-chdel]').forEach(b => b.onclick = async () => { if (!await ask('刪除這題？', '<p>題目會刪除，學員的成績會保留但不再屬於這題。</p>', '刪除', true)) return; await apiPost({ action: 'challenge_delete', id: +b.dataset.chdel }).catch(e => alert(e.message)); loadChallenges(); });
    box.querySelectorAll('[data-view]').forEach(a => a.onclick = e => { e.preventDefault(); viewReplay(+a.dataset.view); });
  }

  // 管理者／自己：看某一次練習的每筆交易
  async function viewReplay(id) {
    let r; try { r = (await apiGet('?replay=' + id)).row; } catch (e) { alert(e.message); return; }
    const O = r.orders || []; const rv = r.review || [];
    await ask(`${r.email}｜${r.from_d} ～ ${r.to_d}${r.mode === 'basic' ? '｜一般看盤' : ''}`, `<p>報酬 <b class="${cls(+r.ret)}">${pct(+r.ret, 2)}</b>，同期大盤 ${pct(+r.ix_ret, 2)}${r.sys_ret != null ? `，照系統波段 ${pct(+r.sys_ret, 2)}` : ''}${r.status === 'playing' ? '（還在練習中）' : ''}</p>
      ${rv.length ? `<h4>老師講評</h4><ul class="small">${rv.map(x => `<li><b>${esc(x.t)}</b> ${esc(x.why)}</li>`).join('')}</ul>` : ''}
      <h4>每筆交易（${O.length}）</h4>${O.length ? `<div class="scroll" style="max-height:50vh"><table class="tbl small"><tr><th>日期</th><th>股票</th><th>買賣</th><th>股數</th><th>價格</th><th>損益</th><th>理由</th></tr>${O.map(o => `<tr><td>${esc(o.d)}</td><td>${esc(o.name)}</td><td>${SDT[o.side] || ''}${o.side === 'buy' ? ` <span class="muted">${SIGN[o.sig] || ''}</span>` : ''}</td><td>${fmt(o.sh, 0)}</td><td>${fmt(o.px)}</td><td class="${cls(o.pnl)}">${o.pnl != null ? fmt(o.pnl, 0) : ''}</td><td class="muted">${esc(o.note || '')}</td></tr>`).join('')}</table></div>` : '<p class="muted">沒有交易。</p>'}`, '知道了');
  }

  // ---------- 每一天 ----------
  let SECT = {}, SECF = '', LIST = [], NAVSRC = 'buy', BMODE = LS.get('rp:bmode', 'any');
  let SLIST = [], RLIST = [], RTAB = LS.get('rp:rtab', 'val'), RCACHE = {};
  const navList = () => NAVSRC === 'pos' ? [...Object.keys(R.pos), ...Object.keys(R.shorts || {})] : NAVSRC === 'watch' ? (R.watch || []) : NAVSRC === 'sell' ? SLIST : NAVSRC === 'pick' ? PLIST : NAVSRC === 'rank' ? RLIST : LIST;
  let ALLST = []; // 全部股票（上市＋上櫃，代號 4 碼）
  async function loadSectors() { // 族群：Yahoo 的產業分類，存在這台裝置 7 天
    try { ALLST = (await cachedStocks(async () => { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await sb.from('stocks').select('code,name,market').order('code').range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; })).filter(x => /^\d{4}$/.test(x.code)); } catch (e) {}
    for (const x of ALLST) if (!NAMES[x.code]) NAMES[x.code] = x.name;
    const c = LS.get('rp:sect2', null); if (c && Date.now() - c.at < 7 * 864e5 && Object.keys(c.map).length > 500) { SECT = c.map; return; }
    const codes = ALLST.length ? ALLST.map(x => x.code) : Object.keys(NAMES); const m = {};
    for (let i = 0; i < codes.length; i += 1200) { try { const r = await authFetch(sb, '/api/quotes?codes=' + codes.slice(i, i + 1200).join(',')); const j = await r.json(); for (const [k, q] of Object.entries(j.quotes || {})) if (q.sector) m[k] = q.sector; } catch (e) {} }
    if (Object.keys(m).length) { SECT = m; LS.set('rp:sect2', { at: Date.now(), map: m }); }
  }
  // 自己挑股票：選族群，列出那個族群全部的股票（當天收盤、漲跌、成交值、有沒有買賣點）
  let PSEC = LS.get('rp:psec', ''), PSORT = LS.get('rp:psort', 'chg'), PCACHE = {}, PLIST = [];
  function pickHtml() {
    const cnt = {}; for (const [c, k] of Object.entries(SECT)) if (/^\d{4}$/.test(c)) cnt[k] = (cnt[k] || 0) + 1;
    const secs = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
    return `<section class="block" id="tPick"><h2>自己挑股票 <span class="muted small">不想只看買賣點？選一個族群，把整個族群的股票列出來自己看</span></h2>
      ${secs.length ? `<div class="rpctl"><label>族群 <select id="pSec" class="sel"><option value="">請選擇族群</option>${secs.map(([k, n]) => `<option value="${esc(k)}" ${PSEC === k ? 'selected' : ''}>${esc(k)}（${n}）</option>`).join('')}</select></label>
        <label>排序 <select id="pSort" class="sel"><option value="chg" ${PSORT === 'chg' ? 'selected' : ''}>今天漲幅</option><option value="val" ${PSORT === 'val' ? 'selected' : ''}>今天成交值</option><option value="code" ${PSORT === 'code' ? 'selected' : ''}>代號</option></select></label></div>
        <div id="plist">${PSEC ? '<p class="muted small">讀取中…</p>' : '<p class="muted small">選一個族群，就會列出這個族群所有的股票；點名字在上面「個股走勢」看 K 線，再決定要不要買或放空。</p>'}</div>` : '<p class="muted small">族群資料讀取中，稍等幾秒…</p>'}</section>`;
  }
  // 一般模式：當天的排行榜（伺服器 /api/rank 算）
  const RTABS = [['val', '成交值'], ['up', '漲幅'], ['dn', '跌幅'], ['fiB', '外資買超'], ['fiS', '外資賣超'], ['itB', '投信買超']];
  function rankHtml() {
    return `<section class="block" id="tRank"><h2>排行榜 <span class="muted small">${esc(dl(D()))} 收盤</span></h2>
      <div class="seg3 rtabs" id="rTabs">${RTABS.map(([k, t]) => `<button data-rt="${k}" class="${RTAB === k ? 'on' : ''}"><b>${t}</b></button>`).join('')}</div>
      <div class="rpsearch"><input id="q" placeholder="想買別的股票？輸入代號，例如 2330" autocomplete="off"><button id="qgo" class="ghost small">查詢買進</button><button id="qshort" class="ghost small dangerlink">放空</button></div>
      <div id="rlist"><p class="muted small">讀取中…</p></div></section>`;
  }
  async function loadRank() {
    const box = $('#rlist'); if (!box) return; const d = D();
    $('#rTabs').onclick = e => { const b = e.target.closest('[data-rt]'); if (!b) return; RTAB = b.dataset.rt; LS.set('rp:rtab', RTAB); $('#rTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); loadRank(); };
    try { if (!RCACHE[d]) { const r = await authFetch(sb, '/api/rank?d=' + d); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); RCACHE[d] = j; } } catch (e) { box.innerHTML = `<p class="err">排行榜讀取失敗：${esc(e.message)}</p>`; return; }
    if (D() !== d || !$('#rlist')) return; const J = RCACHE[d]; const L = (J[RTAB] || []).filter(x => RTAB.startsWith('fi') || RTAB.startsWith('it') ? x[RTAB.startsWith('fi') ? 4 : 5] != null : true);
    const per = Math.max(10000, Math.min((R.cash + valueAt()) * 0.1, 100000)); RLIST = L.map(x => x[0]);
    box.innerHTML = L.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>族群</th><th>收盤</th><th>漲跌</th><th>成交值</th><th>外資</th><th>投信</th><th>自營商</th><th></th></tr>${L.map(([c, close, chg, val, fi, it, dl_]) => { const lots = Math.max(1, Math.floor(per / (close * 1000)));
      return `<tr class="${OPEN === c ? 'kon' : ''}"><td><a href="#" data-k="${esc(c)}">${esc(NAMES[c] || c)} ${esc(c)}</a>${R.pos[c] ? ' <span class="small upc">持有</span>' : ''}</td><td class="muted small">${esc(SECT[c] || '')}</td><td>${fmt(close)}</td><td class="${cls(chg)}">${pct(chg, 2)}</td><td>${eok(val)}</td><td class="${cls(fi)}">${fi == null ? '—' : fmt(fi, 0)}</td><td class="${cls(it)}">${it == null ? '—' : fmt(it, 0)}</td><td class="${cls(dl_)}">${dl_ == null ? '—' : fmt(dl_, 0)}</td><td><button class="small" data-buy="${esc(c)}" data-px="${close}" data-chg="${chg}" data-lots="${lots}" data-sig="n">買進</button></td></tr>`; }).join('')}</table></div>
      <p class="muted small">法人單位是張（正的是買超、負的是賣超）。${J.chips ? '' : '這天還沒有法人資料（回補中）。'}點名字在上面看 K 線，或用上一檔／下一檔一檔一檔看。</p>`
      : `<p class="muted">${RTAB.startsWith('fi') || RTAB.startsWith('it') ? '這天還沒有法人資料（回補中），先看成交值或漲跌幅排行。' : '這天沒有資料。'}</p>`;
    bindRows(box); navRefresh();
  }
  async function loadPick() {
    const box = $('#plist'); if (!box || !PSEC) return; const d = D(); const codes = Object.keys(SECT).filter(c => SECT[c] === PSEC && /^\d{4}$/.test(c));
    const key = d + '|' + PSEC;
    if (!PCACHE[key]) { const rows = {}; for (let i = 0; i < codes.length; i += 150) { const { data } = await sb.from('prices').select('code,d,c,v').in('code', codes.slice(i, i + 150)).gte('d', new Date(Date.parse(d) - 10 * 864e5).toISOString().slice(0, 10)).lte('d', d).order('d').limit(2000); for (const r of data || []) (rows[r.code] || (rows[r.code] = [])).push(r); } PCACHE[key] = rows; }
    if (D() !== d || !$('#plist')) return;
    const M = dayData(d); const sg = BASIC() ? {} : Object.fromEntries((M.s[d] || []).map(x => [x[0], x[3]])); const sl = BASIC() ? {} : Object.fromEntries(((M.x || {})[d] || []).map(x => [x[0], x[3]]));
    const L = codes.map(c => { const r = PCACHE[key][c] || []; const t = r.at(-1); const p = r.at(-2); const ok = t && t.d === d; return { c, px: t ? +t.c : NaN, chg: ok && p ? t.c / p.c - 1 : NaN, val: ok ? t.c * t.v / 1e6 : 0, ok }; }).filter(x => Number.isFinite(x.px));
    L.sort(PSORT === 'val' ? (a, b) => b.val - a.val : PSORT === 'code' ? (a, b) => a.c.localeCompare(b.c) : (a, b) => (b.chg || -9) - (a.chg || -9));
    PLIST = L.map(x => x.c);
    box.innerHTML = L.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>收盤</th><th>漲跌</th><th>今天成交值</th><th>${BASIC() ? '' : '今天的買賣點'}</th><th></th></tr>${L.map(x => `<tr class="${OPEN === x.c ? 'kon' : ''}"><td><a href="#" data-k="${esc(x.c)}">${esc(NAMES[x.c] || x.c)} ${esc(x.c)}</a>${R.pos[x.c] ? ' <span class="small upc">持有</span>' : ''}${(R.shorts || {})[x.c] ? ' <span class="small dnc">放空中</span>' : ''}</td><td>${fmt(x.px)}</td><td class="${cls(x.chg)}">${x.ok ? pct(x.chg, 2) : '<span class="muted small">今天沒交易</span>'}</td><td>${x.ok ? eok(x.val) : '—'}</td><td>${[...(sg[x.c] || '')].map(k => `<span class="tag" style="background:${TY[k][1]};color:#fff">${TY[k][0]}</span>`).join(' ')} ${window.SellSig ? [...(sl[x.c] || '')].map(k => { const t = SellSig.TYPES[SLET[k]]; return `<span class="tag ${t.good ? 'sgood' : 'sgray'}">▼ ${t.name}</span>`; }).join(' ') : ''}</td><td><button class="ghost small" data-k="${esc(x.c)}">走勢</button></td></tr>`).join('')}</table></div><p class="muted small">共 ${L.length} 檔。包含上市、上櫃；練習期間還沒上市的不會出現。</p>` : '<p class="muted small">這個族群在這天沒有資料。</p>';
    bindRows(box); navRefresh();
  }
  let BF = LS.get('rp:filter', ['w', 's', 't', 'f', 'b', 'p']), MORE = 30, OPEN = null, SORT = LS.get('rp:sort', 'rank'), VMIN = LS.get('rp:vmin', 0);
  function advice(total) {
    const d = D(), M = dayData(d), m = M.m[d], bull = m[0] > m[1]; const out = [];
    if (BASIC()) { // 一般模式：只提醒自己設的停損停利和單檔比重，其他都自己判斷
      for (const [c, p] of Object.entries(R.pos)) { const b = barAt(c, d); if (!b) continue; const w = b.c * p.sh / total;
        if (p.stop && b.c <= p.stop) out.push({ lv: 'red', code: c, t: `${p.name}：收盤 ${fmt(b.c)} 跌破你設的停損 ${fmt(p.stop)}`, sell: p.sh, why: '停損是買進前就決定好的「錯了就認」。照紀律賣，留下現金找下一個機會。' });
        else if (p.tp && b.c >= p.tp) out.push({ lv: 'green', code: c, t: `${p.name}：收盤 ${fmt(b.c)} 到了你設的停利 ${fmt(p.tp)}`, sell: p.sh, why: '到了自己設的目標可以獲利了結，或先賣一半、把停損往上移。' });
        else if (w > 0.32) { let sh = Math.floor((w - 0.3) * total / b.c); if (sh >= 1000) sh = Math.floor(sh / 1000) * 1000; if (sh > 0) out.push({ lv: 'yellow', code: c, t: `${p.name}：占 ${Math.round(w * 100)}%，單檔太重`, sell: sh, why: '一檔占太多，它出事整體資產就跟著大傷。一般建議單檔不超過 30%。' }); } }
      if (!out.length) out.push({ lv: 'green', t: '自己看盤判斷', why: '一般模式不提供買賣建議。看看下面的排行榜、族群和 K 線（均線、成交量、KD、法人、融資融券），決定要不要買賣，按「下一天」繼續。買進時可以順手設停損停利，碰到時這裡會提醒你。' });
      return { out, bull };
    }
    for (const [c, p] of Object.entries(R.pos)) {
      const b = barAt(c, d); if (!b) continue; const v = b.c * p.sh, w = v / total; const held = R.i - p.i0;
      const C = b.rows.map(r => r.c); const ma20 = C.length >= 20 ? C.slice(-20).reduce((a, x) => a + x, 0) / 20 : null; const r20 = C.length >= 21 ? b.c / C[C.length - 21] - 1 : null;
      const gs = window.SellSig ? SellSig.good(sellsOf(c, d)) : [];
      if (gs.length) { let sh = Math.floor(p.sh / 2); if (sh >= 1000) sh = Math.floor(sh / 1000) * 1000; if (sh < 1) sh = p.sh; out.push({ lv: gs.includes('top') || gs.includes('fade') ? 'red' : 'yellow', code: c, t: `${p.name}：出現賣點（${gs.map(t => SellSig.TYPES[t].name).join('、')}），今天賣一半（${fmt(sh, 0)} 股）`, sell: sh, why: gs.map(t => `${SellSig.TYPES[t].name}：${SellSig.TYPES[t].stat}`).join('。') + '。風險變高不代表一定會跌，所以先賣一半鎖住獲利，剩下的設停損。' }); continue; }
      if (p.stop && b.c <= p.stop) { out.push({ lv: 'red', code: c, t: `${p.name}：收盤 ${fmt(b.c)} 跌破你設的停損 ${fmt(p.stop)}，今天照紀律賣出`, sell: p.sh, why: '停損是買進前就決定好的「錯了就認」。跌破了還不賣，常常越套越深；照紀律賣，留下現金找下一個機會。' }); continue; }
      if (p.tp && b.c >= p.tp) { out.push({ lv: 'green', code: c, t: `${p.name}：收盤 ${fmt(b.c)} 到了你設的停利 ${fmt(p.tp)}，今天可以賣出`, sell: p.sh, why: '到了自己設的目標就獲利了結，避免賺錢變賠錢。也可以先賣一半、剩下的把停損往上移。' }); continue; }
      if (p.sig === 's') { const g = b.c * p.sh / p.cost - 1; if (g >= 0.03 || held >= 20) { out.push({ lv: 'green', code: c, t: g >= 0.03 ? `${p.name}：短線已賺 ${pct(g)}，照規則今天停利賣出` : `${p.name}：短線買點已抱 20 個交易日，照規則今天賣出`, sell: p.sh, why: '短線買點的規則是漲 3～5% 就賣、最多抱 20 個交易日。回測勝率 95% 以上就是照這個規則算的，貪多反而容易抱回去。' }); continue; } }
      if (p.sig === 'w' && held >= 40) { out.push({ lv: 'red', code: c, t: `${p.name}：波段已抱滿 40 個交易日，今天照規則賣出`, sell: p.sh, why: '波段買點的規則是買進後抱 40 個交易日就賣，不管賺賠。回測的 85% 勝率就是照這個規則算出來的。' }); continue; }
      if (w > 0.32) { let sh = Math.floor((w - 0.3) * total / b.c); if (sh >= 1000) sh = Math.floor(sh / 1000) * 1000; if (sh > 0) out.push({ lv: w > 0.5 ? 'red' : 'yellow', code: c, t: `${p.name}：占 ${Math.round(w * 100)}%，今天賣 ${fmt(sh, 0)} 股降到 30% 以下`, sell: sh, why: '一檔占太多，它出事整體資產就跟著大傷。單檔不超過 30%，任何一檔腰斬，總資產最多少 15%。' }); continue; }
      if (ma20 && b.c < ma20 && r20 != null && r20 < -0.08) {
        if (bull) out.push({ lv: 'yellow', code: c, t: `${p.name}：偏弱（20 個交易日 ${pct(r20)}），今天可以賣出換到強勢股`, sell: p.sh, why: '大盤在季線上（多頭）時，弱勢股常常「別人漲它不漲」。換到下面的波段或短線買點，比較跟得上大盤。' });
        else out.push({ lv: 'yellow', code: c, t: `${p.name}：偏弱，但大盤在季線下，今天先續抱不殺低`, why: `大盤在季線下時，殺低換股常常賣在低點。等反彈到 20 日線（約 ${fmt(ma20)}）附近再處理。` });
      }
    }
    const nm = L => L.slice(0, 5).map(([c]) => `<a href="#" data-k="${esc(c)}">${esc(NAMES[c] || c)}</a>`).join('、') + (L.length > 5 ? ` 等 ${L.length} 檔` : '');
    const cashR = R.cash / total, nPos = Object.keys(R.pos).length; let maxW = 0; for (const [c, p] of Object.entries(R.pos)) { const b = barAt(c, d); maxW = Math.max(maxW, (b ? b.c : p.cost / p.sh) * p.sh / total); }
    const w = (M.w[d] || []).filter(([c]) => !R.pos[c]); const sh = (M.b[d] || []).filter(([c]) => !R.pos[c] && !w.some(x => x[0] === c));
    if (w.length && R.cash > 20000 && nPos < 10) out.push({ lv: 'green', t: `今天有 ${w.length} 檔波段買點，可以用現金買進（每檔約總資產 10%）`, html: nm(w), why: '波段買點是回測最有效的買點：下午 1 點左右買、抱 40 個交易日，85% 賺錢、平均 +23%。點名字看走勢，再按「買進」。' });
    if (sh.length && R.cash > 20000 && nPos < 10) out.push({ lv: 'green', t: `今天有 ${sh.length} 檔短線買點，可以小量買進`, html: nm(sh), why: '短線買點回測勝率 95% 以上，但每筆只賺 3～5%：買進後漲 3～5% 就賣、最多抱 20 個交易日。練習時用收盤價買。' });
    const other = (M.s[d] || []).filter(x => !R.pos[x[0]] && /[tfbp]/.test(x[3]) && !/[ws]/.test(x[3]));
    if (!w.length && !sh.length && cashR > 0.5) out.push({ lv: 'yellow', t: `今天沒有回測有效的買點；現金占 ${Math.round(cashR * 100)}%，閒錢可以先放大盤（0050）`, buy0050: true, why: `回測發現：只做波段、閒錢不動，最近兩年只有 +27.7%（同期大盤 +69.8%）；波段買點＋閒錢放大盤，兩年 +71.3%，2015 年以來年化 17.5%（大盤 14.4%）。等出現波段買點，再賣一部分 0050 去買。${other.length ? `另外今天有 ${other.length} 檔灰色買點，回測和隨便買差不多，想練習判斷可以挑幾檔看走勢。` : ''}` });
    if (!out.length) out.push({ lv: 'green', t: '今天不用動', why: `沒有任何「一檔」超過總資產 30%（目前股票合計占 ${Math.round((1 - cashR) * 100)}%、${nPos} 檔，最大一檔 ${Math.round(maxW * 100)}%）、沒有到期的波段、也沒有需要處理的弱勢股；今天也沒有回測有效的買點。${other.length ? `今天有 ${other.length} 檔灰色買點，可以練習看走勢判斷。` : ''}按「下一天」繼續。` });
    return { out, bull };
  }

  function renderDay() {
    if (BASIC() && (NAVSRC === 'buy' || NAVSRC === 'sell')) NAVSRC = 'rank'; if (!BASIC() && NAVSRC === 'rank') NAVSRC = 'buy';
    const d = D(), M = dayData(d), m = M.m[d]; const last = R.i === R.days.length - 1;
    const val = valueAt(), total = R.cash + val, ret = total / R.cash0 - 1; const ix0 = R.eq[0].ix, ixRet = ix0 && m ? m[0] / ix0 - 1 : NaN;
    const prevD = R.i > 0 ? R.days[R.i - 1] : null; const ixPrev = prevD ? ixAt(prevD) : null;
    $('#rpInfo').textContent = `｜第 ${R.i + 1} / ${R.days.length} 個交易日`;
    const { out: adv, bull } = advice(total);
    const per = Math.max(10000, Math.min(total * 0.1, 100000));
    const P = Object.entries(R.pos);
    const todayOrders = R.orders.filter(o => o.i === R.i);
    $('#rp').innerHTML = `
      <section class="block rptop" id="tTop">
        <div class="rpday"><span class="muted small">今天${R.blind ? '（盲測）' : ''}</span><b>${esc(R.blind ? `第 ${R.i + 1} 個交易日` : d)}</b><span class="muted small">第 ${R.i + 1} 個交易日，共 ${R.days.length} 個交易日</span></div>
        <div><span class="muted small">加權指數</span><b>${fmt(m[0], 0)}</b><span class="small ${cls(ixPrev ? m[0] - ixPrev : 0)}">${ixPrev ? pct(m[0] / ixPrev - 1, 2) : ''} ${bull ? '季線上（多頭）' : '季線下（空頭）'}</span></div>
        <div><span class="muted small">總資產</span><b>${fmt(total, 0)}</b><span class="small">現金 ${fmt(R.cash, 0)}｜股票占 ${Math.round(val / total * 100)}%</span></div>
        <div><span class="muted small">報酬</span><b class="${cls(ret)}">${pct(ret, 2)}</b><span class="small">同期大盤 ${pct(ixRet, 2)}</span></div>
        <div class="rpnext"><button id="next" class="rpgo">${last ? '結算成績 ✓' : '下一天 ▶'}</button>${last ? '' : '<button id="end" class="ghost small">提前結算</button>'}${R.skipNextAsk ? '<a href="#" id="reask" class="muted small">換天前恢復確認</a>' : ''}</div>
      </section>
      ${R.tasks ? taskHtml() : ''}
      <section class="block vttoday" id="tAdv"><h2>${BASIC() ? '今天的提醒' : '今天建議的操作'}</h2>${adv.map(x => `<div class="adv a-${x.lv}"><div class="at">${x.lv === 'red' ? '🔴' : x.lv === 'yellow' ? '🟡' : '🟢'} <b>${esc(x.t)}</b>${x.sell ? ` <button class="small" data-sell="${esc(x.code)}" data-sh="${x.sell}">賣出</button>` : ''}${x.buy0050 ? ' <button class="small" id="b0050">買 0050</button>' : ''}</div>${x.html ? `<p class="small">${x.html}</p>` : ''}<details><summary>為什麼？</summary><p>${esc(x.why)}</p></details></div>`).join('')}${holdTable(adv)}</section>
      <section class="block rpchart" id="tChart"><h2>個股走勢 <span class="muted small">只畫到 ${esc(dl(d))}，看不到未來</span></h2>
        <div class="rpsearch"><input id="kq" placeholder="輸入代號看走勢，例如 2330" autocomplete="off" value="${esc(OPEN || '')}"><button id="kgo" class="ghost small">看走勢</button>
          <span class="knav"><select id="ksrc" class="sel">${BASIC() ? `<option value="rank" ${NAVSRC === 'rank' ? 'selected' : ''}>排行榜</option>` : `<option value="buy" ${NAVSRC === 'buy' ? 'selected' : ''}>今日買點</option>`}<option value="pos" ${NAVSRC === 'pos' ? 'selected' : ''}>我的持股</option>${BASIC() ? '' : `<option value="sell" ${NAVSRC === 'sell' ? 'selected' : ''}>今日賣點</option>`}<option value="pick" ${NAVSRC === 'pick' ? 'selected' : ''}>自己挑的族群</option><option value="watch" ${NAVSRC === 'watch' ? 'selected' : ''}>練習自選股</option></select><button id="kprev" class="ghost small">◀ 上一檔</button><span id="kpos" class="muted small"></span><button id="knext" class="small">下一檔 ▶</button></span></div>
        <p class="muted small khint">${BASIC() ? '「上一檔／下一檔」可以在「排行榜」、「我的持股」、「自己挑的族群」或「練習自選股」裡切換；圖上方的按鈕可以勾均線、布林，切換 KD／MACD／RSI 和三大法人／融資融券。電腦上也可以按鍵盤 ← →。' : `「上一檔／下一檔」可以選要在「今日買點」（照目前的篩選和排序）、「今日賣點」、「我的持股」（含放空）或「練習自選股」裡切換；從哪一區點進來就會自動切到那一區。電腦上也可以按鍵盤 ← →。`}</p>
        <div id="kinfo" class="kinfo muted small">${OPEN ? '讀取中…' : BASIC() ? '點下面任何一檔的名稱，就會在這裡畫出它到今天為止的 K 線、均線、成交量和籌碼。' : '點下面任何一檔的名稱或「走勢」，就會在這裡畫出它到今天為止的 K 線、三條線和買點標記。'}</div>
        <div id="ktool"></div><div class="mtitle muted small" id="ktitle"></div><canvas id="kcv" class="${OPEN ? '' : 'hidden'}"></canvas><div id="kfc" class="fcbox"></div></section>
      ${(R.watch || []).length ? `<section class="block" id="tWatch"><h2>練習自選股</h2><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>收盤</th><th>漲跌</th><th>${BASIC() ? '' : '今天買點'}</th><th></th></tr>${R.watch.map(c => { const b = barAt(c, d); const chg = b && b.prev ? b.c / b.prev - 1 : NaN; const sg = BASIC() ? '' : ((M.s[d] || []).find(x => x[0] === c) || [, , , ''])[3];
        return `<tr><td><a href="#" data-k="${esc(c)}">${esc(NAMES[c] || c)} ${esc(c)}</a></td><td>${b ? fmt(b.c) : '—'}</td><td class="${cls(chg)}">${pct(chg, 2)}</td><td>${sg ? [...sg].map(k => `<span class="tag" style="background:${TY[k][1]};color:#fff">${TY[k][0]}</span>`).join(' ') : ''}</td><td><a href="#" data-watch="${esc(c)}" class="muted small">移除</a></td></tr>`; }).join('')}</table></div></section>` : ''}
      ${Object.keys(R.shorts || {}).length ? `<section class="block vtshort" id="tShort"><h2>放空部位 <span class="count">${Object.keys(R.shorts).length} 檔</span></h2><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>放空股數</th><th>賣出均價</th><th>今天收盤</th><th>損益</th><th>擔保維持率</th><th>放了</th><th></th></tr>${Object.entries(R.shorts).map(([c, x]) => { const b = barAt(c, d); const px = b ? b.c : NaN; const pl = x.N - px * x.sh - fee(px * x.sh); const k = x.N * (1 + MARGIN) / (px * x.sh);
        return `<tr><td><a href="#" data-k="${esc(c)}">${esc(x.name)} ${esc(c)}</a></td><td>${fmt(x.sh, 0)}</td><td>${fmt(x.N / x.sh)}</td><td>${fmt(px)}</td><td class="${cls(pl)}">${fmt(pl, 0)}（${pct(pl / x.N)}）</td><td class="${k < 1.45 ? 'err' : ''}">${Math.round(k * 100)}%</td><td>${R.i - x.i0} 個交易日</td><td><button class="small" data-cover="${esc(c)}" data-sh="${x.sh}">回補</button></td></tr>`; }).join('')}</table></div>
        <p class="muted small">放空是跌了才賺、漲了就賠，理論上虧損沒有上限；擔保維持率低於 130%（大約漲 46%）會被強制回補。回測中沒有找到有效的放空訊號，系統不提供放空建議。</p></section>` : ''}
      <section class="block" id="tPos"><h2>我的持股 <span class="count">${P.length ? P.length + ' 檔' : ''}</span></h2>
        ${P.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>股數</th><th>成本</th><th>今天收盤</th><th>損益</th><th>抱了</th><th>停損／停利</th><th>買進時</th><th></th></tr>${P.map(([c, p]) => { const b = barAt(c, d); const px = b ? b.c : NaN; const pl = px * p.sh / p.cost - 1;
          return `<tr><td><a href="#" data-k="${esc(c)}">${esc(p.name)} ${esc(c)}</a>${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ''}</td><td>${fmt(p.sh, 0)}</td><td>${fmt(p.cost / p.sh)}</td><td>${fmt(px)}</td><td class="${cls(pl)}">${pct(pl)}（${fmt(px * p.sh - p.cost, 0)}）</td><td>${R.i - p.i0} 個交易日${p.sig === 'w' ? `<span class="muted small">／40</span>` : ''}</td><td class="small">${p.stop ? `<span class="${px <= p.stop ? 'err' : ''}">${fmt(p.stop)}</span>` : '—'}／${p.tp ? `<span class="${px >= p.tp ? 'upc' : ''}">${fmt(p.tp)}</span>` : '—'} <a href="#" data-stp="${esc(c)}">改</a></td><td><span class="tag" style="background:${p.sig === 'w' ? '#ff1f1f' : p.sig === 's' ? '#fb923c' : p.sig === 'o' ? '#64748b' : '#334155'};color:#fff">${SIGN[p.sig] || '自己判斷'}</span></td><td><button class="ghost small" data-k="${esc(c)}">走勢</button> <button class="small" data-sell="${esc(c)}" data-sh="${p.sh}">賣出</button></td></tr>`; }).join('')}</table></div>`
          : `<p class="muted">還沒有持股。從下面的${BASIC() ? '「排行榜」' : '「今日買點」'}挑一檔按「買進」，或在搜尋框輸入代號。</p>`}
      </section>
      ${BASIC() ? rankHtml() : `<section class="block" id="tBuy"><h2>今日買點 <span class="muted small">${esc(dl(d))} 收盤</span></h2>
        <div class="bltypes" id="tTypes">${Object.entries(TY).map(([k, t]) => { const n = (M.s[d] || []).filter(x => x[3].includes(k)).length; return `<label class="tchip ${BF.includes(k) ? 'on' : ''}" style="--c:${t[1]}" title="${esc(t[3])}"><input type="checkbox" data-bt="${k}" ${BF.includes(k) ? 'checked' : ''}>${t[0]}<b>${n}</b>${t[2] ? '<i>回測有效</i>' : ''}</label>`; }).join('')}</div>
        <p class="muted small">按一下切換要不要顯示；有勾的是目前會列出的（下面「買點條件」可以改成「勾的都要有」，例如只勾三線翻多＋帶量突破，就只列同時有這兩種的）。旁邊的數字是今天這種買點有幾檔。${(M.s[d] || []).some(x => /[ws]/.test(x[3])) ? '' : '<b>今天沒有波段或短線買點</b>（練習期間大約每 9 個交易日才出現一次），可以看灰色買點練習判斷，或按「下一天」。'}</p>
        <div class="rpctl"><label>排序 <select id="oSort" class="sel"><option value="rank" ${SORT === 'rank' ? 'selected' : ''}>有效買點優先</option><option value="val" ${SORT === 'val' ? 'selected' : ''}>今天成交值大到小</option><option value="chg" ${SORT === 'chg' ? 'selected' : ''}>今天漲幅大到小</option><option value="sec" ${SORT === 'sec' ? 'selected' : ''}>依族群排在一起</option></select></label>
          <label>族群 <select id="oSec" class="sel"></select></label>
          <label>買點條件 <select id="oMode" class="sel"><option value="any" ${BMODE !== 'all' ? 'selected' : ''}>勾的符合任一種</option><option value="all" ${BMODE === 'all' ? 'selected' : ''}>勾的都要有</option></select></label>
          <label>成交值至少 <select id="oVmin" class="sel">${[[0, '不限'], [100, '1 億'], [500, '5 億'], [1000, '10 億']].map(([v, t]) => `<option value="${v}" ${VMIN === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
        <div class="rpsearch"><input id="q" placeholder="想買別的股票？輸入代號，例如 2330" autocomplete="off"><button id="qgo" class="ghost small">查詢買進</button><button id="qshort" class="ghost small dangerlink">放空</button></div>
        <div id="blist"></div></section>`}
      ${pickHtml()}
      ${BASIC() ? '' : sellHtml(d, M)}
      ${todayOrders.length ? `<section class="block"><h2>今天的交易</h2><ul class="rplog">${todayOrders.map(o => `<li>${SDL[o.side] || ''} ${esc(o.name)} ${fmt(o.sh, 0)} 股 @ ${fmt(o.px)}${o.pnl != null ? `，損益 <b class="${cls(o.pnl)}">${fmt(o.pnl, 0)}</b>` : ''}</li>`).join('')}</ul></section>` : ''}
      <section class="block"><details><summary>全部交易紀錄（${R.orders.length} 筆）</summary>${R.orders.length ? `<div class="scroll"><table class="tbl mct"><tr><th>日期</th><th>股票</th><th>買賣</th><th>股數</th><th>價格</th><th>損益</th></tr>${R.orders.slice().reverse().map(o => `<tr><td>${esc(dl(o.d))}</td><td>${esc(o.name)} ${esc(o.code)}</td><td>${SDT[o.side] || ''}</td><td>${fmt(o.sh, 0)}</td><td>${fmt(o.px)}</td><td class="${cls(o.pnl)}">${o.pnl != null ? fmt(o.pnl, 0) : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted">還沒有交易。</p>'}</details>
        <p><button id="quit" class="ghost small dangerlink">放棄這段練習</button></p></section>`;
    if (BASIC()) loadRank(); else renderList(per);
    const b50 = $('#b0050'); if (b50) b50.onclick = () => { $('#q').value = '0050'; searchBuy(Math.max(10000, R.cash * 0.8)); };
    $('#next').onclick = nextDay; const ra = $('#reask'); if (ra) ra.onclick = e => { e.preventDefault(); R.skipNextAsk = false; save(); renderDay(); }; const e = $('#end'); if (e) e.onclick = async () => { if (await ask('提前結算？', '<p>會用今天的收盤價結算成績，這段練習就結束了。</p>', '結算')) settle(); };
    $('#quit').onclick = async () => { if (await ask('放棄這段練習？', '<p>這段練習不會留下紀錄。</p>', '放棄', true)) { if (R.srvId) apiPost({ action: 'replay_abandon', id: R.srvId }).catch(() => {}); localStorage.removeItem('rp:cur'); R = null; renderSetup(); } };
    document.querySelectorAll('[data-sf]').forEach(c => c.onchange = () => { SFX = [...document.querySelectorAll('[data-sf]:checked')].map(x => x.dataset.sf); LS.set('rp:sellf', SFX); renderDay(); });
    if (!BASIC()) document.querySelectorAll('[data-bt]').forEach(c => c.onchange = () => { BF = [...document.querySelectorAll('[data-bt]:checked')].map(x => x.dataset.bt); LS.set('rp:filter', BF); c.closest('label').classList.toggle('on', c.checked); MORE = 30; renderList(per); });
    if (!BASIC()) $('#oSort').onchange = e => { SORT = e.target.value; LS.set('rp:sort', SORT); MORE = 30; renderList(per); };
    if (!BASIC()) $('#oMode').onchange = e => { BMODE = e.target.value; LS.set('rp:bmode', BMODE); MORE = 30; renderList(per); };
    if (!BASIC()) $('#oSec').onchange = e => { SECF = e.target.value; MORE = 30; renderList(per); };
    if (!BASIC()) $('#oVmin').onchange = e => { VMIN = +e.target.value; LS.set('rp:vmin', VMIN); MORE = 30; renderList(per); };
    $('#ksrc').onchange = e => { NAVSRC = e.target.value; const L = navList(); if (L.length && !L.includes(OPEN)) showK(L[0], true); else navRefresh(); };
    const ps = $('#pSec'); if (ps) ps.onchange = e => { PSEC = e.target.value; LS.set('rp:psec', PSEC); $('#plist').innerHTML = '<p class="muted small">讀取中…</p>'; loadPick(); };
    const po = $('#pSort'); if (po) po.onchange = e => { PSORT = e.target.value; LS.set('rp:psort', PSORT); loadPick(); };
    if (PSEC) loadPick();
    $('#kprev').onclick = () => step(-1); $('#knext').onclick = () => step(1);
    $('#kgo').onclick = () => { const c = $('#kq').value.trim().toUpperCase(); if (c) showK(c); }; $('#kq').onkeydown = e => { if (e.key === 'Enter') $('#kgo').click(); };
    if (OPEN) showK(OPEN, true);
    $('#qgo').onclick = () => searchBuy(per);
    $('#qshort').onclick = async () => { const code = $('#q').value.trim().toUpperCase(); if (!/^[0-9A-Z]{4,6}$/.test(code)) return; await loadPx([code], D()); const b = barAt(code, D()); if (!b || b.d !== D()) { alert(`${code} 在 ${dl(D())} 沒有成交資料`); return; } shortSell(code, b.c, b.prev ? b.c / b.prev - 1 : 0); }; $('#q').onkeydown = e => { if (e.key === 'Enter') searchBuy(per); };
    bindRows(document);
  }

  // 每一檔持股今天怎麼做（有建議的照建議，沒有的寫續抱和要注意的價位）
  function holdTable(adv) {
    const d = D(), P = Object.entries(R.pos); if (!P.length) return '';
    const total = R.cash + valueAt();
    const rows = P.map(([c, p]) => { const b = barAt(c, d); const px = b ? b.c : p.cost / p.sh; const g = px * p.sh / p.cost - 1; const held = R.i - p.i0; const w = px * p.sh / total;
      const a = adv.find(x => x.code === c); const st = !BASIC() && window.SellSig ? sellsOf(c, d) : []; const gray = st.filter(t => !SellSig.TYPES[t].good);
      let act, cl = '';
      if (a) { act = a.t.replace(`${p.name}：`, ''); cl = a.sell ? 'dnc' : ''; }
      else { const notes = []; if (p.sig === 'w') notes.push(`波段還要抱 ${Math.max(0, 40 - held)} 個交易日`); if (p.sig === 's') notes.push('漲 3% 或滿 20 個交易日就賣'); if (p.stop) notes.push(`跌破 ${fmt(p.stop)} 停損`); if (p.tp) notes.push(`漲到 ${fmt(p.tp)} 停利`); if (gray.length) notes.push(`有${gray.map(t => SellSig.TYPES[t].name).join('、')}（回測沒用，不用理）`); act = '續抱' + (notes.length ? '：' + notes.join('；') : ''); }
      return `<tr><td><a href="#" data-k="${esc(c)}">${esc(p.name)}</a></td><td class="${cls(g)}">${pct(g)}</td><td>${Math.round(w * 100)}%</td><td>${held} 個交易日</td><td class="${cl}"><b>${esc(act)}</b></td><td>${a && a.sell ? `<button class="small" data-sell="${esc(c)}" data-sh="${a.sell}">賣出</button>` : ''}</td></tr>`; });
    return `<h3 class="rph3">每一檔今天怎麼做</h3><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>損益</th><th>占總資產</th><th>抱了</th><th>今天</th><th></th></tr>${rows.join('')}</table></div>`;
  }
  let SFX = LS.get('rp:sellf', ['top', 'fade', 'hot']);
  function sellHtml(d, M) {
    if (!window.SellSig) return ''; const T = SellSig.TYPES; const L = ((M.x || {})[d] || []).map(x => ({ c: x[0], close: x[1], chg: x[2], t: [...x[3]].map(k => SLET[k]) }));
    const cnt = {}; for (const x of L) for (const t of x.t) cnt[t] = (cnt[t] || 0) + 1;
    const F = L.filter(x => x.t.some(t => SFX.includes(t))).sort((a, b) => (R.pos[b.c] ? 1 : 0) - (R.pos[a.c] ? 1 : 0)); SLIST = F.slice(0, 40).map(x => x.c);
    return `<section class="block" id="tSell"><h2>今日賣點 <span class="muted small">${esc(dl(d))} 收盤｜給手上有股票的人看的風險提醒</span></h2>
      <div class="bltypes">${Object.entries(T).map(([k, t]) => `<label class="tchip ${SFX.includes(k) ? 'on' : ''}" style="--c:${t.good ? '#16a34a' : '#64748b'}" title="${esc(t.stat)}"><input type="checkbox" data-sf="${k}" ${SFX.includes(k) ? 'checked' : ''}>${t.name}<b>${cnt[k] || 0}</b>${t.good ? '<i>回測有效</i>' : ''}</label>`).join('')}</div>
      ${F.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>賣點</th><th>收盤</th><th>漲跌</th><th></th></tr>${F.slice(0, 40).map(x => `<tr><td><a href="#" data-k="${esc(x.c)}">${esc(NAMES[x.c] || x.c)} ${esc(x.c)}</a>${R.pos[x.c] ? ' <b class="err small">你有持有</b>' : ''}</td><td>${x.t.map(t => `<span class="tag ${T[t].good ? 'sgood' : 'sgray'}">▼ ${esc(T[t].name)}</span>`).join(' ')}</td><td>${fmt(x.close)}</td><td class="${cls(x.chg)}">${pct(x.chg, 2)}</td><td>${R.pos[x.c] ? `<button class="small" data-sell="${esc(x.c)}" data-sh="${R.pos[x.c].sh}">賣出</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p class="muted small">今天沒有符合的賣點。</p>'}
      <p class="muted small">綠色是回測有效的風險警示（之後大跌機率明顯變高），灰色常見但回測和繼續抱差不多。放空：回測全部賠錢，所以不提供放空點。</p></section>`;
  }
  function renderList(per) {
    const d = D(), M = dayData(d); const sig = M.s[d] || [];
    const rank = x => (x[3].includes('w') ? 2 : 0) + (x[3].includes('s') ? 1 : 0);
    const F0 = sig.filter(x => (BMODE === 'all' ? BF.length && BF.every(k => x[3].includes(k)) : [...x[3]].some(k => BF.includes(k))) && (!VMIN || (x[5] ?? x[4]) >= VMIN));
    const secs = {}; for (const x of F0) { const k = SECT[x[0]] || '其他'; secs[k] = (secs[k] || 0) + 1; }
    const sf = $('#oSec'); if (sf) { sf.innerHTML = `<option value="">全部族群（${F0.length}）</option>` + Object.entries(secs).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<option value="${esc(k)}" ${SECF === k ? 'selected' : ''}>${esc(k)}（${n}）</option>`).join(''); if (SECF && !secs[SECF]) SECF = ''; sf.value = SECF; }
    const F = F0.filter(x => !SECF || (SECT[x[0]] || '其他') === SECF).sort(SORT === 'sec' ? (a, b) => (SECT[a[0]] || '其他').localeCompare(SECT[b[0]] || '其他', 'zh-Hant') || rank(b) - rank(a) || b[4] - a[4] : SORT === 'val' ? (a, b) => (b[5] ?? 0) - (a[5] ?? 0) : SORT === 'chg' ? (a, b) => b[2] - a[2] : (a, b) => rank(b) - rank(a) || b[4] - a[4]);
    $('#blist').innerHTML = F.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>族群</th><th>買點</th><th>收盤</th><th>漲跌</th><th>今天成交值</th><th>20日均</th><th>建議</th><th></th></tr>${F.slice(0, MORE).map(([c, close, chg, ty, v20, v0]) => { const lots = Math.max(1, Math.floor(per / (close * 1000))); const sg = ty.includes('w') ? 'w' : ty.includes('s') ? 's' : 'o';
      return `<tr class="${OPEN === c ? 'kon' : ''}"><td><a href="#" data-k="${esc(c)}">${esc(NAMES[c] || c)} ${esc(c)}</a></td><td class="muted small">${esc(SECT[c] || '')}</td><td>${[...ty].map(k => `<span class="tag" style="background:${TY[k][1]};color:#fff">${TY[k][0]}</span>`).join(' ')}</td><td>${fmt(close)}</td><td class="${cls(chg)}">${pct(chg, 2)}</td><td>${eok(v0)}${v20 && v0 ? `<span class="muted small">（${(v0 / v20).toFixed(1)} 倍）</span>` : ''}</td><td>${eok(v20)}</td><td>${R.pos[c] ? '已持有' : `${lots} 張`}</td><td><button class="ghost small" data-k="${esc(c)}">走勢</button> <button class="small" data-buy="${esc(c)}" data-px="${close}" data-chg="${chg}" data-lots="${lots}" data-sig="${sg}">買進</button></td></tr>`; }).join('')}</table></div>
      ${F.length > MORE ? `<button id="more" class="ghost small">再顯示 30 檔（共 ${F.length}）</button>` : ''}
      <p class="muted small">紅、橘是回測有效的買點；灰色回測和隨便買差不多，列出來讓你練習判斷。按「走勢」看這檔到今天為止的 K 線。</p>`
      : '<p class="muted">今天沒有符合的買點。沒有好買點時，不買也是一種操作。</p>';
    LIST = F.map(x => x[0]); navRefresh();
    const mo = $('#more'); if (mo) mo.onclick = () => { MORE += 30; renderList(per); };
    bindRows($('#blist'));
  }

  function bindRows(root) {
    root.querySelectorAll('[data-k]').forEach(b => b.onclick = e => { e.preventDefault(); NAVSRC = b.closest('#tPos') || b.closest('#tShort') ? 'pos' : b.closest('#tWatch') ? 'watch' : b.closest('#tSell') ? 'sell' : b.closest('#tPick') ? 'pick' : b.closest('#rlist') ? 'rank' : b.closest('#blist') ? 'buy' : NAVSRC; showK(b.dataset.k); });
    root.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => buy(b.dataset.buy, +b.dataset.px, +b.dataset.chg, +b.dataset.lots, b.dataset.sig));
    root.querySelectorAll('[data-stp]').forEach(a => a.onclick = e => { e.preventDefault(); editStop(a.dataset.stp); });
    root.querySelectorAll('[data-watch]').forEach(b => b.onclick = e => { e.preventDefault(); toggleWatch(b.dataset.watch); });
    root.querySelectorAll('[data-cover]').forEach(b => b.onclick = () => cover(b.dataset.cover, +b.dataset.sh));
    root.querySelectorAll('[data-sell]').forEach(b => b.onclick = () => sell(b.dataset.sell, +b.dataset.sh));
  }

  function step(dir) { const L = navList(); if (!L.length) return; let k = L.indexOf(OPEN); k = k < 0 ? (dir > 0 ? 0 : L.length - 1) : (k + dir + L.length) % L.length; showK(L[k], true); }
  function navRefresh() { let nb = document.getElementById('rpbar2'); if (!nb) { nb = document.createElement('div'); nb.id = 'rpbar2'; nb.className = 'navbar hidden'; nb.innerHTML = '<button class="ghost" data-nb="-1">◀ 上一檔</button><span><b id="rpbn"></b><br><span id="rpbp" class="muted small"></span></span><button data-nb="1">下一檔 ▶</button>'; document.body.appendChild(nb); nb.onclick = e => { const b = e.target.closest('[data-nb]'); if (b) step(+b.dataset.nb); }; }
    const L0 = navList(); nb.classList.toggle('hidden', !OPEN || !R || R.done || !L0.length); const k0 = L0.indexOf(OPEN); document.getElementById('rpbn').textContent = OPEN ? `${NAMES[OPEN] || ''} ${OPEN}` : ''; document.getElementById('rpbp').textContent = L0.length ? `${k0 >= 0 ? k0 + 1 : '–'} / ${L0.length}` : '';
    const p = $('#kpos'); if (!p) return; const L = navList(); const k = L.indexOf(OPEN); p.textContent = L.length ? `${k >= 0 ? k + 1 : '–'} / ${L.length}` : '（沒有股票）'; const sel = $('#ksrc'); if (sel) sel.value = NAVSRC;
    document.querySelectorAll('tr.kon').forEach(t => t.classList.remove('kon')); const box = NAVSRC === 'pos' ? '#tPos' : NAVSRC === 'watch' ? '#tWatch' : NAVSRC === 'sell' ? '#tSell' : NAVSRC === 'pick' ? '#tPick' : NAVSRC === 'rank' ? '#rlist' : '#blist'; const a = document.querySelector(`${box} [data-k="${CSS.escape(OPEN || '')}"]`); if (a) a.closest('tr').classList.add('kon'); }
  document.addEventListener('keydown', e => { if (!R || R.done || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || document.querySelector('.vtmodal,.tuov')) return; if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } });
  // 個股走勢：只畫到今天（和「個股走勢」頁同一套圖：K 線、三條線、買點標記）
  let KC = null;
  const blindLbl = d => { const k = R.days.indexOf(d); if (k >= 0) return `第 ${k + 1} 個交易日`; const n = rows0 => 0; return '開始前'; };
  async function showK(code, quiet) {
    code = String(code).toUpperCase(); OPEN = code; const d = D();
    const info = $('#kinfo'), title = $('#ktitle'), cv = $('#kcv'); if (!info) return;
    cv.classList.remove('hidden'); info.textContent = `${NAMES[code] || code} 讀取中…`; $('#kq').value = code; navRefresh();
    if (!quiet) $('#tChart').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (BASIC()) return showBasic(code, d, info, title, cv);
    try {
      const J = await LinesAPI(sb, code, { tf: 'd', until: d, n: 300 }); // 伺服器只用到這天為止的資料
      if (!J.rows || J.rows.length < 30) throw new Error('這段期間資料不足');
      if (OPEN !== code) return;
      const rows = J.rows, L = J.L, IDX = J.idx.map(v => v ?? undefined); const raw = rows.map(r => ({ d: r.d, o: r.ro, h: r.rh, l: r.rl, c: r.rc, v: r.v }));
      const swing = {}, rules = {}; for (const M of Object.values(MON)) for (const dd of M.days) { if (dd > d) continue; for (const [c, r] of M.w[dd] || []) if (c === code) swing[dd] = { r, ret: null }; for (const [c, r] of M.b[dd] || []) if (c === code) rules[dd] = { r }; }
      const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
      const canvas = cv.cloneNode(); cv.replaceWith(canvas); // 換一檔就換新的畫布，避免舊的事件
      KC = new Chart(canvas, i => { const x = rows[i]; title.textContent = `${R.blind ? blindLbl(x.d) : x.d}　開 ${fmt(x.raw ? x.raw.o : x.o)} 高 ${fmt(x.raw ? x.raw.h : x.h)} 低 ${fmt(x.raw ? x.raw.l : x.l)} 收 ${fmt(x.raw ? x.raw.c : x.c)}　${ST[L.state[i]] || ''}　動能 ${(L.mom[i] * 100).toFixed(1)}%${swing[x.d] ? '　▲ 波段買點' : rules[x.d] ? '　△ 短線買點' : ''}`; });
      const base = { rows, L, idx: IDX, rules, swing, blind: !!R.blind, sells: J.sells }; KC.set(base);
      { const tb = $('#ktool'); if (tb) { tb.innerHTML = ''; tb.appendChild(Chart.markBar(() => KC.draw())); } }
      if (window.Forecast && $('#kfc')) Forecast.mount($('#kfc'), J.fc, raw.at(-1).c, 'rpFcN', async (which, n) => { // 只用到今天為止的資料
        if (!which) { KC.set(base); return; } const G = await LinesAPI(sb, code, { tf: 'd', until: d, n: 300, sim: which, simn: n }).catch(() => null); if (!G || G.ghostFrom == null || OPEN !== code) return;
        KC.set({ ...base, rows: G.rows, L: G.L, idx: G.idx.map(v => v ?? undefined), ghostFrom: G.ghostFrom }); KC.n = Math.min(G.rows.length, Math.max(KC.n, n * 3)); KC.end = G.rows.length; KC.draw(); });
      const last = raw.at(-1), prev = raw.at(-2), v0 = last.c * last.v / 1e6, v20 = raw.slice(-20).reduce((a, r) => a + r.c * r.v, 0) / 20 / 1e6;
      const ma = n => raw.length >= n ? raw.slice(-n).reduce((a, r) => a + r.c, 0) / n : NaN; const chg = prev ? last.c / prev.c - 1 : NaN;
      const sg = ((dayData(d).s[d] || []).find(x => x[0] === code) || [, , , ''])[3]; const p = R.pos[code];
      const per = Math.max(10000, Math.min((R.cash + valueAt()) * 0.1, 100000)); const lots = Math.max(1, Math.floor(per / (last.c * 1000)));
      info.innerHTML = `<b class="kname">${esc(NAMES[code] || code)} ${esc(code)}</b> ${last.d === d ? '' : `<span class="err">（${esc(dl(d))} 這檔沒有交易，可能是停止買賣（減資、換股等）；圖只畫到最後有交易的 ${esc(dl(last.d))}，今天不能買賣）</span>`}
        收盤 <b class="${cls(chg)}">${fmt(last.c)}</b>（${pct(chg, 2)}）｜成交值 ${eok(v0)}（20 日均 ${eok(v20)}，${(v0 / v20).toFixed(1)} 倍）｜20 日線 ${fmt(ma(20))}、60 日線 ${fmt(ma(60))}｜${ST[L.state.at(-1)] || ''}
        ${SECT[code] ? `｜族群 <b>${esc(SECT[code])}</b>` : ''}
        ${sg ? [...sg].map(k => `<span class="tag" style="background:${TY[k][1]};color:#fff">${TY[k][0]}</span>`).join(' ') : ''}${p ? `｜持有 ${fmt(p.sh, 0)} 股，損益 <b class="${cls(last.c * p.sh - p.cost)}">${fmt(last.c * p.sh - p.cost, 0)}</b>` : ''}
        <span class="kbtn"><button class="ghost small" data-watch="${esc(code)}">${(R.watch || []).includes(code) ? '移出自選' : '加入自選'}</button> ${last.d === d ? `<button class="small" id="kbuy">買進</button>` : ''}${p && last.d === d ? ` <button class="small ghost" id="ksell">賣出</button>` : ''}${last.d === d && !p ? ` <button class="small ghost dangerlink" id="kshort">放空</button>` : ''}${(R.shorts || {})[code] && last.d === d ? ` <button class="small" id="kcover">回補</button>` : ''}</span>`;
      const peers = SECT[code] ? (dayData(d).s[d] || []).filter(x => x[0] !== code && SECT[x[0]] === SECT[code]) : [];
      if (peers.length) info.insertAdjacentHTML('beforeend', `<div class="small">同族群今天也有買點：${peers.slice(0, 12).map(x => `<a href="#" data-peer="${esc(x[0])}">${esc(NAMES[x[0]] || x[0])}</a> <span class="${cls(x[2])}">${pct(x[2], 1)}</span>`).join('、')}</div>`);
      info.querySelectorAll('[data-peer]').forEach(a => a.onclick = e => { e.preventDefault(); showK(a.dataset.peer, true); });
      info.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => toggleWatch(code));
      const kso = $('#kshort'); if (kso) kso.onclick = () => shortSell(code, last.c, chg); const kco = $('#kcover'); if (kco) kco.onclick = () => cover(code, R.shorts[code].sh);
      const kb = $('#kbuy'); if (kb) kb.onclick = () => buy(code, last.c, chg, lots, sg.includes('w') ? 'w' : sg.includes('s') ? 's' : sg ? 'o' : 'n');
      const ks = $('#ksell'); if (ks) ks.onclick = () => sell(code, p.sh);
      if (R.tasks && !R.tasks.chart) { R.tasks.chart = 1; save(); taskRefresh(); }
    } catch (e) { info.innerHTML = `<span class="err">走勢讀取失敗：${esc(e.message || e)}</span>`; }
  }

  // 一般模式的走勢：紅黑 K、均線、量、KD／MACD／RSI、三大法人、融資融券（只到今天）
  async function showBasic(code, d, info, title, cv) {
    try {
      const J = await LinesAPI(sb, code, { tf: 'd', until: d, n: 300, basic: 1 });
      if (!J.rows || J.rows.length < 30) throw new Error('這段期間資料不足'); if (OPEN !== code) return;
      const rows = J.rows; const raw = rows.map(r => ({ d: r.d, o: r.ro, h: r.rh, l: r.rl, c: r.rc, v: r.v }));
      const canvas = cv.cloneNode(); canvas.classList.add('bc'); cv.replaceWith(canvas); $('#kfc').innerHTML = '';
      const data = { rows, chips: J.chips, blind: !!R.blind };
      KC = new BasicChart(canvas, i => { title.textContent = `${R.blind ? blindLbl(rows[i].d) : rows[i].d}　${BasicChart.info(data, i)}`; });
      const tb = $('#ktool'); if (tb) { tb.innerHTML = ''; tb.appendChild(BasicChart.toolbar(KC, !!J.chips)); }
      KC.set(data);
      // 圖下面的籌碼表（最近 20 個交易日，新的在上）
      const fc = $('#kfc'); const drawTbl = () => { if (!J.chips || OPEN !== code || !fc) return; const w = KC.opt.sub2 === 'margin' ? 'margin' : 'inst';
        fc.innerHTML = `<div class="fchead"><b>${w === 'margin' ? '融資融券' : '三大法人買賣超'}</b><span class="fcn">${[['inst', '三大法人'], ['margin', '融資融券']].map(([k, t]) => `<button class="ghost small ${w === k ? 'on' : ''}" data-ct="${k}">${t}</button>`).join('')}</span></div>${BasicChart.chipTable(data, 20, w, x => R.blind ? blindLbl(x) : x.slice(5).replace('-', '/'))}`;
        fc.querySelectorAll('[data-ct]').forEach(b => b.onclick = () => { KC.setOpt({ sub2: b.dataset.ct }); const tb2 = $('#ktool'); if (tb2) { tb2.innerHTML = ''; tb2.appendChild(BasicChart.toolbar(KC, true)); } drawTbl(); }); };
      KC.onOpt = drawTbl; drawTbl();
      const last = raw.at(-1), prev = raw.at(-2), v0 = last.c * last.v / 1e6, v20 = raw.slice(-20).reduce((a, r) => a + r.c * r.v, 0) / 20 / 1e6; const chg = prev ? last.c / prev.c - 1 : NaN;
      const ma = n => raw.length >= n ? raw.slice(-n).reduce((a, r) => a + r.c, 0) / n : NaN; const p = R.pos[code]; const ci = J.chips && J.chips.at(-1);
      const sum = k => J.chips ? J.chips.slice(-5).reduce((a, c) => a + (c && c[k] != null ? c[k] : 0), 0) : null;
      const per = Math.max(10000, Math.min((R.cash + valueAt()) * 0.1, 100000)); const lots = Math.max(1, Math.floor(per / (last.c * 1000)));
      info.innerHTML = `<b class="kname">${esc(NAMES[code] || code)} ${esc(code)}</b> ${last.d === d ? '' : `<span class="err">（${esc(dl(d))} 這檔沒有交易，圖只畫到最後有交易的 ${esc(dl(last.d))}）</span>`}
        收盤 <b class="${cls(chg)}">${fmt(last.c)}</b>（${pct(chg, 2)}）｜成交值 ${eok(v0)}（20 日均 ${eok(v20)}）｜5 日線 ${fmt(ma(5))}、20 日線 ${fmt(ma(20))}、60 日線 ${fmt(ma(60))}${SECT[code] ? `｜族群 <b>${esc(SECT[code])}</b>` : ''}
        ${ci ? `<br>今天法人：外資 <b class="${cls(ci[0])}">${fmt(ci[0], 0)}</b>、投信 <b class="${cls(ci[1])}">${fmt(ci[1], 0)}</b>、自營商 <b class="${cls(ci[2])}">${fmt(ci[2], 0)}</b> 張（近 5 日外資 ${fmt(sum(0), 0)}、投信 ${fmt(sum(1), 0)}）｜融資餘額 ${ci[3] != null ? fmt(ci[3], 0) : '—'} 張、融券 ${ci[4] != null ? fmt(ci[4], 0) : '—'} 張` : J.chips ? '<br><span class="muted small">這天沒有法人資料</span>' : ''}
        ${p ? `｜持有 ${fmt(p.sh, 0)} 股，損益 <b class="${cls(last.c * p.sh - p.cost)}">${fmt(last.c * p.sh - p.cost, 0)}</b>` : ''}
        <span class="kbtn"><button class="ghost small" data-watch="${esc(code)}">${(R.watch || []).includes(code) ? '移出自選' : '加入自選'}</button> ${last.d === d ? `<button class="small" id="kbuy">買進</button>` : ''}${p && last.d === d ? ` <button class="small" id="ksell">賣出</button>` : ''}${last.d === d ? (R.shorts && R.shorts[code] ? ` <button class="small" id="kcover">回補</button>` : ` <button class="ghost small dangerlink" id="kshort">放空</button>`) : ''}</span>`;
      info.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => toggleWatch(code));
      const kso = $('#kshort'); if (kso) kso.onclick = () => shortSell(code, last.c, chg); const kco = $('#kcover'); if (kco) kco.onclick = () => cover(code, R.shorts[code].sh);
      const kb = $('#kbuy'); if (kb) kb.onclick = () => buy(code, last.c, chg, lots, 'n'); const ks = $('#ksell'); if (ks) ks.onclick = () => sell(code, p.sh);
      if (R.tasks && !R.tasks.chart) { R.tasks.chart = 1; save(); taskRefresh(); }
    } catch (e) { info.innerHTML = `<span class="err">走勢讀取失敗：${esc(e.message || e)}</span>`; }
  }

  async function searchBuy(per) {
    const code = $('#q').value.trim().toUpperCase(); if (!/^[0-9A-Z]{4,6}$/.test(code)) return;
    try { await loadPx([code], D()); const b = barAt(code, D()); if (!b || b.d !== D()) { alert(`${code} 在 ${D()} 沒有成交資料`); return; }
      const lots = Math.max(1, Math.floor(per / (b.c * 1000))); const sg = BASIC() ? '' : ((dayData(D()).s[D()] || []).find(x => x[0] === code) || [, , , ''])[3];
      buy(code, b.c, b.prev ? b.c / b.prev - 1 : 0, lots, sg.includes('w') ? 'w' : sg.includes('s') ? 's' : sg ? 'o' : 'n');
    } catch (e) { alert('查詢失敗：' + e.message); }
  }

  async function buy(code, px, chg, lots, sig) {
    const name = NAMES[code] || code;
    if (chg >= 0.095) { await loadPx([code], D()); const b = barAt(code, D()); if (b && b.c >= b.h && b.prev && b.c / b.prev - 1 >= 0.095) { await ask('買不到', `<p>${esc(name)} 今天收在漲停，買不到。</p>`, '知道了'); return; } }
    const sh = await askQty(`買進 ${name} ${code}`, px, lots * 1000, 'buy'); if (!sh) return;
    const amt = px * sh, f = fee(amt); if (amt + f > R.cash) { await ask('現金不夠', `<p>需要 ${fmt(amt + f, 0)} 元，你只有 ${fmt(R.cash, 0)} 元。</p>`, '知道了'); return; }
    await loadPx([code], D());
    R.cash -= amt + f; const p = R.pos[code] || (R.pos[code] = { name, sh: 0, cost: 0, i0: R.i, sig });
    p.sh += sh; p.cost += amt + f; if (QNOTE) p.note = QNOTE; if (QSTOP) p.stop = QSTOP; if (QTP) p.tp = QTP;
    R.orders.push({ i: R.i, d: D(), code, name, side: 'buy', sh, px, fee: f, sig, note: QNOTE || undefined, stop: QSTOP || undefined, tp: QTP || undefined });
    if (R.tasks) R.tasks.buy = 1; save(); renderDay();
  }
  async function shortSell(code, px, chg) {
    const name = NAMES[code] || code; if (R.pos[code]) { await ask('不能放空', `<p>你有 ${esc(name)} 的持股，要先賣掉才能放空。</p>`, '知道了'); return; }
    await loadPx([code], D()); const b = barAt(code, D()); if (!b || b.d !== D()) { await ask('今天不能放空', '<p>這檔今天沒有交易。</p>', '知道了'); return; }
    if (b.prev && b.c / b.prev - 1 <= -0.095 && b.c <= b.l) { await ask('放空不了', `<p>${esc(name)} 今天收在跌停，賣不出去。</p>`, '知道了'); return; }
    if (!await ask('放空前先看清楚', '<p class="err">放空是股價<b>跌了才賺、漲了就賠</b>，理論上虧損沒有上限。股價漲約 46% 會被強制回補。回測中沒有找到有效的放空訊號。</p><p>確定要練習放空嗎？</p>', '繼續', true)) return;
    const per = Math.max(10000, Math.min((R.cash + valueAt()) * 0.1, 100000)); const lots = Math.max(1, Math.floor(per / (b.c * 1000)));
    const sh = await askQty(`放空 ${name} ${code}`, b.c, lots * 1000, 'short'); if (!sh) return;
    const amt = b.c * sh, f = fee(amt), t = tax(amt), bf = Math.round(amt * BORROW); const N = amt - f - t - bf; const mg = N * MARGIN;
    if (mg > R.cash) { await ask('現金不夠', `<p>保證金要 ${fmt(mg, 0)} 元，你只有 ${fmt(R.cash, 0)} 元。</p>`, '知道了'); return; }
    R.cash -= mg; R.shorts = R.shorts || {}; const x = R.shorts[code] || (R.shorts[code] = { name, sh: 0, N: 0, i0: R.i }); x.sh += sh; x.N += N;
    R.orders.push({ i: R.i, d: D(), code, name, side: 'short', sh, px: b.c, fee: f + bf, tax: t, sig: 'x', note: QNOTE || undefined }); save(); renderDay();
  }
  async function cover(code, sh0, forced) {
    const x = (R.shorts || {})[code]; if (!x) return; await loadPx([code], D()); const b = barAt(code, D()); if (!b) return;
    if (!forced && b.d !== D()) { await ask('今天不能回補', '<p>這檔今天沒有交易。</p>', '知道了'); return; }
    if (!forced && b.prev && b.c / b.prev - 1 >= 0.095 && b.c >= b.h) { await ask('回補不了', `<p>${esc(x.name)} 今天收在漲停，買不到。</p>`, '知道了'); return; }
    const sh = forced ? x.sh : await askQty(`回補 ${x.name} ${code}`, b.c, Math.min(sh0, x.sh), 'cover', x.sh); if (!sh) return;
    const amt = b.c * sh, f = fee(amt); const Np = x.N * sh / x.sh; const pnl = Math.round(Np - amt - f);
    R.cash += Np * MARGIN + Np - amt - f; x.N -= Np; x.sh -= sh; if (x.sh <= 0) delete R.shorts[code];
    R.orders.push({ i: R.i, d: D(), code, name: x.name, side: 'cover', sh, px: b.c, fee: f, pnl, sig: 'x', note: forced ? '擔保維持率不足，強制回補' : (QNOTE || undefined), held: R.i - x.i0 });
    if (!forced) { save(); renderDay(); }
  }
  async function toggleWatch(code) { R.watch = R.watch || []; const k = R.watch.indexOf(code); if (!await ask(k >= 0 ? '移出自選？' : '加入自選？', `<p>${esc(NAMES[code] || code)} ${esc(code)}</p>`, k >= 0 ? '移出' : '加入')) return; if (k >= 0) R.watch.splice(k, 1); else { R.watch.push(code); await loadPx([code], D()).catch(() => {}); } save(); renderDay(); }
  function editStop(code) {
    const p = R.pos[code]; if (!p) return; const d = document.createElement('div'); d.className = 'vtmodal';
    d.innerHTML = `<div class="vtbox"><h3>${esc(p.name)} 停損／停利</h3><div class="vtbody"><div class="qst"><label>停損價 <input id="es" type="number" step="0.01" value="${p.stop || ''}" placeholder="不設"></label><label>停利價 <input id="et" type="number" step="0.01" value="${p.tp || ''}" placeholder="不設"></label></div><p class="muted small">收盤跌破停損價或漲到停利價的那天，「今天建議的操作」會提醒你。</p></div><div class="vtbtns"><button class="ghost" data-x="0">取消</button><button data-x="1">儲存</button></div></div>`;
    d.onclick = e => { const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === '1') { p.stop = +d.querySelector('#es').value || null; p.tp = +d.querySelector('#et').value || null; save(); renderDay(); } d.remove(); };
    document.body.appendChild(d);
  }
  async function sell(code, sh0) {
    const p = R.pos[code]; if (!p) return; await loadPx([code], D()); const b = barAt(code, D()); if (!b) return;
    if (b.d !== D()) { await ask('今天賣不掉', `<p>${esc(p.name)} 在 ${esc(dl(D()))} 沒有交易（可能停止買賣，例如減資或換股），等恢復交易那天才能賣。持股市值暫時用最後一天的收盤價 ${fmt(b.c)} 計算。</p>`, '知道了'); return; }
    if (b.prev && b.c / b.prev - 1 <= -0.095 && b.c <= b.l) { await ask('賣不掉', `<p>${esc(p.name)} 今天收在跌停，賣不掉。</p>`, '知道了'); return; }
    const sh = await askQty(`賣出 ${p.name} ${code}`, b.c, Math.min(sh0, p.sh), 'sell', p.sh); if (!sh) return;
    const amt = b.c * sh, f = fee(amt), t = tax(amt); const costPart = p.cost * sh / p.sh; const pnl = Math.round(amt - f - t - costPart);
    R.cash += amt - f - t; p.cost -= costPart; p.sh -= sh; if (p.sh <= 0) delete R.pos[code];
    R.orders.push({ i: R.i, d: D(), code, name: p.name, side: 'sell', sh, px: b.c, fee: f, tax: t, pnl, sig: p.sig, note: QNOTE || undefined, held: R.i - p.i0 });
    if (R.tasks) R.tasks.sell = 1; save(); renderDay();
  }

  async function nextDay() {
    if (R.i === R.days.length - 1) { if (await ask('結算成績？', '<p>練習期間結束了，用今天的收盤價結算。</p>', '結算')) settle(); return; }
    // 進入下一天前確認：今天做了什麼、還有沒有建議沒處理
    if (!R.skipNextAsk) {
      const today = R.orders.filter(o => o.i === R.i); const total = R.cash + valueAt(); const todo = advice(total).out.filter(x => x.sell);
      const ok = await askNext(`<p>進入<b>第 ${R.i + 2} 個交易日</b>後就不能回到今天了。</p>
        <p>今天的交易：${today.length ? today.map(o => `${SDT[o.side] || ''} ${esc(o.name)} ${fmt(o.sh, 0)} 股`).join('、') : '沒有交易'}</p>
        ${todo.length ? `<p class="err">還有 ${todo.length} 項建議沒處理：${todo.map(x => esc(x.t)).join('；')}</p>` : ''}`);
      if (!ok) return;
    }
    const btn = $('#next'); btn.disabled = true; btn.textContent = '前往下一天…';
    try {
      const nd = R.days[R.i + 1]; await month(nd.slice(0, 7)); await loadPx([...new Set([...Object.keys(R.pos), ...(R.watch || []), ...Object.keys(R.shorts || {})])], nd);
      R.i++; const forced = []; for (const [c, x] of Object.entries(R.shorts || {})) { const b = barAt(c, nd); if (b && b.d === nd && x.N * (1 + MARGIN) / (b.c * x.sh) < KEEP) { forced.push(x.name); await cover(c, x.sh, true); } }
      if (forced.length) setTimeout(() => ask('強制回補', `<p class="err">${esc(forced.join('、'))} 漲太多，擔保維持率低於 130%，已經用今天收盤價強制回補。</p>`, '知道了'), 400); const v = valueAt(); R.eq.push({ d: nd, total: R.cash + v, ix: ixAt(nd) });
      if (R.tasks) R.tasks.next = 1; OPEN = null; MORE = 30; save(); renderDay(); window.scrollTo({ top: 0 });
      const nm = R.days[R.i + 1]; if (nm && !MON[nm.slice(0, 7)]) month(nm.slice(0, 7)).catch(() => {});
    } catch (e) { alert('讀取下一天失敗：' + e.message); btn.disabled = false; btn.textContent = '下一天 ▶'; }
  }

  // ---------- 結算 ----------
  // 對照組：同一段期間「完全照系統波段買點」的成績（每檔約總資產 10%、最多 10 萬、最多 10 檔，抱 40 個交易日或到期賣）
  async function sysBench() {
    const days = R.days.slice(0, R.i + 1); const sig = []; for (let k = 0; k < days.length; k++) for (const [c] of dayData(days[k]).w[days[k]] || []) sig.push({ k, c });
    if (!sig.length) return 0;
    const codes = [...new Set(sig.map(x => x.c))]; const P = {};
    for (let j = 0; j < codes.length; j += 8) { const part = codes.slice(j, j + 8); const { data, error } = await sb.from('prices').select('code,d,c').in('code', part).gte('d', days[0]).lte('d', days.at(-1)).order('d').limit(1000); if (error) throw error; for (const r of data || []) (P[r.code] || (P[r.code] = {}))[r.d] = +r.c; }
    let cash = R.cash0; const hold = [];
    const px = (c, k) => { for (let q = k; q >= 0; q--) { const v = P[c] && P[c][days[q]]; if (v) return v; } return null; };
    for (let k = 0; k < days.length; k++) {
      for (const h of hold.filter(h => k - h.k >= 40)) { const v = px(h.c, k); if (v) { const a = v * h.sh; cash += a - fee(a) - tax(a); hold.splice(hold.indexOf(h), 1); } }
      const eq = cash + hold.reduce((a, h) => a + (px(h.c, k) || h.p) * h.sh, 0);
      for (const x of sig.filter(x => x.k === k)) { if (hold.length >= 10 || hold.some(h => h.c === x.c)) continue; const v = px(x.c, k); if (!v) continue; const sh = Math.floor(Math.min(eq * 0.1, 100000) / v); const a = v * sh; if (sh < 1 || a + fee(a) > cash) continue; cash -= a + fee(a); hold.push({ c: x.c, k, sh, p: v }); }
    }
    const last = days.length - 1; const total = cash + hold.reduce((a, h) => a + (px(h.c, last) || h.p) * h.sh, 0);
    return total / R.cash0 - 1;
  }
  // 結算後的老師講評：從交易紀錄找出常見的錯
  function teacher(X) {
    const O = R.orders, out = []; const buys = O.filter(o => o.side === 'buy'), sells = O.filter(o => o.side === 'sell');
    const chase = buys.filter(o => { const M = dayData(o.d); const x = M && (M.s[o.d] || []).find(y => y[0] === o.code); return x && x[2] >= 0.07; });
    if (chase.length) out.push({ t: `追高 ${chase.length} 次`, why: `${chase.slice(0, 3).map(o => o.name).join('、')} 是在當天大漲 7% 以上買的。追高常常買在短線高點，${BASIC() ? '可以等拉回到均線附近再買。' : '系統的買點大多是「跌深」或「拉回」時出現，耐心等比較好。'}` });
    const heavy = buys.filter(o => o.px * o.sh > 0.35 * (R.eq.find(e => e.d === o.d) || { total: R.cash0 }).total);
    if (heavy.length) out.push({ t: '單筆買太多', why: `有 ${heavy.length} 筆一次買超過總資產 35%。單檔建議不超過 30%，一檔出事才不會傷到全部。` });
    const noStop = buys.filter(o => !o.stop && !(R.pos[o.code] && R.pos[o.code].stop)).length;
    const earlySw = sells.filter(o => o.sig === 'w' && (o.held ?? 99) < 40);
    if (earlySw.length) out.push({ t: '波段太早賣', why: `${earlySw.length} 筆波段買點沒抱滿 40 個交易日就賣了。波段的 85% 勝率是「抱滿 40 個交易日」算出來的，中途被洗掉很可惜。` });
    const bigLoss = Object.entries(R.pos).map(([c, p]) => { const b = barAt(c, D()); return { name: p.name, r: b ? b.c * p.sh / p.cost - 1 : 0 }; }).filter(x => x.r < -0.15);
    const lossSells = sells.filter(o => o.pnl < 0), winSells = sells.filter(o => o.pnl > 0);
    if (bigLoss.length) out.push({ t: '賠很多還抱著', why: `結算時 ${bigLoss.map(x => `${x.name}（${pct(x.r, 0)}）`).join('、')} 還沒處理。買進時設好停損價，跌破就照紀律賣。` });
    if (winSells.length >= 2 && lossSells.length >= 1) { const aw = winSells.reduce((a, o) => a + o.pnl, 0) / winSells.length, al = -lossSells.reduce((a, o) => a + o.pnl, 0) / lossSells.length; if (al > aw * 1.5) out.push({ t: '賺小賠大', why: `賺錢的平均賺 ${fmt(aw, 0)}，賠錢的平均賠 ${fmt(al, 0)}。常見原因是賺一點就賣、賠了卻一直抱，試著讓賺錢的多抱一點、賠錢的早點停損。` }); }
    if (O.length > X.n * 1.5) out.push({ t: '交易太頻繁', why: `${X.n} 個交易日交易了 ${O.length} 筆。手續費和稅會吃掉獲利，好的買點不會天天有。` });
    const idle = R.eq.filter((e, k) => k > 0).length ? R.eq.reduce((a, e) => a + 0, 0) : 0;
    const own = buys.filter(o => o.sig === 'n').length; if (!BASIC() && buys.length >= 3 && own / buys.length > 0.6 && (X.bySig.n || {}).pnl < 0) out.push({ t: '自己判斷的比較差', why: `${own} 筆是沒有系統買點時自己買的，合計 ${fmt((X.bySig.n || {}).pnl, 0)}。下次多從紅色波段、橘色短線買點挑。` });
    if (!buys.length) out.push({ t: '沒有出手', why: BASIC() ? '整段都沒有買。練習的重點是做決定，可以從排行榜挑幾檔看 K 線，試著買一筆小的。' : '整段都沒有買。練習的重點是做決定，有紅色波段買點時可以試著買一筆小的。' });
    if (buys.length && noStop === buys.length) out.push({ t: '都沒設停損', why: '買進時可以順手設停損價（預設 −10%），碰到那天系統會提醒你。' });
    if (X.sysRet != null && X.ret > X.sysRet && X.ret > X.ixRet) out.push({ t: '做得好 👍', why: '你同時贏過大盤和「完全照系統」，回頭看看賺錢那幾筆的理由，把方法記下來。' });
    if (BASIC() && X.sysRet != null && X.sysRet > X.ret + 0.02) out.push({ t: '試試股脈系統', why: `同一段期間照股脈系統的波段買點操作是 ${pct(X.sysRet, 2)}，比你多 ${pct(X.sysRet - X.ret, 1)}。下次開局選「股脈系統」，看看系統的買點和建議怎麼做。` });
    if (!out.length) out.push({ t: '沒有明顯的錯誤', why: '操作有紀律。可以試試更長的期間，或挑戰盲測模式。' });
    return out;
  }
  async function settle() {
    const nb = $('#next'); if (nb) { nb.disabled = true; nb.textContent = '結算中…'; }
    const d = D(); const v = valueAt(); const total = R.cash + v; R.eq[R.eq.length - 1] = { d, total, ix: ixAt(d) };
    const ret = total / R.cash0 - 1, ixRet = R.eq[0].ix ? ixAt(d) / R.eq[0].ix - 1 : NaN;
    let peak = 0, mdd = 0; for (const e of R.eq) { peak = Math.max(peak, e.total); mdd = Math.min(mdd, e.total / peak - 1); }
    const sells = R.orders.filter(o => o.side === 'sell' || o.side === 'cover'); const wins = sells.filter(o => o.pnl > 0).length;
    const bySig = {}; for (const o of sells) { const g = bySig[o.sig || 'n'] || (bySig[o.sig || 'n'] = { n: 0, w: 0, pnl: 0 }); g.n++; if (o.pnl > 0) g.w++; g.pnl += o.pnl; }
    const open = Object.entries(R.pos).map(([c, p]) => { const b = barAt(c, d); return { c, name: p.name, sig: p.sig, pnl: b ? b.c * p.sh - p.cost : 0 }; });
    for (const [c, x] of Object.entries(R.shorts || {})) { const b = barAt(c, d); open.push({ c, name: x.name, sig: 'x', pnl: b ? x.N - b.c * x.sh : 0 }); }
    for (const o of open) { const g = bySig[o.sig || 'n'] || (bySig[o.sig || 'n'] = { n: 0, w: 0, pnl: 0 }); g.pnl += o.pnl; g.open = (g.open || 0) + 1; }
    const best = sells.slice().sort((a, b) => b.pnl - a.pnl)[0], worst = sells.slice().sort((a, b) => a.pnl - b.pnl)[0];
    const sysRet = await sysBench().catch(() => null);
    const sum = { at: new Date().toISOString(), from: R.days[0], to: d, n: R.i + 1, cash0: R.cash0, total: Math.round(total), ret, ixRet, mdd, trades: R.orders.length, sysRet, blind: R.blind, mode: R.mode || 'gm' };
    const H = LS.get('rp:hist', []); H.push({ ...sum, id: R.id }); LS.set('rp:hist', H.slice(-50));
    R.done = true; R.result = { ...sum, wins, sells: sells.length, bySig, best, worst }; save();
    // 存到伺服器（管理者看得到）
    R.result.review = teacher(R.result);
    clearTimeout(SYNC);
    try { await apiPost({ action: 'replay_save', id: R.srvId || null, result: { ...R.result, blind: R.blind, challenge: R.challenge, orders: R.orders } }); R.result.saved = true; } catch (e) { R.result.saved = false; R.result.saveErr = e.message; }
    save();
    if (R.tasks) LS.set('rp:tasksDone', true);
    renderResult();
  }
  function keepResult() { // 結算畫面存一份在這台裝置，之後從「練習紀錄」可以再打開（最多留 20 份）
    try { const el = document.querySelector('.rpres'); if (!el || !R) return; const key = 'rp:res:' + R.id; localStorage.setItem(key, el.outerHTML.replace(/<p><button id="again"[\s\S]*?<\/p>/, '').replace(/<button id="resave"[^>]*>[^<]*<\/button>/, ''));
      const keys = LS.get('rp:resKeys', []).filter(k => k !== key); keys.push(key); while (keys.length > 20) localStorage.removeItem(keys.shift()); LS.set('rp:resKeys', keys); } catch (e) {}
  }
  // 練習紀錄：這台裝置的＋伺服器的，點「看結果」打開當時的結算畫面
  async function renderRecords() {
    const playing = R && !R.done; $('#rpInfo').textContent = '｜練習紀錄';
    const local = LS.get('rp:hist', []).slice().reverse();
    let srv = []; try { srv = (await apiGet('?replays=1')).rows.filter(h => h.status !== 'playing'); } catch (e) {}
    const rows = local.map(h => ({ at: h.at, from: h.from, to: h.to, n: h.n, cash0: h.cash0, total: h.total, ret: h.ret, ixRet: h.ixRet, trades: h.trades, key: h.id && localStorage.getItem('rp:res:' + h.id) ? 'rp:res:' + h.id : null }));
    for (const h of srv) if (!rows.some(r => r.from === h.from_d && r.to === h.to_d && Math.abs(r.total - +h.total) < 2)) rows.push({ at: h.created_at, from: h.from_d, to: h.to_d, n: h.n, cash0: +h.cash0, total: +h.total, ret: +h.ret, ixRet: +h.ix_ret, trades: h.trades, srv: h.id });
    rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    $('#rp').innerHTML = `<section class="block"><h2>我的練習紀錄 <span class="count">${rows.length ? rows.length + ' 次' : ''}</span></h2>
      <p>${playing ? '<button id="back" class="rpgo">◀ 回到練習（進度都在）</button>' : '<button id="back" class="rpgo">開始新的練習 ▶</button>'}</p>
      ${rows.length ? `<div class="scroll"><table class="tbl mct"><tr><th>結算日</th><th>期間</th><th>天數</th><th>起始</th><th>結束</th><th>報酬</th><th>同期大盤</th><th>交易</th><th></th></tr>${rows.map((h, k) => `<tr><td>${esc(String(h.at).slice(0, 10))}</td><td>${esc(h.from)} ～ ${esc(h.to)}</td><td>${h.n}</td><td>${fmt(h.cash0, 0)}</td><td>${fmt(h.total, 0)}</td><td class="${cls(h.ret)}">${pct(h.ret, 2)}</td><td class="${cls(h.ixRet)}">${pct(h.ixRet, 2)}</td><td>${h.trades}</td><td>${h.key || h.srv ? `<button class="small" data-rec="${k}">看結果</button>` : '<span class="muted small">這筆沒有留明細</span>'}</td></tr>`).join('')}</table></div>` : '<p class="muted">還沒有完成的練習。</p>'}
      <p class="muted small">完整的結算畫面存在這台裝置（最近 20 次）；換裝置時會顯示伺服器上的成績和每筆交易。</p></section>`;
    $('#back').onclick = async () => { if (playing) { await month(D().slice(0, 7)); renderDay(); } else { localStorage.removeItem('rp:cur'); R = null; renderSetup(); } window.scrollTo({ top: 0 }); };
    document.querySelectorAll('[data-rec]').forEach(b => b.onclick = () => { const h = rows[+b.dataset.rec]; const html = h.key && localStorage.getItem(h.key);
      if (html) { $('#rp').innerHTML = `<p><button id="toRec" class="ghost">◀ 回到練習紀錄</button></p>` + html; $('#toRec').onclick = renderRecords; window.scrollTo({ top: 0 }); } else viewReplay(h.srv); });
  }
  function renderResult() {
    const X = R.result; $('#rpInfo').textContent = '｜結算';
    const beat = X.ret - X.ixRet;
    const tip = !X.trades ? '這段期間你都沒有交易。練習的重點是做決定：下一次試著照「今天建議的操作」和紅色波段買點下單看看。'
      : beat > 0.02 ? '你贏過大盤，做得好！回頭看看賺最多的那筆是怎麼決定的，下次可以照同樣的方法。'
      : beat < -0.02 ? '這次輸給大盤。看看下面的「照什麼買的」：如果自己判斷的賠比較多，下次多照系統的波段買點，並且單檔不要超過 30%。'
      : '和大盤差不多。可以試試更長的期間（3 個月或 6 個月），波段買點需要時間發揮。';
    $('#rp').innerHTML = `<section class="block rpres"><h2>練習結算</h2>
      <p class="muted">${esc(X.from)} ～ ${esc(X.to)}，共 ${X.n} 個交易日｜${X.mode === 'basic' ? '一般看盤' : '股脈系統'}</p>
      <div class="vtsum"><div><span class="muted small">結束資金</span><b>${fmt(X.total, 0)}</b><span class="muted small">起始 ${fmt(X.cash0, 0)}</span></div>
        <div><span class="muted small">你的報酬</span><b class="${cls(X.ret)}">${pct(X.ret, 2)}</b><span class="muted small">賺賠 ${fmt(X.total - X.cash0, 0)}</span></div>
        <div><span class="muted small">同期大盤</span><b class="${cls(X.ixRet)}">${pct(X.ixRet, 2)}</b><span class="small ${cls(beat)}">${beat >= 0 ? '贏' : '輸'}大盤 ${pct(Math.abs(beat), 2).replace('+', '')}</span></div>
        <div><span class="muted small">最大回落</span><b class="dnc">${pct(X.mdd, 1)}</b><span class="muted small">從最高點跌最多</span></div></div>
      ${X.sysRet != null && X.mode === 'basic' ? `<p class="rpsys">📊 你這次用<b>一般看盤</b>。同一段期間如果用<b>股脈系統</b>（完全照波段買點）操作：<b class="${cls(X.sysRet)}">${pct(X.sysRet, 2)}</b>（你 ${pct(X.ret, 2)}，${X.ret >= X.sysRet ? '你比較好 👍' : '照股脈系統比較好，下次可以選「股脈系統」模式試試'}）</p>` : ''}${X.sysRet != null && X.mode !== 'basic' ? `<p class="rpsys">📊 同一段期間<b>完全照系統波段買點</b>操作：<b class="${cls(X.sysRet)}">${pct(X.sysRet, 2)}</b>（你 ${pct(X.ret, 2)}，${X.ret >= X.sysRet ? '你比較好 👍' : '照系統比較好'}）</p>` : ''}
      <div id="eqc" class="eqc"></div><p class="muted small">紫線：你的總資產；灰虛線：同樣的錢放大盤。</p>
      <p class="small ${X.saved === false ? 'err' : 'muted'}">${X.saved === false ? `成績還沒存到伺服器，只存在這台裝置。<button id="resave" class="small">重新存檔</button>` : '成績已存檔，管理者看得到。'}</p>
      <p class="rptip">💡 ${esc(tip)}</p>
      ${X.blind ? `<p class="rpsys">🔓 盲測揭曉：這段其實是 <b>${esc(X.from)} ～ ${esc(X.to)}</b></p>` : ''}
      ${(X.review || []).length ? `<h3>老師講評</h3><div class="rvw">${X.review.map(x => `<div class="adv a-yellow"><div class="at"><b>${esc(x.t)}</b></div><p class="small">${esc(x.why)}</p></div>`).join('')}</div>` : ''}
      <h3>照什麼買的，各自賺賠</h3>${Object.keys(X.bySig).length ? `<div class="scroll"><table class="tbl mct"><tr><th>買進時是</th><th>已賣出</th><th>賺錢比例</th><th>還持有</th><th>損益合計（含未賣出）</th></tr>${Object.entries(X.bySig).map(([k, g]) => `<tr><td>${SIGN[k] || k}</td><td>${g.n} 筆</td><td>${g.n ? Math.round(g.w / g.n * 100) + '%' : '—'}</td><td>${g.open || 0} 檔</td><td class="${cls(g.pnl)}">${fmt(g.pnl, 0)}</td></tr>`).join('')}</table></div>` : '<p class="muted">沒有交易。</p>'}
      ${X.best ? `<p class="small">賺最多：${esc(X.best.name)} ${fmt(X.best.pnl, 0)}（${esc(X.best.d)} 賣出）｜賠最多：${esc(X.worst.name)} ${fmt(X.worst.pnl, 0)}（${esc(X.worst.d)} 賣出）</p>` : ''}
      <h3>交易回顧</h3>${R.orders.length ? `<div class="scroll"><table class="tbl mct"><tr><th>日期</th><th>股票</th><th>買賣</th><th>價格</th><th>結果</th><th>當時的想法</th></tr>${R.orders.map(o => { let res = ''; if (o.side === 'sell' || o.side === 'cover') res = `<b class="${cls(o.pnl)}">${fmt(o.pnl, 0)}</b>（抱 ${o.held ?? '?'} 個交易日）`; else { // 買進那筆的結果：到下一次買同一檔之前，賣出的損益合計；還沒賣完的用結算日收盤價算
          const opn = o.side, cls2 = opn === 'short' ? 'cover' : 'sell';
          const nb = R.orders.find(y => y.side === opn && y.code === o.code && R.orders.indexOf(y) > R.orders.indexOf(o));
          const S2 = R.orders.filter(y => y.side === cls2 && y.code === o.code && R.orders.indexOf(y) > R.orders.indexOf(o) && (!nb || R.orders.indexOf(y) < R.orders.indexOf(nb)));
          let pl = S2.reduce((a, y) => a + y.pnl, 0); const left = !nb && (opn === 'short' ? (R.shorts || {})[o.code] : R.pos[o.code]); let tail = S2.length ? `${S2.at(-1).d} 賣出` : '';
          if (left) { const b = barAt(o.code, D()); const p0 = left; if (b) { pl += opn === 'short' ? p0.N - b.c * p0.sh : b.c * p0.sh - p0.cost; tail = S2.length ? '部分賣出，其餘到期還持有' : '到期還持有（用結算日收盤價算）'; } }
          const base = o.px * o.sh + (o.fee || 0); res = `<b class="${cls(pl)}">${fmt(pl, 0)}</b>（${pct(pl / base)}，${tail}）`; }
        return `<tr><td>${esc(o.d)}</td><td>${esc(o.name)}</td><td>${SDL[o.side] || ''}${o.side === 'buy' ? `<span class="muted small"> ${SIGN[o.sig] || ''}</span>` : ''}</td><td>${fmt(o.px)}</td><td>${res}</td><td class="muted">${esc(o.note || '')}</td></tr>`; }).join('')}</table></div><p class="muted small">回頭看「當時的想法」和結果：哪些判斷是對的、哪些是衝動？下次下單時寫下理由，回顧會更有用。</p>` : ''}
      <p><button id="again" class="rpgo">再練一次 ▶</button> <button id="recs2" class="ghost">看練習紀錄</button></p></section>`;
    const rs = $('#resave'); if (rs) rs.onclick = async () => { rs.disabled = true; rs.textContent = '存檔中…'; try { await apiPost({ action: 'replay_save', id: R.srvId || null, result: { ...R.result, blind: R.blind, challenge: R.challenge, orders: R.orders } }); R.result.saved = true; save(); renderResult(); } catch (e) { rs.disabled = false; rs.textContent = '重新存檔'; alert('存檔失敗：' + e.message); } };
    drawEq(); keepResult(); $('#recs2').onclick = () => renderRecords(); $('#again').onclick = async () => { if (!await ask('再練一次？', '<p>這次的成績已經存好了，會回到開始畫面。</p>', '再練一次')) return; localStorage.removeItem('rp:cur'); R = null; renderSetup(); window.scrollTo({ top: 0 }); };
  }
  function drawEq() {
    const el = $('#eqc'); if (!el || R.eq.length < 2) return; const E = R.eq; const W = el.clientWidth || 600, H = 180, m = { l: 8, r: 52, t: 8, b: 18 };
    const base = R.cash0, ix0 = E[0].ix; const pts = E.map((e, i) => ({ i, d: e.d, a: e.total, b: ix0 && e.ix ? base * e.ix / ix0 : null }));
    const vals = pts.flatMap(p => [p.a, p.b]).filter(Number.isFinite); const lo = Math.min(...vals) * 0.995, hi = Math.max(...vals) * 1.005;
    const X = i => m.l + (W - m.l - m.r) * i / (pts.length - 1), Y = v => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo || 1));
    const line = k => pts.filter(p => Number.isFinite(p[k])).map((p, j) => `${j ? 'L' : 'M'}${X(p.i).toFixed(1)},${Y(p[k]).toFixed(1)}`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="練習期間總資產與大盤比較"><path d="${line('b')}" fill="none" stroke="#64748b" stroke-dasharray="4 3" stroke-width="1.4"/><path d="${line('a')}" fill="none" stroke="#a78bfa" stroke-width="2.2"/><text x="${m.l}" y="${H - 4}" fill="#8391a3" font-size="10">${esc(pts[0].d)}</text><text x="${W - m.r}" y="${H - 4}" fill="#8391a3" font-size="10" text-anchor="end">${esc(pts.at(-1).d)}</text></svg>`;
  }

  // ---------- 新手任務 ----------
  function taskHtml() {
    const T = R.tasks; const L = [['chart', BASIC() ? '點任一檔的名稱，看它到今天為止的 K 線、均線和法人' : '按任一檔的「K線」，看它到今天為止的走勢'], ['buy', BASIC() ? '從排行榜或族群挑一檔，看完 K 線後買進' : '照「今天建議的操作」或紅色波段買點，買進一檔'], ['next', '按「下一天 ▶」，看看隔天的變化'], ['sell', '在「我的持股」賣出一檔（或照建議賣）']];
    const n = L.filter(([k]) => T[k]).length;
    return `<section class="block rptask" id="tTask"><h2>新手任務 <span class="muted small">${n} / 4</span></h2><ul>${L.map(([k, t]) => `<li class="${T[k] ? 'ok' : ''}">${T[k] ? '✅' : '⬜'} ${esc(t)}</li>`).join('')}</ul>${n === 4 ? '<p>🎉 全部完成！你已經會用歷史練習了。接下來就一天一天照自己的判斷操作，練完會結算成績。<button id="taskok" class="small">收起任務</button></p>' : ''}</section>`;
  }
  function taskRefresh() { const el = $('#tTask'); if (el) { el.outerHTML = taskHtml(); const b = $('#taskok'); if (b) b.onclick = closeTasks; } }
  function closeTasks() { R.tasks = null; LS.set('rp:tasksDone', true); save(); renderDay(); }
  document.addEventListener('click', e => { if (e.target.id === 'taskok') closeTasks(); });

  // ---------- 對話框 ----------
  function ask(title, html, okText = '確定', danger) {
    return new Promise(res => {
      const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">${html}</div><div class="vtbtns">${okText === '知道了' ? '' : '<button class="ghost" data-x="0">取消</button>'}<button class="${danger ? 'danger' : ''}" data-x="1">${esc(okText)}</button></div></div>`;
      const done = v => { d.remove(); res(v); };
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); else if (e.target === d) done(false); };
      document.body.appendChild(d); d.querySelector('[data-x="1"]').focus();
    });
  }
  let QNOTE = '', QSTOP = null, QTP = null;
  function askNext(html) {
    return new Promise(res => {
      const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox" role="dialog" aria-modal="true"><h3>進入下一天？</h3><div class="vtbody">${html}<label class="small muted"><input type="checkbox" id="nask"> 這段練習之後不要再問（「下一天」按鈕旁可以恢復）</label></div><div class="vtbtns"><button class="ghost" data-x="0">再想想</button><button data-x="1">進入下一天 ▶</button></div></div>`;
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (!b) { if (e.target === d) { d.remove(); res(false); } return; } const ok = b.dataset.x === '1'; if (ok && d.querySelector('#nask').checked) { R.skipNextAsk = true; save(); } d.remove(); res(ok); };
      document.body.appendChild(d); d.querySelector('[data-x="1"]').focus();
    });
  }
  function askQty(title, px, defSh, side, maxSh) {
    return new Promise(res => {
      const d = document.createElement('div'); d.className = 'vtmodal'; const lot = defSh >= 1000 && defSh % 1000 === 0;
      d.innerHTML = `<div class="vtbox" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">
        <p>成交價：<b>${fmt(px)}</b>（今天收盤價，模擬下午 1 點接近收盤時${{ buy: '買進', sell: '賣出', short: '放空', cover: '回補' }[side]}）</p>
        <label class="tq">數量 <input id="qn" type="number" min="1" step="1" value="${lot ? defSh / 1000 : defSh}"><select id="qu" class="sel"><option value="lot" ${lot ? 'selected' : ''}>張</option><option value="share" ${lot ? '' : 'selected'}>股（零股）</option></select></label>
        ${side === 'buy' ? `<div class="qst"><label>停損價 <input id="qstop" type="number" step="0.01" value="${(Math.round(px * 0.9 * 100) / 100)}"></label><label>停利價 <input id="qtp" type="number" step="0.01" placeholder="不設"></label><span class="muted small">碰到的那天會提醒你（預設停損 −10%）</span></div>` : ''}
        <p id="qcalc" class="small"></p><input id="qnote" class="tnote" maxlength="120" placeholder="${{ buy: '為什麼買？', sell: '為什麼賣？', short: '為什麼放空？', cover: '為什麼回補？' }[side]}（選填，結算時會幫你回顧）" style="width:100%"></div><div class="vtbtns"><button class="ghost" data-x="0">取消</button><button data-x="1">${{ buy: '確認買進', sell: '確認賣出', short: '確認放空', cover: '確認回補' }[side]}</button></div></div>`;
      const shOf = () => Math.max(0, Math.round(+d.querySelector('#qn').value || 0)) * (d.querySelector('#qu').value === 'lot' ? 1000 : 1);
      const calc = () => { const sh = shOf(), amt = sh * px; if (side === 'short' || side === 'cover') { const N = amt - fee(amt) - tax(amt) - Math.round(amt * BORROW); d.querySelector('#qcalc').innerHTML = side === 'short' ? `${fmt(sh, 0)} 股，保證金約 <b>${fmt(N * MARGIN, 0)}</b> 元（九成），扣手續費、證交稅、借券費｜現金 ${fmt(R.cash, 0)}` : `${fmt(sh, 0)} 股｜目前放空 ${fmt(maxSh, 0)} 股`; return; } d.querySelector('#qcalc').innerHTML = side === 'buy' ? `${fmt(sh, 0)} 股，約需 <b>${fmt(amt + fee(amt), 0)}</b> 元（含手續費）｜買後現金 ${fmt(R.cash - amt - fee(amt), 0)}` : `${fmt(sh, 0)} 股，約拿回 <b>${fmt(amt - fee(amt) - tax(amt), 0)}</b> 元（扣手續費、證交稅）｜持有 ${fmt(maxSh, 0)} 股`; };
      d.querySelector('#qn').oninput = calc; d.querySelector('#qu').onchange = calc; calc();
      const done = v => { d.remove(); res(v); };
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (!b) { if (e.target === d) done(0); return; } if (b.dataset.x === '0') return done(0); const sh = shOf(); if (!sh) return; if (maxSh && sh > maxSh) { d.querySelector('#qcalc').innerHTML = `<span class="err">最多只能賣 ${fmt(maxSh, 0)} 股</span>`; return; } QNOTE = d.querySelector('#qnote').value.trim(); const st = d.querySelector('#qstop'), tp = d.querySelector('#qtp'); QSTOP = st ? +st.value || null : null; QTP = tp ? +tp.value || null : null; done(sh); };
      document.body.appendChild(d); d.querySelector('#qn').focus();
    });
  }

  // ---------- 新手教學（一步一步帶） ----------
  const INTRO_TOUR = [
    { t: '歡迎來到「歷史練習」', b: '這裡可以用<b>過去真實的股價</b>練習操作，不用花真的錢。<br>系統會帶你回到過去某一天，你只看得到「那一天為止」的資料，就像真的活在那天一樣。' },
    { t: '練習怎麼進行？', b: '① 每天看系統給的「今天建議的操作」和「今日買點」<br>② 按「K線」看走勢，自己決定要不要買、要不要賣<br>③ 決定好了按「下一天 ▶」<br>④ 一天一天過，到期後結算你賺了多少、有沒有贏過大盤' },
    { t: '成交規則', b: '買賣都用<b>當天收盤價</b>成交（模擬上班族下午 1 點左右下單）。<br>手續費 0.1425%、賣出證交稅 0.3% 都會扣。漲停買不到、跌停賣不掉。' },
    { t: '先選設定', b: '第一次建議選 <b>1 個月</b>、<b>隨機</b>、<b>10 萬</b>。<br>開始後會有「新手任務」帶你一步一步做。', sel: '.rpsetup' },
  ];
  const BASIC_TOUR = [
    { t: '一般看盤模式', b: '這個模式不用股脈系統：沒有三條線、沒有買賣點，也沒有操作建議，全部自己判斷，就像平常用看盤軟體一樣。', sel: '#tTop' },
    { t: '這是你的「今天」', b: '上面是今天的日期、大盤、你的總資產和報酬。今天的事做完就按「下一天 ▶」。', sel: '#tTop' },
    { t: '排行榜', b: '每天收盤的成交值、漲跌幅、外資和投信買賣超排行。點名字就會在上面畫出 K 線，按「買進」用當天收盤價買。', sel: '#tRank' },
    { t: '個股走勢', b: '一般的紅黑 K、均線、成交量。圖上方可以勾 5／10／20／60／120／240 日均線和布林通道，切換 KD、MACD、RSI，下面還有三大法人和融資融券。圖只畫到今天，看不到未來。', sel: '#tChart' },
    { t: '自己挑股票', b: '選一個族群，把整個族群的股票列出來慢慢看。', sel: '#tPick' },
    { t: '結算', b: '練習結束時，除了和大盤比，也會告訴你「同一段期間如果照股脈系統的波段買點操作」會是多少，可以比較看看。', sel: '#tTop' },
  ];
  const DAY_TOUR = [
    { t: '這是你的「今天」', b: '上面顯示今天的日期、第幾天、大盤狀況，還有你的總資產和報酬。右邊的「下一天 ▶」是最重要的按鈕：今天的事做完就按它。', sel: '#tTop' },
    { t: '新手任務', b: '照這 4 個任務做一遍，你就會了。做完會自動打勾。', sel: '#tTask' },
    { t: '今天建議的操作', b: '系統每天會告訴你今天該做什麼：要不要減碼、波段到期該賣、有沒有買點可以用現金買。按「為什麼？」看原因。', sel: '#tAdv' },
    { t: '今日買點', b: '這是那天收盤後系統選出的股票。<b>紅色「波段買點」</b>和<b>橘色「短線買點」</b>是回測有效的；灰色的回測和隨便買差不多，可以練習判斷。<br>上面的按鈕可以篩選類型。', sel: '#tBuy' },
    { t: '看 K 線再決定', b: '每檔都有「K線」按鈕，會畫出這檔到今天為止的走勢和三條線。看不到未來，就像真的一樣。K 棒顏色：紅＝多頭強、青＝多頭整理、桃紅＝空頭反彈、綠＝空頭；換顏色那天有 ▲／▼ 轉折箭頭和價格，左上角六顆星是多空格局（月季半年年均線）。<br>決定要買就按「買進」，輸入張數確認。', sel: '#tBuy' },
    { t: '我的持股', b: '買進後會出現在這裡：成本、今天收盤、損益、抱了幾天。波段買點建議抱滿 40 個交易日。想賣就按「賣出」。', sel: '#tPos' },
    { t: '開始吧！', b: '先試著完成新手任務的第一步：在今日買點按一檔的「K線」。<br>隨時可以按上方紫色條的「教學」再看一次。' },
  ];
  function tour(steps) {
    let k = 0; const ov = document.createElement('div'); ov.className = 'tuov'; document.body.appendChild(ov);
    const show = () => {
      document.querySelectorAll('.tuhl').forEach(e => e.classList.remove('tuhl'));
      const s = steps[k]; const el = s.sel ? $(s.sel) : null;
      if (el) { el.classList.add('tuhl'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      ov.innerHTML = `<div class="tubox"><div class="muted small">新手教學 ${k + 1} / ${steps.length}</div><h3>${s.t}</h3><p>${s.b}</p><div class="vtbtns"><button class="ghost" data-t="skip">${k === steps.length - 1 ? '' : '跳過'}</button>${k ? '<button class="ghost" data-t="prev">上一步</button>' : ''}<button data-t="next">${k === steps.length - 1 ? '開始' : '下一步'}</button></div></div>`;
      ov.querySelector('[data-t="skip"]').style.visibility = k === steps.length - 1 ? 'hidden' : '';
    };
    ov.onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; const t = b.dataset.t; if (t === 'next' && k < steps.length - 1) { k++; show(); } else if (t === 'prev') { k--; show(); } else { ov.remove(); document.querySelectorAll('.tuhl').forEach(x => x.classList.remove('tuhl')); } };
    show();
  }

  boot();
})();
