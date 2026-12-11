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
    positions: async () => LS.get('demo_positions', []),
    updPos: async (id, ch) => LS.set('demo_positions', LS.get('demo_positions', []).map(p => p.id === id ? { ...p, ...ch } : p)),
  } : {
    prices: async code => { const { data, error } = await sb.from('prices').select('d,o,h,l,c,v,ref').eq('code', code).order('d', { ascending: false }).limit(300); if (error) throw error; return data.reverse(); },
    index: async () => { const { data, error } = await sb.from('index_daily').select('d,c').order('d', { ascending: false }).limit(300); if (error) throw error; return data.reverse(); },
    stocks: () => all(() => sb.from('stocks').select('code,name,market').order('code')),
    plan: async () => { const { data } = await sb.from('daily_plan').select('data').order('d', { ascending: false }).limit(1); return data && data[0] ? data[0].data : null; },
    quotes: async codes => { const { data } = await sb.auth.getSession(); const r = await fetch('/api/quotes?codes=' + codes.join(','), { headers: { Authorization: 'Bearer ' + (data.session ? data.session.access_token : '') } }); return r.ok ? r.json() : { quotes: {} }; },
    positions: async () => { const { data, error } = await sb.from('positions').select('*').is('sell_date', null); if (error) throw error; return data; },
    updPos: async (id, ch) => { const { error } = await sb.from('positions').update(ch).eq('id', id); if (error) throw error; },
  };

  async function boot() {
    if (sb) { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } }
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start();
  }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });

  let STOCKS = {}, POS = [], STATS = null, PLAN = null, INDEX = [];
  async function start() {
    const [st, pos, stats, plan, ix] = await Promise.all([api.stocks().catch(() => []), api.positions().catch(() => []), fetch('data/stats.json').then(r => r.json()), api.plan().catch(() => null), api.index()]);
    st.forEach(s => STOCKS[s.code] = s); POS = pos; STATS = stats; PLAN = plan; INDEX = ix.map(r => ({ d: r.d, c: +r.c }));
    $('#mine').innerHTML = [...new Set(POS.map(p => p.code))].map(c => `<a href="#${esc(c)}">${esc((STOCKS[c] || {}).name || POS.find(p => p.code === c).name || '')} ${esc(c)}</a>`).join('');
    const want = location.hash.slice(1) || (POS[0] && POS[0].code); if (want) open(want);
  }
  $('#go').onclick = () => { const c = $('#code').value.trim(); if (c) location.hash = c; };
  $('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#go').click(); });
  window.addEventListener('hashchange', () => open(location.hash.slice(1)));

  // 歷史統計表查詢
  function cell(state, mom, above) { const E = STATS.momEdges; let k = 0; while (k < E.length && mom >= E[k]) k++; return STATS.cells[`${state}_${k}_${above ? 1 : 0}`]; }
  const probReach = (arr, g) => { if (!arr) return null; if (g <= 0) return 1; let k = 0; while (k < arr.length && arr[k] < g) k++; if (k >= arr.length) return 0; if (k === 0) return 1; const lo = arr[k - 1], hi = arr[k]; const f = (k - 1 + (g - lo) / ((hi - lo) || 1)) / (arr.length - 1); return 1 - f; };

  async function open(code) {
    if (!code) return; const el = $('#report'); el.innerHTML = '<p class="muted">把脈中…</p>';
    const name = (STOCKS[code] || {}).name || (POS.find(p => p.code === code) || {}).name || '';
    try {
      const [raw, qr] = await Promise.all([api.prices(code), api.quotes([code, 't00'])]);
      const q = (qr.quotes || {})[code]; const tq = (qr.quotes || {}).t00;
      let rows = raw.map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref }));
      if (rows.length < 130) { el.innerHTML = `<p class="muted">${esc(name)} ${esc(code)}：歷史資料不足（${rows.length} 天）。${rows.length ? '如果還在回補，稍後再試。' : ''}</p>`; return; }
      const last = rows.at(-1).d; const t = today();
      if ((Date.parse(t) - Date.parse(last)) / 864e5 > 10 && !demo) { el.innerHTML = `<p class="muted">歷史股價還在補（目前到 ${esc(last)}），補完就能把脈。</p>`; return; }
      let live = false;
      if (q && q.traded && q.price && q.date === t.replace(/-/g, '') && last < t) { rows.push({ d: t, o: q.open || q.price, h: q.high || q.price, l: q.low || q.price, c: q.price, v: (q.vol || 0) * 1000, ref: q.prev }); live = true; }
      const R = Lines.adjust(rows), L = Lines.compute(R), n = R.length - 1, C = R.map(r => r.c);
      const ma = k => Lines.sma(C, k)[n];
      const m20 = ma(20), m60 = ma(60), m120 = ma(120);
      const tr = R.map((r, i) => i ? Math.max(r.h, R[i - 1].c) - Math.min(r.l, R[i - 1].c) : r.h - r.l); const atr = Lines.sma(tr, 20)[n];
      const hi250 = Math.max(...R.slice(-250).map(r => r.h)), lo250 = Math.min(...R.slice(-250).map(r => r.l)), lo20 = Math.min(...R.slice(-20).map(r => r.l));
      const ret = k => C[n] / C[n - k] - 1;
      // 大盤同期
      const IX = INDEX.slice(); if (live && tq && tq.price) IX.push({ d: t, c: tq.price });
      const ixAt = d => { let v = null; for (const r of IX) { if (r.d <= d) v = r.c; else break; } return v; };
      const ixRet = k => { const a = ixAt(R[n - k].d), b = ixAt(R[n].d); return a && b ? b / a - 1 : NaN; };
      const ixC = IX.map(r => r.c); const ix60 = ixC.slice(-60).reduce((a, b) => a + b, 0) / Math.min(60, ixC.length); const above = ixC.at(-1) > ix60;
      const st = L.state[n]; const sname = STATS.states[st] || '—';
      const c0 = cell(st, L.mom[n], above);
      const price = rows.at(-1).c; // 未還原的現價
      const pos = POS.filter(p => p.code === code);
      const shares = pos.reduce((a, p) => a + p.shares, 0), cost = shares ? pos.reduce((a, p) => a + p.shares * p.buy_price, 0) / shares : null;
      const need = cost ? cost / price - 1 : null;
      // 規則名單
      const inBuys = PLAN && PLAN.buys.filter(b => b.code === code), inWatch = PLAN && PLAN.watch.find(w => w.code === code);
      let lastSig = null; for (let i = n; i >= n - 60; i--) if (L.sig[i]) { lastSig = { t: L.sig[i], d: R[i].d, ago: n - i }; break; }
      // 一句話
      const warn = []; const good = [];
      (L.trend[n] > 0 ? good : warn).push('長線趨勢' + (L.trend[n] > 0 ? '向上' : '向下'));
      (price > m60 ? good : warn).push(price > m60 ? '站在 60 日線上' : '在 60 日線下');
      (ret(20) - ixRet(20) > 0 ? good : warn).push(`近 20 天${ret(20) - ixRet(20) > 0 ? '強於' : '弱於'}大盤`);
      (L.flow[n] > 0 ? good : warn).push('資金' + (L.flow[n] > 0 ? '流入' : '流出'));
      const verdict = warn.length >= 3 ? ['偏弱', '#ef4444'] : warn.length === 2 ? ['中性', '#f59e0b'] : ['偏強', '#22c55e'];
      const odds = c0 ? `歷史上類似情況（${sname}、動能 ${pct(L.mom[n])}、大盤${above ? '在' : '不在'} 60 日線上）共 ${c0.n.toLocaleString()} 次：之後 20 天上漲機率 ${p0(c0.up20)}，中位數 ${pct(c0.med20)}。` : '';
      const myPos = pos[0];
      el.innerHTML = `
        <div class="row1"><span class="nm" style="font-size:22px">${esc(name)} <span class="cd">${esc(code)}</span></span><span class="tag" style="background:${verdict[1]}">${verdict[0]}</span>
          <span class="px ${cls(q && q.prev ? price - q.prev : 0)}">${fmt(price)}</span>${q && q.prev ? `<span class="${cls(price - q.prev)}">${pct(price / q.prev - 1, 2)}</span>` : ''}</div>
        <p class="muted small">${live ? '含今天盤中價' : '以 ' + esc(R[n].d) + ' 收盤計算'}｜<a href="chart.html${demo ? '?demo' : ''}#${esc(code)}">看走勢圖</a></p>
        <div class="assess"><p><b>結論：${verdict[0]}。</b>${esc(warn.length ? '要留意：' + warn.join('、') + '。' : '')}${esc(good.length ? '正面：' + good.join('、') + '。' : '')}</p><p>${esc(odds)}</p></div>

        <h2 class="h2">現況</h2>
        <div class="scroll"><table class="tbl">
          <tr><th>項目</th><th>數值</th><th>說明</th></tr>
          <tr><td>多空狀態</td><td>${esc(sname)}</td><td>${lastSig ? `${lastSig.ago === 0 ? '今天' : lastSig.ago + ' 天前'}出現${lastSig.t === 'buy' ? '買點' : '賣點'}（${esc(lastSig.d)}）` : '近 60 天沒有買賣點'}</td></tr>
          <tr><td>動能（離 26 日線）</td><td class="${cls(L.mom[n])}">${pct(L.mom[n])}</td><td>${L.mom[n] < -0.10 ? '超跌區' : L.mom[n] > 0.15 ? '過熱區' : '一般'}</td></tr>
          <tr><td>20／60／120 日線</td><td>${fmt(m20)}／${fmt(m60)}／${fmt(m120)}</td><td>現價在 ${[m20, m60, m120].filter(m => price > m).length} 條均線之上</td></tr>
          <tr><td>近一年高／低</td><td>${fmt(hi250)}／${fmt(lo250)}</td><td>離高點 ${pct(price / hi250 - 1)}，離低點 ${pct(price / lo250 - 1)}</td></tr>
          <tr><td>每天平均波動</td><td>${fmt(atr)}（${pct(atr / price)}）</td><td>近 20 天的真實波動平均</td></tr>
          <tr><td>近 5／20／60 天</td><td class="${cls(ret(20))}">${pct(ret(5))}／${pct(ret(20))}／${pct(ret(60))}</td><td>同期加權 ${pct(ixRet(5))}／${pct(ixRet(20))}／${pct(ixRet(60))}</td></tr>
        </table></div>

        <h2 class="h2">歷史上類似情況之後</h2>
        ${c0 ? `<div class="scroll"><table class="tbl">
          <tr><th>多久之後</th><th>上漲機率</th><th>中位數</th><th>常見範圍（10%–90%）</th></tr>
          <tr><td>5 天</td><td>${p0(c0.up5)}</td><td class="${cls(c0.med5)}">${pct(c0.med5)}</td><td>—</td></tr>
          <tr><td>20 天</td><td>${p0(c0.up20)}</td><td class="${cls(c0.med20)}">${pct(c0.med20)}</td><td>${pct(c0.r20q[0])} 到 ${pct(c0.r20q[4])}</td></tr>
        </table></div>
        <p class="muted small">20 天內最大跌幅：一半的情況超過 ${pct(c0.dd20q[2])}，最差 10% 超過 ${pct(c0.dd20q[0])}。資料是 ${esc(STATS.period)} 全體上市股票，同一天常有很多檔一起出現，實際把握度比數字看起來低。</p>` : '<p class="muted">這種組合在歷史上太少，不做統計。</p>'}

        ${cost ? `<h2 class="h2">你的持股</h2>
        <div class="assess"><p>持有 ${shares.toLocaleString()} 股，平均成本 ${fmt(cost)}，損益 <b class="${cls(price - cost)}">${pct(price / cost - 1)}</b>（約 ${fmt((price - cost) * shares, 0)} 元，未扣費用）。</p>
        ${need > 0 ? `<p>回到成本要漲 <b>${pct(need)}</b>。歷史上類似情況，60 天內最高價曾漲到這個幅度的機率約 <b>${p0(probReach(c0 && c0.h60, need))}</b>，120 天內約 <b>${p0(probReach(c0 && c0.h120, need))}</b>。</p>` : '<p>目前是賺錢的。</p>'}</div>` : ''}

        <h2 class="h2">策略參考價位</h2>
        <div class="scroll"><table class="tbl">
          <tr><th>用途</th><th>價位</th><th>怎麼來的</th></tr>
          <tr><td>停損參考（緊）</td><td>${fmt(rnd(lo20))}</td><td>近 20 天最低價，跌破代表短線再破底</td></tr>
          <tr><td>停損參考（寬）</td><td>${fmt(rnd(price - 2 * atr))}</td><td>現價減 2 倍平均波動</td></tr>
          <tr><td>反彈減碼參考</td><td>${[m20, m60].filter(m => m > price).map(m => fmt(rnd(m))).join('、') || '—'}</td><td>上方的 20／60 日線常是反彈的壓力</td></tr>
          ${cost && need > 0 ? `<tr><td>解套價</td><td>${fmt(rnd(cost))}</td><td>平均成本</td></tr>` : ''}
          <tr><td>加碼／攤平</td><td colspan="2">${inBuys && inBuys.length ? `<b class="upc">這檔今天在買進名單（${inBuys.map(b => esc(PLAN.rules[b.rule].name)).join('、')}）</b>，符合回測過的買進規則。` : inWatch ? '在盤中觀察名單內：今天價格再跌到超跌區，可能觸發「超跌跳空」或「恐慌反轉日」規則，到時候「今日操作」頁會提示。' : '目前不符合任何回測過的買進規則，回測不支持現在攤平。'}</td></tr>
        </table></div>
        <p class="muted small">這些價位是依目前資料算出的參考，不是回測過的賣出規則，也不是投資建議。</p>

        ${myPos ? `<h2 class="h2">我的提醒價位</h2>
        <form id="pf" class="posform">
          <label>停損價<input id="fs" type="number" step="0.01" value="${myPos.stop_price ?? ''}" placeholder="${fmt(rnd(lo20))}"></label>
          <label>目標價<input id="ft" type="number" step="0.01" value="${myPos.target_price ?? ''}" placeholder="${cost ? fmt(rnd(cost)) : ''}"></label>
          <label>提醒價<input id="fa" type="number" step="0.01" value="${myPos.alert_price ?? ''}" placeholder="碰到就通知"></label>
          <button type="submit">儲存</button><span id="pmsg" class="muted small"></span>
        </form>
        <p class="muted small">盤中跌破停損價、漲到目標價、碰到提醒價，會在「今日操作」頁標示，接好 Telegram 後也會推播。</p>` : ''}`;
      const f = $('#pf'); if (f) f.onsubmit = async e => { e.preventDefault(); const v = x => x.value === '' ? null : +x.value;
        try { for (const p of pos) await api.updPos(p.id, { stop_price: v($('#fs')), target_price: v($('#ft')), alert_price: v($('#fa')) }); POS = await api.positions(); $('#pmsg').textContent = '已儲存'; } catch (err) { $('#pmsg').textContent = '儲存失敗：' + (err.message || err); } };
    } catch (e) { el.innerHTML = `<p class="err">把脈失敗：${esc(e.message || e)}</p>`; }
  }
  boot();
})();
