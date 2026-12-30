// 主程式：登入、搜尋、讀資料、畫圖、當日資訊
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.title = A.name; document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const demo = new URLSearchParams(location.search).has('demo') || !A.supabaseUrl;
  // 在別頁的 K 線圖視窗（iframe）裡：直接用外面那一頁已經建好的登入連線（同一個網站、同一份登入），不用再建一個、也不會兩邊各自更新憑證
  const psb = (() => { try { const P = window.parent; return P !== window && document.documentElement.classList.contains('embed') && P.__sb && P.APP && P.APP.supabaseUrl === A.supabaseUrl ? P.__sb : null; } catch (e) { return null; } })();
  const sb = !demo && window.supabase ? (psb || window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey)) : null;

  // 小下單視窗（quickorder.js）用同一份登入連線
  if (window.QuickOrder && sb) QuickOrder.sb = sb;
  // 在別頁的 K 線圖視窗（iframe）裡：會換到別頁的連結（操作回放、模擬投資…）一律開在最上層頁面，不讓視窗裡變成別的頁；同一頁換 #代號 的照舊
  if (document.documentElement.classList.contains('embed')) document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]'); if (!a || a.target) return;
    let u; try { u = new URL(a.href, location.href); } catch (err) { return; }
    if (u.origin === location.origin && u.pathname === location.pathname) { if (u.hash && u.search !== location.search) { e.preventDefault(); location.hash = u.hash; } return; } // 同一頁的 #代號：留在視窗裡換股票
    a.target = '_top';
  });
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
      const [db, y] = await Promise.all([(window.HistPx ? HistPx.rows(sb, [code], '2015-01-01', '2099-12-31') : all(() => sb.from('prices').select('d,o,h,l,c,v,ref').eq('code', code).order('d'))).catch(() => []), recent(code)]);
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

  if (sb) try { if (Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k))) LinesAPI.warm(); } catch (e) { } // 這台裝置登入過：確認登入的同時先把計算程式準備好
  LinesAPI.local = true; // 日 K／週 K 在瀏覽器自己算（算不出來自動改問伺服器，見 linesapi.js）

  // ---------- 登入 ----------
  async function boot() {
    if (sb) {
      const { data } = await sb.auth.getSession();
      if (!data.session) { $('#login').classList.remove('hidden'); return; }
    }
    $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); if (sb && window.WatchAdd) WatchAdd.init(sb); if (sb && window.GroupPanel) GroupPanel.init(sb); start();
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
  let STOCKS = [], INDEX = {}, IXROWS = [], sel = -1, list = [], SEQ = 0, OPENING = null;
  const chart = new Chart($('#cv'), i => showInfo(i)); chart.showPv = true; let cur = null;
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
    if (e.isComposing || e.keyCode === 229) return; // 中文輸入法選字的 Enter 不算
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!list.length) return; sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; [...$('#sugg').children].forEach((li, i) => li.classList.toggle('on', i === sel)); }
    if (e.key === 'Enter') { e.preventDefault(); const exact = STOCKS.find(s => s.code === $('#q').value.trim() || s.name === $('#q').value.trim()); open(exact || list[sel]); }
    if (e.key === 'Escape') $('#sugg').classList.add('hidden');
  });
  $('#sugg').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) open(list[+li.dataset.i]); });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#sugg').classList.add('hidden'); });

  // K 線週期：1／5／15／30／60 分、日、週（分 K 來自 Yahoo：1 分只有今天、5 分約 8 天、15 分約 1 個月、60 分約 3 個多月）
  const TFS = [['1m', '1分'], ['5m', '5分'], ['15m', '15分'], ['30m', '30分'], ['60m', '60分'], ['d', '日'], ['w', '週']];
  let TF = (() => { try { return localStorage.getItem('tf') || 'd'; } catch (e) { return 'd'; } })();
  // ---- 自己畫的線（存在資料庫，價格碰到時 Telegram 通知） ----
  let ULINES = [], DRAW = null, DFIRST = null;
  const USERLINES = code => ULINES.filter(x => x.code === code).map(x => ({ ...x, p1: +x.p1, p2: x.p2 == null ? null : +x.p2 }));
  async function loadLines() { if (!sb) return; const { data } = await sb.from('chart_lines').select('*').order('id'); ULINES = data || []; }
  const pr = v => Math.round(v * (v >= 100 ? 10 : 100)) / (v >= 100 ? 10 : 100);
  function redrawLines() { if (chart.data && cur) { chart.data.user = USERLINES(cur.s.code); chart._draft = null; chart.draw(); } drawBar(); }
  function stopDraw() { DRAW = null; DFIRST = null; chart.onDraw = null; chart._draft = null; }
  function drawBar() {
    const b = $('#drawbar'); if (!b) return; if (!sb || !cur) { b.innerHTML = ''; return; }
    const mine = USERLINES(cur.s.code);
    b.innerHTML = `<span class="muted small">我的線：</span><button class="ghost small ${DRAW === 'h' ? 'on' : ''}" data-dm="h">＋水平線</button><button class="ghost small ${DRAW === 't' ? 'on' : ''}" data-dm="t">＋趨勢線</button>` +
      mine.map(x => `<span class="uline">${x.kind === 'h' ? `水平 ${fmt(x.p1)}` : `趨勢 ${x.d1.slice(5)}→${x.d2.slice(5)}`}<button class="ghost small" data-ual="${x.id}" title="價格碰到時 Telegram 通知">${x.alert ? '🔔' : '🔕'}</button><button class="ghost small" data-udel="${x.id}">✕</button></span>`).join('') +
      `<span class="muted small">${DRAW === 'h' ? '👉 點圖上你要的價位' : DRAW === 't' ? (DFIRST ? '👉 再點第二個點（終點）' : '👉 點第一個點（起點），通常點在波段低點或高點') : mine.length ? '價格碰到 🔔 的線時，盤中會用 Telegram 通知（每條線一天最多一次）。' : '在圖上畫自己的壓力支撐或趨勢線，碰到時 Telegram 通知。'}</span>`;
    b.querySelectorAll('[data-dm]').forEach(x => x.onclick = () => { const m = x.dataset.dm; if (DRAW === m) { stopDraw(); drawBar(); chart.draw(); return; } DRAW = m; DFIRST = null; chart.onDraw = onDraw; drawBar(); });
    b.querySelectorAll('[data-udel]').forEach(x => x.onclick = async () => { if (x.dataset.c !== '1') { x.dataset.c = '1'; x.textContent = '確定刪除？'; return; } await sb.from('chart_lines').delete().eq('id', +x.dataset.udel); await loadLines(); redrawLines(); });
    b.querySelectorAll('[data-ual]').forEach(x => x.onclick = async () => { const l = ULINES.find(y => y.id === +x.dataset.ual); await sb.from('chart_lines').update({ alert: !l.alert }).eq('id', l.id); await loadLines(); redrawLines(); });
  }
  async function onDraw(i, p) {
    if (!cur) return; const r = cur.rows[i]; if (!r) return; const d = String(r.d).slice(0, 10);
    if (DRAW === 'h') { const { error } = await sb.from('chart_lines').insert({ code: cur.s.code, kind: 'h', d1: d, p1: pr(p) }); stopDraw(); if (error) alert('存檔失敗：' + error.message); await loadLines(); redrawLines(); return; }
    if (!DFIRST) { DFIRST = { i, p, d }; chart._draft = { i, p }; chart.draw(); drawBar(); return; }
    if (i <= DFIRST.i) { DFIRST = { i, p, d }; chart._draft = { i, p }; chart.draw(); return; }
    const { error } = await sb.from('chart_lines').insert({ code: cur.s.code, kind: 't', d1: DFIRST.d, p1: pr(DFIRST.p), d2: d, p2: pr(p) }); stopDraw(); if (error) alert('存檔失敗：' + error.message); await loadLines(); redrawLines();
  }
  // 突破新高在這檔的歷史成績（照規則每次都做；實際同時只抱 10 檔，不一定每次都買得到）
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 套牢、分數和每一項的數字（每天收盤後算好；雷達範圍外的股票沒有）。點開看明細
  function scoreBox(code) { if (window.StockInfo && !document.documentElement.classList.contains('embed')) StockInfo.show(sb, code, $('#sinfo')); /* 今天強弱、法人買賣超、離處置多遠 */ const el = $('#bscore'); if (!el || !window.BuyScore) return; el.innerHTML = ''; if (code) BuyScore.load(sb).then(ok => { if (ok && cur && cur.s && cur.s.code === code) el.innerHTML = BuyScore.detail(code); }); }
  function brkStat(B) { const el = $('#brkst'); if (!el) return; const s = B && B.st;
    // 上方套牢（買點條件之一；伺服器算好的 brk.ov，見 shared/linescore.js）
    const V = B && B.ov, lx = V && cur && cur.rows.length ? V.x[String(cur.rows.at(-1).d).slice(0, 10)] : null, ov = V && Number.isFinite(V.k) ? `<span class="ovline"><b>上方套牢 ${(V.k * 100).toFixed(1)}%</b>：${V.k <= 0.05 ? '5% 以下，符合買點的套牢條件。' : `超過 5%，還有人等著解套${V.p > 0 ? `；收盤要到 ${V.p} 以上才符合買點的套牢條件` : ''}。`}${lx != null ? '<b class="dnc">這天創了 20 日新高，但套牢太多，不算買點。</b>' : ''}</span><br>` : '';
    if (!s) { el.innerHTML = ov; return; }
    const p = v => v == null ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%'; const c = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
    // 平常只留一行，不把 K 線圖擠下去；點開看完整說明（換股票時記得上次是開著還是收著）
    const wasOpen = !!(el.querySelector('details') || {}).open;
    el.innerHTML = `${ov}<details class="bst"${wasOpen ? ' open' : ''}><summary>照規則買賣這一檔，以前 ${s.n} 筆：<span class="upc">${s.w} 賺</span>／<span class="dnc">${s.l} 賠</span>，累計 <b class="${c(s.tot)}">${p(s.tot)}</b>${s.hold && !(B.pend && B.pend.d === s.hold.d) ? `，目前持有中 ${p(s.hold.r)}` : ''}</summary><b>突破新高在這檔的成績</b>（${esc(s.from.slice(0, 7))} 起，只看這檔的 K 線、不含大盤濾網，每次都做；買點、賣點出現的隔天開盤成交，扣手續費和證交稅）：${s.n} 筆，<span class="upc">${s.w} 賺</span>／<span class="dnc">${s.l} 賠</span>，平均賺 ${p(s.aw)}、平均賠 ${p(s.al)}，累計 <b class="${c(s.tot)}">${p(s.tot)}</b>（同期一直抱著 <span class="${c(s.bh)}">${p(s.bh)}</span>）${s.pk != null ? `。每筆平均：持有期間最高曾賺 ${p(s.pk)}，照規則賣出時 ${p(s.avg)}（停利參考：這套賣法會吐回一段，換抱住大波段）` : ''}${s.hold ? (B.pend && B.pend.d === s.hold.d ? '；今天盤中出現買點，收盤確認後才算（照規則明天開盤買）' : `；目前持有中（${esc(s.hold.d)} 出現買點、隔天開盤買，到現在 ${p(s.hold.r)}）`) : ''}。<span class="muted">整套策略：勝率約 47%、平均賺 30%、平均賠 11%（賺過 30% 後 K 棒連 2 天多頭整理就賣；賺過 50% 後連 2 天收盤低於 20 日線、K 棒不是多頭強也賣）；盤整時會連續小賠，是換到大漲時抱得住的代價。實際只同時抱 10 檔，這檔不一定每次都買得到。</span></details>`; }
  function tfBar() { setTimeout(drawBar, 0); const b = $('#tfbar'); if (!b) return; b.innerHTML = TFS.map(([k, t]) => `<button class="ghost small ${TF === k ? 'on' : ''}" data-tf="${k}">${t}</button>`).join('') + `<span class="muted small">${TF === 'd' ? '日 K' : TF === 'w' ? '週 K（每根是一週）' : '分 K（' + { '1m': '只有今天', '5m': '約最近 8 個交易日', '15m': '約最近 1 個月', '30m': '約最近 2 個月', '60m': '約最近 3 個多月' }[TF] + '）'}；三條線用同樣算法套在這個週期上，買賣點標記只看日 K</span>`;
    b.querySelectorAll('[data-tf]').forEach(x => x.onclick = () => { TF = x.dataset.tf; try { localStorage.setItem('tf', TF); } catch (e) {} if (cur) open(cur.s); }); b.appendChild(Chart.markBar(() => chart.draw(), { pv: TF === 'd' })); }
  // 日 K（已還原）合成週 K
  // 伺服器這次沒拿到即時報價（J.liveErr）：圖照畫，只在圖上方加一行小字
  function liveNote(J) { let n = document.getElementById('livewarn'); if (!(J && J.liveErr)) { if (n) n.remove(); return; }
    if (!n) { n = Object.assign(document.createElement('p'), { id: 'livewarn', className: 'small' }); n.style.cssText = 'color:#fbbf24;margin:2px 0'; const w = $('#chartWrap'); if (!w) return; w.before(n); }
    n.textContent = '即時報價暫時讀不到，圖只到上一個交易日'; }
  // 族群標籤（官方產業別，web/grouppanel.js）：標題畫好後放進標題裡的空位；點了在原畫面展開同族群名單
  function gpMount(s) { if (window.GroupPanel && sb) { if (s.market === 'IDX') GroupPanel.close(); else GroupPanel.mount(s.code, s.name); } }
  // 讀取失敗：清掉圖上原本那一檔（不能留著上一檔的 K 線、價格，會看錯），標題寫讀取失敗＋重試按鈕
  function failView(s, e, my) {
    if (my !== SEQ) return; cur = null; chart.data = null; chart.draw(); $('#cv').style.opacity = '';
    liveNote(null); asofNote(null); $('#info').innerHTML = ''; brkStat(null); scoreBox(null); if ($('#fc')) $('#fc').innerHTML = ''; { const w = document.getElementById('warm'); if (w) w.textContent = ''; }
    $('#title').innerHTML = `<span class="nm">${esc(s.name || '')}</span><span class="cd">${esc(s.code)}</span><span class="err">讀取失敗：${esc(e && e.message || e)}</span> <button class="small" id="retryLoad">重試</button>`;
    const b = $('#retryLoad'); if (b) b.onclick = () => open(s);
  }
  // 圖還沒接上今天的即時價（先畫出來的）：圖上方一行說清楚資料到哪天，不要讓人把上一個收盤價當成現價
  function asofNote(x) { let n = document.getElementById('asof'); if (!x || x.final) { if (n) n.remove(); return; }
    if (!n) { n = Object.assign(document.createElement('p'), { id: 'asof', className: 'small' }); n.style.cssText = 'color:#fbbf24;margin:2px 0'; const w = $('#chartWrap'); if (!w) return; w.before(n); }
    n.textContent = x.live && x.at ? `先顯示 ${new Date(x.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' })} 看過的價格，更新中…` : `先顯示到 ${+x.to.slice(5, 7)}/${+x.to.slice(8, 10)} 收盤的圖，不是現價；即時價讀取中…`; }
  const asofTag = x => !x || x.final ? '' : `<span class="muted small" style="color:#fbbf24">${x.live ? '稍早的價格' : `${+x.to.slice(5, 7)}/${+x.to.slice(8, 10)} 收盤，不是現價`}</span>`;
  // 換上新的資料但不動使用者已經拖曳、縮放、點選的位置（同一檔：先畫的 → 接上即時價的）
  function setChart(d, keep) { const v = keep && chart.data ? { n: chart.n, end: chart.end, pick: chart.pick, N: chart.data.rows.length } : null; chart.set(d); if (!v) return;
    const N = d.rows.length; if (v.end === v.N && v.pick === v.N - 1 && v.n === chart.n) return; chart.n = Math.min(N, v.n); chart.end = v.end === v.N ? N : Math.min(N, v.end); chart.pick = v.pick === v.N - 1 ? N - 1 : v.pick; chart.draw(); if (chart._emit) chart._emit(); }
  // 開始讀另一檔：圖先變淡（還沒讀到前，看到的是上一檔）
  const fadeOld = s => { if (cur && cur.s && cur.s.code !== s.code) $('#cv').style.opacity = '0.25'; };
  async function openTF(s) {
    const my = ++SEQ; OPENING = s.code;
    $('#sugg').classList.add('hidden'); $('#q').value = ''; $('#q').blur(); $('#loading').classList.remove('hidden'); tfBar(); fadeOld(s);
    let shown = false;
    const paint = (J, x) => { if (my !== SEQ) return; /* 讀的時候已經換到別檔：不要蓋掉 */ if (J.error || !J.rows) throw new Error(J.error || '資料不足'); const keep = shown; shown = true; liveNote(J); asofNote(x); $('#cv').style.opacity = ''; $('#loading').classList.add('hidden');
      const rows = J.rows, idx = J.idx.map(v => v ?? undefined);
      const L = J.L; cur = { s, rows, L, rules: {}, swing: {}, sells: null }; setChart({ rows, L, idx, rules: {}, swing: {}, brk: J.brk, tf: TF, noCross: TF !== 'd', user: USERLINES(s.code) }, keep); drawBar();
      if ($('#fc')) $('#fc').innerHTML = TF === 'w' ? '' : '';
      { const tb = $('#tfbar'); if (tb && !keep && !(L.trend || []).some(v => Number.isFinite(v))) tb.insertAdjacentHTML('beforeend', `<div class="warnbox small">這檔的歷史不夠長（三條線要大約 144 根 K 棒才算得出來${TF === 'w' ? '，週 K 等於上市約 3 年' : ''}），所以趨勢線是空的，不是壞掉。這張圖的 K 棒只分漲跌（暗紅漲、暗綠跌），不是多空狀態。${TF === 'w' ? ' <button class="ghost small" data-tf="d">看日 K</button>' : ''}</div>`); { const wb = tb && tb.querySelector('.warnbox [data-tf="d"]'); if (wb) wb.onclick = () => { const x = tb.querySelector('button[data-tf="d"]'); if (x) x.click(); }; } }
      const last = rows.at(-1), prev = rows.at(-2), ch = last.rc - prev.rc, pct = ch / prev.rc * 100;
      $('#title').innerHTML = `<span class="nm">${s.name}</span><span class="cd">${s.code}　${(TFS.find(x => x[0] === TF) || [])[1]} K</span><span class="px ${ch >= 0 ? 'upc' : 'dnc'}">${fmt(last.rc)}</span><span class="${ch >= 0 ? 'upc' : 'dnc'}">${ch >= 0 ? '▲' : '▼'} ${fmt(Math.abs(ch))} (${pct.toFixed(2)}%，和前一根比)</span><span class="muted small">${last.d}</span>${asofTag(x)}${s.market !== 'IDX' && window.GroupPanel && sb ? GroupPanel.slot() : ''}${s.market !== 'IDX' && window.WatchAdd ? WatchAdd.chartBtn(s.code, s.name) : ''}`; gpSoon(s, my);
      { const k = L.state.findIndex(v => v != null); const n = document.getElementById('warm') || Object.assign(document.createElement('p'), { id: 'warm', className: 'muted small warm' }); $('#info').after(n); n.textContent = k > 0 ? `前面 ${k} 根是灰色：三條線需要約 143 根 K 線的歷史才算得出來，這個週期目前有 ${rows.length} 根。` : ''; }
      history.replaceState(null, '', `#${s.code}`); };
    try { const [J, x] = await LinesAPI.open(sb, s.code, { tf: TF }, paint); paint(J, x); } catch (e) { failView(s, e, my); }
    finally { if (my === SEQ) { $('#loading').classList.add('hidden'); OPENING = null; } }
  }
  // 附加的區塊：先讓瀏覽器把圖畫出來再做（族群資料已經讀過就直接放上，很快）
  const gpSoon = (s, my) => { if (window.GroupPanel && GroupPanel._state().P) gpMount(s); else later(() => { if (my === SEQ) gpMount(s); }); };
  const later = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 300 }) : setTimeout(f, 30));
  async function open(s) {
    if (TF !== 'd' && s) return openTF(s);
    if (!s) return; const my = ++SEQ; OPENING = s.code; $('#sugg').classList.add('hidden'); $('#q').value = ''; $('#q').blur();
    $('#loading').classList.remove('hidden'); fadeOld(s);
    let shown = false, fcOn = false;
    // 畫一次：先畫的（到最近收盤，x.final＝false）和接上即時價之後的，同一段程式；第二次只換資料，不動使用者已經拖曳的位置
    const paint = (J, x) => { if (my !== SEQ) return; /* 讀的時候已經換到別檔：不要蓋掉 */ if (!J.rows) { failView(s, '資料不足', my); return; }
      const keep = shown; shown = true; liveNote(J); asofNote(x); $('#cv').style.opacity = ''; $('#loading').classList.add('hidden');
      if (!s.name && x && x.name) s = { ...s, name: x.name, market: x.market || s.market }; // 股票清單還沒讀到：先用行情檔裡的名稱
      const rows = J.rows, L = J.L; const idx = J.idx.map(v => v ?? undefined); if (!keep) tfBar(); const rules = rulesOf(s.code); // 回測過的買點：還沒讀到就先不標，讀到再補（見下面）
      const swing = {}; for (const [d, r, ret] of ((SIGS && SIGS.w) || {})[s.code] || []) swing[d] = { r, ret }; const sells = J.sells; cur = { s, rows, L, rules, swing, sells }; if (!fcOn) setChart({ rows, L, idx, rules, swing, sells, brk: J.brk, user: USERLINES(s.code) }, keep); drawBar(); brkStat(J.brk); if (!keep || !$('#bscore')?.innerHTML) scoreBox(s.code);
      if (x && !x.final) { if ($('#fc') && !keep) $('#fc').innerHTML = ''; } else later(() => { if (my !== SEQ) return; // 歷史範圍、類似例子：圖出來、即時價接上之後再補
      if (window.Forecast && $('#fc')) { if (s.market === 'IDX') $('#fc').innerHTML = ''; else Forecast.mount($('#fc'), J.fc, rows.at(-1).rc ?? rows.at(-1).c, 'fcN', async (on, n, prev, keep) => { fcOn = on;
        if (!on) { chart.set({ rows, L, idx, rules, swing, sells, brk: J.brk, user: USERLINES(s.code) }); drawBar(); brkStat(J.brk); return null; }
        const G = await LinesAPI(sb, s.code, { tf: 'd', sim: 'rand', simn: n, ...(prev != null ? (keep ? { pick: prev } : { avoid: prev }) : {}), _: Date.now() }).catch(() => null); if (!G || G.ghostFrom == null) return null;
        chart.set({ rows: G.rows, L: G.L, idx: G.idx.map(v => v ?? undefined), rules, swing, sells, ghostFrom: G.ghostFrom }); chart.n = Math.min(G.rows.length, Math.max(chart.n, n * 3)); chart.end = G.rows.length; chart.draw(); return G.ghostPick ?? 0; }); } });
      const last = rows.at(-1), prev = rows.at(-2), ch = last.rc - (last.ref ?? prev.rc), pct = ch / (last.ref ?? prev.rc) * 100;
      $('#title').innerHTML = `<span class="nm">${s.name}</span><span class="cd">${s.code}　${s.market === 'IDX' ? '指數' : s.market === 'TWSE' ? '上市' : '上櫃'}</span><span class="px ${ch >= 0 ? 'upc' : 'dnc'}">${fmt(last.rc)}</span><span class="${ch >= 0 ? 'upc' : 'dnc'}">${ch >= 0 ? '▲' : '▼'} ${fmt(Math.abs(ch))} (${pct.toFixed(2)}%)</span><span class="muted small">${last.d}</span>${asofTag(x)}${s.market === 'IDX' ? '' : `${window.GroupPanel && sb ? GroupPanel.slot() : ''}${window.WatchAdd ? WatchAdd.chartBtn(s.code, s.name) : ''}<a class="btnlink vtlink" href="paper.html?buy=${s.code}" data-name="${esc(s.name)}">模擬買進</a><a class="btnlink ghostlink" href="paper.html?short=${s.code}" data-name="${esc(s.name)}">模擬放空</a><a class="btnlink ghostlink" href="playback.html#${s.code}">操作回放</a>`}`; gpSoon(s, my);
      { const k = L.state.findIndex(v => v != null); const n = document.getElementById('warm') || Object.assign(document.createElement('p'), { id: 'warm', className: 'muted small warm' }); $('#info').after(n);
        n.textContent = k > 0 && k > rows.length - 130 ? `前面 ${k} 根 K 線是灰色、沒有趨勢線：三條線需要大約 143 個交易日（約 7 個月）的歷史才算得出來，這檔目前只有 ${rows.length} 天的資料（從 ${rows[0].d} 開始）。` : ''; }
      localStorage && (() => { try { localStorage.setItem('last', s.code); } catch (e) {} })();
      history.replaceState(null, '', `#${s.code}`); };
    try { const [J, x] = await LinesAPI.open(sb, s.code, { tf: 'd' }, paint); paint(J, x);
      if (!RULESOK) rulesLoad().then(() => { if (my !== SEQ || !cur || cur.s.code !== s.code || !chart.data || chart.data.ghostFrom != null) return; const rules = rulesOf(s.code), swing = {}; for (const [d, r, ret] of ((SIGS && SIGS.w) || {})[s.code] || []) swing[d] = { r, ret };
        if (!Object.keys(rules).length && !Object.keys(swing).length) return; cur.rules = rules; cur.swing = swing; Object.assign(chart.data, { rules, swing }); chart.draw(); if (chart._emit) chart._emit(); }); // 回測過的買點讀到了：補標上去
    } catch (e) { failView(s, e, my); }
    finally { if (my === SEQ) { $('#loading').classList.add('hidden'); OPENING = null; } }
  }

  // ---------- 回測過的買點（歷史：data/signals.json；之後：每日計畫 daily_plan） ----------
  let SIGS = null, PLANS = null;
  const RNAME = { A: '強勢股急殺', B: '超跌跳空', P: '恐慌反轉日' }, RTP = { A: 5, B: 3, P: 5 };
  let RULESOK = false, RSP = null; // 只讀一次（同時有好幾個地方要也只讀一次）
  const rulesLoad = () => RSP || (RSP = (async () => {
    if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, built: '' }));
    if (!PLANS && sb) { try { const { data } = await sb.from('daily_plan_public').select('d,buys:data->buys').gt('d', SIGS.built || '2000-01-01').order('d'); PLANS = data || []; } catch (e) { PLANS = []; } } RULESOK = true;
  })());
  function rulesOf(code) {
    const m = {}; if (!SIGS || !SIGS.s) return m;
    for (const [d, r, ret, days] of (SIGS.s[code] || [])) m[d] = m[d] ? { ...m[d], r: m[d].r + r } : { r, ret, days };
    for (const p of PLANS || []) for (const b of (p.buys || [])) if (b.code === code && !m[p.d]) m[p.d] = { r: b.rule, ret: null, days: null };
    return m;
  }

  // ---------- 當日資訊 ----------
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const ST = [['多頭強', '#ef4444'], ['多頭整理', '#22d3ee'], ['空頭反彈', '#e040fb'], ['空頭', '#22c55e']];
  function showInfo(i) {
    if (!cur) return; const D = chart.data && chart.data.rows ? chart.data : cur; const r = D.rows[i], p = D.rows[i - 1], L = D.L; if (!r) return; // 畫了歷史例子時，圖上的 K 棒比 cur 多
    if (r.ghost) { $('#info').innerHTML = `<span class="muted small">${r.d}　這根是「歷史上一個類似例子」套到現在價格的模擬 K 棒，不是真的行情、也不是預測</span>`; return; }
    const base = r.ref ?? (p ? p.rc : r.rc), ch = r.rc - base;
    const st = L.state[i] != null ? `<span class="tag" style="background:${ST[L.state[i]][1]}">${ST[L.state[i]][0]}</span>` : '';
    const sg = L.sig[i] === 'buy' ? '<b class="upc" title="K 棒顏色轉強（圖上的小箭頭），不是「突破新高」的買點">轉強</b>' : L.sig[i] === 'sell' ? '<b class="dnc" title="K 棒顏色轉弱（圖上的小箭頭），不是規則的賣點">轉弱</b>' : '';
    // 週 K 最後一根：這週還沒走完時說明漲跌是整週的
    const tw = new Date(Date.now() + 8 * 3600e3), wd = tw.getUTCDay(), wkOpen = TF === 'w' && i === D.rows.length - 1 && wd >= 1 && wd <= 5 && !(wd === 5 && tw.toISOString().slice(11, 16) >= '13:30') && Date.parse(tw.toISOString().slice(0, 10)) - Date.parse(r.d) < wd * 864e5;
    const sgnc = v => Number.isFinite(v) ? (v >= 0 ? 'upc' : 'dnc') : '';
    $('#info').innerHTML = `<span><b>${r.d}</b></span>${st}${sg}${wkOpen ? '<span class="muted small">本週還沒走完：漲跌是和上週收盤比</span>' : ''}
      <span>開 <b>${fmt(r.ro)}</b></span><span>高 <b>${fmt(r.rh)}</b></span><span>低 <b>${fmt(r.rl)}</b></span><span>收 <b class="${ch >= 0 ? 'upc' : 'dnc'}">${fmt(r.rc)}</b> <span class="${ch >= 0 ? 'upc' : 'dnc'}">${ch >= 0 ? '+' : ''}${fmt(ch)} (${(ch / base * 100).toFixed(2)}%)</span></span>
      ${cur && cur.s && cur.s.code === 't00' ? `<span>成交金額 <b>${r.v ? fmt(r.v / 100, 0) : '—'}</b> 億</span>` : `<span>量 <b>${fmt(r.v / 1000, 0)}</b> 張</span>`}
      ${cur.swing && cur.swing[r.d] ? `<span class="swinghit">▲ 波段買點：${[...cur.swing[r.d].r].map(x => RNAME[x]).join('＋')}（13:00 尾盤買、抱 40 個交易日）${cur.swing[r.d].ret != null ? `→ 結果 <b class="${cur.swing[r.d].ret > 0 ? 'upc' : 'dnc'}">${cur.swing[r.d].ret > 0 ? '+' : ''}${cur.swing[r.d].ret}%</b>` : '（還沒滿 40 天）'}</span>` : ''}
      ${cur.rules && cur.rules[r.d] ? `<span class="rulehit">△ 短線買點：${[...cur.rules[r.d].r].map(x => RNAME[x]).join('＋')}（隔天開盤買、漲 ${RTP[cur.rules[r.d].r[0]]}% 停利）${cur.rules[r.d].ret != null ? `→ 結果 <b class="${cur.rules[r.d].ret > 0 ? 'upc' : 'dnc'}">${cur.rules[r.d].ret > 0 ? '+' : ''}${cur.rules[r.d].ret}%</b>（${cur.rules[r.d].days} 天）` : ''}</span>` : ''}
      <span>趨勢 <b class="${sgnc(L.trend[i])}">${fmt(L.trend[i])}</b></span><span>資金 <b class="${sgnc(L.flow[i])}">${fmt(L.flow[i] * 100, 1)}</b></span><span>動能 <b class="${sgnc(L.mom[i])}">${fmt(L.mom[i] * 100, 2)}%</b></span>`;
  }

  async function start() {
    // 別頁先把 K 線圖視窗載入好（還沒點股票、網址沒有 #代號）：只準備好，不讀任何一檔；點了股票才換 #代號 開始畫
    const idle = () => document.documentElement.classList.contains('embed') && !location.hash.slice(1);
    if (!idle()) $('#loading').classList.remove('hidden');
    // 自己畫的線、回測過的買點：和 K 線同時讀（以前要等它們讀完才開始讀 K 線）；自己畫的線讀到了再補畫上去
    if (sb) loadLines().then(redrawLines, () => {}); rulesLoad();
    try {
      // 加權指數全部歷史（index_daily）以前也在這裡讀，但已經沒有地方用（K 線圖的資料都在 /api/lines），不再讀
      const IDXS = [{ code: 't00', name: '加權指數', market: 'IDX' }, { code: 'o00', name: '櫃買指數', market: 'IDX' }]; let mine = null;
      // 股票清單（多半在瀏覽器裡，不用等；第一次來要讀兩千筆）：0.05 秒內沒拿到就先照代號開圖，名稱用行情檔裡的，清單到了再補
      const stP = api.stocks(); const want = location.hash.slice(1) || (() => { try { return localStorage.getItem('last'); } catch (e) { return null; } })() || '2330';
      if (sb && !idle() && LinesAPI.warm) LinesAPI.warm();
      const quick = await Promise.race([stP.then(x => x, () => null), new Promise(f => setTimeout(() => f(undefined), 50))]);
      if (quick === undefined && !idle() && /^[1-9]\d{3}$/.test(want)) { STOCKS = IDXS; mine = open({ code: want, name: '', market: '' }); }
      const st = await stP; STOCKS = [...IDXS, ...st];
      if (idle()) { $('#loading').classList.add('hidden'); return; }
      const real = STOCKS.find(s => s.code === want);
      if (mine) { await mine; if (!real) { await open(STOCKS.find(s => s.code === '2330') || STOCKS[0]); return; } if (cur && cur.s.code === want) { const k = $('#title .nm'), c = $('#title .cd'); cur.s = real; if (k) k.textContent = real.name; if (c && TF === 'd') c.textContent = `${real.code}　${real.market === 'TWSE' ? '上市' : '上櫃'}`; document.querySelectorAll('#title a[data-name]').forEach(a => { a.dataset.name = real.name; }); } return; }
      await open(real || STOCKS.find(s => s.code === '2330') || STOCKS[0]);
    } catch (e) { $('#title').innerHTML = `<span class="err">讀取失敗：${e.message || e}</span>`; $('#loading').classList.add('hidden'); }
  }
  // 換 #代號就換股票（K 線圖視窗的上一檔／下一檔）；和「最後要求的那一檔」比（還在讀的也算），快速來回切換才不會停在錯的那檔
  window.addEventListener('hashchange', () => { const s = STOCKS.find(s => s.code === location.hash.slice(1)); const want = OPENING || (cur && cur.s.code); if (s && s.code !== want) open(s); });
  boot();
})();
