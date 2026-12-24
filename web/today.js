// 抓不到的資料換成白話（原始錯誤只留在 console，方便查）
function errText(L) { console.warn('把脈缺資料', L); const K = [...new Set(L.map(e => (String(e).match(/同類股|法人|融資/) || ['其他資料'])[0]))].map(k => k === '同類股' ? '和同類股的比較' : k === '融資' ? '融資融券' : k); return `${K.join('、')}暫時抓不到，可以按「重新把脈」再試。${K.includes('其他資料') ? '' : '買賣提示不看這些，不受影響。'}`; }
// 今日操作：要賣的、今天開盤要買的、盤中預備名單、持股登記
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const params = new URLSearchParams(location.search);
  const demo = params.has('demo') || !A.supabaseUrl;
  if (demo) document.querySelectorAll('a[data-keep]').forEach(a => a.href += '?demo');
  const sb = !demo && window.supabase ? window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey) : null; LinesAPI.local = true; // 日 K 在瀏覽器自己算（算不出來自動改問伺服器，見 linesapi.js）
  const SLOTS = 10, PRIORITY = { P: 0, A: 1, B: 2 };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  // 台股升降單位
  const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const roundUp = p => { const t = tick(p); return +(Math.ceil(p / t - 1e-9) * t).toFixed(2); };

  // ---------- 時間 ----------
  function taipeiNow() {
    if (demo && params.get('t')) { const [d, hm] = params.get('t').split('T'); return { date: d, hm }; }
    if (demo) return { date: '2026-12-11', hm: '13:22' };
    const s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }); return { date: s.slice(0, 10), hm: s.slice(11, 16) };
  }
  const weekday = d => new Date(d + 'T00:00:00Z').getUTCDay();
  const isWeekday = d => weekday(d) > 0 && weekday(d) < 6;
  function addTradingDays(d, n) { let t = Date.parse(d + 'T00:00:00Z'); while (n > 0) { t += 86400e3; const w = new Date(t).getUTCDay(); if (w > 0 && w < 6) n--; } return new Date(t).toISOString().slice(5, 10).replace('-', '/'); }

  // ---------- 資料 ----------
  const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
  const api = demo ? {
    plan: () => fetch('demo/plan.json').then(r => r.json()),
    dates: () => fetch('demo/index.json').then(r => r.json()).then(a => { IXC = a.slice(-2).reverse(); return a.map(r => r.d); }),
    stocks: () => fetch('demo/stocks.json').then(r => r.json()),
    quotes: () => fetch('demo/quotes.json').then(r => r.json()),
    positions: async () => LS.get('demo_positions', null) ?? demoPositions(),
    addPos: async p => { const a = await api.positions(); a.push({ ...p, id: Date.now() }); LS.set('demo_positions', a); },
    updPos: async (id, ch) => { const a = await api.positions(); LS.set('demo_positions', a.map(p => p.id === id ? { ...p, ...ch } : p)); },
    delPos: async id => { const a = await api.positions(); LS.set('demo_positions', a.filter(p => p.id !== id)); },
    addPosId: async p => { const a = await api.positions(), id = Date.now(); a.push({ ...p, id }); LS.set('demo_positions', a); return id; }, mentorOpen: async () => [], updAct: async () => { },
    pulse: () => fetch('demo/pulse.json').then(r => r.ok ? r.json() : null).catch(() => null), // 示範模式平常沒有這個檔（＝沒有把脈）；畫面測試時放假資料
    history: code => fetch(`demo/${code}.json`).then(r => r.ok ? r.json() : []).catch(() => []),
    recentPlans: () => fetch('demo/plan.json').then(r => r.json()).then(p => [{ d: p.d, buys: p.buys }]),
    cash: async () => LS.get('demo_cash', 300000), // 帳戶現金（示範）
    setCash: async v => LS.set('demo_cash', v),
    tgStatus: async () => LS.get('demo_tg', { linked: false }),
    tgCode: async code => LS.set('demo_tg', { linked: false, code }),
  } : {
    plan: async () => { const { data, error } = await sb.from('daily_plan_public').select('d,generated:data->generated,market:data->market,rules:data->rules,r20cut:data->r20cut,panicN:data->panicN,buys:data->buys,strong:data->strong,swing:data->swing,signals:data->signals,sells:data->sells').order('d', { ascending: false }).limit(1); if (error) throw error; return data[0] || null; }, // 觀察名單和內部狀態不給網頁（盤中檢查在伺服器）
    dates: async () => { const { data, error } = await sb.from('index_daily').select('d,c').order('d', { ascending: false }).limit(80); if (error) throw error; IXC = data.slice(0, 2); return data.map(r => r.d).reverse(); }, // IXC：最後兩天的加權收盤（即時報價讀不到時頁首用）
    stocks: () => cachedStocks(() => all(() => sb.from('stocks').select('code,name,market').order('code'))),
    quotes: async codes => { const r = await authFetch(sb, '/api/quotes?codes=' + codes.join(',')); if (!r.ok) throw new Error(window.apiErrText ? apiErrText(r) : '即時行情 ' + r.status); return r.json(); },
    positions: async () => { const { data, error } = await sb.from('positions').select('*').order('buy_date'); if (error) throw error; return data; },
    addPos: async p => { const { error } = await sb.from('positions').insert(p); if (error) throw error; },
    updPos: async (id, ch) => { const { error } = await sb.from('positions').update(ch).eq('id', id); if (error) throw error; },
    delPos: async id => { const { error } = await sb.from('positions').delete().eq('id', id); if (error) throw error; },
    addPosId: async p => { const { data, error } = await sb.from('positions').insert(p).select('id').single(); if (error) throw error; return data.id; },
    // Telegram 導師還沒登記的賣出建議（等回覆、或按了已照做但還沒用開盤價登記）：回報賣出後標成已登記，worker 才不會再加一次現金
    mentorOpen: async codes => { const { data, error } = await sb.from('mentor_actions').select('id,code,status,applied,price').neq('kind', 'buy').eq('applied', false).in('status', ['pending', 'done']).in('code', codes); if (error) throw error; return data || []; },
    updAct: async (id, ch) => { const { error } = await sb.from('mentor_actions').update(ch).eq('id', id); if (error) throw error; },
    pulse: async () => { const r = await authFetch(sb, '/api/pulse'); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || (window.apiErrText ? apiErrText(r) : '把脈 ' + r.status)); return j; },
    history: async code => { const { data, error } = await sb.from('prices').select('d,o,h,l,c,v,ref').eq('code', code).order('d', { ascending: false }).limit(260); if (error) throw error; return data.reverse(); },
    // 最近 15 個交易日的買點：每日計畫（上線後）＋歷史練習資料（上線前的日子），再補上隔天開盤價和之後的最高價
    recentPlans: async () => {
      const { data, error } = await sb.from('daily_plan_public').select('d,buys:data->buys').order('d', { ascending: false }).limit(15); if (error) throw error;
      const byDay = {}; for (const p of data || []) byDay[p.d] = (p.buys || []).map(b => ({ code: b.code, name: b.name, rule: b.rule, close: b.close }));
      const now = taipeiNow(); const mon = (o) => { const t = new Date(Date.parse(now.date.slice(0, 7) + '-15') + o * 31 * 864e5); return t.toISOString().slice(0, 7); };
      for (const m of [mon(-1), mon(0)]) { const M = await fetch(`data/replay/${m}.json`).then(r => r.ok ? r.json() : null).catch(() => null); if (!M || !M.b) continue;
        for (const [d, L] of Object.entries(M.b)) if (!byDay[d] && L && L.length) byDay[d] = L.map(([code, rule]) => ({ code, rule })); }
      const days = Object.keys(byDay).sort().slice(-15); if (!days.length) return [];
      const codes = [...new Set(days.flatMap(d => byDay[d].map(b => b.code)))];
      const px = {}; const span = Math.max(1, Math.ceil((Date.now() - Date.parse(days[0])) / 864e5)); const per = Math.max(5, Math.floor(900 / span)); const jobs = []; for (let i = 0; i < codes.length; i += per) jobs.push(sb.from('prices').select('code,d,o,h,c').in('code', codes.slice(i, i + per)).gte('d', days[0]).order('d').limit(1000)); for (const { data: P } of await Promise.all(jobs)) { for (const r of P || []) (px[r.code] = px[r.code] || []).push({ d: r.d, o: +r.o, h: +r.h, c: +r.c }); }
      return days.reverse().map(d => ({ d, buys: byDay[d].map(b => { const P = px[b.code] || []; const k = P.findIndex(x => x.d === d); const nx = k >= 0 ? P.slice(k + 1) : [];
        return { ...b, close: b.close ?? (k >= 0 ? P[k].c : null), entry: nx[0] ? nx[0].o : null, entryD: nx[0] ? nx[0].d : null, after: nx }; }) }));
    },
    // 帳戶現金（settings.cash；和導師模式設定的現金同一個值）。沒填＝null（不用 capital 推算）
    cash: async () => { const { data } = await sb.from('settings').select('cash').limit(1); return data && data[0] && data[0].cash != null ? +data[0].cash : null; },
    tgStatus: async () => { const { data } = await sb.from('settings').select('tg_chat_id,tg_link_code,notify').limit(1); const r = data && data[0]; return { linked: !!(r && r.tg_chat_id), code: r && r.tg_link_code, notify: r ? r.notify : true }; },
    tgCode: async code => { const { data: u } = await sb.auth.getUser(); const { error } = await sb.from('settings').upsert({ user_id: u.user.id, tg_link_code: code }); if (error) throw error; },
    setCash: async v => { const { data: u } = await sb.auth.getUser(); const { error } = await sb.from('settings').upsert({ user_id: u.user.id, cash: v }, { onConflict: 'user_id' }); if (error) throw error; },
  };
  function demoPositions() {
    const a = [
      { id: 1, code: '2305', name: '全友', rule: 'B', buy_date: '2026-12-10', buy_price: 33.15, shares: 3000, tp: 0.03, max_days: 20 },
      { id: 2, code: '2454', name: '聯發科', rule: 'P', buy_date: '2026-11-10', buy_price: 3940, shares: 25, tp: 0.05, max_days: 20 },
      { id: 3, code: '7711', name: '永擎', rule: 'B', buy_date: '2026-12-10', buy_price: 410.5, shares: 243, tp: 0.03, max_days: 20 },
      { id: 4, code: '2330', name: '台積電', rule: 'X', buy_date: '2026-09-01', buy_price: 2250, shares: 50, tp: null, max_days: null },
    ];
    LS.set('demo_positions', a); return a;
  }

  // ---------- 登入 ----------
  async function boot() {
    if (sb) { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } }
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start();
  }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault(); $('#loginErr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value });
    if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot();
  });
  $('#logout').addEventListener('click', async () => { if (sb) await sb.auth.signOut(); location.reload(); });
  if (demo) { $('#logout').classList.add('hidden'); $('#pwBtn').classList.add('hidden'); }
  $('#pwBtn').addEventListener('click', () => { $('#pwBox').classList.toggle('hidden'); $('#pwMsg').textContent = ''; $('#pw1').focus(); });
  $('#pwCancel').addEventListener('click', () => { $('#pwForm').reset(); $('#pwBox').classList.add('hidden'); });
  $('#pwForm').addEventListener('submit', async e => {
    e.preventDefault(); const a = $('#pw1').value, b = $('#pw2').value;
    if (a !== b) { $('#pwMsg').textContent = '兩次輸入的密碼不一樣'; return; }
    if (a.length < 6) { $('#pwMsg').textContent = '至少要 6 個字'; return; }
    $('#pwMsg').textContent = '儲存中…';
    const { error } = await sb.auth.updateUser({ password: a });
    if (error) { $('#pwMsg').textContent = /same|different/i.test(error.message) ? '新密碼不能和舊密碼一樣' : /weak|short|length/i.test(error.message) ? '密碼太簡單，請加長或混用英文數字' : '修改失敗：' + error.message; return; }
    $('#pwForm').reset(); $('#pwMsg').textContent = '✅ 密碼已更新，下次登入請用新密碼';
  });

  // ---------- 狀態 ----------
  let PULSE = null, PERR = '', PAT = 0, PLAN = null, DATES = [], NAMES = {}, POS = [], CASH = null, Q = {}, QAT = null, QERR = '', QLOAD = true, IXC = [], timer = null, HIST = {}, RECENT = [], LIVEW = null, LIVEN = 0;
  const RULE = r => (PLAN && PLAN.rules[r]) || { name: '自己買的', tp: null, maxDays: null };

  function phase(now) {
    if (!isWeekday(now.date)) return { k: 'closed', t: '休市（週末）' };
    const ix = Q.t00; if (ix && ix.date && ix.date !== now.date.replace(/-/g, '') && now.hm >= '09:05') return { k: 'closed', t: '休市' };
    if (now.hm < '09:00') return { k: 'pre', t: '盤前' };
    if (now.hm < '13:30') return { k: 'open', t: '盤中' };
    return { k: 'post', t: '收盤後' };
  }
  // 計畫是「今天」用的，還是收盤後算好給「明天」用的
  function planRole(now) {
    if (!PLAN) return 'none';
    if (PLAN.d === now.date) return 'tomorrow';
    // 計畫日和今天之間還隔著平日 → 中間有交易日的資料沒更新（遇到連假也會這樣，所以文字寫「可能」）
    let gap = 0; for (let t = Date.parse(PLAN.d + 'T00:00:00Z') + 86400e3; t < Date.parse(now.date + 'T00:00:00Z'); t += 86400e3) { const w = new Date(t).getUTCDay(); if (w > 0 && w < 6) gap++; }
    return gap > 0 ? 'stale' : 'today';
  }
  function heldDays(buyDate, now, ph) {
    let n = DATES.filter(d => d > buyDate && d <= now.date).length;
    if (isWeekday(now.date) && !DATES.includes(now.date) && now.date > buyDate && ph.k !== 'pre' && ph.k !== 'closed') n++;
    return n;
  }
  // 資金：只有一個「帳戶現金」（CASH＝settings.cash）。總資產＝現金＋持股市值；每檔＝總資產 1/10，而且不超過可用現金（left）
  const pxOf = code => { const q = Q[code]; if (q && q.price) return q.price; const c = PULSE && (PULSE.cards || []).find(x => x.code === code); return c && c.price || null; };
  const holdVal = () => POS.filter(p => !p.sell_date).reduce((a, p) => a + p.shares * (pxOf(p.code) || p.buy_price || 0), 0);
  const equity = () => CASH == null ? null : CASH + holdVal();
  const lotsFor = (price, left = CASH) => { const eq = equity(); if (eq == null || !(price > 0)) return { none: true, lots: 0, odd: 0, cost: NaN };
    const amt = Math.max(0, Math.min(eq / SLOTS, left ?? 0)); const lots = Math.floor(amt / (price * 1000)); return lots >= 1 ? { lots, odd: 0, cost: lots * 1000 * price } : { lots: 0, odd: Math.floor(amt / price), cost: Math.floor(amt / price) * price }; };
  const qtyText = q => q.none ? '（股數：先在最上面填帳戶現金）' : q.lots ? `${q.lots} 張` : `${q.odd} 股（零股）`;
  const wan = v => Math.abs(v) >= 1e4 ? (+(v / 1e4).toFixed(1)).toLocaleString() + ' 萬' : fmt(v, 0);
  // 頁首「總資產 X（現金 Y＋持股 Z）」；帳戶現金沒填 → 「請填帳戶現金」＋快速輸入（就地編輯，不換頁）
  function renderCap() {
    const t = $('#capTxt'); if (!t) return; const eq = equity();
    t.innerHTML = CASH == null ? '<span class="capneed">請填帳戶現金</span>' : `${wan(eq)}<span class="capsub">（現金 ${wan(CASH)}＋持股 ${wan(holdVal())}）</span>`;
    if (CASH == null && !$('#cashBar')) cashBar();
    if (window.StratOps && StratOps.setEquity) StratOps.setEquity(eq);
  }
  function cashBar() {
    let el = $('#cashBar'); if (!el) { $('header').insertAdjacentHTML('afterend', '<div id="cashBar" class="cashbar"></div>'); el = $('#cashBar'); }
    el.innerHTML = `<label>帳戶現金 <input id="cashIn" type="number" inputmode="numeric" min="0" step="1000" value="${CASH == null ? '' : CASH}" placeholder="證券戶裡的現金"> 元</label><button id="cashOk" class="small">儲存</button>${CASH == null ? '' : '<button id="cashNo" class="ghost small">取消</button>'}
      <span id="cashMsg" class="small muted">${CASH == null ? '<b class="capneed">請填帳戶現金</b>：開盤的單、急跌買進的股數都照「現金＋持股市值」的 1/10 算，而且不超過可用現金。' : `持股市值 ${fmt(holdVal(), 0)} 元會自動算（照登記的持股和現價）。`}和導師模式設定的現金是同一個。</span>`;
    const go = async () => { const raw = $('#cashIn').value.trim(); const v = raw === '' ? NaN : +raw; if (!(v >= 0)) { $('#cashMsg').textContent = '請填 0 以上的金額（沒有現金就填 0）'; return; }
      try { await api.setCash(Math.round(v)); } catch (e) { $('#cashMsg').innerHTML = `<span class="err">儲存失敗：${esc(e.message || e)}</span>`; return; }
      CASH = Math.round(v); el.remove(); window.dispatchEvent(new CustomEvent('mentorcash', { detail: { cash: CASH, src: 'head' } })); };
    $('#cashOk').onclick = go; $('#cashIn').onkeydown = e => { if (e.key === 'Enter') go(); };
    const no = $('#cashNo'); if (no) no.onclick = () => el.remove();
    return el;
  }

  // 指數報價（頁首、今日盤勢）：即時報價有價格就用；收盤後 Yahoo 即時報價有時讀不到指數 → 改用把脈結果裡的指數（伺服器另外抓的報價、日線收盤）
  //   → 再不行用收盤資料（index_daily 最後兩天，只有加權）→ 計畫資料的加權收盤。盤中照舊用即時報價
  const ymd = d => String(d || '').replace(/-/g, '');
  function ixQ(code) {
    const q = Q[code]; if (q && q.price) return q;
    const pq = PULSE && PULSE.quotes && PULSE.quotes[code]; if (pq && pq.price) return { ...pq, date: ymd(pq.date), src: 'pulse' };
    const m = PULSE && PULSE.market && PULSE.market[code]; if (m && m.price) return { price: m.price, prev: m.prev || null, date: ymd(m.date), src: 'close' };
    if (code === 't00') { if (IXC.length && +IXC[0].c > 0) return { price: +IXC[0].c, prev: IXC[1] && +IXC[1].c > 0 ? +IXC[1].c : null, date: ymd(IXC[0].d), src: 'close' };
      const mk = PLAN && PLAN.market; if (mk && mk.close) return { price: +mk.close, prev: null, date: ymd(mk.d || PLAN.d), src: 'close' }; }
    return q || null;
  }
  // ---------- 畫面 ----------
  function render() {
    const now = taipeiNow(), ph = phase(now), role = planRole(now);
    const ix = ixQ('t00'), mk = PLAN && PLAN.market;
    const idxNow = ix && ix.price; const idxCh = ix && ix.prev ? idxNow / ix.prev - 1 : NaN;
    // 即時重新檢查預備名單
    const live = evalWatch(ph, role);
    $('#status').innerHTML = `
      <span><b>${now.date.slice(5).replace('-', '/')} ${now.hm}</b> <span class="tag ph-${ph.k}">${ph.t}</span></span>
      <span>加權 <b class="${cls(idxCh)}">${fmt(idxNow ?? (mk && mk.close))}</b> ${Number.isFinite(idxCh) ? `<span class="${cls(idxCh)}">${pct(idxCh, 2)}</span>` : ''}</span>
      ${mk ? `<span>60 日線約 <b>${fmt(role === 'today' ? mk.thrNext : mk.ma60, 0)}</b>（${(idxNow ?? mk.close) < (role === 'today' ? mk.thrNext : mk.ma60) ? '<b class="dnc">大盤在線下</b>' : '<b class="upc">大盤在線上</b>'}）</span>` : ''}
      
      <span class="muted small">計畫資料 ${PLAN ? PLAN.d : '—'}｜行情 ${QAT ? QAT : QLOAD ? '讀取中…' : '—'}${ix && ix.src === 'close' && ix.date ? `｜指數用 ${+ix.date.slice(4, 6)}/${+ix.date.slice(6, 8)} 收盤` : ''}${QERR ? `｜<span class="err">${esc(QERR)}</span>` : ''}</span>
      <button id="refresh" class="ghost small">更新</button>`;
    $('#refresh').onclick = () => load(true);
    renderCap();
    const n = $('#notice');
    if (role === 'stale') { n.textContent = `操作計畫停在 ${PLAN.d}。如果中間不是連假，代表收盤資料沒有更新（每天 16:40、19:20 自動更新），下面的買進名單可能已過期。`; n.classList.remove('hidden'); }
    else if (role === 'none') { n.textContent = '還沒有操作計畫：收盤更新程式第一次執行後就會出現。'; n.classList.remove('hidden'); }
    else n.classList.add('hidden');
    renderMarket(now, ph, role, live); renderSells(now, ph); renderBuys(now, ph, role); renderWatch(live, ph, role); renderRecent(now); renderClosed();
  }

  function renderSells(now, ph) {
    const open = POS.filter(p => !p.sell_date);
    const items = open.map(p => {
      const q = Q[p.code] || {}; const price = q.price; const rule = RULE(p.rule); const tp = p.tp ?? rule.tp; const maxD = tp ? (p.max_days ?? rule.maxDays ?? 20) : null;
      const target = tp ? roundUp(p.buy_price * (1 + tp)) : null; const n = heldDays(p.buy_date, now, ph);
      const pl = Number.isFinite(price) ? price / p.buy_price - 1 : NaN;
      let act, lvl;
      if (!tp) { act = '要不要賣，看上面的「導師建議」（照突破新高的賣法）。'; lvl = 0; }
      else if (q.high >= target && q.date === now.date.replace(/-/g, '')) { act = `今天最高 ${fmt(q.high)} 已碰到停利價 <b>${fmt(target)}</b>：有掛停利單應已成交；沒掛的話，現在就賣。`; lvl = 3; }
      else if (Number.isFinite(price) && price >= target) { act = `現價已到停利價 <b>${fmt(target)}</b>，賣出。`; lvl = 3; }
      else if (n >= maxD) { act = `已持有 ${n} 個交易日，到期：<b>今天 13:25 前賣出</b>${n > maxD ? '（已超過期限）' : ''}。`; lvl = 2; }
      else if (n === maxD - 1) { act = `續抱，停利單掛 <b>${fmt(target)}</b>。明天是第 ${maxD} 個交易日，明天收盤前一定要賣。`; lvl = 1; }
      else { act = `續抱，停利單掛 <b>${fmt(target)}</b>（${Number.isFinite(price) ? `還差 ${pct(target / price - 1)}` : '漲 ' + (tp * 100) + '%'}）。最晚第 ${maxD} 個交易日（約 ${addTradingDays(now.date, maxD - n)}）收盤前賣。`; lvl = 0; }
      // 自訂價位：停損、目標、提醒
      const isToday = q.date === now.date.replace(/-/g, ''); const lo = isToday ? q.low : null, hi = isToday ? q.high : null; const mine = [];
      if (p.stop_price) { const hit = (lo ?? price) <= p.stop_price; mine.push(`停損 ${fmt(+p.stop_price)}${hit ? '（<b class="dnc">已跌破</b>）' : ''}`); if (hit) { act = `🔔 跌破你設的停損價 ${fmt(+p.stop_price)}。` + act; lvl = Math.max(lvl, 3); } }
      if (p.target_price) { const hit = (hi ?? price) >= p.target_price; mine.push(`目標 ${fmt(+p.target_price)}${hit ? '（<b class="upc">已達到</b>）' : ''}`); if (hit) { act = `🔔 漲到你設的目標價 ${fmt(+p.target_price)}。` + act; lvl = Math.max(lvl, 3); } }
      if (p.alert_price) { const hit = lo != null && hi != null && lo <= p.alert_price && hi >= p.alert_price; mine.push(`提醒 ${fmt(+p.alert_price)}${hit ? '（<b>今天碰到了</b>）' : ''}`); if (hit) lvl = Math.max(lvl, 2); }
      return { p, q, price, target, n, maxD, pl, act, lvl, rule, mine };
    }).sort((a, b) => b.lvl - a.lvl);
    $('#sellCount').textContent = items.filter(x => x.lvl >= 2).length ? `${items.filter(x => x.lvl >= 2).length} 檔要動作` : (items.length ? `持有 ${items.length} 檔` : '');
    $('#sells').innerHTML = items.length ? items.map(x => `
      <article class="card2 lvl${x.lvl}">
        <div class="row1"><a class="nm" href="chart.html${demo ? '?demo' : ''}#${esc(x.p.code)}">${esc(x.p.name || NAMES[x.p.code] || '')} <span class="cd">${esc(x.p.code)}</span></a><span class="tag r${esc(x.p.rule)}">${esc(x.rule.name)}</span>
          <span class="px ${cls(x.pl)}">${fmt(x.price)}</span><span class="${cls(x.pl)}">${pct(x.pl)}</span></div>
        <p class="act">${x.lvl >= 2 ? '🔔 ' : ''}${x.act}</p>${(window.Warn && Warn.of(x.p.code).length) || (window.BuyScore && BuyScore.of(x.p.code)) ? `<p class="small">${window.BuyScore ? BuyScore.line(x.p.code) : ''}${window.Warn ? Warn.chips(x.p.code, ' ') : ''}</p>` : ''}
        ${x.mine.length ? `<p class="small">我的價位：${x.mine.join('｜')}</p>` : ''}
        <p class="muted small">${esc(x.p.buy_date)} 以 ${fmt(x.p.buy_price)} 買 ${x.p.shares >= 1000 && x.p.shares % 1000 === 0 ? x.p.shares / 1000 + ' 張' : x.p.shares + ' 股'}｜已持有 ${x.n}${x.maxD ? ' / ' + x.maxD : ''} 個交易日｜未實現 ${Number.isFinite(x.price) ? fmt((x.price - x.p.buy_price) * x.p.shares, 0) + ' 元' : '—'}（未扣費用）</p>
        <div class="btns"><a class="btnlink" href="pulse.html${demo ? '?demo' : ''}#${esc(x.p.code)}">設提醒價位</a>${SellReport.btn(x.p.code)}<button class="ghost small" data-del="${x.p.id}">刪除</button></div>
      </article>`).join('') : '<p class="muted">目前沒有登記的持股。買進後在下方「持股登記」填一筆，這裡就會提醒你什麼時候賣。</p>';
  }


  // ---------- 持股把脈（3 秒／30 秒／展開看全部） ----------
  const LIGHT = PulseUI.LIGHT, p0 = PulseUI.p0;
  function renderBrief() {
    const el = $('#brief'); if (!el) return;
    if (!PULSE && demo) { el.innerHTML = '<p class="muted">示範模式沒有持股把脈：登入後這裡會顯示一句話結論、整體持股、導師建議和每檔病歷卡。</p>'; return; }
    const nHold = new Set(POS.filter(p => !p.sell_date).map(p => p.code)).size, srBtn = nHold ? SellReport.btn('', nHold) : ''; // 回報賣出：把脈還在算或讀不到時也按得到
    if (!PULSE) { el.innerHTML = srBtn + (PERR ? `<p class="err">${esc(PERR)}</p>` : '<p class="muted">把脈中…（第一次約 5 秒）</p>'); return; }
    const P = PULSE, pf = P.portfolio;
    const cards = P.cards.filter(c => !c.error && c.hold);
    const bad = P.cards.filter(c => c.error);
    // 一句話總結、開盤的單、導師建議：和模擬投資頁共用 web/ordui.js（單子裡已經有的事，上面這一句和下面導師建議都不再重講一次）
    // 一句話總結、開盤的單、導師建議：伺服器 shared/advice.js 算好的同一份（P.mentor，和模擬頁、Telegram 相同），web/ordui.js 只負責畫
    const top = OrdUI.topHtml(P, OrdUI.headline(P));
    const port = cards.length ? `<div class="port">
      <div><span class="muted small">持股市值</span><b>${fmt(pf.value, 0)}</b></div>
      <div><span class="muted small">總損益</span><b class="${cls(pf.pnl)}">${fmt(pf.pnl, 0)}（${pct(pf.pnlPct)}）</b></div>
      <div><span class="muted small">${P.marketOpen ? '今天' : '最近一天'}</span><b class="${cls(pf.today)}">${fmt(pf.today, 0)}（${pct(pf.todayPct, 2)}）</b></div>
      <div class="wbar">${pf.weights.map((w, i) => `<span style="flex:${w.w};background:hsl(${190 + i * 47},55%,42%)" title="${esc(w.name)} ${p0(w.w)}">${w.w > 0.08 ? esc(w.name) + ' ' + p0(w.w) : ''}</span>`).join('')}</div>
      ${pf.notes.length ? `<ul class="notes">${pf.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</div>` : '<p class="muted">還沒有登記持股，在下方「持股登記」新增後就會開始把脈。</p>';
    const card = c => PulseUI.card(c);
    el.innerHTML = top + srBtn + (sb ? OrdUI.watchHtml(P) : '') + OrdUI.ordHtml(P) + OrdUI.mentorHtml(P, { cls: !!sb }) + `<h3>持股總覽</h3>` + port + (cards.length ? `<details class="fold"><summary><b>每檔持股病歷</b> <span class="muted small">關鍵價、籌碼、盤中狀況、歷史類似情況（${cards.length} 檔）</span></summary><div class="pcs">${cards.map(card).join('')}</div></details>` : '') + (bad.length ? `<p class="muted small">無法把脈：${bad.map(c => esc((c.name || c.code) + '（' + c.error + '）')).join('、')}</p>` : '') +
      (P.errors && P.errors.length ? `<p class="muted small" style="overflow-wrap:anywhere">${errText(P.errors)}</p>` : '');
    el.querySelectorAll('[data-cls]').forEach(b => b.insertAdjacentHTML('afterend', ' ' + SellReport.btn(b.dataset.cls))); // 導師建議每一檔旁邊
    const b = $('#pRefresh'); if (b) b.onclick = () => loadPulse(true);
    OrdUI.bindWatch(sb, P, taipeiNow()); // 「加到自選股」：建議裡要買、要賣的股票加到新分頁「導師 M/D」
    // 「改」持股類別：寫在這檔每一筆持股的備註（positions.note 的〔分類:…〕標籤），存好重新把脈
    if (sb) OrdUI.bindCls(el, async (code, k) => { const c = P.cards.find(x => x.code === code); const ids = (c && c.hold && c.hold.ids) || []; if (!ids.length) throw new Error('找不到這檔的持股紀錄');
      const { data, error } = await sb.from('positions').select('id,note').in('id', ids); if (error) throw error;
      const tag = { brk: '突破', dip: '急跌', own: '自己判斷' }[k], put = n => { const b = String(n || '').replace(/\s*〔分類:[^〕]*〕/g, '').trim(); return tag ? `${b ? b + ' ' : ''}〔分類:${tag}〕` : (b || null); };
      for (const r of data || []) await api.updPos(r.id, { note: put(r.note) }); }, () => loadPulse(true));
    el.querySelectorAll('[data-ord]').forEach(r => r.onclick = () => { if (window.StockViewer) StockViewer.open(r.dataset.ord, OrdUI.list()); else location.href = 'chart.html#' + encodeURIComponent(r.dataset.ord); });
    OrdUI.pxAfter(); // 每一筆買賣右邊的現價：先用快取填，缺的再一次批次去拿
  }


  // 把脈只打一次：這一頁的盤前快報（premarket.js）也用同一份（window.pulseShared）；force＝持股、現金改了，一定重算
  let READY = false; // 計畫、現金、持股都讀到了（之前先不要重畫整頁，不然會閃一下「還沒有操作計畫」）
  let PUP = null, PUT = 0; function pulseGet(force) { if (!PUP || force || Date.now() - PUT > 170e3) { PUT = Date.now(); const p = PUP = api.pulse(); p.catch(() => { if (PUP === p) PUP = null; }); } return PUP; }
  if (sb) window.pulseShared = () => pulseGet(false);
  async function loadPulse(force) {
    if (!force && PULSE && Date.now() - PAT < 170e3) return; // 盤中每 3 分鐘重新把脈一次就夠（伺服器端另有快取）
    try { PULSE = await pulseGet(force); PERR = ''; PAT = Date.now(); } catch (e) { PERR = '把脈失敗：' + (e.message || e); }
    renderBrief(); if (READY && (!(Q.t00 && Q.t00.price) || !(Q.o00 && Q.o00.price))) render(); /* 即時報價沒有指數：把脈結果裡有，頁首改用它 */
  }

  // ---------- 持股健檢：用三條線描述現況（不是回測過的賣出規則） ----------
  const STN = [['多頭強', '#ef4444'], ['多頭整理', '#22d3ee'], ['空頭反彈', '#e040fb'], ['空頭', '#22c55e']];
  function healthOf(code, now, ph) {
    const J = HIST[code]; if (!J || !J.rows || J.rows.length < 80) return null; // 三條線由伺服器算好（含今天盤中）
    const R = J.rows, L = J.L, n = R.length - 1, rows = R;
    if ((Date.parse(now.date) - Date.parse(R[n].d)) / 86400e3 > 10) return { stale: R[n].d };
    const avg = (k) => R.slice(-k).reduce((a, r) => a + r.c, 0) / k;
    const C = R.map(r => r.c), m60 = avg(60), m20 = avg(20);
    let lastSig = -1; for (let i = n; i >= Math.max(0, n - 60); i--) if (L.sig[i]) { lastSig = i; break; }
    const live = rows.at(-1).d === now.date && !DATES.includes(now.date);
    return { st: L.state[n], trend: L.trend[n], trend5: L.trend[n - 5], mom: L.mom[n], flow: L.flow[n], c: C[n], m20, m60,
      r5: C[n] / C[n - 5] - 1, sig: lastSig >= 0 ? { t: L.sig[lastSig], d: R[lastSig].d, ago: n - lastSig } : null, live };
  }
  function healthHtml(p, now, ph) {
    const h = healthOf(p.code, now, ph);
    if (!h) return `<p class="muted small">健檢：${HIST[p.code] ? (HIST[p.code].rows ? '歷史資料不足 80 個交易日' : '暫時讀不到走勢') : '讀取歷史資料中…'}</p>`;
    if (h.stale) return `<p class="muted small">健檢：歷史股價還在補（目前補到 ${esc(h.stale)}），補完就會出現。</p>`;
    const warn = [], good = [];
    if (h.st != null) (h.st >= 2 ? warn : good).push(`狀態 ${STN[h.st][0]}`);
    (h.trend > 0 ? good : warn).push(`趨勢${h.trend > 0 ? '為正' : '為負'}（${h.trend > h.trend5 ? '比 5 天前上升' : '比 5 天前下降'}）`);
    (h.c > h.m60 ? good : warn).push(`${h.c > h.m60 ? '站上' : '跌破'} 60 日線（${pct(h.c / h.m60 - 1)}）`);
    (h.flow > 0 ? good : warn).push(`資金${h.flow > 0 ? '流入' : '流出'}`);
    if (h.mom < -0.10) warn.push(`超跌：比 26 日線低 ${(-h.mom * 100).toFixed(1)}%（回測中這種位置常有反彈，但也可能續跌）`);
    else if (h.mom > 0.15) warn.push(`短線過熱：比 26 日線高 ${(h.mom * 100).toFixed(1)}%`);
    if (h.sig && h.sig.ago <= 5) (h.sig.t === 'sell' ? warn : good).push(`${h.sig.ago === 0 ? '今天' : h.sig.ago + ' 天前'}出現${h.sig.t === 'sell' ? '賣點（短線轉弱）' : '買點（短線轉強）'}`);
    const score = warn.length; const v = score >= 4 ? ['警示', '#ef4444'] : score >= 2 ? ['注意', '#f59e0b'] : ['健康', '#22c55e'];
    return `<div class="health"><span class="tag" style="background:${v[1]}">健檢：${v[0]}</span>
      <span class="small muted">${h.live ? '含今天盤中價' : '以最近收盤計算'}｜動能 ${pct(h.mom)}｜近 5 日 ${pct(h.r5)}｜20 日線 ${fmt(h.m20)}｜60 日線 ${fmt(h.m60)}</span>
      ${warn.length ? `<p class="small"><b class="dnc2">要留意：</b>${warn.map(esc).join('；')}</p>` : ''}
      ${good.length ? `<p class="small"><b class="ok2">正面：</b>${good.map(esc).join('；')}</p>` : ''}
      ${p.rule === 'X' ? '<p class="muted small">這是自己買的股票，不在回測規則內：健檢只描述現況。回測顯示三條線的買賣點本身並沒有比隨機進出好，請把它當參考，不要當成賣出訊號。</p>' : ''}
    </div>`;
  }
  async function loadHistories() {
    const codes = [...new Set(POS.filter(p => !p.sell_date).map(p => p.code))].filter(c => !HIST[c] || Date.now() - (HIST[c].at || 0) > 180e3);
    await Promise.all(codes.map(async c => { try { HIST[c] = { ...(await LinesAPI(sb, c, { tf: 'd', n: 200 })), at: Date.now() }; } catch (e) { HIST[c] = HIST[c] && HIST[c].rows ? HIST[c] : { at: Date.now() }; } }));
    render();
  }

  // ---------- 訊號紀錄：最近幾天出現過的買進訊號與之後的表現 ----------
  function renderRecent(now) {
    const el = $('#recent'); if (!el) return;
    const rows = []; const held = new Set(POS.filter(p => !p.sell_date).map(p => p.code));
    for (const day of RECENT) for (const b of (day.buys || [])) rows.push({ d: day.d, ...b });
    if (!rows.length) { el.innerHTML = '<p class="muted">最近 15 個交易日沒有短線買進訊號。</p>'; return; }
    // 先統計全部，再只列最近 40 筆
    const st = { tp: 0, exp: 0, hold: 0, wait: 0, sum: 0, n: 0 };
    for (const r of rows) { const rule = RULE(r.rule); const A = r.after || []; if (!r.entry) { st.wait++; continue; } const k = rule.tp ? A.findIndex(x => x.h >= r.entry * (1 + rule.tp)) : -1; const md = rule.maxDays || 20;
      let ret; if (k >= 0) { st.tp++; ret = A[k].o >= r.entry * (1 + rule.tp) ? A[k].o / r.entry - 1 : rule.tp; } else if (A.length >= md) { st.exp++; ret = A[md - 1].c / r.entry - 1; } else { st.hold++; ret = A.at(-1).c / r.entry - 1; } st.sum += ret; st.n++; }
    const sumHtml = `<p>最近 15 個交易日共 <b>${rows.length}</b> 筆短線訊號：已停利 <b class="upc">${st.tp}</b> 筆、到期 ${st.exp} 筆、持有中 ${st.hold} 筆${st.wait ? `、等隔天開盤 ${st.wait} 筆` : ''}；照規則平均 <b class="${cls(st.sum)}">${st.n ? pct(st.sum / st.n) : '—'}</b>（持有中的用現價算；和 2015–2026 回測的勝率 95～97% 相近）。</p>`;
    const more = rows.length > 40 ? rows.length - 40 : 0; rows.length = Math.min(rows.length, 40);
    el.innerHTML = sumHtml + `<div class="scroll"><table class="tbl mct"><tr><th>訊號日</th><th>股票</th><th>規則</th><th>買進價（隔天開盤）</th><th>現價</th><th>買進後漲跌</th><th>照規則的結果</th><th></th></tr>${rows.map(r => {
      const q = Q[r.code] || {}; const rule = RULE(r.rule); const tp = rule.tp, maxD = rule.maxDays || 20;
      const base = r.entry || r.close; const ch = q.price && base ? q.price / base - 1 : NaN;
      let res = '';
      if (!r.entry) res = '<span class="muted">隔天開盤買（還沒到）</span>';
      else { const A = r.after || []; const hit = tp ? A.findIndex(x => x.h >= r.entry * (1 + tp)) : -1;
        if (hit >= 0) { const gap = A[hit].o >= r.entry * (1 + tp); const rr = gap ? A[hit].o / r.entry - 1 : tp; res = `<b class="upc">已停利 ${pct(rr)}</b><span class="muted small">（${esc(A[hit].d.slice(5).replace('-', '/'))}${gap ? '，開盤就超過停利價' : ''}）</span>`; }
        else if (A.length >= maxD) res = `<span class="muted">${maxD} 天到期，收 ${pct(A[maxD - 1].c / r.entry - 1)}</span>`;
        else res = `持有中第 ${A.length} 天${tp ? `<span class="muted small">，停利 ${fmt(roundUp(r.entry * (1 + tp)))}</span>` : ''}`; }
      return `<tr><td>${esc(r.d.slice(5).replace('-', '/'))}</td><td><a href="chart.html${demo ? '?demo' : ''}#${esc(r.code)}">${esc(r.name || NAMES[r.code] || '')} ${esc(r.code)}</a></td><td>${esc(rule.name)}</td><td>${r.entry ? fmt(r.entry) : '—'}<span class="muted small">${r.close ? `（訊號日收 ${fmt(r.close)}）` : ''}</span></td><td>${fmt(q.price)}</td><td class="${cls(ch)}">${pct(ch)}</td><td>${res}</td><td>${held.has(r.code) ? '持有中' : ''}</td></tr>`; }).join('')}</table></div>
      ${more ? `<p class="muted small">另外還有 ${more} 筆較早的訊號沒列出。</p>` : ''}<p class="muted small">短線規則是訊號隔天開盤買、漲到停利價就賣、最多抱 20 個交易日；所以漲跌從隔天開盤價算。這裡是照規則的結果，不代表你實際的買賣。</p>`;
  }

  // ---------- 今日盤勢：加權、櫃買、均線位置、恐慌計數 ----------
  function renderMarket(now, ph, role, live) {
    const el = $('#mkt'); const t = ixQ('t00'), o = ixQ('o00'), mk = PLAN && PLAN.market;
    const chg = x => x && x.price && x.prev ? x.price / x.prev - 1 : NaN;
    const today = role !== 'tomorrow' && t && t.date === now.date.replace(/-/g, '');
    const ct = chg(t), co = chg(o);
    const idx = t && t.price ? t.price : mk && mk.close;
    const ma60 = mk ? (role === 'tomorrow' ? mk.ma60 : mk.thrNext) : NaN, ma20 = mk ? (role === 'tomorrow' ? mk.ma20 : mk.thr20Next) : NaN;
    const card = (nm, x, extra, code) => `<a class="mcard mlink" href="chart.html#${code}" title="看${nm}走勢"><div class="mnm">${nm} <span class="muted small">看走勢 ›</span></div><div class="mpx ${cls(chg(x))}">${fmt(x && x.price, 2)}</div>
      <div class="${cls(chg(x))}">${x && x.prev ? (x.price - x.prev >= 0 ? '▲ ' : '▼ ') + fmt(Math.abs(x.price - x.prev), 2) + '（' + pct(chg(x), 2) + '）' : '—'}</div>
      <div class="muted small">${x && x.low ? `今日區間 ${fmt(x.low, 0)}–${fmt(x.high, 0)}` : ''}${extra || ''}</div></a>`;
    const lines = [];
    if (Number.isFinite(ct)) {
      const word = ct <= -0.03 ? '重挫' : ct <= -0.015 ? '大跌' : ct < -0.005 ? '小跌' : ct <= 0.005 ? '平盤附近' : ct < 0.015 ? '小漲' : ct < 0.03 ? '大漲' : '大漲（漲幅很大）';
      lines.push(`<b>${today ? '今天' : '最近一個交易日'}加權${word}</b>（${pct(ct, 2)}）${Number.isFinite(co) ? `，櫃買${pct(co, 2)}${co < ct - 0.01 ? '，中小型股比權值股更弱' : co > ct + 0.01 ? '，中小型股比權值股強' : ''}` : ''}。`);
    }
    if (Number.isFinite(ma60)) lines.push(idx < ma60 ? `加權在 60 日線（約 ${fmt(ma60, 0)}）<b>之下</b>，屬空頭格局：突破新高不買新股${Number.isFinite(mk && mk.ma120) ? '' : ''}；加權如果比季線低 10% 以上，空手的錢可以平均買成交值前 10 大（急跌買進）。` : `加權在 60 日線（約 ${fmt(ma60, 0)}）之上，屬多頭格局${idx < ma20 ? '，但已跌破 20 日線，短線轉弱' : ''}。`);
    if (mk && Number.isFinite(mk.r20)) lines.push(`近 5 日 ${pct(mk.r5)}、近 20 日 ${pct(mk.r20)}（到 ${mk.d} 收盤）。`);
    { const B = $('#ixbar'); if (B) { const it = (nm, x, code) => `<button class="ixi" data-ix="${code}"><span class="muted">${nm}</span> <b class="${cls(chg(x))}">${x && x.price ? fmt(x.price, 2) : '—'}</b> <span class="${cls(chg(x))}">${Number.isFinite(chg(x)) ? (chg(x) >= 0 ? '▲' : '▼') + pct(chg(x), 2) : ''}</span></button>`;
      B.innerHTML = it('加權', t, 't00') + it('櫃買', o, 'o00') + (Number.isFinite(ma60) ? `<span class="muted small">${idx < ma60 ? '加權在季線下' : '加權在季線上'}</span>` : '');
      B.querySelectorAll('[data-ix]').forEach(b => b.onclick = () => window.StockViewer ? StockViewer.open(b.dataset.ix, ['t00', 'o00']) : (location.href = 'chart.html#' + b.dataset.ix)); } } /* 頁面最上面常駐的加權、櫃買（不用展開「今日盤勢」）；點了同頁開 K 線圖 */
    el.innerHTML = `<div class="mcards">${card('加權指數', t, Number.isFinite(ma60) ? `｜60 日線約 ${fmt(ma60, 0)}｜20 日線約 ${fmt(ma20, 0)}` : '', 't00')}${card('櫃買指數', o, '', 'o00')}</div>
      <div class="assess">${lines.map(l => `<p>${l}</p>`).join('') || '<p class="muted">等待行情…</p>'}<p class="muted small" data-x>盤勢評估是依目前漲跌、均線位置整理的描述；有回測根據的是大盤濾網（季線、120 日線 3%）和急跌買進（季線下 10%，買成交值前 10 大）。</p></div>`;
  }


  // ---------- Telegram 綁定 ----------
  async function renderTg() {
    const el = $('#tg'); if (!el) return; const bot = A.telegramBot;
    if (!bot) { el.innerHTML = '<p class="muted">提醒機器人還在設定中。</p>'; return; }
    let st; try { st = await api.tgStatus(); } catch (e) { el.innerHTML = `<p class="err">讀取失敗：${esc(e.message || e)}</p>`; return; }
    if (st.linked) { el.innerHTML = `<p>✅ 已綁定 Telegram。盤中有狀況會即時通知，每天 17:40 傳盤後報告。${st.notify === false ? '（目前暫停中，在 Telegram 傳 /go 恢復）' : ''}</p><p class="muted small">在 Telegram 傳 /report 可以馬上收到報告，/stop 暫停通知。</p>`; return; }
    el.innerHTML = `<p>綁定後，停損、停利、到期、恐慌日、大盤急跌等提醒會直接傳到你的 Telegram。</p><button id="tgGo">綁定 Telegram</button><div id="tgStep"></div>`;
    $('#tgGo').onclick = async () => {
      const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
      try { await api.tgCode(code); } catch (e) { $('#tgStep').innerHTML = `<p class="err">失敗：${esc(e.message || e)}</p>`; return; }
      $('#tgStep').innerHTML = `<ol class="small"><li>點這裡打開機器人：<a href="https://t.me/${esc(bot)}?start=${code}" target="_blank" rel="noopener">@${esc(bot)}</a></li><li>在 Telegram 按「開始」（Start）。沒有按鈕的話，傳送 <b>/start ${code}</b></li><li>收到「綁定成功」後，回來重新整理這頁。</li></ol>`;
    };
  }

  function buyList() {
    const seen = {}; const out = [];
    for (const b of [...PLAN.buys].sort((a, b) => PRIORITY[a.rule] - PRIORITY[b.rule] || b.val20 - a.val20)) {
      if (seen[b.code]) { seen[b.code].also.push(b); continue; } const x = { ...b, also: [] }; seen[b.code] = x; out.push(x);
    }
    return out;
  }
  function renderBuys(now, ph, role) {
    $('#buyTitle').firstChild.textContent = role === 'tomorrow' ? '明天開盤要買 ' : '今天開盤要買 ';
    if (!PLAN || role === 'none') { $('#buys').innerHTML = ''; $('#buyCount').textContent = ''; $('#buySub').textContent = ''; return; }
    const held = new Set(POS.filter(p => !p.sell_date).map(p => p.code));
    const free = Math.max(0, SLOTS - POS.filter(p => !p.sell_date).length);
    const list = buyList(); let used = 0, left = CASH;
    $('#buyCount').textContent = list.length ? `${list.length} 檔` : '';
    $('#buySub').textContent = list.length ? `訊號來自 ${PLAN.d} 收盤。每筆用總資產（現金＋持股市值）的十分之一${equity() != null ? `（${fmt(equity() / SLOTS, 0)} 元，不超過可用現金）` : '（請先在最上面填帳戶現金）'}，目前還有 ${free} 個名額；同時太多檔時，回測是先買成交值大的。` : '';
    $('#buys').innerHTML = list.length ? list.map(b => {
      const q = Q[b.code] || {}; const rule = RULE(b.rule); const isHeld = held.has(b.code);
      const ok = !isHeld && used < free; if (ok) used++;
      const ref = role !== 'tomorrow' && ph.k !== 'pre' && q.open ? q.open : b.close; const qty = lotsFor(ref, left); if (ok && !qty.none) left -= qty.cost; const target = roundUp(ref * (1 + rule.tp));
      let act;
      if (isHeld) act = '已登記持有，不重複買。';
      else if (!ok) act = '名額已滿，這檔略過。';
      else if (role === 'tomorrow' || ph.k === 'pre') act = `${role === 'tomorrow' ? '明天' : '今天'} <b>09:00 開盤市價買 ${qtyText(qty)}</b>（以昨收 ${fmt(b.close)} 估約 ${fmt(qty.cost, 0)} 元）。買到後立刻掛停利單：成交價 × ${1 + rule.tp}。`;
      else act = `回測是用<b>開盤價 ${fmt(q.open)}</b> 買進；${qtyText(qty)} 約 ${fmt(qty.cost, 0)} 元。停利單掛 <b>${fmt(target)}</b>（開盤價 +${rule.tp * 100}%）${q.high >= target ? '，<b class="upc">今天已經碰過停利價</b>，回測這筆已經賺到，現在追價不在回測範圍內' : ''}。`;
      return `<article class="card2 ${ok ? 'lvl2' : 'dim'}">
        <div class="row1"><a class="nm" href="chart.html${demo ? '?demo' : ''}#${esc(b.code)}">${esc(b.name)} <span class="cd">${esc(b.code)}</span></a>
          ${[b, ...b.also].map(x => `<span class="tag r${x.rule}">${esc(RULE(x.rule).name)}</span>`).join('')}
          ${q.price ? `<span class="px ${cls(q.price - (q.prev || b.close))}">${fmt(q.price)}</span><span class="${cls(q.price - (q.prev || b.close))}">${pct(q.price / (q.prev || b.close) - 1, 2)}</span>` : `<span class="px">${fmt(b.close)}</span><span class="muted small">昨收</span>`}</div>
        <p class="act">${act}</p>
        <p class="why"><b>原因：</b>${esc(b.why)}${b.also.map(x => ' ' + esc(x.why)).join('')}</p>
        <p class="muted small">${esc(rule.how)}。${esc(rule.stats)}。最晚第 ${rule.maxDays} 個交易日收盤前賣。</p>
        ${ok ? `<div class="btns"><button class="ghost small" data-fill='${esc(JSON.stringify({ code: b.code, name: b.name, rule: b.rule, price: q.open || '', lots: qty.lots, odd: qty.odd }))}'>我買了，登記</button></div>` : ''}
      </article>`;
    }).join('') : `<p class="muted">${PLAN.d} 收盤沒有出現買進訊號。這三條規則一年只出現十幾到幾十次，沒訊號就不用動作。</p>`;
  }

  // 盤中即時檢查預備名單：價格跌破 pMom 代表動能 < −10%
  // 盤中檢查觀察名單：伺服器算（/api/live），這裡只拿結果
  function evalWatch(ph, role) {
    if (!PLAN || role !== 'today' || !(ph.k === 'open' || ph.k === 'post')) return null;
    return LIVEW && LIVEW.plan === PLAN.d ? LIVEW.watch : null;
  }
  async function loadLive() {
    if (demo || !sb) return; const ph = phase(taipeiNow()); if (!(ph.k === 'open' || ph.k === 'post')) return;
    try { const r = await authFetch(sb, '/api/live'); const j = await r.json(); if (r.ok && j.watch) { LIVEW = j; LIVEN = j.watchN || 0; } } catch (e) {}
  }
  const DEEPTXT = g => `⏸ <b>大跌市況，波段買點暫停</b>：加權指數比季線（60 日線）低 ${(-g * 100).toFixed(1)}%（超過 10% 就暫停）。回測：大盤比季線低 10% 以上時，「強勢股急殺」抱 40 天 107 筆、勝率 88%、中位數 +14%、最差一筆 −30%，但只來自 7 次大跌；低 14% 以上的 77 筆只來自 2015/08、2020/03、2025/04 三次 V 型反彈，平均比大盤還少賺 1.2%，等於在押大盤反彈。如果這次是一路跌好幾個月的空頭，歷史沒有樣本。所以下面只列出來觀察，不照規則買。`;
  function renderWatch(live, ph, role) {
    const el = $('#watch');
    if (!live) { $('#watchCount').textContent = ''; el.innerHTML = `<p class="muted">${role === 'tomorrow' ? '今天已收盤，明天盤中會在這裡即時檢查。' : ph.k === 'pre' ? '開盤後開始即時檢查（' + (LIVEN || '') + (LIVEN ? ' 檔在觀察名單內' : '') + '）。' : ph.k === 'closed' ? '今天休市。' : '等待即時行情…'}</p>`; return; }
    const held = new Set(POS.filter(p => !p.sell_date).map(p => p.code));
    const seen = {}; const list = [];
    for (const h of live.hits.sort((a, b) => PRIORITY[a.rule] - PRIORITY[b.rule] || b.w.val20 - a.w.val20)) { if (seen[h.w.code]) { seen[h.w.code].also.push(h); continue; } const x = { ...h, also: [] }; seen[h.w.code] = x; list.push(x); }
    $('#watchCount').textContent = list.length ? `${list.length} 檔` : '';
    const deepBanner = live.deep ? `<p class="act deepnote">${DEEPTXT(live.gap)}</p>` : '';
    el.innerHTML = list.length ? list.map(h => {
      const rule = RULE(h.rule); const qty = lotsFor(h.p); const target = roundUp(h.p * (1 + rule.tp));
      const paused = [h, ...h.also].some(x => x.paused) && ![h, ...h.also].some(x => x.rule === 'B');
      const swing = !paused && [h, ...h.also].some(x => (x.rule === 'A' || x.rule === 'P') && !x.paused);
      if (paused) return `<article class="card2 dim"><div class="row1"><a class="nm" href="chart.html${demo ? '?demo' : ''}#${esc(h.w.code)}">${esc(h.w.name)} <span class="cd">${esc(h.w.code)}</span></a>${[h, ...h.also].map(x => `<span class="tag r${x.rule}">${esc(RULE(x.rule).name)}</span>`).join('')}<span class="tag">⏸ 暫停</span><span class="px ${cls(h.p - h.w.prevClose)}">${fmt(h.p)}</span><span class="${cls(h.p - h.w.prevClose)}">${pct(h.p / h.w.prevClose - 1, 2)}</span></div><p class="act">大跌市況暫停：只列出觀察，不照規則買。</p><p class="why"><b>目前條件：</b>${esc(h.why)}</p></article>`;
      return `<article class="card2 ${swing ? 'lvl3' : 'lvl1'}">
        <div class="row1"><a class="nm" href="chart.html${demo ? '?demo' : ''}#${esc(h.w.code)}">${esc(h.w.name)} <span class="cd">${esc(h.w.code)}</span></a>
          ${[h, ...h.also].map(x => `<span class="tag r${x.rule}">${esc(RULE(x.rule).name)}</span>`).join('')}${swing ? '<span class="tag" style="background:#ff1f1f;color:#fff">波段</span>' : '<span class="tag warn">尾盤買入未回測</span>'}
          <span class="px ${cls(h.p - h.w.prevClose)}">${fmt(h.p)}</span><span class="${cls(h.p - h.w.prevClose)}">${pct(h.p / h.w.prevClose - 1, 2)}</span></div>
        ${swing ? `<p class="act swingact">🔺 <b>波段買點（上班族）</b>：13:00～13:25 條件仍成立就尾盤買 ${qtyText(qty)}（約 ${fmt(qty.cost, 0)} 元），<b>抱 40 個交易日</b>（約到 ${addTradingDays(taipeiNow().date, 40)}）收盤賣，中間不用盯盤、不掛停利。</p>` : ''}
        <p class="act">${held.has(h.w.code) ? '已持有。' : h.repeat && !h.also.some(x => x.rule !== 'A') ? '（短線規則昨天已出過訊號，只適用波段買法）' : `${swing ? '短線做法：' : ''}若 13:25 前條件仍成立：以現價附近買 ${qtyText(qty)}（約 ${fmt(qty.cost, 0)} 元），停利單掛 <b>${fmt(target)}</b>（+${rule.tp * 100}%）。不想冒險就等收盤確認、明天開盤買。`}</p>
        <p class="why"><b>目前條件：</b>${esc(h.why)}${h.also.map(x => ' ' + esc(x.why)).join('')}</p>
        <p class="muted small">${esc(rule.how)}。${swing ? '波段做法（13:00 尾盤買、抱 40 個交易日）回測勝率約 85%，最差一筆 −37%；' + esc(rule.stats).replace('回測', '短線做法（停利 +' + rule.tp * 100 + '%、最多 ' + rule.maxDays + ' 天）回測') : esc(rule.stats)}。</p>
      </article>`;
    }).join('') : `<p class="muted">目前沒有股票符合（觀察 ${live.watchN || LIVEN} 檔，恐慌計數 ${live.panicCount} / ${PLAN.panicN}）。</p>`;
    if (deepBanner) el.innerHTML = deepBanner + el.innerHTML;
  }

  function renderClosed() {
    const c = POS.filter(p => p.sell_date).sort((a, b) => b.sell_date.localeCompare(a.sell_date));
    $('#closed').innerHTML = c.length ? `<table class="tbl"><tr><th>股票</th><th>規則</th><th>買</th><th>賣</th><th>報酬</th><th></th></tr>${c.map(p => { const r = p.sell_price / p.buy_price - 1; return `<tr><td>${esc(p.name || '')} ${esc(p.code)}</td><td>${esc(RULE(p.rule).name)}</td><td>${esc(p.buy_date)} ${fmt(+p.buy_price)}</td><td>${esc(p.sell_date)} ${fmt(+p.sell_price)}</td><td class="${cls(r)}">${pct(r)}</td><td><button class="ghost small" data-unsell="${p.id}">改回持有</button> <button class="ghost small" data-del="${p.id}">刪除</button></td></tr>`; }).join('')}</table>` : '<p class="muted small">還沒有賣出紀錄。</p>';
  }

  // ---------- 回報賣出 ----------
  const SELLREP = { pos: () => POS, price: c => { const q = Q[c]; if (q && q.price > 0) return q.price; const k = PULSE && PULSE.cards.find(x => x.code === c); return k && k.price; }, name: c => (POS.find(p => p.code === c && p.name) || {}).name || NAMES[c] || c, today: () => taipeiNow().date, cash: () => CASH,
    after: async cash => { if (cash !== undefined) CASH = cash; await reloadPos(); window.dispatchEvent(new CustomEvent('mentorcash', { detail: { ...(cash !== undefined ? { cash } : {}), src: 'head' } })); load(true); },
    store: { upd: (id, ch) => api.updPos(id, ch), del: id => api.delPos(id), setCash: v => api.setCash(v), add: r => api.addPosId(r), acts: c => api.mentorOpen(c), updAct: (id, ch) => api.updAct(id, ch) } };

  // ---------- 互動 ----------
  document.addEventListener('click', async e => {
    const t = e.target;
    if (t.dataset.fill) { const f = JSON.parse(t.dataset.fill); $('#pCode').value = f.code; $('#pName').value = f.name; $('#pDate').value = taipeiNow().date; $('#pPrice').value = f.price; $('#pLots').value = f.lots; $('#pOdd').value = f.odd; $('#pRule').value = f.rule; $('#posForm').scrollIntoView({ behavior: 'smooth' }); $('#pPrice').focus(); }
    if (t.dataset.sellrep != null) SellReport.open(SELLREP, t.dataset.sellrep || null); // 回報賣出（web/sellreport.js）：最上面的按鈕、導師建議每一檔、持股管理每一檔都開同一個視窗
    if (t.dataset.unsell) { if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.textContent = '確定改回持有？（現金不會自動改）'; return; } await api.updPos(+t.dataset.unsell, { sell_date: null, sell_price: null }); await reloadPos(); loadPulse(true); return; }
    if (t.dataset.del) { const id = +t.dataset.del; if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.textContent = '確定刪除？'; return; } await api.delPos(id); await reloadPos(); }
  });
  $('#pCode').addEventListener('input', () => { const c = $('#pCode').value.trim(); if (NAMES[c]) $('#pName').value = NAMES[c]; });
  $('#posForm').addEventListener('submit', async e => {
    e.preventDefault(); const rule = $('#pRule').value; const R = RULE(rule);
    const shares = (+$('#pLots').value || 0) * 1000 + (+$('#pOdd').value || 0);
    if (!(shares > 0)) { $('#posMsg').textContent = '請填張數或零股股數'; return; }
    try {
      await api.addPos({ code: $('#pCode').value.trim(), name: $('#pName').value.trim() || NAMES[$('#pCode').value.trim()] || null, rule, buy_date: $('#pDate').value, buy_price: +$('#pPrice').value, shares, tp: R.tp, max_days: R.maxDays });
      $('#posMsg').textContent = '已登記'; e.target.reset(); $('#pDate').value = taipeiNow().date; await reloadPos(); load(true); loadPulse(true);
    } catch (err) { $('#posMsg').textContent = '登記失敗：' + (err.message || err); }
  });
  // 點頁首「總資產」：就地打開帳戶現金輸入（再點一次收起；沒填現金時一直顯示）
  $('#capBtn').addEventListener('click', () => { const el = $('#cashBar'); if (el && CASH != null) { el.remove(); return; } const b = el || cashBar(); const i = b.querySelector('#cashIn'); if (i) { i.focus(); i.select && i.select(); } });


  // ---------- 截圖匯入持股（瀏覽器內 OCR，不上傳） ----------
  let IMP = [];
  const loadScript = src => new Promise((ok, no) => { if (window.Tesseract) return ok(); const t = document.createElement('script'); t.src = src; t.onload = ok; t.onerror = () => no(new Error('辨識程式下載失敗，請檢查網路')); document.head.appendChild(t); });
  async function ocr(files) {
    const st = $('#impStatus');
    try {
      st.textContent = '下載辨識程式（第一次約 20MB，之後會快很多）…';
      await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
      const w = await Tesseract.createWorker(['chi_tra', 'eng'], 1, { logger: m => { if (m.status === 'recognizing text') st.textContent = `辨識中… ${Math.round(m.progress * 100)}%`; else if (/load/.test(m.status)) st.textContent = '載入中文字庫…'; } });
      await w.setParameters({ preserve_interword_spaces: '1' });
      let text = '';
      for (const f of files) { const { data } = await w.recognize(f); text += '\n' + data.text; }
      await w.terminate();
      useParsed(HoldingParse.parse(text, NAMES), text);
    } catch (e) { st.innerHTML = `<span class="err">${esc(e.message || e)}</span>`; }
  }
  function useParsed(rows, raw) {
    const held = new Set(POS.filter(p => !p.sell_date).map(p => p.code));
    IMP = rows.map(r => ({ ...r, name: r.name || NAMES[r.code] || '', on: true, replace: held.has(r.code), dup: held.has(r.code) }));
    $('#impStatus').innerHTML = IMP.length ? `讀到 ${IMP.length} 檔。<b>請逐一核對</b>，數字不對就直接改，沒問題再按「全部匯入」。` : `沒讀到持股。可以換一張清楚一點的截圖，或改用「貼文字」。${raw ? `<details><summary>看辨識出來的文字</summary><pre class="small">${esc(raw.slice(0, 2000))}</pre></details>` : ''}`;
    renderImp();
  }
  function renderImp() {
    const el = $('#impTable'); if (!IMP.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="scroll"><table class="tbl imp"><tr><th>匯入</th><th>代號</th><th>名稱</th><th>股數</th><th>平均成本</th><th>買進日</th><th>說明</th></tr>${IMP.map((r, i) => `<tr>
      <td><input type="checkbox" data-i="${i}" data-k="on" ${r.on ? 'checked' : ''}></td>
      <td><input data-i="${i}" data-k="code" value="${esc(r.code)}" size="6"></td>
      <td><input data-i="${i}" data-k="name" value="${esc(r.name)}" size="7"></td>
      <td><input data-i="${i}" data-k="shares" type="number" min="1" value="${r.shares ?? ''}" size="7" class="${r.shares ? '' : 'need'}"></td>
      <td><input data-i="${i}" data-k="cost" type="number" step="0.01" min="0" value="${r.cost ?? ''}" size="8" class="${r.cost ? '' : 'need'}"></td>
      <td><input data-i="${i}" data-k="date" type="date" value="${esc(r.date || taipeiNow().date)}"></td>
      <td class="small">${r.how ? esc('成本：' + r.how) : '<span class="err">請填成本</span>'}${r.dup ? `<br><label><input type="checkbox" data-i="${i}" data-k="replace" ${r.replace ? 'checked' : ''}> 取代原本的登記</label>` : ''}</td></tr>`).join('')}</table></div>
      <div class="btns"><button id="impGo">全部匯入</button><button id="impAdd" class="ghost small">＋加一列</button><button id="impClear" class="ghost small">清除</button><span id="impMsg" class="muted small"></span></div>
      <p class="muted small">規則一律記為「自己買的」。買進日不知道的話用今天就好，只影響持有天數。</p>`;
    el.querySelectorAll('input[data-k]').forEach(inp => inp.onchange = () => { const r = IMP[+inp.dataset.i], k = inp.dataset.k; r[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? (inp.value === '' ? null : +inp.value) : inp.value.trim(); if (k === 'code' && !r.name) { r.name = NAMES[r.code] || ''; renderImp(); } });
    $('#impAdd').onclick = () => { IMP.push({ code: '', name: '', shares: null, cost: null, on: true, how: '手動' }); renderImp(); };
    $('#impClear').onclick = () => { IMP = []; $('#impStatus').textContent = ''; renderImp(); };
    $('#impGo').onclick = async () => {
      const rows = IMP.filter(r => r.on);
      const bad = rows.filter(r => !/^[0-9A-Za-z]{4,6}$/.test(r.code || '') || !(r.shares > 0) || !(r.cost > 0));
      if (bad.length) { $('#impMsg').innerHTML = `<span class="err">${bad.map(r => r.code || '空白列').join('、')} 的代號、股數或成本還沒填好</span>`; return; }
      $('#impMsg').textContent = '匯入中…';
      try {
        for (const r of rows) {
          if (r.replace) for (const p of POS.filter(p => !p.sell_date && p.code === r.code)) await api.delPos(p.id);
          await api.addPos({ code: r.code, name: r.name || NAMES[r.code] || null, rule: 'X', buy_date: r.date || taipeiNow().date, buy_price: r.cost, shares: Math.round(r.shares), tp: null, max_days: null });
        }
        IMP = []; renderImp(); $('#impStatus').textContent = `✅ 已匯入 ${rows.length} 檔`;
        await reloadPos(); load(true); loadPulse(true);
      } catch (e) { $('#impMsg').innerHTML = `<span class="err">匯入失敗：${esc(e.message || e)}</span>`; }
    };
  }
  $('#impFile').addEventListener('change', e => { const f = [...e.target.files]; if (f.length) ocr(f); e.target.value = ''; });
  document.addEventListener('paste', e => { const f = [...(e.clipboardData || {}).items || []].filter(i => i.type.startsWith('image/')).map(i => i.getAsFile()); if (f.length && !$('#app').classList.contains('hidden')) { e.preventDefault(); ocr(f); } });
  $('#impTextGo').addEventListener('click', () => useParsed(HoldingParse.parse($('#impText').value, NAMES), $('#impText').value));

  const readPos = async () => (await api.positions()).map(p => ({ ...p, buy_price: +p.buy_price, sell_price: p.sell_price == null ? null : +p.sell_price }));
  // 把脈可能比持股先讀完：持股檔數變了就補畫（不然「回報賣出」的按鈕不會出現）
  const holdN = () => new Set(POS.filter(p => !p.sell_date).map(p => p.code)).size, syncBrief = () => { const b = $('#brief .srtop'); if ((b ? +b.dataset.n : 0) !== holdN()) renderBrief(); };
  async function reloadPos() { POS = await readPos(); render(); syncBrief(); loadHistories(); }
  async function load(force) {
    await loadLive();
    const codes = ['t00', 'o00', ...new Set([...OrdUI.list().map(x => x.code), ...(PLAN ? PLAN.buys.map(b => b.code) : []), ...POS.filter(p => !p.sell_date).map(p => p.code), ...(LIVEW && LIVEW.hits ? LIVEW.hits.map(h => h.w.code) : []), ...RECENT.flatMap(d => (d.buys || []).map(b => b.code))])].slice(0, 600);
    QLOAD = true; try { const r = await api.quotes(codes); Q = r.quotes || {}; OrdUI.pxPut(Q); OrdUI.pxPaint(); /* 開盤的單的現價和這裡同一批 */ QAT = r.at ? new Date(r.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : null; QERR = r.failed ? `部分行情抓取失敗（${r.failed} 批）` : ''; }
    catch (e) { QERR = '即時行情讀取失敗：' + (e.message || e); }
    QLOAD = false; render();
  }
  async function start() {
    $('#pDate').value = taipeiNow().date;
    OrdUI.pxBind({ get: codes => api.quotes(codes), auto: false }); // 開盤的單的現價：今日頁每 60 秒的行情更新會順便帶（load），不另外開計時器
    if (window.StratOps) StratOps.init(sb);
    if (window.MentorUI && sb) MentorUI.init(sb);
    // 帳戶現金改了（頁首或導師模式設定）：頁首總資產、開盤的單的股數馬上重算
    window.addEventListener('mentorcash', e => { if (e.detail && 'cash' in e.detail) CASH = e.detail.cash; const b = $('#cashBar'); if (b && CASH != null) b.remove(); render(); loadPulse(true); });
    try {
      // 持股、把脈和計畫一起讀（以前要等計畫、再等最近買點的十幾個查詢都讀完才開始讀持股）
      const posP = readPos(); posP.catch(() => { }); loadPulse(); if (sb) { LinesAPI.warm(); Pick3.start(sb, $('#pick3'), '<a href="radar.html?tab=buy">到雷達看完整名單 ›</a>'); } else $('#pick3Block').remove();
      const stP = api.stocks().catch(() => []).then(L => { L.forEach(s => { NAMES[s.code] = s.name; }); }); // 股票清單只給登記持股時帶名稱用，不擋畫面
      const [plan, dates, cash] = await Promise.all([api.plan(), api.dates(), api.cash().catch(() => null)]);
      PLAN = plan; DATES = dates; CASH = cash;
      if (PLAN) [...PLAN.buys, ...(PLAN.watch || [])].forEach(s => NAMES[s.code] = NAMES[s.code] || s.name);
      // 「訊號紀錄」整塊是隱藏的（index.html），以前每次都為它讀十幾個查詢；露出來的時候才讀
      { const rs = $('#recent') && $('#recent').closest('section'); if (rs && !rs.classList.contains('hidden')) api.recentPlans().then(r => { RECENT = r; render(); }, () => { }); }
      POS = await posP; READY = true; render(); syncBrief(); stP.then(() => render()); if (window.Warn) Warn.ready.then(() => render()); if (window.BuyScore) BuyScore.load(sb).then(ok => { if (ok) render(); }); loadHistories(); await load(); renderTg();
      // 盤中每 60 秒更新一次
      timer = setInterval(() => { const t = taipeiNow(), ph = phase(t); if (ph.k === 'open' && !document.hidden) { load(); loadPulse(); loadHistories(); } else if (ph.k === 'post' && t.hm < '13:35' && !document.hidden) load(); /* 收盤後幾分鐘再抓一次，拿到最後收盤價 */ }, 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && phase(taipeiNow()).k === 'open') load(); });
    } catch (e) { $('#status').innerHTML = `<span class="err">讀取失敗：${esc(e.message || e)}</span>`; }
  }
  boot();
})();
