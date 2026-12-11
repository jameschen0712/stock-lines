// 個股把脈：現況、相對大盤、歷史類似情況的機率、解套機率、策略參考價位、自訂價位
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const demo = new URLSearchParams(location.search).has('demo') || !A.supabaseUrl;
  if (demo) document.querySelectorAll('a[data-keep]').forEach(a => a.href += '?demo');
  const sb = !demo && window.supabase ? window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey) : null;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const p0 = v => Number.isFinite(v) ? Math.round(v * 100) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const rnd = p => +(Math.round(p / tick(p)) * tick(p)).toFixed(2);
  const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const today = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).slice(0, 10);

  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
  const api = demo ? {
    prices: code => fetch(`demo/${code}.json`).then(r => r.ok ? r.json() : []),
    index: () => fetch('demo/index.json').then(r => r.json()),
    stocks: () => fetch('demo/stocks.json').then(r => r.json()),
    plan: () => fetch('demo/plan.json').then(r => r.json()),
    quotes: () => fetch('demo/quotes.json').then(r => r.json()),
    pulse: async () => { throw new Error('示範模式沒有即時把脈'); },
    positions: async () => LS.get('demo_positions', []),
    updPos: async (id, ch) => LS.set('demo_positions', LS.get('demo_positions', []).map(p => p.id === id ? { ...p, ...ch } : p)),
  } : {
    prices: async code => { const { data, error } = await sb.from('prices').select('d,o,h,l,c,v,ref').eq('code', code).order('d', { ascending: false }).limit(300); if (error) throw error; return data.reverse(); },
    index: async () => { const { data, error } = await sb.from('index_daily').select('d,c').order('d', { ascending: false }).limit(300); if (error) throw error; return data.reverse(); },
    stocks: () => all(() => sb.from('stocks').select('code,name,market').order('code')),
    plan: async () => { const { data } = await sb.from('daily_plan').select('data').order('d', { ascending: false }).limit(1); return data && data[0] ? data[0].data : null; },
    quotes: async codes => { const { data } = await sb.auth.getSession(); const r = await fetch('/api/quotes?codes=' + codes.join(','), { headers: { Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') } }); return r.ok ? r.json() : { quotes: {} }; },
    pulse: async code => { const { data } = await sb.auth.getSession(); const r = await fetch('/api/pulse?codes=' + encodeURIComponent(code), { headers: { Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; },
    positions: async () => { const { data, error } = await sb.from('positions').select('*').is('sell_date', null); if (error) throw error; return data; },
    updPos: async (id, ch) => { const { error } = await sb.from('positions').update(ch).eq('id', id); if (error) throw error; },
  };

  async function boot() {
    if (sb) { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } }
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start();
  }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });

  let STOCKS = {}, POS = [];
  async function start() {
    const [st, pos] = await Promise.all([api.stocks().catch(() => []), api.positions().catch(() => [])]);
    st.forEach(s => STOCKS[s.code] = s); POS = pos;
    $('#mine').innerHTML = [...new Set(POS.map(p => p.code))].map(c => `<a href="#${esc(c)}">${esc((STOCKS[c] || {}).name || POS.find(p => p.code === c).name || '')} ${esc(c)}</a>`).join('');
    const want = location.hash.slice(1) || (POS[0] && POS[0].code); if (want) open(want);
  }
  $('#go').onclick = () => { const c = $('#code').value.trim(); if (c) location.hash = c; };
  $('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#go').click(); });
  window.addEventListener('hashchange', () => open(location.hash.slice(1)));

  async function open(code) {
    if (!code) return; const el = $('#report'); el.innerHTML = '<p class="muted">把脈中…（約 3–5 秒）</p>';
    try {
      const P = await api.pulse(code);
      const c = P.cards.find(x => x.code === code);
      if (!c) { el.innerHTML = '<p class="err">查不到這個代號。</p>'; return; }
      if (c.error) { el.innerHTML = `<p class="err">${esc(c.name || code)}：${esc(c.error)}</p>`; return; }
      const pos = POS.filter(p => p.code === code); const my = pos[0];
      const mk = P.market && P.market.t00;
      el.innerHTML = (mk ? `<p class="muted small">${esc(mk.text)}</p>` : '') + PulseUI.card(c, true) +
        (my ? `<h2 class="h2">我的提醒價位</h2>
        <form id="pf" class="posform">
          <label>停損價<input id="fs" type="number" step="0.01" value="${my.stop_price ?? ''}" placeholder="${fmt((c.levels.find(l => l.key === 'lo20') || {}).price)}"></label>
          <label>目標價<input id="ft" type="number" step="0.01" value="${my.target_price ?? ''}" placeholder="${c.hold && c.hold.need > 0 ? fmt(c.hold.cost) : ''}"></label>
          <label>提醒價<input id="fa" type="number" step="0.01" value="${my.alert_price ?? ''}" placeholder="碰到就通知"></label>
          <button type="submit">儲存</button><span id="pmsg" class="muted small"></span>
        </form>
        <p class="muted small">跌破停損、漲到目標、碰到提醒價，網站會標出來，Telegram 也會推播。空白的格子是建議值（灰字），要用就自己填進去。</p>` : '<p class="muted small">這檔你沒有持有，只做把脈。</p>');
      const f = $('#pf'); if (f) f.onsubmit = async e => { e.preventDefault(); const v = x => x.value === '' ? null : +x.value;
        try { for (const p of pos) await api.updPos(p.id, { stop_price: v($('#fs')), target_price: v($('#ft')), alert_price: v($('#fa')) }); POS = await api.positions(); $('#pmsg').textContent = '已儲存'; open(code); } catch (err) { $('#pmsg').textContent = '儲存失敗：' + (err.message || err); } };
    } catch (e) { el.innerHTML = `<p class="err">把脈失敗：${esc(e.message || e)}</p>`; }
  }
  boot();
})();
