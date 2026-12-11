// 主程式：登入、搜尋、讀資料、畫圖、當日資訊
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.title = A.name; document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const demo = new URLSearchParams(location.search).has('demo') || !A.supabaseUrl;
  const sb = !demo && window.supabase ? window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey) : null;

  // ---------- 資料存取 ----------
  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
  const api = demo ? {
    stocks: () => fetch('demo/stocks.json').then(r => r.json()),
    index: () => fetch('demo/index.json').then(r => r.json()),
    prices: code => fetch(`demo/${code}.json`).then(r => r.ok ? r.json() : [])
  } : {
    stocks: () => cachedStocks(() => all(() => sb.from('stocks').select('code,name,market').order('code'))),
    index: () => all(() => sb.from('index_daily').select('d,o,h,l,c,v').order('d')),
    prices: async code => {
      // 資料庫的長歷史 + Yahoo 最近一年半（補上資料庫還沒更新的日子，含今天盤中）
      const [db, y] = await Promise.all([all(() => sb.from('prices').select('d,o,h,l,c,v,ref').eq('code', code).order('d')).catch(() => []), recent(code)]);
      const last = db.length ? db.at(-1).d : '', first = db.length ? db[0].d : '9999';
      const Y = (y && y.bars ? y.bars : []).map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v * 1000, ref: null }));
      const add = Y.filter(b => b.d > last);
      const before = Y.filter(b => b.d < first); // 資料庫還沒有的較早日子（例如從上櫃轉上市的股票），用 Yahoo 補在前面，指標才算得出來
      if (y && y.index) for (const r of y.index) if (!(r.d in INDEX)) INDEX[r.d] = r.c;
      // 加權指數：資料庫只有收盤，較早的日子用收盤畫成一字線補在前面，三條線才算得出來
      // 加權指數：用資料庫的開高低收＋成交金額；資料庫還沒有的日子（今天盤中）才用 Yahoo
      if (code === 't00') { const L = IXROWS.filter(r => r.o != null && r.h != null); const last = L.length ? L.at(-1).d : '';
        const v20 = L.slice(-20).reduce((a, r) => a + (+r.v || 0), 0) / Math.max(1, Math.min(20, L.length));
        const yl = (y && y.bars ? y.bars : []).filter(b => b.d > last).map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: v20, ref: null }));
        return L.map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v || v20, ref: null })).concat(yl); }
      return before.concat(db, add);

    }
  };
  async function recent(code) {
    try { const r = await authFetch(sb, '/api/chart?code=' + encodeURIComponent(code)); return r.ok ? r.json() : null; } catch (e) { return null; }
  }

  // ---------- 登入 ----------
  async function boot() {
    if (sb) {
      const { data } = await sb.auth.getSession();
      if (!data.session) { $('#login').classList.remove('hidden'); return; }
    }
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start();
  }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault(); $('#loginErr').textContent = '';
    const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value });
    if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; }
    boot();
  });
  $('#logout').addEventListener('click', async () => { if (sb) await sb.auth.signOut(); location.reload(); });
  if (demo) { $('#logout').classList.add('hidden'); document.querySelectorAll('a[data-keep]').forEach(a => a.href += '?demo'); }

  // ---------- 搜尋 ----------
  let STOCKS = [], INDEX = {}, IXROWS = [], sel = -1, list = [];
  const chart = new Chart($('#cv'), i => showInfo(i)); let cur = null;
  function suggest() {
    const q = $('#q').value.trim(); const ul = $('#sugg');
    if (!q) { ul.classList.add('hidden'); return; }
    const ql = q.toLowerCase();
    list = STOCKS.filter(s => s.code.toLowerCase().startsWith(ql) || s.name.includes(q)).sort((a, b) => (b.code.toLowerCase().startsWith(ql) - a.code.toLowerCase().startsWith(ql)) || a.code.localeCompare(b.code)).slice(0, 12);
    sel = list.length ? 0 : -1;
    ul.innerHTML = list.map((s, i) => `<li data-i="${i}" class="${i === sel ? 'on' : ''}"><span class="code">${s.code}</span><span>${s.name}</span><span class="mk">${s.market === 'IDX' ? '指數' : s.market === 'TWSE' ? '上市' : '上櫃'}</span></li>`).join('') || '<li class="muted">找不到</li>';
    ul.classList.remove('hidden');
  }
  $('#q').addEventListener('input', suggest);
  $('#q').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!list.length) return; sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; [...$('#sugg').children].forEach((li, i) => li.classList.toggle('on', i === sel)); }
    if (e.key === 'Enter') { e.preventDefault(); const exact = STOCKS.find(s => s.code === $('#q').value.trim() || s.name === $('#q').value.trim()); open(exact || list[sel]); }
    if (e.key === 'Escape') $('#sugg').classList.add('hidden');
  });
  $('#sugg').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) open(list[+li.dataset.i]); });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#sugg').classList.add('hidden'); });

  // K 線週期：1／5／15／30／60 分、日、週（分 K 來自 Yahoo：1 分只有今天、5 分約 8 天、15 分約 1 個月、60 分約 3 個多月）
  const TFS = [['1m', '1分'], ['5m', '5分'], ['15m', '15分'], ['30m', '30分'], ['60m', '60分'], ['d', '日'], ['w', '週']];
  let TF = (() => { try { return localStorage.getItem('tf') || 'd'; } catch (e) { return 'd'; } })();
  function tfBar() { const b = $('#tfbar'); if (!b) return; b.innerHTML = TFS.map(([k, t]) => `<button class="ghost small ${TF === k ? 'on' : ''}" data-tf="${k}">${t}</button>`).join('') + `<span class="muted small">${TF === 'd' ? '日 K' : TF === 'w' ? '週 K（每根是一週）' : '分 K（' + { '1m': '只有今天', '5m': '約最近 8 個交易日', '15m': '約最近 1 個月', '30m': '約最近 2 個月', '60m': '約最近 3 個多月' }[TF] + '）'}；三條線用同樣算法套在這個週期上，買賣點標記只看日 K</span>`;
    b.querySelectorAll('[data-tf]').forEach(x => x.onclick = () => { TF = x.dataset.tf; try { localStorage.setItem('tf', TF); } catch (e) {} if (cur) open(cur.s); }); }
  // 日 K（已還原）合成週 K
  function weekly(rows) { const out = []; let w = null, key = '';
    for (const r of rows) { const t = new Date(r.d + 'T00:00:00Z'); const mon = new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
      if (mon !== key) { if (w) out.push(w); key = mon; w = { ...r, ref: null }; } else { w.h = Math.max(w.h, r.h); w.l = Math.min(w.l, r.l); w.rh = Math.max(w.rh, r.rh); w.rl = Math.min(w.rl, r.rl); w.c = r.c; w.rc = r.rc; w.v += r.v; w.d = r.d; } }
    if (w) out.push(w); return out; }
  async function openTF(s) {
    $('#sugg').classList.add('hidden'); $('#q').value = ''; $('#q').blur(); $('#loading').classList.remove('hidden'); tfBar();
    try {
      let rows, idx;
      if (TF === 'w') { const raw = (await api.prices(s.code)).map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref })); rows = weekly(Lines.adjust(raw)); idx = rows.map(r => INDEX[r.d]); }
      else { const r = await authFetch(sb, `/api/chart?code=${encodeURIComponent(s.code)}&tf=${TF}`); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
        const IX = Object.fromEntries((j.index || []).map(x => [x.d + ' ' + x.hm, x.c]));
        rows = (j.bars || []).map(b => ({ d: b.d + ' ' + b.hm, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, ref: null, ro: b.o, rh: b.h, rl: b.l, rc: b.c, adj: 0 })); idx = rows.map(r => IX[r.d]); }
      if (rows.length < 30) { $('#title').innerHTML = `<span class="nm">${s.name}</span><span class="cd">${s.code}</span><span class="muted">這個週期資料不足（${rows.length} 根）</span>`; return; }
      const L = Lines.compute(rows); cur = { s, rows, L, rules: {}, swing: {}, sells: null }; chart.set({ rows, L, idx, rules: {}, swing: {}, tf: TF });
      if ($('#fc')) $('#fc').innerHTML = TF === 'w' ? '' : '';
      const last = rows.at(-1), prev = rows.at(-2), ch = last.rc - prev.rc, pct = ch / prev.rc * 100;
      $('#title').innerHTML = `<span class="nm">${s.name}</span><span class="cd">${s.code}　${(TFS.find(x => x[0] === TF) || [])[1]} K</span><span class="px ${ch >= 0 ? 'upc' : 'dnc'}">${fmt(last.rc)}</span><span class="${ch >= 0 ? 'upc' : 'dnc'}">${ch >= 0 ? '▲' : '▼'} ${fmt(Math.abs(ch))} (${pct.toFixed(2)}%，和前一根比)</span><span class="muted small">${last.d}</span>`;
      { const k = L.state.findIndex(v => v != null); const n = document.getElementById('warm') || Object.assign(document.createElement('p'), { id: 'warm', className: 'muted small warm' }); $('#info').after(n); n.textContent = k > 0 ? `前面 ${k} 根是灰色：三條線需要約 143 根 K 線的歷史才算得出來，這個週期目前有 ${rows.length} 根。` : ''; }
      history.replaceState(null, '', `#${s.code}`);
    } catch (e) { $('#title').innerHTML = `<span class="err">讀取失敗：${e.message || e}</span>`; }
    finally { $('#loading').classList.add('hidden'); }
  }
  async function open(s) {
    if (TF !== 'd' && s) return openTF(s);
    if (!s) return; $('#sugg').classList.add('hidden'); $('#q').value = ''; $('#q').blur();
    $('#loading').classList.remove('hidden');
    try {
      const raw = (await api.prices(s.code)).map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref }));
      if (raw.length < 30) { $('#title').innerHTML = `<span class="nm">${s.name}</span><span class="cd">${s.code}</span><span class="muted">資料不足</span>`; return; }
      const rows = Lines.adjust(raw); const L = Lines.compute(rows); const idx = rows.map(r => INDEX[r.d]); tfBar();
      const rules = await ruleSignals(s.code); const swing = {}; for (const [d, r, ret] of ((SIGS && SIGS.w) || {})[s.code] || []) swing[d] = { r, ret }; const sells = window.SellSig ? SellSig.series(rows, L) : null; cur = { s, rows, L, rules, swing, sells }; chart.set({ rows, L, idx, rules, swing, sells });
      if (window.Forecast && $('#fc')) { if (s.market === 'IDX') $('#fc').innerHTML = ''; else Forecast.mount($('#fc'), () => Forecast.fromLines(rows, L, idx), rows.at(-1).rc ?? rows.at(-1).c, 'fcN', async (which, n) => {
        if (!which) { chart.set({ rows, L, idx, rules, swing, sells }); return; }
        await Forecast.loadPaths(); const k = rows.length - 1; let ab = true; const ix = idx.filter(Number.isFinite); if (ix.length >= 60) ab = ix.at(-1) > ix.slice(-60).reduce((x, y) => x + y, 0) / 60;
        const key = Forecast.pathKey(L.state[k], L.mom[k], ab); const G = key ? Forecast.ghost(rows, key, which, n) : []; if (!G.length) return;
        const all = rows.concat(G); const L2 = Lines.compute(all); chart.set({ rows: all, L: L2, idx: all.map(r => r.ghost ? undefined : INDEX[r.d]), rules, swing, sells, ghostFrom: rows.length }); chart.n = Math.min(all.length, Math.max(chart.n, n * 3)); chart.end = all.length; chart.draw(); }); }
      const last = rows.at(-1), prev = rows.at(-2), ch = last.rc - (last.ref ?? prev.rc), pct = ch / (last.ref ?? prev.rc) * 100;
      $('#title').innerHTML = `<span class="nm">${s.name}</span><span class="cd">${s.code}　${s.market === 'IDX' ? '指數' : s.market === 'TWSE' ? '上市' : '上櫃'}</span><span class="px ${ch >= 0 ? 'upc' : 'dnc'}">${fmt(last.rc)}</span><span class="${ch >= 0 ? 'upc' : 'dnc'}">${ch >= 0 ? '▲' : '▼'} ${fmt(Math.abs(ch))} (${pct.toFixed(2)}%)</span><span class="muted small">${last.d}</span>${s.market === 'IDX' ? '' : `<a class="btnlink vtlink" href="paper.html?buy=${s.code}">模擬買進</a><a class="btnlink ghostlink" href="paper.html?short=${s.code}">模擬放空</a>`}`;
      { const k = L.state.findIndex(v => v != null); const n = document.getElementById('warm') || Object.assign(document.createElement('p'), { id: 'warm', className: 'muted small warm' }); $('#info').after(n);
        n.textContent = k > 0 && k > rows.length - 130 ? `前面 ${k} 根 K 線是灰色、沒有趨勢線：三條線需要大約 143 個交易日（約 7 個月）的歷史才算得出來，這檔目前只有 ${rows.length} 天的資料（從 ${rows[0].d} 開始）。` : ''; }
      localStorage && (() => { try { localStorage.setItem('last', s.code); } catch (e) {} })();
      history.replaceState(null, '', `#${s.code}`);
    } catch (e) { $('#title').innerHTML = `<span class="err">讀取失敗：${e.message || e}</span>`; }
    finally { $('#loading').classList.add('hidden'); }
  }

  // ---------- 回測過的買點（歷史：data/signals.json；之後：每日計畫 daily_plan） ----------
  let SIGS = null, PLANS = null;
  const RNAME = { A: '強勢股急殺', B: '超跌跳空', P: '恐慌反轉日' }, RTP = { A: 5, B: 3, P: 5 };
  async function ruleSignals(code) {
    if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, built: '' }));
    if (!PLANS && sb) { try { const { data } = await sb.from('daily_plan').select('d,buys:data->buys').gt('d', SIGS.built || '2000-01-01').order('d'); PLANS = data || []; } catch (e) { PLANS = []; } }
    const m = {};
    for (const [d, r, ret, days] of (SIGS.s[code] || [])) m[d] = m[d] ? { ...m[d], r: m[d].r + r } : { r, ret, days };
    for (const p of PLANS || []) for (const b of (p.buys || [])) if (b.code === code && !m[p.d]) m[p.d] = { r: b.rule, ret: null, days: null };
    return m;
  }

  // ---------- 當日資訊 ----------
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const ST = [['多頭強', '#ef4444'], ['多頭整理', '#f59e0b'], ['空頭反彈', '#38bdf8'], ['空頭', '#22c55e']];
  function showInfo(i) {
    if (!cur) return; const r = cur.rows[i], p = cur.rows[i - 1], L = cur.L;
    const base = r.ref ?? (p ? p.rc : r.rc), ch = r.rc - base;
    const st = L.state[i] != null ? `<span class="tag" style="background:${ST[L.state[i]][1]}">${ST[L.state[i]][0]}</span>` : '';
    const sg = L.sig[i] === 'buy' ? '<b class="upc">買點</b>' : L.sig[i] === 'sell' ? '<b class="dnc">賣點</b>' : '';
    const sgnc = v => Number.isFinite(v) ? (v >= 0 ? 'upc' : 'dnc') : '';
    $('#info').innerHTML = `<span><b>${r.d}</b></span>${st}${sg}
      <span>開 <b>${fmt(r.ro)}</b></span><span>高 <b>${fmt(r.rh)}</b></span><span>低 <b>${fmt(r.rl)}</b></span><span>收 <b class="${ch >= 0 ? 'upc' : 'dnc'}">${fmt(r.rc)}</b> <span class="${ch >= 0 ? 'upc' : 'dnc'}">${ch >= 0 ? '+' : ''}${fmt(ch)} (${(ch / base * 100).toFixed(2)}%)</span></span>
      <span>量 <b>${fmt(r.v / 1000, 0)}</b> 張</span>
      ${cur.swing && cur.swing[r.d] ? `<span class="swinghit">▲ 波段買點：${[...cur.swing[r.d].r].map(x => RNAME[x]).join('＋')}（13:00 尾盤買、抱 40 個交易日）${cur.swing[r.d].ret != null ? `→ 結果 <b class="${cur.swing[r.d].ret > 0 ? 'upc' : 'dnc'}">${cur.swing[r.d].ret > 0 ? '+' : ''}${cur.swing[r.d].ret}%</b>` : '（還沒滿 40 天）'}</span>` : ''}
      ${cur.rules && cur.rules[r.d] ? `<span class="rulehit">△ 短線買點：${[...cur.rules[r.d].r].map(x => RNAME[x]).join('＋')}（隔天開盤買、漲 ${RTP[cur.rules[r.d].r[0]]}% 停利）${cur.rules[r.d].ret != null ? `→ 結果 <b class="${cur.rules[r.d].ret > 0 ? 'upc' : 'dnc'}">${cur.rules[r.d].ret > 0 ? '+' : ''}${cur.rules[r.d].ret}%</b>（${cur.rules[r.d].days} 天）` : ''}</span>` : ''}
      <span>趨勢 <b class="${sgnc(L.trend[i])}">${fmt(L.trend[i])}</b></span><span>資金 <b class="${sgnc(L.flow[i])}">${fmt(L.flow[i] * 100, 1)}</b></span><span>動能 <b class="${sgnc(L.mom[i])}">${fmt(L.mom[i] * 100, 2)}%</b></span>`;
  }

  async function start() {
    $('#loading').classList.remove('hidden');
    try {
      const [st, ix] = await Promise.all([api.stocks(), api.index()]);
      STOCKS = [{ code: 't00', name: '加權指數', market: 'IDX' }, { code: 'o00', name: '櫃買指數', market: 'IDX' }, ...st]; INDEX = Object.fromEntries(ix.map(r => [r.d, +r.c])); IXROWS = ix;
      const want = location.hash.slice(1) || (() => { try { return localStorage.getItem('last'); } catch (e) { return null; } })() || '2330';
      await open(STOCKS.find(s => s.code === want) || STOCKS.find(s => s.code === '2330') || STOCKS[0]);
    } catch (e) { $('#title').innerHTML = `<span class="err">讀取失敗：${e.message || e}</span>`; $('#loading').classList.add('hidden'); }
  }
  window.addEventListener('hashchange', () => { const s = STOCKS.find(s => s.code === location.hash.slice(1)); if (s && (!cur || cur.s.code !== s.code)) open(s); });
  boot();
})();
