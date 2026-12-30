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
  const NAME = { brk: '現在的規則', tri: '分三套（測試）', half: '一半大一半小（測試）' }; // 其他策略重測沒有穩定贏大盤，已拿掉；tri 2026-12-27 起並排測試（updater/tri.js）
  const WHY = { dipExit: '大盤站回季線', dipStop: '急跌部位整體跌超過 15%', ma60: '收盤跌破季線', mk: '大盤跌破季線 3%', m2060: '月線跌破季線', big1020: '賺過 50% 後 10 日線跌破月線', weak3: '賺過 30% 後 K 棒連 3 天多頭整理（舊版）', weak2: '賺過 30% 後 K 棒連 2 天多頭整理', weakma: '賺過 50% 後連 2 天收盤低於 20 日線、K 棒不是多頭強', mk120: '大盤跌破 120 日線 3%', hold40: '抱滿 40 個交易日', rank: '名次跌出前一半' }; const MULTI = SK => SK === 'tri' || SK === 'half';
  const SUB = { now: ['現在的規則', '創 20 日新高、站上季線、套牢少，成交值大的先買'], rev: ['業績買點', '套牢少、營收成長加快、近 3 個月營收年增高'], calm: ['穩定的業績買點', '業績買點再加上：最近 60 天股價波動小'],
    big: ['大的那一半', '現在的規則：創 20 日新高、站上季線、套牢少，成交值大的先買'], small: ['小的那一半', '同樣的買點，但股價 50 元以下、一天成交 1000 萬以上，成交值小的先買；當天爆量 5 倍的不買；只買整張'] };
  // 並排測試的說明文字（tri 分三套、half 一半大一半小）
  const TX = { tri: { nm: '分三套', max: 5, all: '三套都先不買新的', intro: '系統把 100 萬分成三份、各用一套規則，看會不會比現在的規則跌得少。', why: '用 2016～2026 年的資料回測，分三套每年約賺 29.9%、最深跌 27%；現在的規則是 32.0%、最深跌 37%。這三套是看過同一段歷史才挑出來的，實際要打折：合理期待是最深跌少 4～5 個百分點，每年少賺 1～2 個百分點。短時間的輸贏多半是運氣，至少看半年以上再判斷。' },
    half: { nm: '一半大一半小', max: 10, all: '兩半都先不買新的', intro: '系統把 100 萬分成兩半：一半照現在的規則買，一半買小型股，看會不會比現在的規則跌得少。', why: '用 2016～2026 年的資料回測，一半大一半小每年約賺 23.3%、最深跌 29%；同一種算法下，現在的規則是 28.7%、最深跌 37%。它是比較穩，不是比較賺：抱滿 3 年來看，只有約四分之一的時候賺得比現在的規則多，但幾乎每次中途都跌得比較少。這是看過同一段歷史才挑出來的，實際要打折。至少看半年以上再判斷。' } };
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
    if (MULTI(SK)) { for (const u of (p[SK] && p[SK].sub) || []) { u.hold.forEach(h => codes.add(h.code)); ((u.act && u.act.buy) || []).slice(0, u.act.slots).forEach(b => codes.add(b.code)); } }
    else { const st = p[SK]; if (st) { st.hold.forEach(h => codes.add(h.code)); (st.act && st.act.buy || []).forEach(b => codes.add(b.code)); } }
    const nr = (P.near || {})[SK]; if (nr) nr.list.slice(0, 120).forEach(x => codes.add(x[0]));
    const L = [...codes]; const out = {};
    for (let i = 0; i < L.length; i += 80) { try { const r = await authFetch(sb, '/api/quotes?codes=' + L.slice(i, i + 80).join(',')); if (r.ok) Object.assign(out, (await r.json()).quotes || {}); } catch (e) {} }
    Q = out; QAT = now().hm; render();
  }
  const live = code => { const q = Q[code]; return q && q.price && q.date === now().date.replace(/-/g, '') ? q.price : null; };

  // 分三套（測試）：和「現在的規則」、大盤從同一天起並排比；三份各自的持股、明天的動作。資料：port.tri（updater/tri.js）
  function triHtml(st, p, ix) { const X = TX[SK];
    const at = (L, d) => { const x = (L || []).filter(z => z[0] <= d).pop() || (L || [])[0]; return x ? x[1] : null; };
    const v0 = st.eq[0][1], v = st.eq.at(-1)[1], b0 = p.brk && at(p.brk.eq, st.start), b1 = p.brk && p.brk.eq.at(-1)[1];
    const R = [[X.nm, v / v0 - 1, fmt(v, 0) + ' 元'], ['現在的規則', b0 ? b1 / b0 - 1 : NaN, '最多 10 檔，含急跌買進'], ['大盤（加權，不含息）', st.ix0 ? p.ix / st.ix0 - 1 : NaN, fmt(p.ix, 0) + ' 點']];
    const sum = R.map(r => `<div><span class="muted small">${r[0]}</span><b class="${cls(Math.abs(r[1]) < 5e-5 ? 0 : r[1])}">${pct(Math.abs(r[1]) < 5e-5 ? 0 : r[1], 2)}</b><span class="small">${r[2]}</span></div>`).join('');
    const cnt = {}; st.sub.forEach(u => u.hold.forEach(h => { cnt[h.code] = (cnt[h.code] || 0) + 1; }));
    const part = u => { const n = SUB[u.k], A = u.act || { sell: [], buy: [], slots: 0 };
      const rows = u.hold.map(h => { const lp = live(h.code), px = lp || h.px, r = px / h.ep - 1; return `<tr class="${h.exit ? 'rowsell' : ''}"><td><a href="chart.html#${esc(h.code)}">${esc(h.name)} ${esc(h.code)}</a>${cnt[h.code] > 1 ? ` <span class="muted small">${SK === 'half' ? '另一半也有' : '別套也有'}</span>` : ''}</td><td>${esc(h.d.slice(5))}</td><td>${fmt(h.ep)}</td><td>${fmt(px)}${lp ? '' : '<span class="muted small">（收）</span>'}</td><td class="${cls(r)}">${pct(r)}</td><td class="small">${h.exit ? `<b class="dnc">${esc(WHY[h.exit] || h.exit)}，下個開盤賣</b>` : '抱著'}</td></tr>`; }).join('');
      const buys = A.buy.slice(0, A.slots).map(b => `<li><a href="chart.html#${esc(b.code)}">${esc(b.name)} ${esc(b.code)}</a> 昨收 ${fmt(b.close)}<span class="muted small">（${esc(b.why)}）</span></li>`).join('');
      const top = !st.open && u.top && u.top.length ? `<details><summary class="small">大盤過關的話會先看哪幾檔</summary><p class="small">${u.top.map(b => `<a href="chart.html#${esc(b.code)}">${esc(b.name)} ${esc(b.code)}</a>（${esc(b.why)}）`).join('<br>')}</p><p class="muted small">只是現在的排名，每天會變，不是買點。</p></details>` : '';
      return `<h4>${n[0]} <span class="muted small">${n[1]}｜${fmt(u.v, 0)} 元、${u.hold.length}／${X.max} 檔</span></h4>${rows ? `<div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>買進</th><th>成本</th><th>現價</th><th>損益</th><th>狀態</th></tr>${rows}</table></div>` : '<p class="muted small">目前空手。</p>'}${buys ? `<p class="small">下個開盤系統會買：</p><ol>${buys}</ol>` : ''}${top}`; };
    const done = (st.done || []).slice(0, 10).map(t => `<tr><td>${esc(t.name)} ${esc(t.code)}</td><td class="small">${(SUB[t.s] || [''])[0]}</td><td>${esc(t.d0.slice(5))}→${esc(t.d1.slice(5))}</td><td class="${cls(t.r)}">${pct(t.r)}</td><td class="small">${esc(WHY[t.why] || t.why)}</td></tr>`).join('');
    return `<p class="small"><b>這是測試，不是叫你買。</b>${X.intro}你的「開盤的單」和買賣點都不受影響。</p>
      <div class="vtsum">${sum}</div><p class="muted small">都從 ${esc(st.start)} 收盤算起，更新到 ${esc(P.d)}。</p>
      ${st.open ? '' : '<p class="small"><b class="dnc">大盤還沒過關，${X.all}。</b></p>'}
      ${st.sub.map(part).join('')}
      ${done ? `<details><summary class="small">最近賣出的</summary><div class="scroll"><table class="tbl mct"><tr><th>股票</th><th>${SK === 'half' ? '哪一半' : '哪一套'}</th><th>期間</th><th>報酬</th><th>原因</th></tr>${done}</table></div></details>` : ''}
      <details><summary class="small">為什麼要測這個</summary><p class="small">${X.why}</p></details>`;
  }
  function render() {
    const box = $('#stratOps'); if (!box) return;
    if (!P || !P.port) { box.innerHTML = '<p class="muted">系統模擬持股從下一次收盤更新後開始（100 萬、空手起算）。</p>'; return; }
    const p = P.port, st = p[SK]; const ix = live('t00');
    const tabs = Object.entries(NAME).map(([k, n]) => `<label class="tchip ${k === SK ? 'on' : ''}" style="--c:${(window.STRATS && STRATS[k] || {}).color || '#888'}"><input type="radio" name="ops" data-ops="${k}" ${k === SK ? 'checked' : ''}>${n}</label>`).join('');
    if (!st) { box.innerHTML = `<div class="fl">${tabs}</div><p class="muted">這個策略的模擬持股從下一次收盤更新後開始。</p>`; bind(); return; }
    if (MULTI(SK)) { box.innerHTML = `<div class="fl">${tabs}</div>${triHtml(st, p, ix)}`; bind(); return; }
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
