// 今日操作頁：策略操作（股脈祕法／撿便宜／強勢順勢／突破新高）
// 資料：daily_plan_public 最新一天的 port（系統模擬持股與明天的動作）、strat.near（盤中預覽用的基準價）
// 盤中每分鐘抓即時價：持股是否會跌破賣點、大盤是否守住季線、哪些股票可能進明天的名單
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const NAME = { brk: '突破新高' }; // 其他策略重測沒有穩定贏大盤，已拿掉
  const WHY = { dipExit: '大盤站回季線', dipStop: '急跌部位整體跌超過 15%', ma60: '收盤跌破季線', mk: '大盤跌破季線 3%', m2060: '月線跌破季線', big1020: '賺過 50% 後 10 日線跌破月線', weak3: '賺過 30% 後 K 棒連 3 天多頭整理（舊版）', weak2: '賺過 30% 後 K 棒連 2 天多頭整理', weakma: '賺過 50% 後連 2 天收盤低於 20 日線、K 棒不是多頭強', mk120: '大盤跌破 120 日線 3%', hold40: '抱滿 40 個交易日' };
  let SK = LS.get('opsStrat', 'brk'); if (!NAME[SK]) SK = 'brk'; let EQ = null; /* 你的總資產（帳戶現金＋持股市值，今日頁頁首算好用 setEquity 給；沒填帳戶現金＝null）。以前這裡另外有一個「我的資金」，已合併 */ let P = null, Q = {}, QAT = '', sb = null, timer = null;
  const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3); return { hm: t.toISOString().slice(11, 16), wd: t.getUTCDay(), date: t.toISOString().slice(0, 10) }; };
  const open = () => { const t = now(); return t.wd >= 1 && t.wd <= 5 && t.hm >= '08:55' && t.hm <= '13:35'; };

  async function init(client) {
    sb = client; const box = $('#stratOps'); if (!box) return; if (!sb) { box.innerHTML = '<p class="muted">登入後可以看到每個策略今天要買、要賣的股票。</p>'; return; }
    try { const { data, error } = await sb.from('daily_plan_public').select('d,port:data->port,near:data->strat->near,mkt:data->strat->mkt').order('d', { ascending: false }).limit(1); if (error) throw error; P = data && data[0]; } catch (e) { box.innerHTML = `<p class="err">策略資料讀取失敗：${esc(e.message)}</p>`; return; }
    render(); await quotes(); if (timer) clearInterval(timer); timer = setInterval(() => { if (open() && !document.hidden) quotes(); }, 60000);
  }
  async function quotes() {
    if (!P || !P.port || !window.authFetch) return; const p = P.port, codes = new Set(['t00']);
    for (const k of ['gm', 'mom', 'brk', 'safe']) { const st = p[k]; if (!st) continue; st.hold.forEach(h => codes.add(h.code)); (st.act && st.act.buy || []).forEach(b => codes.add(b.code)); }
    const nr = (P.near || {})[SK]; if (nr) nr.list.slice(0, 120).forEach(x => codes.add(x[0]));
    const L = [...codes]; const out = {};
    for (let i = 0; i < L.length; i += 80) { try { const r = await authFetch(sb, '/api/quotes?codes=' + L.slice(i, i + 80).join(',')); if (r.ok) Object.assign(out, (await r.json()).quotes || {}); } catch (e) {} }
    Q = out; QAT = now().hm; render();
  }
  const live = code => { const q = Q[code]; return q && q.price && q.date === now().date.replace(/-/g, '') ? q.price : null; };

  function render() {
    const box = $('#stratOps'); if (!box) return;
    if (!P || !P.port) { box.innerHTML = '<p class="muted">系統模擬持股從下一次收盤更新後開始（100 萬、空手起算）。</p>'; return; }
    const p = P.port, st = p[SK]; const ix = live('t00');
    const tabs = Object.entries(NAME).map(([k, n]) => `<label class="tchip ${k === SK ? 'on' : ''}" style="--c:${(window.STRATS && STRATS[k] || {}).color || '#888'}"><input type="radio" name="ops" data-ops="${k}" ${k === SK ? 'checked' : ''}>${n}</label>`).join('');
    if (!st) { box.innerHTML = `<div class="fl">${tabs}</div><p class="muted">這個策略的模擬持股從下一次收盤更新後開始。</p>`; bind(); return; }
    const eq0 = st.eq[0][1], eq = st.eq.at(-1)[1], per = EQ != null && EQ > 0 ? EQ / 10 : null, liveOn = open() && Object.keys(Q).length;
    // 盤中大盤狀態
    let mk = '';
    if (SK !== 'safe') { const x = ix || p.ix; const tag = ix ? `盤中 ${fmt(ix, 0)}` : `昨收 ${fmt(p.ix, 0)}`;
      mk = `<p class="small">${tag}｜季線約 ${fmt(p.tx60, 0)}。${SK === 'brk' && st && (st.dip || (st.act && (st.act.dipBuy || st.act.dipSell))) ? `<b class="warn2">急跌買進：${st.dip ? `持有 ${(st.dip.items || [{ name: '0050' }]).map(x => esc(x.name)).join('、')}（${esc(st.dip.d)} 買）。` : ''}${st.act && st.act.dipBuy ? `明天開盤用空手的錢平均買 ${(st.act.dipList || []).map(x => esc(x.name)).join('、') || '成交值前 10 大'}。` : ''}${st.act && st.act.dipSell ? (st.act.dipWhy === 'dipStop' ? '整體跌超過 15%，明天開盤全部賣。' : '大盤站回季線，明天開盤全部賣。') : ''}</b> ` : ''}${SK === 'brk' && p.tx120 ? (p.stop120 ? '<b class="dnc">大盤已跌破 120 日線 3%：全部出場、暫停買進，等站回再開始。</b>' : `120 日線約 ${fmt(p.tx120, 0)}，大盤收盤跌破 ${fmt(p.tx120 * 0.97, 0)} 就全部出場。`) : ''}${x < p.ixSellBelow && SK !== 'brk' && st.hold.length ? `<b class="dnc">⚠ 低於 ${fmt(p.ixSellBelow, 0)}：今天收盤如果還在這以下，明天開盤全部賣。</b>` : ''}${x < p.ixBuyAbove ? `<b class="dnc">收盤要站上 ${fmt(p.ixBuyAbove, 0)} 才會出現新買點。</b>` : '大盤在季線上，有新買點就買。'}</p>`; }
    // 今天開盤要做的事
    const A = st.act || { sell: [], buy: [], slots: 0 };
    const sells = A.sell.map(s => `<li><b>${esc(s.name)} ${esc(s.code)}</b>：${esc(WHY[s.why] || s.why)} → <b class="dnc">開盤賣</b>（系統持有 ${fmt(s.sh, 0)} 股）</li>`).join('');
    const buys = SK === 'safe' ? '' : A.buy.slice(0, A.slots).map((b, i) => { const px = live(b.code) || b.close; const sh = per ? Math.floor(per / (px * 1.001425)) : 0;
      return `<li><b>${esc(b.name)} ${esc(b.code)}</b>（${esc(b.why)}）昨收 ${fmt(b.close)}${live(b.code) ? `，現價 <b>${fmt(live(b.code))}</b> <span class="${cls(live(b.code) / b.close - 1)}">${pct(live(b.code) / b.close - 1)}</span>` : ''} → ${per ? `你的總資產每檔 ${fmt(per, 0)} 元，約 <b>${lot(sh)}</b>` : '股數：先在最上面填帳戶現金'}${SK === 'gm' ? `，<b>限價 ${fmt(b.close * 1.06)}</b>（超過就不追、換下一檔）` : ''}${SK === 'gm' && live(b.code) > b.close * 1.06 ? ' <b class="dnc">⚠ 現價已超過上限，不追</b>' : ''}</li>`; }).join('');
    const spare = SK === 'safe' ? '' : A.buy.slice(A.slots, A.slots + 5).map(b => `${esc(b.name)}`).join('、');
    const todo = SK === 'safe' ? `<p>撿便宜是 <b>13:00 看波段買點，尾盤買</b>，買點在下面的「13:00 波段買點」。${A.sell.length ? '' : '今天沒有要賣的。'}</p>${sells ? `<ul>${sells}</ul>` : ''}`
      : (sells || buys ? `${sells ? `<ul>${sells}</ul>` : ''}${buys ? `<p class="small">空出 ${A.slots} 個名額，照順序買：</p><ol>${buys}</ol>${spare ? `<p class="muted small">前面有一字漲停買不到的，依序遞補：${spare}</p>` : ''}` : (A.slots ? `<p class="muted">有 ${A.slots} 個空名額，但${p.mkUp ? '今天沒有符合的股票' : '大盤在季線下，不買'}。</p>` : '')}` : `<p class="muted">今天開盤不用動作。</p>`);
    // 持股與盤中預警
    const rows = st.hold.map(h => { const lp = live(h.code), px = lp || h.px; const r = px / h.ep - 1; const warn = h.thr && lp && lp < h.thr; const dist = h.thr ? px / h.thr - 1 : null;
      return `<tr class="${h.exit ? 'rowsell' : warn ? 'warnrow' : ''}"><td><a href="chart.html#${esc(h.code)}">${esc(h.name)} ${esc(h.code)}</a></td><td>${esc(h.d.slice(5))}</td><td>${fmt(h.ep)}</td><td>${fmt(px)}${lp ? '' : '<span class="muted small">（收）</span>'}</td><td class="${cls(r)}">${pct(r)}</td>
        <td class="small">${h.exit ? `<b class="dnc">${esc(WHY[h.exit])}，明天開盤賣</b>` : SK === 'safe' ? `還有 ${h.left ?? '—'} 個交易日到期` : `${esc(h.thrWhy)}：收盤低於 <b>${fmt(h.thr)}</b>${dist != null ? `（還差 ${pct(dist)}）` : ''}${warn ? '<br><b class="dnc">⚠ 盤中已經低於，收盤若沒拉回明天要賣</b>' : ''}`}</td></tr>`; }).join('');
    // 盤中預覽：可能進明天名單
    let pre = '';
    const nr = (P.near || {})[SK];
    if (liveOn && nr && SK !== 'safe') { const held = new Set(st.hold.map(h => h.code)), inList = new Set(A.buy.map(b => b.code)); let L = [];
      if (SK === 'brk') L = nr.list.filter(x => { const lp = live(x[0]); return lp && lp > x[2] && lp > x[3] && !(Number.isFinite(x[6]) && lp < x[6]); }).map(x => [x[0], x[1], live(x[0]), `突破 ${fmt(x[2])}`]);
      else L = nr.list.filter(x => { const lp = live(x[0]); return lp && lp / x[2] - 1 >= nr.cut && (SK !== 'mom' || x[3]); }).map(x => [x[0], x[1], live(x[0]), `${SK === 'gm' ? '三個月' : '半年'}漲 ${pct(live(x[0]) / x[2] - 1)}`]);
      L = L.filter(x => !held.has(x[0]) && !inList.has(x[0])).slice(0, 12);
      pre = `<h4>盤中預覽：今天收盤如果維持現價，可能進明天的名單</h4>${L.length ? `<p class="small">${L.map(x => `<a href="chart.html#${esc(x[0])}">${esc(x[1])}</a>（${fmt(x[2])}，${esc(x[3])}）`).join('、')}</p>` : '<p class="muted small">目前沒有。</p>'}<p class="muted small">只是預覽，以收盤後的名單為準；${SK === 'mom' ? '三條線用昨天的狀態近似。' : ''}大盤收盤也要在季線上。</p>`; }
    const done = (st.done || []).slice(0, 8).map(t => `<tr><td>${esc(t.name)} ${esc(t.code)}</td><td>${esc(t.d0.slice(5))}→${esc(t.d1.slice(5))}</td><td class="${cls(t.r)}">${pct(t.r)}</td><td class="small">${esc(WHY[t.why] || t.why)}</td></tr>`).join('');
    box.innerHTML = `<div class="fl">${tabs}</div>
      <div class="vtsum"><div><span class="muted small">系統模擬（${esc(st.start)} 起 100 萬）</span><b class="${cls(eq - eq0)}">${fmt(eq, 0)}</b><span class="small ${cls(eq - eq0)}">${pct(eq / eq0 - 1, 2)}</span></div>
        <div><span class="muted small">持股</span><b>${st.hold.length}／10 檔</b><span class="small">現金 ${fmt(st.cash, 0)}${st.park ? `、0050 ${fmt(st.park, 0)}` : ''}</span></div>
        <div><span class="muted small">你的總資產</span><b>${EQ != null ? fmt(EQ, 0) : '—'}</b><span class="small">${EQ != null ? `每檔 ${fmt(EQ / 10, 0)} 元` : '請在最上面填帳戶現金'}</span></div>
        <div><span class="muted small">更新</span><b>${esc(P.d)} 收盤</b><span class="small">${QAT ? `即時價 ${QAT}` : '盤中每分鐘更新'}</span></div></div>
      ${mk}
      <h4>系統模擬帳戶開盤的動作（${esc(P.d)} 收盤算好的；不是你的單）</h4>${todo}
      ${pre}
      <h4>系統的模擬持股</h4>${rows ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>買進</th><th>成本</th><th>現價</th><th>損益</th><th>賣點</th></tr>${rows}</table></div>` : '<p class="muted">目前空手。</p>'}
      ${done ? `<details><summary class="small">最近賣出的</summary><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>期間</th><th>報酬</th><th>原因</th></tr>${done}</table></div></details>` : ''}
      <p class="muted small">系統照規則自己操作 100 萬，你可以跟著做；股數依你的總資產（帳戶現金＋持股市值，最上面「總資產」）換算（每檔 1/10）。開盤價和昨收可能差很多，實際以成交為準。<a href="buy.html">看策略說明</a>｜<a href="playback.html#:${SK}">看歷史回放</a></p>`;
    bind();
  }
  function bind() {
    document.querySelectorAll('[data-ops]').forEach(r => r.onchange = () => { SK = r.dataset.ops; LS.set('opsStrat', SK); render(); quotes(); });
  }
  const setEquity = v => { const n = v != null && Number.isFinite(+v) ? Math.round(+v) : null; if (n === EQ) return; EQ = n; render(); };
  window.StratOps = { init, setEquity };
})();
