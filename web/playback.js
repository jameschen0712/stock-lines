// 操作回放：選一檔股票和期間，K 線一天一根長出來，照股脈的買賣規則自動操作，買賣當下停下來說明原因。
// 規則：波段買點（訊號日收盤買、抱 40 個交易日收盤賣）、短線買點 A／B／P（隔天開盤買、停利 5%／3%、最多 20 個交易日）。
// 突破新高（目前唯一保留的策略）：
//   單一股票＝和個股走勢圖上的「買／賣」同一套（伺服器 functions/api/lines.js 的 brkCalc 算好的 brk.b／brk.s／brk.sw，只看這檔的 K 線、不含大盤濾網）；這裡不自己判斷買賣點，只負責算錢和說明。
//   全市場＝模擬帳號那一套（含大盤濾網：加權在 60 日線上才買、跌破 120 日線 3% 全賣；沒有急跌買進）；買賣點預先算在 data/cand/brk/*.json，規則改了要重跑 tools/brk_cand_rules.mjs。
// 一次只持有一筆；資金 100 萬；扣手續費 0.1425%（最低 20 元）、賣出證交稅 0.3%。
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const fee = a => Math.max(20, Math.round(a * 0.001425)), tax = a => Math.round(a * 0.003);
  const CAP = 1000000;
  const RN = { A: '強勢股急殺', B: '超跌跳空', P: '恐慌反轉日' }, TP = { A: 0.05, B: 0.03, P: 0.05 };
  const HOW = { A: '近一個月漲幅排在前 20% 的強勢股，卻跌到 26 日均線下 10% 以上', B: '跌到 26 日均線下 10% 以上、大盤在 60 日線下，當天最低價還高於前一天最高價（跳空沒回補）', P: '同一天 30 檔以上股票超跌後一起收長紅（恐慌反轉日），這檔是成交值最大的前 10 檔' };
  const STAT = { A: '回測 337 筆，勝率 95%，平均 +4.2%，最差 −18%', B: '回測 1,353 筆，勝率 97%，平均 +2.1%，最差 −33%', P: '回測 158 筆，勝率 96%，平均 +4.3%，最差 −18%' };
  const SELLN = { top: '高檔爆量長黑', fade: '過熱後轉弱', hot: '過熱' }; // 伺服器只回傳 top（風險提醒，不是賣點）

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); init(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  function ask(title, html, okText = '繼續', noText = '暫停在這裡') {
    return new Promise(res => {
      const d = document.createElement('div'); d.className = 'vtmodal';
      d.innerHTML = `<div class="vtbox" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="vtbody">${html}</div><div class="vtbtns"><button class="ghost" data-x="0">${esc(noText)}</button><button data-x="1">${esc(okText)}</button></div></div>`;
      const done = v => { d.remove(); res(v); };
      d.onclick = e => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === '1'); };
      document.body.appendChild(d); d.querySelector('[data-x="1"]').focus();
    });
  }

  const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const monthsAgo = m => { const t = new Date(Date.now() + 8 * 3600e3); t.setUTCMonth(t.getUTCMonth() - m); return t.toISOString().slice(0, 10); };
  function init() {
    const [code0, st0] = decodeURIComponent(location.hash.slice(1) || '').split(':');
    $('#pbStrat').value = STRATS[st0] ? st0 : (STRATS[localStorage.getItem('pbStrat')] ? localStorage.getItem('pbStrat') : 'brk');
    $('#pbCode').value = code0 || localStorage.getItem('pbCode') || '2454'; $('#pbFrom').value = localStorage.getItem('pbFrom') || monthsAgo(6); $('#pbTo').value = localStorage.getItem('pbTo') || today();
    // 改期間：快速鍵或日期一改，已經在播的就直接用新期間重新開始
    const rerun = () => { localStorage.setItem('pbFrom', $('#pbFrom').value); localStorage.setItem('pbTo', $('#pbTo').value); if (D || PF) (MODE === 'pf' ? startPF() : start()); };
    document.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { $('#pbFrom').value = monthsAgo(+b.dataset.q); $('#pbTo').value = today(); rerun(); });
    let rt; const later = () => { clearTimeout(rt); rt = setTimeout(() => { const a = $('#pbFrom').value, b = $('#pbTo').value; if (a >= '2015-01-01' && b > a && b <= '2099-12-31') rerun(); }, 1200); };
    $('#pbFrom').addEventListener('change', later); $('#pbTo').addEventListener('change', later);
    // 股票：代號或中文名稱都可以搜尋
    let STK = [], SL = [], SI = -1;
    (async () => { for (let f = 0; ; f += 1000) { const { data } = await sb.from('stocks').select('code,name,market').order('code').range(f, f + 999); STK.push(...(data || [])); if (!data || data.length < 1000) break; } })().catch(() => {});
    const sug = () => { const q = $('#pbCode').value.trim(), ul = $('#pbSugg'); if (!q || /^\d{4,6}$/.test(q) && STK.some(s => s.code === q)) { ul.classList.add('hidden'); return; }
      const ql = q.toLowerCase(); SL = STK.filter(s => s.code.toLowerCase().startsWith(ql) || (s.name || '').includes(q)).slice(0, 10); SI = SL.length ? 0 : -1;
      ul.innerHTML = SL.map((s, i) => `<li data-i="${i}" class="${i === SI ? 'on' : ''}"><span class="code">${esc(s.code)}</span><span>${esc(s.name)}</span><span class="mk">${s.market === 'TWSE' ? '上市' : s.market === 'IDX' ? '指數' : '上櫃'}</span></li>`).join('') || '<li class="muted">找不到這檔股票</li>'; ul.classList.remove('hidden'); };
    const pick = s => { if (!s) return; $('#pbCode').value = s.code; $('#pbSugg').classList.add('hidden'); };
    $('#pbCode').addEventListener('input', sug);
    $('#pbCode').addEventListener('keydown', e => { const ul = $('#pbSugg'); if (ul.classList.contains('hidden')) { if (e.key === 'Enter') { e.preventDefault(); start(); } return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!SL.length) return; SI = (SI + (e.key === 'ArrowDown' ? 1 : -1) + SL.length) % SL.length; [...ul.children].forEach((li, i) => li.classList.toggle('on', i === SI)); }
      if (e.key === 'Enter') { e.preventDefault(); pick(SL[SI]); } if (e.key === 'Escape') ul.classList.add('hidden'); });
    $('#pbSugg').addEventListener('mousedown', e => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); pick(SL[+li.dataset.i]); } });
    $('#pbCode').addEventListener('blur', () => setTimeout(() => $('#pbSugg').classList.add('hidden'), 150));
    window.__pbResolve = () => { const q = $('#pbCode').value.trim(); if (/^[0-9A-Za-z]{4,6}$/.test(q)) return q.toUpperCase(); const m = STK.find(s => s.name === q) || STK.find(s => (s.name || '').includes(q)); return m ? m.code : q; };
    $('#pbStrat').addEventListener('change', () => { $('#fSlots').value = '10'; });
    $('#pbGo').onclick = () => MODE === 'pf' ? startPF() : start();
    const setMode = m => { MODE = m; document.querySelectorAll('[name=pbm]').forEach(r => { r.checked = r.value === m; r.parentElement.classList.toggle('on', r.value === m); });
      $('#pbCodeL').classList.toggle('hidden', m === 'pf');
      $('#pbFilt').classList.toggle('hidden', m !== 'pf');
      $('#pbModeNote').textContent = m === 'pf' ? '系統每天收盤從全市場整理出符合策略的股票，自己決定買哪幾檔、每檔放多少錢（總資產的 1/10，可買零股），最多同時 10 檔。用模擬帳號那一套規則（含大盤濾網，沒有急跌買進）。' : '看一檔股票照策略怎麼買賣：和個股走勢圖上的買／賣同一套（只看這檔的 K 線，不含大盤濾網）。'; localStorage.setItem('pbMode', m); };
    document.querySelectorAll('[name=pbm]').forEach(r => r.onchange = () => setMode(r.value));
    try { const f = JSON.parse(localStorage.getItem('pbFilt') || 'null'); if (f) { $('#fMk').value = f.mk || ''; $('#fChp').value = f.chp || 1; $('#fVal').value = f.val || 0; $('#fPrice').value = f.price || ''; $('#fMa6').checked = !!f.ma6; $('#fVol').checked = !!f.vol; $('#fHot').checked = !!f.hot; $('#fSlots').value = f.slots || 10; (f.who || []).forEach(w => { const x = document.querySelector(`[data-fch="${w}"]`); if (x) x.checked = true; }); } } catch (e) {}
    $('#fFit').onclick = () => { const P = (STRATS[$('#pbStrat').value] || {}).preset; $('#fReset').onclick(); if (!P) { $('#fFitMsg').textContent = '這個策略沒有特別建議的類型。'; return; }
      $('#fMk').value = P.mk || ''; $('#fVal').value = String(P.val || 0); $('#fChp').value = String(P.chp || 5); (P.who || []).forEach(w => { const x = document.querySelector(`[data-fch="${w}"]`); if (x) x.checked = true; }); $('#fFitMsg').textContent = '已套用建議條件。'; };
    $('#fReset').onclick = () => { document.querySelectorAll('#pbFilt input[type=checkbox]').forEach(x => x.checked = false); $('#fMk').value = ''; $('#fVal').value = '0'; $('#fPrice').value = ''; $('#fChp').value = '1'; $('#fSlots').value = '10'; };
    setMode(location.hash.startsWith('#:') || location.hash === '#pf' ? 'pf' : code0 ? 'one' : (localStorage.getItem('pbMode') || 'one'));
    $('#pbSpeed').oninput = () => { $('#pbSpeedV').textContent = (+$('#pbSpeed').value).toFixed(1) + ' 秒／天'; if (PLAY) { stop(); play(); } };
    document.querySelectorAll('[data-spd]').forEach(b => b.onclick = () => { $('#pbSpeed').value = b.dataset.spd; $('#pbSpeed').oninput(); });
    $('#pbPlay').onclick = () => PLAY ? stop() : play();
    $('#pbPrev').onclick = () => { stop(); go(K - 1, false); };
    $('#pbNext').onclick = () => { stop(); go(K + 1, true); };
    $('#pbFirst').onclick = () => { stop(); go(S0, false); };
    $('#pbBar').oninput = () => { stop(); go(S0 + +$('#pbBar').value, false); };
    $('#pbBar').onchange = () => { if (S0 + +$('#pbBar').value >= S1) settle(); };
    document.addEventListener('keydown', e => { if ((!D && !PF) || e.target.tagName === 'INPUT') return; if (e.key === 'ArrowRight') { stop(); go(K + 1, true); } if (e.key === 'ArrowLeft') { stop(); go(K - 1, false); } if (e.key === ' ') { e.preventDefault(); PLAY ? stop() : play(); } });
    if (MODE === 'pf' && st0) startPF(); else if (code0) start();
  }

  // ---------- 載入資料、算好整段的操作 ----------
  let RUNID = 0; let D = null, S0 = 0, S1 = 0, K = 0, PLAY = null, CH = null, EQC = null, BUSY = false, MODE = 'one', PF = null;
  let SIGS = null;
  async function signals(code) {
    if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, w: {}, built: '' }));
    const short = {}, swing = {};
    for (const [d, r] of SIGS.s[code] || []) short[d] = (short[d] || '') + r;
    for (const [d, r] of (SIGS.w || {})[code] || []) swing[d] = r;
    try { const { data } = await sb.from('daily_plan_public').select('d,buys:data->buys,swing:data->swing').gt('d', SIGS.built || '2000-01-01').order('d');
      for (const p of data || []) { for (const b of p.buys || []) if (b.code === code && !short[p.d]) short[p.d] = b.rule; for (const s of p.swing || []) if (s.code === code && !swing[p.d]) swing[p.d] = (s.rules || []).join ? s.rules.join('') : (s.rules || 'A'); } } catch (e) {}
    return { short, swing };
  }
  let STJ = null;
  async function trendSignals(code, key) { // 強勢順勢／多頭拉回：條件成立的收盤日
    if (!STJ) STJ = await fetch('data/strats.json').then(r => r.json()).catch(() => ({ dates: '', mom: {}, pull: {} }));
    const D = STJ.dates.split(',').map(x => '20' + x.slice(0, 2) + '-' + x.slice(2, 4) + '-' + x.slice(4)); const on = new Set();
    const R = (STJ[key] || {})[code] || []; for (let j = 0; j < R.length; j += 2) for (let k = R[j]; k <= R[j] + R[j + 1]; k++) on.add(D[k]);
    const built = D.at(-1) || '2000-01-01';
    try { const { data } = await sb.from('daily_plan_public').select('d,strat:data->strat').gt('d', built).order('d'); for (const p of data || []) if (p.strat && (p.strat[key] || []).some(x => x.code === code)) on.add(p.d); } catch (e) {}
    return on;
  }
  async function start() {
    if (window.__pbResolve) $('#pbCode').value = window.__pbResolve();
    const code = $('#pbCode').value.trim().toUpperCase(), from = $('#pbFrom').value, to = $('#pbTo').value, SK = $('#pbStrat').value;
    if (!/^[0-9A-Z]{4,6}$/.test(code)) { alert('找不到這檔股票，請輸入代號或名稱，例如 2454、聯發科'); return; }
    if (!from || !to || from >= to) { alert('請選開始和結束日期（開始要早於結束）'); return; }
    stop(); $('#pbGo').disabled = true; $('#pbGo').textContent = '讀取中…'; let redo = false;
    try {
      localStorage.setItem('pbCode', code); localStorage.setItem('pbStrat', SK); history.replaceState(null, '', '#' + code + (SK !== 'safe' ? ':' + SK : ''));
      const my = ++RUNID; const [J, sig, st] = await Promise.all([LinesAPI(sb, code, { tf: 'd' }), SK === 'safe' ? signals(code) : SK === 'brk' ? null : trendSignals(code, SK), sb.from('stocks').select('name').eq('code', code).maybeSingle()]);
      if (my !== RUNID) return; if (!J.rows || J.rows.length < 100) throw new Error('這檔資料不足');
      const rows = J.rows; let s0 = rows.findIndex(r => r.d >= from); let s1 = -1; for (let i = rows.length - 1; i >= 0; i--) if (rows[i].d <= to) { s1 = i; break; }
      if (s0 < 0 || s1 < s0 + 5) throw new Error('這段期間沒有足夠的交易日');
      s0 = Math.max(s0, 60);
      D = { code, name: (st.data && st.data.name) || code, rows, L: J.L, idx: J.idx.map(v => v ?? undefined), sells: J.sells || {}, sig, SK, brk: J.brk || { b: {}, s: {}, sw: {} } };
      PF = null; $('#pbHoldW').classList.add('hidden'); $('#pbLegHold').classList.remove('hidden');
      S0 = s0; S1 = s1; SK === 'safe' ? simulate() : simulateTrend();
      $('#pbMain').classList.remove('hidden'); $('#pbName').textContent = `${D.name} ${code}｜${STRATS[SK].name}`;
      $('#pbBar').max = S1 - S0; $('#pbBar').value = 0;
      if (!CH) CH = new Chart($('#pbCv'), i => info(i));
      K = S0; render(); $('#pbMain').scrollIntoView({ behavior: 'smooth' });
      if (D.pre) { // 突破新高：K 線圖在期間開始前就買了、還沒賣。回放只做期間內出現的買點，所以先講清楚，並讓使用者一鍵從那個買點開始看
        const sx = Object.keys(D.brk.s || {}).sort().find(d => d > D.pre), can = rows.findIndex(r => r.d === D.pre) >= 60;
        const ok = await ask('期間開始時，照規則已經持有中', `<p>照個股走勢圖上的買賣點，這檔在 <b>${esc(D.pre)}</b> 收盤就出現買點（隔天開盤買），${sx && sx <= rows[S1].d ? `到 ${esc(sx)} 才出現賣點` : sx ? `期間結束後的 ${esc(sx)} 才出現賣點` : '到現在還沒出現賣點'}；你選的期間從 ${esc(rows[S0].d)} 開始，那時已經抱著。</p><p>回放只做<b>期間內出現的買點</b>，所以這一筆不會出現${D.trades.length ? '' : '，這段期間系統也就沒有操作'}。${can ? '想看這一筆，可以直接從那個買點開始回放。' : ''}</p>`, can ? `從 ${D.pre} 開始回放` : '知道了', can ? '照原本的期間看' : '關閉');
        if (ok && can) { $('#pbFrom').value = D.pre; localStorage.setItem('pbFrom', D.pre); redo = true; } }
      else if (!D.trades.length) await ask('這段期間沒有買點', `<p>這檔在這段期間沒有出現「${esc(STRATS[SK].name)}」的買點，所以系統不會操作，只會看到 K 線和「一直抱著」的對照。可以換一檔、換一種策略，或把期間拉長（例如近三年）。</p>`, '知道了');
    } catch (e) { alert('讀取失敗：' + (e.message || e)); }
    $('#pbGo').disabled = false; $('#pbGo').textContent = '開始回放';
    if (redo) start();
  }

  function simulate() {
    const { rows, sig, sells } = D; let cash = CAP, pos = null, pend = null; const EQ = [], LOG = [], EV = {}, TR = [], CL = [];
    const ix0 = D.idx.slice(0, S0 + 1).filter(Number.isFinite).at(-1);
    const hp = rows[S0].rc, hsh = Math.floor(CAP / (hp * 1.001425)), hcash = CAP - hp * hsh - fee(hp * hsh); const HB = { cash: hcash, pos: { i: S0, sh: hsh, px: hp } }, HL = [];
    const ev = (i, o) => { (EV[i] = EV[i] || []).push(o); };
    const buy = (i, px, kind, rule, why) => { const sh = Math.floor(cash / (px * 1.001425)); if (sh < 1) return; const cost = px * sh + fee(px * sh); cash -= cost; pos = { kind, rule, i, px, sh, cost, tp: kind === 'short' ? px * (1 + TP[rule[0]]) : null };
      TR.push({ i, side: 'buy' }); LOG.push({ i, t: '買進', px, sh, note: why.short }); ev(i, { side: 'buy', title: `買進 ${D.name}（${kind === 'swing' ? '波段買點' : '短線買點'}）`, html: why.html }); };
    const sell = (i, px, why, html) => { const amt = px * pos.sh, net = amt - fee(amt) - tax(amt); cash += net; const pnl = net + (pos.div || 0) - pos.cost, r = pnl / pos.cost;
      TR.push({ i, side: 'sell' }); LOG.push({ i, t: '賣出', px, sh: pos.sh, pnl, r, note: why }); CL.push({ r, pnl, days: i - pos.i, kind: pos.kind });
      ev(i, { side: 'sell', title: `賣出 ${D.name}：${pnl >= 0 ? '賺' : '賠'} ${fmt(Math.abs(pnl), 0)} 元（${pct(r)}）`, html: `<p>${html}</p><table class="tbl vtconf"><tr><td>買進</td><td>${esc(rows[pos.i].d)}　${fmt(pos.px)} × ${fmt(pos.sh, 0)} 股</td></tr><tr><td>賣出</td><td>${esc(rows[i].d)}　${fmt(px)}</td></tr><tr><td>持有</td><td>${i - pos.i} 個交易日</td></tr><tr><td>損益</td><td class="${cls(pnl)}">${fmt(pnl, 0)} 元（${pct(r)}，已扣手續費和證交稅）</td></tr></table>` }); pos = null; };
    for (let i = S0; i <= S1; i++) {
      const r = rows[i], d = r.d; corp(rows, i, pos, c => { cash += c; }, LOG);
      corp(rows, i, HB.pos, c => { HB.cash += c; }, HL);
      // 1. 昨天的短線訊號：今天開盤買
      if (pend && !pos) { const R = pend.rule[0]; buy(i, r.ro, 'short', pend.rule, { short: `短線（${RN[R]}）隔天開盤買，停利 ${fmt(r.ro * (1 + TP[R]))}`,
        html: `<p><b>${esc(RN[R])}</b>：昨天（${esc(rows[pend.i].d)}）收盤出現訊號——${esc(HOW[R])}。</p><p>規則是<b>今天開盤買</b>，買在 ${fmt(r.ro)}；漲到 <b>${fmt(r.ro * (1 + TP[R]))}</b>（+${TP[R] * 100}%）就賣，最多抱 20 個交易日。</p><p class="muted small">${esc(STAT[R])}。</p>` }); }
      pend = null;
      // 2. 持有中：檢查要不要賣
      if (pos) {
        const held = i - pos.i;
        if (pos.kind === 'short') {
          if (i > pos.i && r.ro >= pos.tp) sell(i, r.ro, '開盤就超過停利價，開盤賣', `今天開盤 ${fmt(r.ro)} 就已經超過停利價 ${fmt(pos.tp)}，照規則<b>開盤直接賣</b>。`);
          else if (r.rh >= pos.tp) sell(i, pos.tp, `碰到停利價 ${fmt(pos.tp)} 賣出`, `今天最高 ${fmt(r.rh)}，碰到停利價 <b>${fmt(pos.tp)}</b>，掛的停利單成交。`);
          else if (held >= 20) sell(i, r.rc, '抱滿 20 個交易日，收盤賣', `已經抱了 20 個交易日還沒碰到停利價，照規則<b>收盤賣出</b>，不再等。`);
          else if (sells[d] && sells[d].length) LOG.push({ i, t: '警示', note: `風險提醒（${sells[d].map(t => SELLN[t] || t).join('、')}，不是賣點）：之後大跌的機率比平常高，短線單照停利規則處理` });
        } else if (held >= 40) sell(i, r.rc, '波段抱滿 40 個交易日，收盤賣', `波段買點規則是<b>抱 40 個交易日收盤賣</b>，中間不停損也不停利；今天到期。`);
      }
      // 3. 今天收盤出現的買點
      const sw = sig.swing[d], sh = sig.short[d];
      if (sw || sh) {
        if (pos) LOG.push({ i, t: '略過', note: `出現${sw ? '波段' : '短線'}買點，但已經持有一筆，照規則不加碼` });
        else if (sw) { const R = [...new Set(String(sw).split(''))].filter(x => RN[x]); const nm = R.map(x => RN[x]).join('、') || '波段買點';
          buy(i, r.rc, 'swing', R.join('') || 'A', { short: `波段（${nm}）尾盤買，抱 40 個交易日`,
            html: `<p><b>波段買點：${esc(nm)}</b>。${R.map(x => esc(HOW[x])).join('；')}。</p><p>規則是<b>今天 13:00 尾盤買</b>（這裡用收盤價 ${fmt(r.rc)}），<b>抱 40 個交易日</b>後收盤賣，中間不停損、不停利，不用盯盤。</p><p class="muted small">2015–2026 回測 581 次、85% 賺錢、平均 +23%；最差一筆 −37%。實際操作建議每筆只放總資金的一成；這裡為了看得清楚，用全部資金做這一檔。</p>` }); }
        else if (i < S1) { pend = { i, rule: sh }; const R = sh[0]; LOG.push({ i, t: '訊號', note: `收盤出現短線買點（${RN[R] || sh}），明天開盤買` }); }
      }
      const eq = cash + (pos ? pos.sh * r.rc : 0); const ix = D.idx[i];
      EQ.push({ i, eq, hold: HB.cash + HB.pos.sh * r.rc, ix: Number.isFinite(ix) && ix0 ? CAP * ix / ix0 : null, pos: pos ? { ...pos } : null });
    }
    D.EQ = EQ; D.LOG = LOG; D.EV = EV; D.trades = TR; D.CL = CL;
  }

  // 強勢順勢（mom）／多頭拉回（pull）：收盤條件成立 → 隔天開盤買；出場照策略規則逐日檢查
  // 突破新高每種賣點的說明（代碼和伺服器的 brk.sw、模擬帳號的 exit 相同）：[交易紀錄用的短句, 賣出當天視窗的說明]；d＝出現賣點那天（賣出日的前一天），g＝這一筆買進後最高曾賺
  const BRKSELL = {
    m2060: d => ['月線跌破季線，開盤賣', `昨天（${esc(d)}）收盤後 20 日線跌破 60 日線（月線跌破季線），上漲趨勢結束，照規則<b>今天開盤賣</b>。`],
    weak2: (d, g) => ['賺過 30% 後 K 棒連 2 天多頭整理，開盤賣', `這一筆買進後最高曾賺 ${pct(g)}（超過 30%）；到昨天（${esc(d)}）K 棒已經連 2 天是「多頭整理」（多頭轉弱），照規則不等月線跌破季線，<b>今天開盤賣</b>。`],
    weakma: (d, g) => ['賺過 50% 後連 2 天收在 20 日線下，開盤賣', `這一筆買進後最高曾賺 ${pct(g)}（超過 50%）；到昨天（${esc(d)}）已經連 2 天收盤低於 20 日線、K 棒也不是「多頭強」，照規則不等月線跌破季線，<b>今天開盤賣</b>。`],
  };
  function simulateTrend() {
    const { rows, sig, SK } = D, ST = STRATS[SK]; let cash = CAP, pos = null, pend = null; const EQ = [], LOG = [], EV = {}, TR = [], CL = [];
    const BK = SK === 'brk' ? D.brk : null; D.pre = null;
    if (BK) { // 期間第一天之前的狀態：前一天剛出現買點 → 第一天開盤照買；更早就買了還沒賣 → 記下來（回放不補做這一筆）
      let hb = null; for (let i = 0; i < S0; i++) { const d = rows[i].d; if (BK.b[d]) hb = d; else if (BK.s[d]) hb = null; }
      if (hb && hb === rows[S0 - 1].d) pend = S0 - 1; else if (hb) { D.pre = hb; LOG.push({ i: S0, t: '說明', note: `K 線圖上 ${hb} 就出現買點、到這天還沒出現賣點（期間開始前已經持有）；回放只做期間內出現的買點，這一筆不做` }); } }
    const ix0 = D.idx.slice(0, S0 + 1).filter(Number.isFinite).at(-1);
    const hp = rows[S0].rc, hsh = Math.floor(CAP / (hp * 1.001425)), hcash = CAP - hp * hsh - fee(hp * hsh); const HB = { cash: hcash, pos: { i: S0, sh: hsh, px: hp } }, HL = [];
    const C = rows.map(r => r.c), ma = n => C.map((_, i) => i < n - 1 ? NaN : C.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n);
    const M60 = ma(60), M10 = ma(10), M20 = ma(20), IXV = D.idx, IX60 = IXV.map((_, i) => { if (i < 59) return NaN; let t = 0; for (let j = i - 59; j <= i; j++) { if (!Number.isFinite(IXV[j])) return NaN; t += IXV[j]; } return t / 60; });
    const ev = (i, o) => { (EV[i] = EV[i] || []).push(o); };
    const sell = (i, px, why, html) => { const amt = px * pos.sh, net = amt - fee(amt) - tax(amt); cash += net; const pnl = net + (pos.div || 0) - pos.cost, r = pnl / pos.cost;
      TR.push({ i, side: 'sell' }); LOG.push({ i, t: '賣出', px, sh: pos.sh, pnl, r, note: why }); CL.push({ r, pnl, days: i - pos.i });
      ev(i, { side: 'sell', title: `賣出 ${D.name}：${pnl >= 0 ? '賺' : '賠'} ${fmt(Math.abs(pnl), 0)} 元（${pct(r)}）`, html: `<p>${html}</p><table class="tbl vtconf"><tr><td>買進</td><td>${esc(rows[pos.i].d)}　${fmt(pos.px)} × ${fmt(pos.sh, 0)} 股</td></tr><tr><td>賣出</td><td>${esc(rows[i].d)}　${fmt(px)}</td></tr><tr><td>持有</td><td>${i - pos.i} 個交易日（期間最高收盤 ${fmt(pos.hi)}）</td></tr><tr><td>損益</td><td class="${cls(pnl)}">${fmt(pnl, 0)} 元（${pct(r)}，已扣手續費和證交稅）</td></tr></table>` }); pos = null; };
    for (let i = S0; i <= S1; i++) {
      const r = rows[i]; corp(rows, i, pos, c => { cash += c; }, LOG);
      corp(rows, i, HB.pos, c => { HB.cash += c; }, HL);
      if (pend && !pos) {
        const locked = r.ro === r.rh && r.ro === r.rl && rows[i - 1] && r.ro >= rows[i - 1].rc * 1.095;
        if (locked) LOG.push({ i, t: '略過', note: '開盤一字漲停，買不到' });
        else if (SK === 'gm' && rows[i - 1] && r.ro > rows[i - 1].rc * 1.06) { LOG.push({ i, t: '略過', note: `開盤 ${fmt(r.ro)} 比昨收高 ${pct(r.ro / rows[i - 1].rc - 1)}，超過 6% 不追` }); pend = null; }
        else { const px = r.ro, sh = Math.floor(cash / (px * 1.001425)); if (sh > 0) { const cost = px * sh + fee(px * sh); cash -= cost; pos = { i, px, sh, cost, hi: px, exitOpen: null };
          const stop = px * 0.9;
          TR.push({ i, side: 'buy' }); LOG.push({ i, t: '買進', px, sh, note: SK === 'brk' ? '突破新高：開盤買；月線跌破季線、或賺過一段後轉弱就賣' : `${ST.short}：開盤買，收盤跌破 60 日線就賣` });
          ev(i, { side: 'buy', title: `買進 ${D.name}（${ST.name}）`, html: SK === 'gm'
            ? `<p><b>股脈祕法</b>：昨天（${esc(rows[pend].d)}）收盤，大盤在季線上，這檔近三個月漲幅排在全市場前 5%，所以<b>今天開盤買</b>，買在 ${fmt(px)}。</p><p>賣點只看客觀條件：<b>收盤跌破 60 日線</b>，或<b>大盤跌破季線 3%</b>，隔天開盤賣。</p><p class="muted small">實際的祕法是在全市場最強的股票裡分散買 10 檔；這裡是單看這一檔，結果會跟全市場回放不一樣。</p>`
            : SK === 'brk'
            ? `<p><b>突破新高</b>：昨天（${esc(rows[pend].d)}）收盤，這檔收盤比前 20 天的收盤都高（創 20 日新高）、站在 60 日線上、20 日線在 60 日線上面，上方套牢 5% 以下，而且 K 棒不是「空頭反彈」，所以<b>今天開盤買</b>，買在 ${fmt(px)}。</p><p>賣點有三種，哪個先到就隔天開盤賣：<b>(1) 20 日線跌破 60 日線</b>（月線跌破季線）；<b>(2) 買進後最高曾賺 30% 以上</b>，K 棒連 2 天是多頭整理；<b>(3) 買進後最高曾賺 50% 以上</b>，連 2 天收盤低於 20 日線、K 棒不是多頭強。不設買價停損。</p><p class="muted small">單一股票的回放和「個股走勢」圖上的買／賣是同一套：只看這檔自己的 K 線，<b>不看大盤</b>（模擬帳號和全市場回放才有大盤濾網）。「最高曾賺」＝買進後最高收盤（含息）÷ 買進價 − 1。</p>`
            : SK === 'mom'
            ? `<p><b>強勢順勢</b>：昨天（${esc(rows[pend].d)}）收盤，大盤在季線上、這檔近半年漲幅排全市場前 5%、三條線是多頭，所以<b>今天開盤買</b>，買在 ${fmt(px)}。</p><p>賣點只看客觀條件、跟買價無關：<b>收盤跌破 60 日線</b>，或<b>大盤跌破季線 3%</b>，隔天開盤賣。沒碰到就一直抱，讓獲利跑。</p><p class="muted small">回測（上市＋上櫃）年報酬 26.8%，勝率 37%：靠少數大賺撐起來，也會有跌很深才賣的時候。</p>`
            : `<p><b>多頭拉回</b>：昨天（${esc(rows[pend].d)}）收盤，長線趨勢向上、三條線多頭，股價拉回到 10 日線下但還守住 60 日線，所以<b>今天開盤買</b>，買在 ${fmt(px)}。</p><p>賣點只看客觀條件、跟買價無關：<b>收盤跌破 60 日線</b>，隔天開盤賣。沒跌破就一直抱。</p><p class="muted small">回測（上市＋上櫃）年報酬 22.7%，勝率 36%：靠少數抱到大波段。</p>` }); } }
      }
      pend = null;
      if (pos) {
        let done = false;
        if (i > pos.i && pos.exitOpen) { sell(i, r.ro, pos.exitOpen[0], pos.exitOpen[1]); done = true; }
        if (!done) { pos.hi = Math.max(pos.hi, r.rc);
          {
            if (SK === 'brk') { if (BK.s[r.d]) { let pk = -Infinity; for (let q = pos.i; q <= i; q++) pk = Math.max(pk, rows[q].c); const b = rows[pos.i]; // 賣點和原因直接用伺服器算好的（和 K 線圖相同）；最高曾賺：買進日起最高還原收盤 ÷ 買進價（買進日開盤）− 1
              pos.exitOpen = (BRKSELL[BK.sw && BK.sw[r.d]] || BRKSELL.m2060)(r.d, pk / b.o - 1); } }
            else if (C[i] < M60[i]) pos.exitOpen = ['跌破 60 日線，開盤賣', `昨天（${esc(r.d)}）收盤跌破 60 日線（季線），${SK === 'mom' ? '強勢結束' : '多頭結構被破壞'}，照規則<b>今天開盤賣</b>。這是看股價本身的客觀賣點，跟買價無關。`];
            else if ((SK === 'mom' || SK === 'gm') && Number.isFinite(IX60[i]) && IXV[i] < IX60[i] * 0.97) pos.exitOpen = ['大盤跌破季線 3%，開盤賣', `昨天（${esc(r.d)}）大盤收 ${fmt(IXV[i], 0)}，跌破季線 ${fmt(IX60[i], 0)} 超過 3%，照規則<b>今天開盤全部賣</b>，等大盤回來再說。`];
            if (pos.exitOpen) LOG.push({ i, t: '訊號', note: pos.exitOpen[0].replace('，開盤賣', '') + '，明天開盤賣' });
          } } }
      if (!pos && i < S1 && (BK ? BK.b[r.d] : sig.has(r.d))) { pend = i; LOG.push({ i, t: '訊號', note: `收盤符合「${ST.short}」條件，明天開盤買` }); }
      const eq = cash + (pos ? pos.sh * r.rc : 0); const ix = D.idx[i];
      EQ.push({ i, eq, hold: HB.cash + HB.pos.sh * r.rc, ix: Number.isFinite(ix) && ix0 ? CAP * ix / ix0 : null, pos: pos ? { ...pos, kind: SK } : null });
    }
    D.EQ = EQ; D.LOG = LOG; D.EV = EV; D.trades = TR; D.CL = CL;
  }

  // 除權息、分割、減資（比例還原）：這天的事件因子 x＝前一根 fa ÷ 這一根 fa（＝參考價 ÷ 昨收）。
  //   x < 0.85 或 > 1.18 視為股數變動（分割、減資、大額配股：持股 ÷ x），0.85～1 當現金股利（每股 昨收 × (1 − x)）；和 shared/adjust2.js 換算成交量的門檻相同
  function corp(rows, i, pos, addCash, LOG) {
    if (!pos || i <= pos.i) return; const a = rows[i - 1].fa, b = rows[i].fa; if (!(a > 0 && b > 0)) return; const x = a / b; if (Math.abs(x - 1) < 1e-6) return; const pc = rows[i - 1].rc, ref = pc * x;
    if (x < 0.85 || x > 1.18) { const f = 1 / x; const sh0 = pos.sh; pos.sh = Math.round(pos.sh * f); pos.px /= f; if (pos.hi) pos.hi /= f; if (pos.tp) pos.tp /= f;
      LOG.push({ i, t: '股數調整', note: `${x < 1 ? '除權／分割' : '減資／反分割'}：股價參考價從 ${fmt(pc)} 調成 ${fmt(ref)}，持股 ${fmt(sh0, 0)} 股 → ${fmt(pos.sh, 0)} 股，成本和停損價同比例調整` }); }
    else if (x < 1) { const g = pc - ref; if (!(g > 0.005)) return; const c = Math.round(g * pos.sh); addCash(c); pos.div = (pos.div || 0) + c; LOG.push({ i, t: '配息', note: `除息 ${fmt(g)} 元／股，領到 ${fmt(c, 0)} 元現金股利` }); }
  }
  // ---------- 全市場組合回放 ----------
  const WHY = { mk120: '大盤跌破 120 日線 3%，隔天開盤全部賣', m2060: '月線跌破季線，隔天開盤賣', big1020: '賺過 50% 後 10 日線跌破月線，隔天開盤賣', weak3: '賺過 30% 後 K 棒連 3 天多頭整理（多頭轉弱，舊版），隔天開盤賣', weak2: '賺過 30% 後 K 棒連 2 天多頭整理（多頭轉弱），隔天開盤賣', weakma: '賺過 50% 後連 2 天收盤低於 20 日線、K 棒不是多頭強，隔天開盤賣', ma60: '收盤跌破 60 日線，隔天開盤賣', mk: '大盤跌破季線 3%，隔天開盤全部賣', sl: '從買價跌 10%，停損', slgap: '開盤就跌破停損價，開盤停損', trail: '從買進後最高收盤回落 20%，移動停利', trailgap: '開盤就比最高收盤低 20% 以上，開盤賣', hold40: '波段抱滿 40 個交易日，收盤賣', reset: '減資／分割（參考價重設），用前一天收盤結算', open: '還沒賣' };
  const pfee = a => Math.max(1, Math.round(a * 0.001425));
  const lot = sh => sh >= 1000 ? `${fmt(Math.floor(sh / 1000), 0)} 張${sh % 1000 ? ` ＋ ${sh % 1000} 股零股` : ''}` : `${fmt(sh, 0)} 股（零股）`;
  const CACHE = {};
  // 篩選條件（全市場模式）
  const FL = () => ({ mk: $('#fMk').value, who: [...document.querySelectorAll('[data-fch]:checked')].map(x => x.dataset.fch), chp: +$('#fChp').value, val: +$('#fVal').value, price: $('#fPrice').value, ma6: $('#fMa6').checked, vol: $('#fVol').checked, hot: $('#fHot').checked, slots: +$('#fSlots').value });
  const FTEXT = f => [f.mk === 'TWSE' ? '只買上市' : f.mk === 'TPEx' ? '只買上櫃' : '', f.who.length ? `${f.who.map(w => ({ all: '三大法人', fi: '外資', it: '投信', dl: '自營商' })[w]).join('＋')}${f.chp === 5 ? '近 5 日' : '當天'}買超` : '', f.val ? `成交值 ${f.val} 億以上` : '', f.price ? `股價 ${f.price.replace('-', '～')} 元` : '', f.ma6 ? '均線多頭排列 6/6' : '', f.vol ? '當天爆量（2 倍以上）' : '', f.hot ? '近 20 日漲幅 30% 以內' : ''].filter(Boolean);
  // c = [code, r120, rk, close, val20(億), 上櫃, 格局分數, 量比, r20, 籌碼[外,投,自,外5,投5,自5]|0, 規則, e, 進場價, x, 出場價, 報酬倍數, 原因]
  function pass(c, f) {
    if (f.mk === 'TWSE' && c[5]) return false; if (f.mk === 'TPEx' && !c[5]) return false;
    if (f.val && !(c[4] >= f.val)) return false;
    if (f.price) { const [lo, hi] = f.price.split('-').map(Number); if (c[3] < (lo || 0) || (hi && c[3] > hi)) return false; }
    if (f.ma6 && c[6] !== 6) return false; if (f.vol && !(c[7] >= 2)) return false; if (f.hot && !(c[8] <= 30)) return false;
    if (f.who.length) { const ch = c[9]; if (!ch) return false; const o = f.chp === 5 ? 3 : 0; for (const w of f.who) { const v = w === 'all' ? ch[o] + ch[o + 1] + ch[o + 2] : ch[o + ['fi', 'it', 'dl'].indexOf(w)]; if (!(v > 0)) return false; } }
    return true;
  }
  const CANDC = {};
  async function candYear(SK, y) { const k = SK + y; if (!CANDC[k]) CANDC[k] = fetch(`data/cand/${SK}/${y}.json`).then(r => r.ok ? r.json() : null).catch(() => null); return CANDC[k]; }
  async function startPF() {
    const SK = $('#pbStrat').value, from = $('#pbFrom').value, to = $('#pbTo').value; if (!from || !to || from >= to) { alert('請選開始和結束日期（開始要早於結束）'); return; }
    stop(); const my = ++RUNID; $('#pbGo').disabled = true; $('#pbGo').textContent = '讀取中…';
    try {
      const f = FL(); localStorage.setItem('pbStrat', SK); localStorage.setItem('pbFilt', JSON.stringify(f)); history.replaceState(null, '', '#:' + SK);
      const IDX = await fetch('data/cand/index.json').then(r => r.json());
      const ys = IDX.years.filter(y => y >= from.slice(0, 4) && y <= to.slice(0, 4)); if (!ys.length) throw new Error(`資料從 ${IDX.years[0]} 年開始`);
      const Y = (await Promise.all(ys.map(y => candYear(SK, y)))).filter(Boolean); if (my !== RUNID) return;
      // 全域日期索引
      const G = {}, cand = {}, names = {}, px = {}, gd = [], gix = [], gix60 = [];
      for (const J of Y) { const ds = J.dates.split(',').map(x => '20' + x.slice(0, 2) + '-' + x.slice(2, 4) + '-' + x.slice(4)); ds.forEach((d, i) => { gd[J.a + i] = d; gix[J.a + i] = J.ix[i]; gix60[J.a + i] = J.ix60[i]; cand[J.a + i] = J.cand[i]; });
        Object.assign(names, J.names); for (const [c, v] of Object.entries(J.px)) { const P0 = px[c] = px[c] || { c: [], ev: {} }; v.c.forEach((x, k) => P0.c[v.s + k] = x); (v.ev || []).forEach(([i, g]) => P0.ev[i] = g); } }
      let a = gd.findIndex(d => d && d >= from), b = gd.findLastIndex(d => d && d <= to); if (a < 0 || b <= a) throw new Error('這段期間沒有資料');
      const CAP = 1000000, slots = f.slots || 10, fee1 = x => Math.max(1, Math.round(x * 0.001425));
      let cash = CAP, park = 0; const pos = [], trs = [], eq = [], csh = [], pk = [], candInfo = {}, nochase = {};
      const val = (p, i) => { const c = px[p.code] && px[p.code].c[i]; return c > 0 ? p.inv * c * p.fs * p.dm / p.ep : p.last; };
      for (let i = a; i <= b; i++) {
        const k = i - a;
        const PK = SK === 'safe' || SK === 'gm'; if (PK && i > a && gix[i - 1]) park *= gix[i] / gix[i - 1];
        // 分割／配股、配息
        for (const p of pos) { const g = (px[p.code] || {}).ev && px[p.code].ev[i]; if (g && i > p.e) { const pc = px[p.code].c[i - 1]; if (pc > 0 && g < pc) { if (g / pc > 0.15) { p.fs *= pc / (pc - g); } else p.dm *= pc / (pc - g); } } }
        const buy = (sd, when) => { const L = cand[sd] || []; const F = L.filter(c => pass(c, f)), free = F.filter(c => !pos.some(p => p.code === c[0]));
          if (L.length) candInfo[sd - a] = [L.length, F.length, free.slice(0, 8).map(c => [c[0], SK === 'safe' ? c[10] : SK === 'brk' ? 'v' + c[4] : c[1]]), FTEXT(f).length];
          const equity = cash + park + pos.reduce((t, p) => t + val(p, i - (when === 'open' ? 1 : 0)), 0), per = equity / slots;
          for (const c of free) { if (pos.length >= slots) break; if (c[11] !== i) continue;
            if (PK && cash < per) { const tk = Math.min(per - cash, park); park -= tk; cash += tk; }
            if (SK === 'gm' && c[12] > c[3] * 1.06) { (nochase[i] = nochase[i] || []).push([c[0], c[12], c[3]]); continue; }
            const amt = Math.min(per, cash); if (amt < per * 0.3) break; const ep = c[12], sh = Math.floor(amt / (ep * 1.001425)); if (sh < 1) break;
            const inv = sh * ep; cash -= inv + fee1(inv);
            const p = { code: c[0], name: names[c[0]] || c[0], e: i, ep, sh, inv, fs: 1, dm: 1, x: c[13], xp: c[14], mult: c[15], why: c[16], last: inv, c,
              t: { code: c[0], name: names[c[0]] || c[0], bi: k, bp: ep, sh, inv, info: SK === 'safe' ? [c[10], c[8], c[4]] : [c[1], c[2], sd - a, c], si: -1, sp: null, why: 'open', cl: [], v: [] } };
            pos.push(p); trs.push(p.t); } };
        if (SK !== 'safe') buy(i - 1, 'open');
        // 出場
        for (const p of [...pos]) { if (p.x !== i) continue; const gross = p.inv * p.mult, net = gross - fee1(gross) - Math.round(gross * 0.003); cash += net;
          Object.assign(p.t, { si: k, sp: p.xp, why: p.why, gross, net }); pos.splice(pos.indexOf(p), 1); }
        if (SK === 'safe') { buy(i, 'close'); if (cash > 0) { park += cash * (1 - 0.001425); cash = 0; } }
        if (SK === 'gm') { if (gix[i] > gix60[i]) { park += cash; cash = 0; } else { cash += park; park = 0; } }
        for (const p of pos) { const v = val(p, i); p.last = v; p.t.v[k - p.t.bi] = v; p.t.cl[k - p.t.bi] = (px[p.code] && px[p.code].c[i]) || p.t.cl[k - p.t.bi - 1] || p.ep; }
        eq.push(Math.round(cash + park + pos.reduce((t, p) => t + p.last, 0))); csh.push(Math.round(cash)); pk.push(Math.round(park));
      }
      const dates = gd.slice(a, b + 1);
      const J = { nochase: Object.fromEntries(Object.entries(nochase).map(([i, v]) => [i - a, v])), cap: CAP, eq, cash: csh, park: (SK === 'safe' || SK === 'gm') ? pk : null, ix: gix.slice(a, b + 1), ix60: gix60.slice(a, b + 1), names, cand: candInfo, end: gd[b], filt: FTEXT(f), slots };
      PF = { SK, J, dates, trs, sel: null }; D = null; S0 = 0; S1 = b - a;
      $('#pbMain').classList.remove('hidden'); $('#pbName').textContent = `全市場｜${STRATS[SK].name}｜資金 100 萬${J.filt.length ? '｜' + J.filt.join('、') : ''}`;
      $('#pbHoldW').classList.remove('hidden'); $('#pbLegHold').classList.add('hidden'); $('#pbSettle').classList.add('hidden');
      $('#pbBar').max = S1; $('#pbBar').value = 0; if (!CH) CH = new Chart($('#pbCv'), () => {});
      K = 0; renderPF(); $('#pbMain').scrollIntoView({ behavior: 'smooth' });
      const chNote = f.who.length && from < '2023-07-01' ? '<p class="warnbox small">法人買賣超資料從 2023 年 7 月才有，之前的日子沒有股票會符合法人條件（不會買）。</p>' : '';
      await ask('開始全市場回放', `<p>從 <b>${esc(dates[0])}</b> 開始，100 萬照「${esc(STRATS[SK].name)}」操作。</p><ul><li>每天收盤，系統從全市場（上市＋上櫃）整理出符合策略的股票，照強度排序。</li>${J.filt.length ? `<li>再用你加的條件篩：<b>${esc(J.filt.join('、'))}</b>，只有符合的才會買。</li>` : ''}<li>有空的名額就買排最前面、還沒持有的；每檔分配<b>當下總資產的 1/${slots}</b>，可以買零股，最多同時 ${slots} 檔。</li><li>買賣的當下會停下來說明。</li>${SK === 'brk' ? '<li>這裡用的是<b>模擬帳號那一套（含大盤濾網）</b>：加權指數在 60 日線上、而且沒有跌破 120 日線 3% 才買；賣點是月線跌破季線、賺過 30% 後 K 棒連 2 天多頭整理、賺過 50% 後連 2 天收盤低於 20 日線且 K 棒不是多頭強，或大盤跌破 120 日線 3%（全部賣），都是隔天開盤賣。</li><li>和模擬帳號不同的地方：這裡<b>沒有做「急跌買進」</b>（大盤比季線低 10% 時買成交值前 10 大），所以結果不會和策略說明的回測數字相同。</li>' : ''}${SK === 'safe' ? '<li>沒用到的錢先放 0050（用大盤漲跌近似），要買股票時再贖回。</li>' : SK === 'gm' ? '<li>沒用到的錢：大盤在季線上時放 0050（用大盤漲跌近似），跌破季線就放現金。</li>' : ''}</ul>${chNote}<p class="muted small">資料到 ${esc(IDX.built)}；成本含手續費 0.1425%、證交稅 0.3%，配息當作再投入；零股實際成交可能比較差。</p>`, '開始');
    } catch (e) { alert('讀取失敗：' + (e.message || e)); }
    $('#pbGo').disabled = false; $('#pbGo').textContent = '開始回放';
  }
  function pfHold(k) { return PF.trs.filter(t => t.bi <= k && (t.si === -1 || t.si > k)); }
  function pfPnl(t) { const b = t.inv + pfee(t.inv); return [t.net - b, (t.net - b) / b]; }
  function buyWhy(t) { const i = t.info; if (PF.SK === 'safe') return i[0] === 'P' ? '恐慌反轉日（30 檔以上同時超跌後收長紅），成交值前 10 大' : `強勢股急殺：近 20 天漲跌 ${i[1]}% 仍在前 20%，卻跌到 26 日線下 10% 以上`;
    if (PF.SK === 'gm') return `近三個月漲幅 ${i[0] >= 0 ? '+' : ''}${i[0]}%（全市場前 ${Math.max(0.1, i[1])}%）`;
    if (PF.SK === 'brk') return `創 20 日新高、站在季線上、月線在季線上、上方套牢 5% 以下，K 棒不是空頭反彈（近 20 日成交值約 ${i[3][4]} 億／天）`;
    return `近半年漲幅 ${i[0] >= 0 ? '+' : ''}${i[0]}%（全市場前 ${Math.max(0.1, i[1])}%）`; }
  function pfEvents(k) {
    const B = PF.trs.filter(t => t.bi === k), Sx = PF.trs.filter(t => t.si === k); if (!B.length && !Sx.length) return null;
    const J = PF.J, eq = J.eq[k - 1] ?? J.cap; let html = '<div class="pbev">';
    if (Sx.length) html += `<h4>賣出 ${Sx.length} 檔</h4><ul>${Sx.map(t => { const [p, r] = pfPnl(t); return `<li><b>${esc(t.name)} ${esc(t.code)}</b>：${esc(WHY[t.why] || t.why)}。${lot(t.sh)}，${fmt(t.bp)} → ${fmt(t.sp)}，抱 ${k - t.bi} 天，<span class="${cls(p)}">${p >= 0 ? '賺' : '賠'} ${fmt(Math.abs(p), 0)} 元（${pct(r)}）</span></li>`; }).join('')}</ul>`;
    const NC = (J.nochase || {})[k]; if (NC && NC.length) html += `<h4>跳空太多不追</h4><ul>${NC.map(([code, o, c]) => `<li>${esc(J.names[code] || code)} ${esc(code)}：開盤 ${fmt(o)}，比昨收 ${fmt(c)} 高 ${pct(o / c - 1)}，超過 6% 不追，換下一檔</li>`).join('')}</ul>`;
    if (B.length) { const sd = PF.SK === 'safe' ? k : B[0].info[2]; const c = J.cand[sd];
      html += `<h4>買進 ${B.length} 檔</h4>`;
      if (c) html += `<p class="small">${esc(PF.dates[sd])} 收盤，全市場符合策略 <b>${c[0]}</b> 檔${c[3] ? `，再符合你的篩選條件（${esc(J.filt.join('、'))}）剩 <b>${c[1]}</b> 檔` : ''}；排最前面的：${c[2].map(([code, v]) => `${esc(J.names[code] || code)}${PF.SK === 'safe' ? (v === 'P' ? '（恐慌）' : '') : typeof v === 'string' ? `（${v.slice(1)} 億）` : `（${v >= 0 ? '+' : ''}${v}%）`}`).join('、')}。</p>`;
      html += `<p class="small">買之前總資產約 ${fmt(eq, 0)} 元，每檔分配 1/${J.slots} ≈ <b>${fmt(eq / J.slots, 0)} 元</b>，有幾個空名額就從最前面依序買${PF.SK === 'safe' ? '（13:00 尾盤買，用收盤價）' : '（開盤買）'}。</p>`;
      html += `<ul>${B.map(t => `<li><b>${esc(t.name)} ${esc(t.code)}</b>：${esc(buyWhy(t))}。買 ${lot(t.sh)} × ${fmt(t.bp)} = ${fmt(t.sh * t.bp, 0)} 元${PF.SK === 'safe' ? '，抱 40 個交易日' : PF.SK === 'brk' ? '，月線跌破季線、賺過一段後轉弱、或大盤跌破 120 日線 3% 就賣' : '，收盤跌破 60 日線就賣'}</li>`).join('')}</ul>`;
      if (!PF.sel || !pfHold(k).some(t => t.code === PF.sel)) { PF.sel = B[0].code; renderPF(); } }
    return [{ title: `${PF.dates[k]}：${[Sx.length ? `賣 ${Sx.length} 檔` : '', B.length ? `買 ${B.length} 檔` : ''].filter(Boolean).join('、')}`, html: html + '</div>' }];
  }
  async function pfChart(code, k) {
    if (!CACHE[code]) CACHE[code] = LinesAPI(sb, code, { tf: 'd' }).catch(() => null);
    const J = await CACHE[code]; if (!J || !PF || PF.sel !== code || K !== k) return;
    const d = PF.dates[k]; let e = -1; for (let i = J.rows.length - 1; i >= 0; i--) if (J.rows[i].d <= d) { e = i; break; } if (e < 0) return;
    const pos = {}; J.rows.forEach((r, i) => pos[r.d] = i); const trades = [];
    for (const t of PF.trs) if (t.code === code) { const b = pos[PF.dates[t.bi]]; if (b != null && t.bi <= k) trades.push({ i: b, side: 'buy' }); if (t.si >= 0 && t.si <= k) { const x = pos[PF.dates[t.si]]; if (x != null) trades.push({ i: x, side: 'sell' }); } }
    const sl = a => a.slice(0, e + 1);
    CH.data = { rows: sl(J.rows), L: Object.fromEntries(Object.entries(J.L).map(([kk, v]) => [kk, sl(v)])), idx: sl(J.idx.map(v => v ?? undefined)), noCross: true, trades, rules: {}, swing: {}, sells: null };
    CH.end = e + 1; CH.n = Math.min(160, e + 1); CH.pick = e; CH.draw();
    const r = J.rows[e], p = J.rows[e - 1]; const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
    $('#pbInfo').textContent = `${PF.J.names[code] || code} ${code}　${r.d}　開 ${fmt(r.ro)} 高 ${fmt(r.rh)} 低 ${fmt(r.rl)} 收 ${fmt(r.rc)}${p ? `（${pct(r.rc / p.rc - 1, 2)}）` : ''}　${ST[J.L.state[e]] || ''}`;
  }
  function renderPF() { if (K < S1) $('#pbSettle').classList.add('hidden');
    const k = K, J = PF.J, d = PF.dates[k]; $('#pbBar').value = k; $('#pbDate').textContent = `${d}（第 ${k + 1} ／ ${S1 + 1} 個交易日）`;
    const H = pfHold(k); if (!PF.sel || !H.some(t => t.code === PF.sel)) PF.sel = H.length ? H.slice().sort((a, b) => b.bi - a.bi)[0].code : (PF.trs.filter(t => t.bi <= k).at(-1) || {}).code || null;
    const eq = J.eq[k], ixr = J.ix[k] / J.ix[0] - 1, done = PF.trs.filter(t => t.si >= 0 && t.si <= k), win = done.filter(t => pfPnl(t)[0] > 0).length;
    const stock = H.reduce((a, t) => a + (t.v[k - t.bi] ?? t.inv), 0);
    $('#pbSum').innerHTML = `<div><span class="muted small">總資產</span><b class="${cls(eq - J.cap)}">${fmt(eq, 0)}</b><span class="small ${cls(eq - J.cap)}">${pct(eq / J.cap - 1, 2)}</span></div>
      <div><span class="muted small">大盤</span><b class="${cls(ixr)}">${pct(ixr, 2)}</b><span class="muted small">同期（${fmt(J.ix[k], 0)}${J.ix[k] < J.ix60[k] ? '，季線下' : ''}）</span></div>
      <div><span class="muted small">持股 ${H.length}／${J.slots || 10} 檔</span><b>${fmt(stock, 0)}</b><span class="small">${J.park ? `0050 ${fmt(J.park[k], 0)}、現金 ${fmt(J.cash[k], 0)}` : `現金 ${fmt(J.cash[k], 0)}`}</span></div>
      <div><span class="muted small">已賣出</span><b>${done.length} 筆</b><span class="small">${done.length ? `${win} 筆賺，勝率 ${Math.round(win / done.length * 100)}%` : '—'}</span></div>`;
    $('#pbHoldN').textContent = `${H.length} 檔`;
    $('#pbHold').innerHTML = H.length ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>股數</th><th>買價</th><th>現價</th><th>損益</th><th>天數</th><th>${PF.SK === 'safe' ? '賣出日' : '賣出條件'}</th></tr>${H.sort((a, b) => a.bi - b.bi).map(t => { const px = t.cl[k - t.bi] ?? t.bp, r = (t.v[k - t.bi] ?? t.inv) / t.inv - 1;
      return `<tr data-c="${esc(t.code)}" class="${t.code === PF.sel ? 'pbsel' : ''}"><td>${esc(t.name)} ${esc(t.code)}</td><td>${fmt(t.sh, 0)}</td><td>${fmt(t.bp)}</td><td>${fmt(px)}</td><td class="${cls(r)}">${pct(r)}<br><span class="small">${fmt((t.v[k - t.bi] ?? t.inv) - t.inv, 0)}</span></td><td>${k - t.bi}</td><td class="small">${PF.SK === 'safe' ? `第 40 天（還有 ${40 - (k - t.bi)} 天）` : (PF.SK === 'mom' || PF.SK === 'gm') ? '跌破 60 日線、大盤跌破季線 3%' : PF.SK === 'brk' ? '月線跌破季線；賺過 30%／50% 後轉弱；大盤跌破 120 日線 3%' : '跌破 60 日線'}</td></tr>`; }).join('')}</table></div>` : `<p class="muted">空手。${(PF.SK === 'mom' || PF.SK === 'brk') && J.ix[k] < J.ix60[k] ? '大盤在季線下，這個策略不買。' : '今天沒有新的買點或名額。'}</p>`;
    document.querySelectorAll('#pbHold tr[data-c]').forEach(tr => tr.onclick = () => { PF.sel = tr.dataset.c; renderPF(); });
    if (PF.sel) pfChart(PF.sel, k); else { $('#pbInfo').textContent = '還沒有持股。'; }
    // 資產曲線
    const cv = $('#pbEq'), g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1, W = cv.clientWidth, Hh = cv.clientHeight;
    if (W) { if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = Hh * dpr; } g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0e1520'; g.fillRect(0, 0, W, Hh);
      const n = S1 + 1, A = J.eq.slice(0, n), I = J.ix.slice(0, n).map(v => J.cap * v / J.ix[0]); let lo = Math.min(...A, ...I), hi = Math.max(...A, ...I); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
      const X = j => 40 + j / Math.max(1, n - 1) * (W - 50), Y = v => Hh - 18 - (v - lo) / (hi - lo) * (Hh - 28);
      g.strokeStyle = '#1c2633'; g.beginPath(); g.moveTo(40, Y(J.cap)); g.lineTo(W - 10, Y(J.cap)); g.stroke(); g.fillStyle = '#7b8796'; g.font = '11px system-ui'; g.fillText('100萬', 2, Y(J.cap) + 4);
      for (const [arr, col, w] of [[I, '#38bdf8', 1.2], [A, '#facc15', 2]]) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); for (let j = 0; j <= k; j++) j ? g.lineTo(X(j), Y(arr[j])) : g.moveTo(X(j), Y(arr[j])); g.stroke(); }
      g.fillStyle = '#7b8796'; g.fillText(PF.dates[0], 40, Hh - 4); g.textAlign = 'right'; g.fillText(PF.dates[S1], W - 10, Hh - 4); g.textAlign = 'left'; }
    // 紀錄
    const L = []; for (const t of PF.trs) { if (t.bi <= k) L.push([t.bi, 0, t]); if (t.si >= 0 && t.si <= k) L.push([t.si, 1, t]); }
    L.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    $('#pbLog').innerHTML = L.length ? `<div class="scroll"><table class="tbl mct"><tr><th>日期</th><th>動作</th><th>股票</th><th>股數</th><th>價格</th><th>損益</th><th>原因</th></tr>${L.slice(0, 200).map(([i, s, t]) => { const [p, r] = s ? pfPnl(t) : [null, null];
      return `<tr class="${s ? 'rowsell' : 'rowbuy'}"><td>${esc(PF.dates[i])}</td><td>${s ? '賣出' : '買進'}</td><td>${esc(t.name)} ${esc(t.code)}</td><td>${fmt(t.sh, 0)}</td><td>${fmt(s ? t.sp : t.bp)}</td><td class="${cls(p)}">${s ? `${fmt(p, 0)}（${pct(r)}）` : ''}</td><td class="small">${esc(s ? WHY[t.why] || t.why : buyWhy(t))}</td></tr>`; }).join('')}</table></div>` : '<p class="muted">還沒有操作。</p>';
  }

  // ---------- 播放 ----------
  function play() { if (!D && !PF) return; if (K >= S1) go(S0, false); PLAY = true; $('#pbPlay').textContent = '⏸ 暫停'; tick(); }
  function stop() { PLAY = null; clearTimeout(play.t); $('#pbPlay').textContent = '▶ 播放'; }
  async function tick() { if (!PLAY || BUSY) return; if (K >= S1) { stop(); return; } await go(K + 1, true); if (PLAY) play.t = setTimeout(tick, +$('#pbSpeed').value * 1000); }
  async function go(k, forward) {
    if (!D && !PF) return; k = Math.max(S0, Math.min(S1, k)); K = k; PF ? renderPF() : render();
    const E = forward && $('#pbStop').checked ? (PF ? pfEvents(k) : D.EV[k]) : null; if (E) {
      const was = !!PLAY; BUSY = true; clearTimeout(play.t);
      let cont = true; for (const e of E) { const ok = await ask(e.title, e.html, was ? '繼續播放' : '知道了'); if (!ok) cont = false; }
      BUSY = false; if (!cont) stop(); else if (was && PLAY) play.t = setTimeout(tick, +$('#pbSpeed').value * 1000);
    }
    if (forward && k === S1) { stop(); settle(); }
  }
  // ---------- 結算：播到最後一天 ----------
  function settle() {
    const row = (a, b, c = '') => `<tr><td>${a}</td><td class="${c}">${b}</td></tr>`; let html = '', title = '';
    const ddOf = arr => { let pk = -Infinity, m = 0; for (const v of arr) { pk = Math.max(pk, v); m = Math.min(m, v / pk - 1); } return m; };
    if (PF) { const J = PF.J, k = S1, eq = J.eq[k], H = pfHold(k), done = PF.trs.filter(t => t.si >= 0 && t.si <= k).map(t => ({ t, pr: pfPnl(t) }));
      const W = done.filter(x => x.pr[0] > 0), Lo = done.filter(x => x.pr[0] <= 0); const avg = a => a.length ? a.reduce((x, y) => x + y.pr[1], 0) / a.length : NaN;
      const best = done.slice().sort((a, b) => b.pr[1] - a.pr[1])[0], worst = done.slice().sort((a, b) => a.pr[1] - b.pr[1])[0];
      const unreal = H.reduce((a, t) => a + (t.v[k - t.bi] ?? t.inv) - t.inv, 0), real = done.reduce((a, x) => a + x.pr[0], 0);
      const yrs = (k + 1) / 245, cagr = Math.pow(eq / J.cap, 1 / yrs) - 1, ixr = J.ix[k] / J.ix[0] - 1;
      title = `結算：${pct(eq / J.cap - 1)}（${PF.dates[0]}～${PF.dates[k]}）`;
      html = `<table class="tbl vtconf">${row('期初資金', fmt(J.cap, 0) + ' 元')}${row('期末總資產', fmt(eq, 0) + ' 元', cls(eq - J.cap))}${row('總報酬', `${pct(eq / J.cap - 1, 2)}（換算年報酬 ${pct(cagr)}）`, cls(eq - J.cap))}${row('同期大盤', pct(ixr, 2), cls(ixr))}${row('贏大盤', `${pct(eq / J.cap - 1 - ixr, 2)}`, cls(eq / J.cap - 1 - ixr))}${row('最大回檔', pct(ddOf(J.eq.slice(0, k + 1))), 'dnc')}
        ${row('已實現損益', `${fmt(real, 0)} 元（賣出 ${done.length} 筆）`, cls(real))}${row('勝率', done.length ? `${Math.round(W.length / done.length * 100)}%（${W.length} 賺、${Lo.length} 賠）` : '—')}${row('平均每筆', `賺的 ${pct(avg(W))}、賠的 ${pct(avg(Lo))}`)}
        ${best ? row('最好一筆', `${esc(best.t.name)} ${pct(best.pr[1])}`, 'upc') : ''}${worst ? row('最差一筆', `${esc(worst.t.name)} ${pct(worst.pr[1])}`, 'dnc') : ''}${row('還沒賣的', H.length ? `${H.length} 檔，帳面 ${fmt(unreal, 0)} 元（已算進總資產）` : '無', cls(unreal))}${J.park ? row('0050', fmt(J.park[k], 0) + ' 元') : ''}${row('現金', fmt(J.cash[k], 0) + ' 元')}</table>`;
    } else if (D) { const E = D.EQ, last = E.at(-1), done = D.LOG.filter(l => l.t === '賣出'); const W = done.filter(l => l.r > 0);
      const yrs = E.length / 245, ixr = last.ix ? last.ix / CAP - 1 : NaN;
      title = `結算：${pct(last.eq / CAP - 1)}（${D.rows[S0].d}～${D.rows[S1].d}）`;
      html = `<table class="tbl vtconf">${row('期初資金', fmt(CAP, 0) + ' 元')}${row('期末資產', fmt(last.eq, 0) + ' 元', cls(last.eq - CAP))}${row('總報酬', `${pct(last.eq / CAP - 1, 2)}（換算年報酬 ${pct(Math.pow(last.eq / CAP, 1 / yrs) - 1)}）`, cls(last.eq - CAP))}${row('一直抱著', pct(last.hold / CAP - 1, 2), cls(last.hold - CAP))}${row('同期大盤', pct(ixr, 2), cls(ixr))}${row('最大回檔', pct(ddOf(E.map(e => e.eq))), 'dnc')}
        ${row('交易', done.length ? `${done.length} 筆，${W.length} 筆賺（勝率 ${Math.round(W.length / done.length * 100)}%）` : '沒有完成的交易')}${row('已實現損益', fmt(done.reduce((a, l) => a + l.pnl, 0), 0) + ' 元')}${row('結束時', last.pos ? `還持有，成本 ${fmt(last.pos.px)}、帳面 ${pct(D.rows[S1].rc / last.pos.px - 1)}（已算進資產）` : '空手')}</table>`;
    }
    $('#pbSettle').innerHTML = `<h3>${esc(title)}</h3>${html}`; $('#pbSettle').classList.remove('hidden');
    ask(title, html + '<p class="muted small">還沒賣的股票用最後一天收盤價計算；結算表也放在頁面上的資產走勢上方。</p>', '知道了');
  }
  function render() { if (K < S1) $('#pbSettle').classList.add('hidden');
    const { rows, L } = D, k = K, sl = a => a.slice(0, k + 1);
    const from = Math.max(0, S0 - 60);
    const data = { rows: sl(rows), L: Object.fromEntries(Object.entries(L).map(([kk, v]) => [kk, sl(v)])), idx: sl(D.idx), noCross: true, trades: D.trades.filter(t => t.i <= k), rules: {}, swing: {}, sells: null };
    CH.data = data; CH.end = k + 1; CH.n = Math.max(60, Math.min(260, k + 1 - from)); CH.pick = k; CH.draw(); info(k);
    $('#pbBar').value = k - S0; $('#pbDate').textContent = `${rows[k].d}（第 ${k - S0 + 1} ／ ${S1 - S0 + 1} 個交易日）`;
    const E = D.EQ[k - S0], done = D.LOG.filter(l => l.t === '賣出' && l.i <= k);
    const p = E.pos, r = rows[k]; const wins = done.filter(l => l.r > 0).length;
    $('#pbSum').innerHTML = `<div><span class="muted small">照股脈規則</span><b class="${cls(E.eq - CAP)}">${fmt(E.eq, 0)}</b><span class="small ${cls(E.eq - CAP)}">${pct(E.eq / CAP - 1, 2)}</span></div>
      <div><span class="muted small">一直抱著</span><b class="${cls(E.hold - CAP)}">${fmt(E.hold, 0)}</b><span class="small ${cls(E.hold - CAP)}">${pct(E.hold / CAP - 1, 2)}</span></div>
      <div><span class="muted small">大盤</span><b class="${cls((E.ix || CAP) - CAP)}">${E.ix ? pct(E.ix / CAP - 1, 2) : '—'}</b><span class="muted small">同期</span></div>
      <div><span class="muted small">目前</span><b>${p ? (p.kind === 'swing' ? '持有（波段）' : p.kind === 'short' ? '持有（短線）' : '持有') : '空手'}</b><span class="small">${p ? `成本 ${fmt(p.px)}，${pct(r.rc / p.px - 1)}${p.kind === 'swing' ? `，第 ${k - p.i}／40 天` : p.kind === 'short' ? `，停利 ${fmt(p.tp)}，第 ${k - p.i}／20 天` : `，${p.kind === 'brk' ? '出現賣點（月線跌破季線，或賺過一段後轉弱）' : '跌破 60 日線'}就賣，第 ${k - p.i} 天`}` : `已完成 ${done.length} 筆，${wins} 筆賺`}</span></div>`;
    drawEq(k);
    const L2 = D.LOG.filter(l => l.i <= k).slice().reverse();
    $('#pbLog').innerHTML = L2.length ? `<div class="scroll"><table class="tbl mct"><tr><th>日期</th><th>動作</th><th>價格</th><th>股數</th><th>損益</th><th>原因</th></tr>${L2.map(l => `<tr class="${l.t === '買進' ? 'rowbuy' : l.t === '賣出' ? 'rowsell' : 'muted'}"><td>${esc(rows[l.i].d)}</td><td>${esc(l.t)}</td><td>${l.px ? fmt(l.px) : ''}</td><td>${l.sh ? fmt(l.sh, 0) : ''}</td><td class="${cls(l.pnl)}">${l.pnl != null ? `${fmt(l.pnl, 0)}（${pct(l.r)}）` : ''}</td><td class="small">${esc(l.note)}</td></tr>`).join('')}</table></div>` : '<p class="muted">還沒有操作。</p>';
  }
  function info(i) { if (!D || !D.rows[i]) return; const r = D.rows[i], p = D.rows[i - 1]; const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
    $('#pbInfo').textContent = `${r.d}　開 ${fmt(r.ro)} 高 ${fmt(r.rh)} 低 ${fmt(r.rl)} 收 ${fmt(r.rc)}${p ? `（${pct(r.rc / p.rc - 1, 2)}）` : ''}　${ST[D.L.state[i]] || ''}`; }
  function drawEq(k) {
    const cv = $('#pbEq'), g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
    if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; } g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0e1520'; g.fillRect(0, 0, W, H);
    const E = D.EQ, n = S1 - S0 + 1, m = k - S0 + 1; let lo = Infinity, hi = -Infinity; for (const e of E) for (const v of [e.eq, e.hold, e.ix]) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad; const X = j => 40 + j / Math.max(1, n - 1) * (W - 50), Y = v => H - 18 - (v - lo) / (hi - lo) * (H - 28);
    g.strokeStyle = '#1c2633'; g.beginPath(); g.moveTo(40, Y(CAP)); g.lineTo(W - 10, Y(CAP)); g.stroke(); g.fillStyle = '#7b8796'; g.font = '11px system-ui'; g.fillText('100萬', 2, Y(CAP) + 4);
    for (const [key, col, w] of [['ix', '#38bdf8', 1.2], ['hold', '#94a3b8', 1.2], ['eq', '#facc15', 2]]) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); let on = false; for (let j = 0; j < m; j++) { const v = E[j][key]; if (!Number.isFinite(v)) continue; on ? g.lineTo(X(j), Y(v)) : g.moveTo(X(j), Y(v)); on = true; } g.stroke(); }
    g.fillStyle = '#7b8796'; g.fillText(D.rows[S0].d, 40, H - 4); g.textAlign = 'right'; g.fillText(D.rows[S1].d, W - 10, H - 4); g.textAlign = 'left';
  }
  window.addEventListener('resize', () => { if (PF) renderPF(); else if (D) render(); });
  boot();
})();
