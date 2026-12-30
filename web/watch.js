// 自選股：每個人自己的追蹤清單（Supabase watchlist，只看得到自己的）
// 多組（自選股1、自選股2…）：watchlist.grp＋settings.watch_groups；資料庫還沒升級時退回單一清單（見 watchgroups.js）
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), dow: new Date(Date.now() + 8 * 3600e3).getUTCDay() }; };
  const RN = { A: '強勢股急殺', B: '超跌跳空', P: '恐慌反轉日' };

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start((data.session.user || {}).id || ''); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { try { localStorage.removeItem('wsnap'); } catch (e) {} await sb.auth.signOut(); location.reload(); });
  LinesAPI.local = true; // 日 K 在瀏覽器自己算（算不出來自動改問伺服器，見 linesapi.js）

  let STARS = {};
  const STARN = ['趨勢線', '資金線', '動能線'];
  const WSTARS = {}; // 週三線（本週到現在的週 K，和雷達、K 線圖的「週三線✓／✗」同一份）：[趨勢, 資金, 動能]；'na'＝上市太短算不出來
  const st3 = (lab, s, tip) => `<span class="wstars" title="${tip}"><small class="muted">${lab}</small>${s.map(v => `<i class="${v > 0 ? 'sup' : 'sdn'}">★</i>`).join('')}</span>`;
  const starHtml = code => { const s = STARS[code], w = WSTARS[code]; if (!s) return '<span class="wstars muted" title="三條線讀取中"><small>日</small>☆☆☆</span><span class="wstars muted"><small>週</small>☆☆☆</span>';
    const tip = (nm, a) => nm + '：' + a.map((v, i) => `${STARN[i]}${v > 0 ? '翻多' : '翻空'}`).join('、');
    return st3('日', s, tip('日 K', s)) + (w === 'na' ? '<span class="wstars muted" title="上市太短，週 K 三條線算不出來"><small>週</small>新股</span>' : w ? st3('週', w, tip('週 K（本週到現在，週五收盤才確定）', w)) : '<span class="wstars muted"><small>週</small>☆☆☆</span>'); };
  const nUp = code => (STARS[code] || []).filter(v => v > 0).length;
  const wUp = code => Array.isArray(WSTARS[code]) ? WSTARS[code].filter(v => v > 0).length : -1;
  // 每檔讀一次日 K（最後 61 根＋買賣點 brk）：三顆星、週三線、買賣點標籤都從這一份來；盤中每 5 分鐘重讀目前這一組（見 bsTimer）
  //   在瀏覽器裡算（LinesAPI.batch：靜態行情檔＋一次即時報價）；算不出來的那幾檔才問伺服器（/api/brkbatch）
  async function loadStars(only) { let codes = only || W.map(w => w.code);
    const use = (c, J) => { if (J.L) { STARS[c] = [J.L.trend.at(-1), J.L.flow.at(-1), J.L.mom.at(-1)]; { const n = J.brk && J.brk.wnow; WSTARS[c] = !n ? null : n.na ? 'na' : [n.t, n.f, n.m]; } refFromRows(c, J); BS[c] = window.WatchBS ? WatchBS.prep(J, now().hm) : null; BSAT[c] = Date.now(); patchSoon(); } };
    // 一次問伺服器一批（/api/brkbatch?full=1：每檔就是和 /api/lines?tf=d&n=61 一模一樣的回應），同時最多 3 批；批次讀不到就退回逐檔讀
    const one = async c => { try { use(c, await LinesAPI(sb, c, { tf: 'd', n: 61 })); } catch (e) {} };
    if (LinesAPI.batch) codes = await LinesAPI.batch(sb, codes, { tf: 'd', n: 61 }, (c, J, x) => { if (x && !x.final && STARS[c]) return; use(c, J); }, codes.some(c => !STARS[c])); // 第一次：先用到最近收盤的，即時的隨後補上
    const parts = []; for (let i = 0; i < codes.length; i += 12) parts.push(codes.slice(i, i + 12)); let k = 0;
    await Promise.all([0, 1, 2].map(async () => { while (k < parts.length) { const L = parts[k++]; let j = null;
      try { const r = await authFetch(sb, '/api/brkbatch?full=1&n=61&codes=' + L.join(',')); if (r.ok) j = await r.json(); } catch (e) { }
      if (!j || !j.r) { await Promise.all(L.map(one)); continue; }
      for (const c of L) { const x = j.r[c]; if (!x || x._s || x.error) continue; try { use(c, LinesUnpack(x)); } catch (e) { } } } }));
    document.querySelectorAll('[data-stars]').forEach(el => el.innerHTML = starHtml(el.dataset.stars));
    if (MODE !== 'k' && (LSORT === 'str' || LSORT === 'st' || LSORT === 'bs')) renderList(); else if (MODE === 'k' && SORT === 'bs' && bsOrderChanged()) render(); else { patchList(); bsPaintK(); }
    bsAlerts(); }
  // 不重畫整頁，只更新價格、漲跌、星星（備註輸入、展開的圖都不受影響）
  function patchRows() { for (const a of document.querySelectorAll('.buyc[data-code]')) { const c = a.dataset.code, q = Q[c] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN;
      const px = a.querySelector('[data-px]'), ch = a.querySelector('[data-chg]'); const set = (el, t, k) => { if (el && el.textContent !== t) el.textContent = t; if (el && el.className !== k) el.className = k; }; set(px, fmt(q.price), 'px ' + cls(chg)); set(ch, pct(chg, 2), cls(chg)); bsPaint(a.querySelector('[data-bs]'), c); }
    patchList();
    const st = document.querySelector('#status .muted'); if (st && st.textContent !== '行情 ' + (QAT || '—')) st.textContent = '行情 ' + (QAT || '—'); }
  let W = [], STOCKS = [], PLANS = [], Q = {}, QAT = '', SORT = 'add';
  // ---- 多組自選股：ALL＝全部的列，W＝目前這一組；每一組各自記得排序、檢視模式、自訂順序（「自選股1」沿用原本的設定）----
  const WG = window.WatchGroups, DEF = WG.DEF;
  let ALL = [], MULTI = false, GROUPS = [DEF], SAVED = undefined, CUR = (() => { const g = new URLSearchParams(location.search).get('g'); try { if (g) localStorage.setItem('wgrp', g); return g || localStorage.getItem('wgrp') || DEF; } catch (e) { return g || DEF; } })(); // ?g=組名：從別頁「去看」直接切到那一組（例如導師 12/17）
  const GKEYS = ['wmode', 'wlsort', 'wldir', 'wcustom', 'wsort'];
  const gk = (base, g = CUR) => g === DEF ? base : base + '@' + g;
  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

  // ---- 搜尋加入：打字只顯示建議清單，不會自己加入；要按「加入」、按 Enter，或從清單點一檔才加入 ----
  //   之前的問題：建議清單預設選第一檔，中文輸入法（注音）按 Enter 選字時也會觸發 Enter → 把第一檔建議加進去
  let list = [], sel = -1;
  const exactOf = q => { q = q.trim(); if (!q) return null; const u = q.toUpperCase(); return STOCKS.find(s => s.code.toUpperCase() === u) || STOCKS.find(s => s.name === q) || null; };
  function suggest() {
    const q = $('#wq').value.trim(); const ul = $('#wsugg'); if (!q) { ul.classList.add('hidden'); list = []; sel = -1; return; }
    const ql = q.toLowerCase(), cp = s => s.code.toLowerCase().startsWith(ql);
    list = STOCKS.filter(s => cp(s) || (s.name || '').includes(q)).sort((a, b) => (cp(b) - cp(a)) || a.code.localeCompare(b.code)).slice(0, 10);
    const ex = exactOf(q); sel = ex ? list.indexOf(ex) : -1; // 只有完全符合（代號或名稱一模一樣）才預先選起來；其他要自己點或用 ↑↓ 選
    ul.innerHTML = list.map((s, i) => `<li data-i="${i}" class="${i === sel ? 'on' : ''}"><span class="code">${esc(s.code)}</span><span>${esc(s.name)}</span><span class="mk">${s.market === 'TWSE' ? '上市' : '上櫃'}</span></li>`).join('') || '<li class="muted">清單裡找不到，輸入完整代號後按「加入」</li>';
    ul.classList.remove('hidden');
  }
  $('#wq').addEventListener('input', suggest);
  $('#wq').addEventListener('keydown', e => { if (e.isComposing || e.keyCode === 229) return; // 輸入法選字中的 Enter 不算
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!list.length) return; const dn = e.key === 'ArrowDown'; sel = sel < 0 ? (dn ? 0 : list.length - 1) : (sel + (dn ? 1 : -1) + list.length) % list.length; $('#wsugg').classList.remove('hidden'); [...$('#wsugg').children].forEach((li, i) => li.classList.toggle('on', i === sel)); }
    if (e.key === 'Enter') { e.preventDefault(); add(list[sel] || null); } if (e.key === 'Escape') $('#wsugg').classList.add('hidden'); });
  $('#wsugg').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) add(list[+li.dataset.i]); });
  $('#wgo').onclick = () => add(list[sel] || null);
  document.addEventListener('click', e => { if (!e.target.closest('.wadd')) $('#wsugg').classList.add('hidden'); });
  async function add(s) {
    const raw = $('#wq').value.trim(); if (!s) s = exactOf(raw);
    let code = s ? s.code : null, name = s ? s.name : null;
    if (!code && raw) { // 沒有完全符合的：有建議就請他從清單選；清單裡沒有、但看起來是完整代號（4～6 碼）的才去查
      if (list.length) { $('#wmsg').textContent = `有 ${list.length} 檔符合「${raw}」，請從清單點一檔。`; suggest(); return; }
      if (/^[0-9A-Za-z]{4,6}$/.test(raw)) code = raw.toUpperCase(); }
    if (!code) { $('#wmsg').textContent = '請輸入代號或名稱，再從清單選一檔。'; return; }
    if (W.some(w => w.code === code)) { $('#wmsg').textContent = `${code} 已經在${MULTI ? '「' + CUR + '」' : '自選股'}裡了。`; return; }
    if (!name) { try { const r = await authFetch(sb, '/api/quotes?codes=' + code); const j = await r.json(); const q = (j.quotes || {})[code]; if (!q || !q.name) { $('#wmsg').textContent = `查不到 ${code}。`; return; } name = q.name; } catch (e) { $('#wmsg').textContent = '查詢失敗，請稍後再試。'; return; } }
    const { error } = await sb.from('watchlist').insert(MULTI ? { code, name, grp: CUR } : { code, name }); if (error) { $('#wmsg').textContent = '加入失敗：' + error.message; return; }
    $('#wq').value = ''; $('#wsugg').classList.add('hidden'); $('#wmsg').textContent = `已加入 ${name}（${code}）${MULTI && GROUPS.length > 1 ? '到「' + CUR + '」' : ''}。`; await reload(); await quotes(); render(); loadStars([code]);
  }

  // ---- 畫面 ----
  const sigOf = code => {
    const t = now(); const out = [];
    for (const p of PLANS) { const age = PLANS.indexOf(p); for (const s of p.swing || []) if (s.code === code) out.push({ kind: 'swing', d: p.d, rules: s.rules, fresh: age === 0 && p.d === t.date }); for (const b of p.buys || []) if (b.code === code) out.push({ kind: 'short', d: p.d, rules: b.rule, fresh: age === 0 }); }
    return out;
  };
  // 上方的走勢檢視：照目前排序上一檔／下一檔
  let OPEN = new Set((() => { try { return JSON.parse(localStorage.getItem('wopen') || '[]'); } catch (e) { return []; } })());
  const saveOpen = () => { try { localStorage.setItem('wopen', JSON.stringify([...OPEN])); } catch (e) {} };
  let ORDER = [], VIEW = null, WTF = (() => { try { return localStorage.getItem('wtf') || 'd'; } catch (e) { return 'd'; } })();
  function posRefresh() { const k = ORDER.indexOf(VIEW); $('#wvpos').textContent = $('#wvbpos').textContent = ORDER.length ? `${k + 1} / ${ORDER.length}` : ''; const w = W.find(x => x.code === VIEW); $('#wvbname').textContent = w ? `${w.name || ''} ${w.code}` : ''; document.querySelectorAll('.buyc').forEach(c => c.classList.toggle('open', c.dataset.code === VIEW)); }
  function view(code, fromNav) {
    VIEW = code; const box = $('#wview'); box.classList.remove('hidden');
    const w = W.find(x => x.code === code) || {}; const q = Q[code] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN;
    $('#wvname').innerHTML = `<b>${esc(w.name || q.name || code)}</b> <span class="cd">${esc(code)}</span> <span class="${cls(chg)}">${fmt(q.price)}（${pct(chg, 2)}）</span>`;
    $('#wvbtns').innerHTML = `<a class="btnlink" href="chart.html#${esc(code)}">完整走勢</a><a class="btnlink ghostlink" href="pulse.html#${esc(code)}">把脈</a><a class="btnlink vtlink" href="paper.html?buy=${esc(code)}">模擬買進</a>`;
    const m = box.querySelector('.mini'); const old = m.querySelector('canvas'); const cv = old.cloneNode(); old.replaceWith(cv); m.querySelector('.mtitle').textContent = '讀取中…';
    const TFS = [['d', '日'], ['w', '週'], ['60m', '60 分'], ['30m', '30 分'], ['15m', '15 分'], ['5m', '5 分'], ['1m', '1 分']];
    $('#wvtf').innerHTML = TFS.map(([k, t]) => `<button class="ghost small ${WTF === k ? 'on' : ''}" data-wtf="${k}">${t}</button>`).join('');
    $('#wvtf').querySelectorAll('[data-wtf]').forEach(b => b.onclick = () => { WTF = b.dataset.wtf; try { localStorage.setItem('wtf', WTF); } catch (e) {} view(VIEW, true); });
    MiniChart(sb, code, m, PLANS, WTF); posRefresh(); if (!fromNav) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#wvbar').classList.remove('hidden');
  }
  const step = d => { if (!ORDER.length) return; let k = ORDER.indexOf(VIEW); k = k < 0 ? 0 : (k + d + ORDER.length) % ORDER.length; view(ORDER[k], true); };
  document.addEventListener('keydown', e => { if (!VIEW || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return; if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } });
  setTimeout(() => { $('#wvprev').onclick = () => step(-1); $('#wvnext').onclick = () => step(1); $('#wvclose').onclick = () => { VIEW = null; $('#wview').classList.add('hidden'); $('#wvbar').classList.add('hidden'); posRefresh(); };
    $('#wvbp').onclick = () => step(-1); $('#wvbn').onclick = () => step(1); }, 0);

  // ================= 清單／卡片檢視（K 線檢視就是下面原本的 render）=================
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
  let MODE = 'list', LSORT = 'name', LDIR = 1, EDIT = false, CORD = []; // 自訂順序（存在這台裝置）
  // 讀目前這一組的設定（新的一組沒有設定時，沿用「自選股1」的檢視模式）
  function loadPrefs() { const g = k => LS.get(gk(k), null) ?? LS.get(k, null);
    MODE = (m => ['list', 'card', 'k'].includes(m) ? m : 'list')(g('wmode'));
    LSORT = (k => ['name', 'chg', 'str', 'st', 'bs'].includes(k) ? k : 'name')(LS.get(gk('wlsort'), 'name')); LDIR = LS.get(gk('wldir'), '1') === '-1' ? -1 : 1;
    CORD = (() => { try { const a = JSON.parse(LS.get(gk('wcustom'), '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } })();
    SORT = LS.get(gk('wsort'), 'add'); }
  loadPrefs();
  const REF = {}; // 代號 → { yh 昨高, yl 昨低, h20 前 20 日最高收盤, state 今天 K 棒狀態 }
  const SNAME = ['多頭強', '多頭整理', '空頭反彈', '空頭'], SCOL = ['#ef4444', '#22d3ee', '#e040fb', '#22c55e'];
  const dnorm = d => { d = String(d || ''); return /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : ''; };
  const inMkt = () => { const t = now(); return t.dow > 0 && t.dow < 6 && t.hm >= '08:59' && t.hm < '13:36'; };
  const chgOf = code => { const q = Q[code] || {}; return q.price && q.prev ? q.price / q.prev - 1 : NaN; };
  // 日線最後 22 根 → 昨天的高低、前 20 日最高收盤、最新的 K 棒狀態（盤後、假日也有；盤中另外由 /api/wlive 每秒更新）
  function refFromRows(code, J) { const R = J.rows || []; if (!R.length) return; const qd = dnorm((Q[code] || {}).date);
    const e = qd && R[R.length - 1].d >= qd ? R.length - 1 : R.length; // e：今天這根的位置（還沒有今天這根就是 R.length）
    const y = R[e - 1]; if (!y) return; let h20 = -Infinity, n = 0; for (let i = e - 1; i >= 0 && n < 20; i--, n++) h20 = Math.max(h20, R[i].c);
    const st = J.L && J.L.state ? J.L.state[R.length - 1] : null;
    REF[code] = { yh: y.h, yl: y.l, h20: n >= 20 ? h20 : null, ...(REF[code] || {}), ...(REF[code] && REF[code].state != null ? {} : { state: st }) }; }
  // 即時強弱：只描述今天的走勢，挑最明顯的一種（s＝排序用的強弱分數）
  function strength(code) { const q = Q[code] || {}, r = REF[code] || {}, p = q.price, pv = q.prev;
    if (!(p > 0) || !(pv > 0)) return { t: '—', k: 'sx', s: 0, tip: '還沒有今天的成交價' };
    const chg = p / pv - 1;
    if (q.limitUp && p >= q.limitUp - 1e-6) return { t: '漲停', k: 's3', s: 6, tip: '現價在漲停價' };
    if (q.limitDown && p <= q.limitDown + 1e-6) return { t: '跌停', k: 'w3', s: -6, tip: '現價在跌停價' };
    if (r.h20 && p > r.h20) return { t: '20日新高', k: 's2', s: 5, tip: '現價高過前 20 個交易日的最高收盤' };
    if (chg > 0.03) return { t: '漲逾3%', k: 's2', s: 4, tip: '漲幅超過 3%' };
    if (chg < -0.03) return { t: '跌逾3%', k: 'w2', s: -4, tip: '跌幅超過 3%' };
    if (r.yh && p > r.yh) return { t: '突破昨高', k: 's1', s: 3, tip: '現價高過昨天的最高價' };
    if (r.yl && p < r.yl) return { t: '跌破昨低', k: 'w1', s: -3, tip: '現價低於昨天的最低價' };
    if (Math.abs(chg) < 0.002) return { t: '平盤附近', k: 'sx', s: 0, tip: '和昨天收盤差不到 0.2%' };
    return chg > 0 ? { t: '站上昨收', k: 's0', s: 1, tip: '現價高於昨天收盤' } : { t: '跌破昨收', k: 'w0', s: -1, tip: '現價低於昨天收盤' }; }
  const stateOf = code => { const s = (REF[code] || {}).state; return s === 0 || s === 1 || s === 2 || s === 3 ? s : null; };

  // ---- 今天的買賣點標籤（規則和 K 線圖、雷達同一套；判斷寫在 watchbs.js，這裡只負責拿資料、畫出來）----
  //   「是不是買點」的狀態：loadStars 讀 /api/lines（盤中每 5 分鐘重讀目前這一組）；盤中即時判斷：每 3 秒用現價重算
  const BS = {}, BSAT = {}, LV = {}; // 代號 → WatchBS.prep 的結果、讀到的時間、wlive 今天這根 { d, state, g }
  const bsCtx = code => { const t = now(), q = Q[code] || {}, lv = LV[code] || {}, r = REF[code] || {}, today = lv.d === t.date;
    return { today: t.date, hm: t.hm, dow: t.dow, qDate: dnorm(q.date), price: q.price, st: today ? lv.state : undefined, h20: r.h20, f: today && lv.f > 0 ? lv.f : 1, mk: PLANS[0] && PLANS[0].mkt ? { ...PLANS[0].mkt, d: PLANS[0].d } : null }; };
  const bsOf = code => { try { return window.WatchBS ? WatchBS.tag(BS[code], bsCtx(code)) : null; } catch (e) { return null; } };
  const bsRank = code => { const x = bsOf(code); return x ? x.r : 9; };
  const BSK = { sellOpen: 'b1', sellClose: 'b1', buyOpen: 'b2', buyClose: 'b2', sellLive: 'b3', buyLive: 'b4', hold: 'b5' };
  const EXPL = new Set(); // 點開說明的代號
  const scHtml = code => window.BuyScore ? BuyScore.chip(code) : ''; // 套牢 幾 %、分數（每天收盤後算好；web/buyscore.js）
  const bsHtml = (code, x) => !x ? scHtml(code) : `<span class="bsp ${x.weak ? 'b5' : BSK[x.k]}">${esc(x.t)}</span>${x.sub ? `<span class="bss">${esc(x.sub)}</span>` : ''}${x.hi && window.HighBuy ? ' ' + HighBuy.chip(x.hi) : ''}<i class="bsi" title="說明">${EXPL.has(code) ? '▴' : 'ⓘ'}</i>`
    + (EXPL.has(code) ? `<span class="bsx">${esc(x.tip)}</span>` : '') + (scHtml(code) ? ' ' + scHtml(code) : '');
  function bsPaint(el, code) { if (!el) return; const x = bsOf(code), h = bsHtml(code, x); if (el._h !== h) { el._h = h; el.innerHTML = h; el.hidden = !h; if (x) el.title = x.tip; else el.removeAttribute('title'); } }
  function bsPaintK() { if (MODE !== 'k') return; document.querySelectorAll('.buyc [data-bs]').forEach(el => bsPaint(el, el.dataset.bs)); }
  function bsToggle(code) { if (EXPL.has(code)) EXPL.delete(code); else EXPL.add(code); document.querySelectorAll(`[data-bs="${CSS.escape(code)}"]`).forEach(el => bsPaint(el, code)); }
  // 盤中出現「新的」盤中買點／賣點（和上一次檢查比；同一檔同一種一天只提示一次）→ 頁面上方跳一行，點了在這頁開 K 線圖
  const BSPREV = {}; let ALERTS = [];
  const BSSEEN = (() => { try { const o = JSON.parse(sessionStorage.getItem('wbsseen') || '{}'); return new Set(o.d === now().date ? o.k : []); } catch (e) { return new Set(); } })();
  const seenSave = () => { try { sessionStorage.setItem('wbsseen', JSON.stringify({ d: now().date, k: [...BSSEEN] })); } catch (e) {} };
  function bsAlerts() { const t = now(); let ch = false;
    for (const w of W) { const c = w.code; if (!BS[c]) continue; const x = bsOf(c), k = x && x.live ? x.k : null; const had = c in BSPREV, prev = BSPREV[c]; BSPREV[c] = k;
      if (!k || prev === k) continue; const key = t.date + '|' + c + '|' + k; if (BSSEEN.has(key)) continue; BSSEEN.add(key); seenSave();
      if (!had) continue; // 第一次檢查（剛打開頁面、剛切組）只當基準，不提示
      ALERTS = [{ code: c, name: w.name || c, k }, ...ALERTS.filter(a => a.code !== c)].slice(0, 6); ch = true; }
    if (ch || (ALERTS.length && !inMkt())) paintAlerts(); }
  function paintAlerts() { const el = $('#wbsalert'); if (!el) return; if (!inMkt()) ALERTS = [];
    const A = ALERTS.filter(a => W.some(w => w.code === a.code)).slice(0, 4);
    if (!A.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    el.innerHTML = `<span class="wbsah">盤中：</span>${A.map(a => `<button type="button" class="wbsai ${a.k === 'buyLive' ? 'b4' : 'b3'}" data-bsa="${esc(a.code)}">${esc(a.name)} 出現${a.k === 'buyLive' ? '買點' : '賣點'}（看收盤）</button>`).join('')}<button type="button" class="wbsax" data-bsax aria-label="關閉提示" title="關閉">✕</button>`;
    el.classList.remove('hidden'); }

  // ---- 今天的小 K 棒（開高低收；一般看盤軟體的畫法：現價高於開盤紅 K、低於開盤綠 K、相等灰色十字。不用股脈狀態色，狀態看右下角標籤）----
  const kKey = code => { const q = Q[code] || {}; return [q.open, q.high, q.low, q.price, q.prev].join(); };
  function drawK(svg, code) { const q = Q[code] || {}; const w = svg.firstChild, b = svg.lastChild;
    const p = q.price, o = q.open || p, pv = q.prev || o; if (!(p > 0) || !(o > 0)) { w.setAttribute('visibility', 'hidden'); b.setAttribute('visibility', 'hidden'); return; }
    const h = Math.max(q.high || p, p, o), l = Math.min(q.low || p, p, o);
    const span = Math.max(pv * 0.035, h - pv, pv - l) * 1.05, Y = v => (15 - (v - pv) / span * 13).toFixed(1); // 中間＝昨收；至少畫出 ±3.5% 的範圍，漲跌大小看得出來
    const col = p > o ? '#ef4444' : p < o ? '#22c55e' : '#9ca3af'; const y1 = +Y(Math.max(o, p)), y2 = +Y(Math.min(o, p));
    w.setAttribute('visibility', 'visible'); b.setAttribute('visibility', 'visible'); w.setAttribute('y1', Y(h)); w.setAttribute('y2', Y(l)); w.setAttribute('stroke', col);
    b.setAttribute('y', y1); b.setAttribute('height', Math.max(1.2, y2 - y1).toFixed(1)); b.setAttribute('fill', col); }

  // ---- 今天的走勢小圖（1 分鐘線）：滑到才讀、存在記憶體，盤中每 5 分鐘重讀一次（中間每 3 秒把最新價接在線尾，線不會斷）；頁面在背景超過 1 分鐘、中間沒接到的，回來就重讀 ----
  const SP = {}; const VISIBLE = new Set(); let SPIO = null, spQ = [], spRun = 0; const SPN = 271; // 09:00～13:30 共 271 個分鐘點
  const mIdx = hm => { const m = (+hm.slice(0, 2) - 9) * 60 + +hm.slice(3, 5); return Number.isFinite(m) ? Math.max(0, Math.min(SPN - 1, m)) : -1; };
  const spGet = code => SP[code] || (SP[code] = { t: 0, ok: false, day: '', pts: new Array(SPN).fill(NaN), ver: 0 });
  const spNeed = code => { const s = SP[code]; if (!s || !s.t) return true; const age = Date.now() - s.t; return inMkt() ? age > 300e3 : (!s.ok && age > 60e3); };
  function sparkWant(code) { if (!spNeed(code) || spQ.includes(code) || (SP[code] && SP[code].busy)) return; spQ.push(code); sparkPump(); }
  function sparkPump() { while (spRun < 3 && spQ.length) { const code = spQ.shift(); const s = spGet(code); s.busy = true; spRun++;
    LinesAPI(sb, code, { tf: '1m', basic: 1, n: 300 }).then(J => { const day = dnorm((Q[code] || {}).date); const pts = new Array(SPN).fill(NaN); let last = -1;
      if (day) for (const r of J.rows || []) { const d = String(r.d); if (d.slice(0, 10) !== day) continue; const k = mIdx(d.slice(11, 16)); if (k < 0) continue; const v = r.rc ?? r.c; if (v > 0) { pts[k] = v; if (k > last) last = k; } }
      if (s.day === day) for (let k = last + 1; k < SPN; k++) if (Number.isFinite(s.pts[k])) pts[k] = s.pts[k]; // 保留這段時間每秒接上的最新價
      s.pts = pts; s.day = day; s.ok = true; }).catch(() => { s.ok = false; }).finally(() => { s.t = Date.now(); s.busy = false; s.ver++; spRun--; sparkPaint(code); sparkPump(); }); } }
  { let hid = 0; document.addEventListener('visibilitychange', () => { if (document.hidden) hid = Date.now(); else { if (hid && Date.now() - hid > 60e3) { for (const s of Object.values(SP)) s.t = Math.min(s.t, 1); sparkSweep(); } hid = 0; } }); }
  function sparkSweep() { if (MODE === 'k' || document.hidden || !inMkt()) return; for (const c of VISIBLE) sparkWant(c); }
  // 每秒更新：把最新價放到現在這一分鐘的位置（有變才動）
  function sparkTail(code) { const q = Q[code] || {}; const day = dnorm(q.date); if (!(q.price > 0) || !day || !q.time || !inMkt()) return false; const k = mIdx(String(q.time)); if (k < 0) return false;
    const s = spGet(code); if (s.day !== day) { if (s.day) s.pts.fill(NaN); s.day = day; } if (s.pts[k] === q.price) return false; s.pts[k] = q.price; s.ver++; return true; }
  function drawSpark(svg, code) { const s = SP[code], q = Q[code] || {}, pv = q.prev; const base = svg.firstChild, line = svg.lastChild; let lo = Infinity, hi = -Infinity, d = '', n = 0, lastV = NaN;
    if (s) for (let k = 0; k < SPN; k++) { const v = s.pts[k]; if (v > 0) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    if (pv > 0) { lo = Math.min(lo, pv); hi = Math.max(hi, pv); } if (!(hi > 0)) { base.setAttribute('y1', 16); base.setAttribute('y2', 16); line.setAttribute('d', ''); return; }
    if (hi - lo < hi * 0.004) { const m = (hi + lo) / 2; lo = m - hi * 0.002; hi = m + hi * 0.002; } const Y = v => (29 - (v - lo) / (hi - lo) * 26).toFixed(1);
    if (s) for (let k = 0; k < SPN; k++) { const v = s.pts[k]; if (!(v > 0)) continue; d += (n++ ? 'L' : 'M') + (k / (SPN - 1) * 100).toFixed(1) + ' ' + Y(v); lastV = v; }
    if (n === 1) d += 'h0.8'; // 只有一個點也看得到
    const by = pv > 0 ? Y(pv) : 16; base.setAttribute('y1', by); base.setAttribute('y2', by); line.setAttribute('d', d);
    line.setAttribute('stroke', !(pv > 0) || !n ? '#94a3b8' : lastV > pv ? '#ef4444' : lastV < pv ? '#22c55e' : '#94a3b8'); }
  function sparkPaint(code) { if (MODE === 'k') return; const row = $('#ll').querySelector(`.lrow[data-code="${CSS.escape(code)}"]`); if (!row) return; const s = SP[code]; row._sv = (s ? s.ver : 0) + '|' + (Q[code] || {}).prev; drawSpark(row._e.spark, code); }

  // ---- 畫面 ----
  const customPos = () => { const m = new Map(); CORD.forEach((c, i) => { if (!m.has(c)) m.set(c, i); }); return code => m.has(code) ? m.get(code) : 1e6; };
  function sortedList() { const pos = customPos(); const items = W.map((w, i) => ({ w, i, chg: chgOf(w.code), str: strength(w.code), st: stateOf(w.code), bs: LSORT === 'bs' ? bsRank(w.code) : 9 }));
    const nz = (v, d) => Number.isFinite(v) ? v : d, byOrd = (a, b) => pos(a.w.code) - pos(b.w.code) || a.i - b.i;
    if (LSORT === 'chg') items.sort((a, b) => (nz(a.chg, -9) === -9) - (nz(b.chg, -9) === -9) || LDIR * (nz(b.chg, -9) - nz(a.chg, -9)) || byOrd(a, b)); // 沒有報價的永遠排最後
    else if (LSORT === 'str') items.sort((a, b) => (a.str.t === '—') - (b.str.t === '—') || LDIR * (b.str.s - a.str.s || nz(b.chg, 0) - nz(a.chg, 0)) || byOrd(a, b));
    else if (LSORT === 'bs') items.sort((a, b) => (a.bs === 9) - (b.bs === 9) || LDIR * (a.bs - b.bs) || byOrd(a, b)); // 沒有標籤的永遠排最後
    else if (LSORT === 'st') items.sort((a, b) => (a.st == null) - (b.st == null) || LDIR * ((a.st ?? 9) - (b.st ?? 9) || nUp(b.w.code) - nUp(a.w.code) || wUp(b.w.code) - wUp(a.w.code)) || byOrd(a, b));
    else { items.sort(byOrd); if (LDIR < 0) items.reverse(); }
    return items; }
  function modeUI() { $('#app').dataset.mode = MODE; $('#app').dataset.edit = EDIT && MODE !== 'k' ? '1' : '0'; document.querySelectorAll('[data-mode-btn]').forEach(b => { const on = b.dataset.modeBtn === MODE; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const eb = $('#ledit'); eb.textContent = EDIT ? '完成' : '編輯'; eb.classList.toggle('on', EDIT);
    document.querySelectorAll('[data-lsort]').forEach(b => { const on = b.dataset.lsort === LSORT; b.classList.toggle('on', on); b.querySelector('i').textContent = on ? (LDIR > 0 ? '▼' : '▲') : ''; }); }
  function renderList() { const box = $('#ll'); box.className = 'll lonly wv-' + MODE + (EDIT ? ' edit' : ''); const items = sortedList(); ORDER = items.map(x => x.w.code);
    if (SPIO) SPIO.disconnect(); VISIBLE.clear();
    if (!items.length) { box.innerHTML = emptyMsg(); return; }
    box.innerHTML = items.map(({ w }) => { const q = Q[w.code] || {}, sig = sigOf(w.code); const sw = sig.some(s => s.kind === 'swing');
      const mark = sig.length ? `<i class="lsig ${sw ? 'sw' : 'sh'}" title="${sw ? '最近出現過波段買點' : '最近出現過短線買點'}（${esc(sig[0].d.slice(5).replace('-', '/'))}）">${sw ? '▲' : '△'}</i>` : '';
      return `<div class="lrow" data-code="${esc(w.code)}" role="button" tabindex="0">
        <div class="lc1"><svg class="mk" viewBox="0 0 9 30" aria-hidden="true"><line x1="4.5" x2="4.5" y1="15" y2="15" stroke-width="1.2"/><rect x="1.2" width="6.6" y="15" height="1.2"/></svg><div class="lnm"><b>${esc(w.name || q.name || w.code)}</b><span class="cd">${esc(w.code)}${mark}</span></div></div>
        <div class="lc2"><b data-px>—</b><span data-chg>—</span></div>
        <div class="lc3"><svg class="spk" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><line class="spb" x1="0" x2="100" y1="16" y2="16"/><path class="spl" d=""/></svg></div>
        <div class="lc4"><span class="stg sx" data-tag>—</span></div>
        <div class="lc5"><span class="lst"><i class="sdot"></i><span data-stn>—</span></span><span data-ls></span></div>
        <div class="lbs" data-bs="${esc(w.code)}" hidden></div>
        <div class="lact"><button class="ghost" data-mv="-1" title="往前移" aria-label="往前移">▲</button><button class="ghost" data-mv="1" title="往後移" aria-label="往後移">▼</button><button class="ghost lrm" data-rm="${w.id}">移除</button></div>
        <button type="button" class="lmore" data-more aria-label="${esc(w.name || w.code)}：移除、移到其他組、調整順序" title="移除、移到其他組、上移／下移（也可以長按或按右鍵）">⋯</button>
      </div>`; }).join('');
    if (!SPIO && 'IntersectionObserver' in window) SPIO = new IntersectionObserver(es => { for (const e of es) { const c = e.target.dataset.code; if (e.isIntersecting) { VISIBLE.add(c); sparkWant(c); } else VISIBLE.delete(c); } }, { rootMargin: '150px 0px' });
    for (const row of box.children) { row._e = { px: row.querySelector('[data-px]'), chg: row.querySelector('[data-chg]'), tag: row.querySelector('[data-tag]'), stn: row.querySelector('[data-stn]'), dot: row.querySelector('.sdot'), stars: row.querySelector('[data-ls]'), k: row.querySelector('.mk'), spark: row.querySelector('.spk'), bs: row.querySelector('[data-bs]') };
      patchRow(row); if (SPIO) SPIO.observe(row); else { VISIBLE.add(row.dataset.code); sparkWant(row.dataset.code); } } }
  // 只改有變的地方（每秒呼叫）
  const setT = (el, t, k) => { if (el._t !== t) { el._t = t; el.textContent = t; } if (k !== undefined && el._k !== k) { el._k = k; el.className = k; } };
  function patchRow(row) { const code = row.dataset.code, E = row._e, q = Q[code] || {}, chg = chgOf(code);
    if (!(q.price > 0) && q.prev > 0) { setT(E.px, fmt(q.prev), 'px muted'); setT(E.chg, '昨收', 'muted'); } // 還沒有今天的成交價：先顯示昨收
    else { setT(E.px, fmt(q.price), 'px ' + cls(chg)); setT(E.chg, pct(chg, 2), cls(chg)); }
    const s = strength(code); setT(E.tag, s.t, 'stg ' + s.k); if (E.tag._tip !== s.tip) { E.tag._tip = s.tip; E.tag.title = s.tip; }
    const st = stateOf(code); setT(E.stn, st == null ? '—' : SNAME[st]); if (E.dot._c !== st) { E.dot._c = st; E.dot.style.background = st == null ? '#475569' : SCOL[st]; }
    const sh = starHtml(code); if (E.stars._h !== sh) { E.stars._h = sh; E.stars.innerHTML = sh; }
    bsPaint(E.bs, code);
    const kk = kKey(code); if (row._kk !== kk) { row._kk = kk; drawK(E.k, code); }
    sparkTail(code); const sv = (SP[code] ? SP[code].ver : 0) + '|' + q.prev; if (row._sv !== sv) { row._sv = sv; drawSpark(E.spark, code); } }
  let reT = 0;
  function patchList() { if (MODE === 'k') return;
    if (LSORT === 'bs' && !EDIT && Date.now() - reT > 3000 && sortedList().map(x => x.w.code).join() !== ORDER.join()) { reT = Date.now(); renderList(); return; } // 標籤變了、順序跟著變（最多 3 秒重排一次）
    for (const row of $('#ll').children) if (row._e) patchRow(row); }
  let patchT = 0; function patchSoon() { if (patchT || MODE === 'k') return; patchT = setTimeout(() => { patchT = 0; patchList(); }, 250); }
  const viewerList = () => ORDER.map(c => ({ code: c, name: (W.find(w => w.code === c) || {}).name || '' }));
  setTimeout(() => {
    document.querySelectorAll('[data-mode-btn]').forEach(b => b.onclick = () => { if (MODE === b.dataset.modeBtn) return; MODE = b.dataset.modeBtn; LS.set(gk('wmode'), MODE); EDIT = false; render(); });
    document.querySelectorAll('[data-lsort]').forEach(b => b.onclick = () => { const k = b.dataset.lsort; if (LSORT === k) LDIR = -LDIR; else { LSORT = k; LDIR = 1; } LS.set(gk('wlsort'), LSORT); LS.set(gk('wldir'), String(LDIR)); modeUI(); renderList(); });
    $('#ledit').onclick = () => { EDIT = !EDIT; if (EDIT && (LSORT !== 'name' || LDIR !== 1)) { LSORT = 'name'; LDIR = 1; LS.set(gk('wlsort'), LSORT); LS.set(gk('wldir'), '1'); } modeUI(); renderList(); }; // 編輯時回到自訂順序，才能上下移動
    $('#wl').addEventListener('click', e => { const b = e.target.closest('.wbs'); if (b) bsToggle(b.dataset.bs); });
    const al = $('#wbsalert'); if (al) al.addEventListener('click', e => { if (e.target.closest('[data-bsax]')) { ALERTS = []; paintAlerts(); return; }
      const a = e.target.closest('[data-bsa]'); if (!a) return; const c = a.dataset.bsa; ALERTS = ALERTS.filter(x => x.code !== c); paintAlerts(); if (window.StockViewer) StockViewer.open(c, viewerList()); });
    const box = $('#ll');
    box.addEventListener('click', async e => { const row = e.target.closest('.lrow'); if (!row) return; const code = row.dataset.code;
      if (LP.fired && Date.now() - LP.fired < 1500) { LP.fired = 0; return; } LP.fired = 0; // 剛剛長按打開了選單：這一下放開不算點擊
      if (e.target.closest('[data-more]')) { rowMenu(code, e.target.closest('[data-more]')); return; }
      if (!EDIT) { if (e.target.closest('.lbs')) { bsToggle(code); return; } if (window.StockViewer) StockViewer.open(code, viewerList()); return; }
      const mv = e.target.closest('[data-mv]'), rm = e.target.closest('[data-rm]');
      if (mv) { const k = ORDER.indexOf(code), j = k + +mv.dataset.mv; if (k < 0 || j < 0 || j >= ORDER.length) return; const a = ORDER.slice(); a.splice(k, 1); a.splice(j, 0, code); CORD = a; LS.set(gk('wcustom'), JSON.stringify(CORD)); renderList();
        const again = box.querySelector(`.lrow[data-code="${CSS.escape(code)}"] [data-mv="${mv.dataset.mv}"]`); if (again) again.focus({ preventScroll: true }); return; }
      if (rm) { if (rm.dataset.confirm !== '1') { rm.dataset.confirm = '1'; rm.textContent = '確定移除？'; rm.classList.add('warnbtn'); setTimeout(() => { if (rm.isConnected) { rm.dataset.confirm = ''; rm.textContent = '移除'; rm.classList.remove('warnbtn'); } }, 4000); return; }
        const w = W.find(x => x.id === +rm.dataset.rm); if (w) await removeRow(w); } });
    // 長按（手機）／右鍵（電腦）也能打開同一個選單
    const LP = { t: 0, x: 0, y: 0, fired: 0 }; const lpOff = () => { clearTimeout(LP.t); LP.t = 0; };
    // 長按放開後瀏覽器可能再送一個 click：吃掉這一下，不然剛打開的選單會被當成「點外面」關掉
    const swallow = () => { const f = ev => { off(); ev.stopImmediatePropagation(); ev.preventDefault(); }, off = () => { document.removeEventListener('click', f, true); document.removeEventListener('pointerup', later, true); }, later = () => setTimeout(off, 400);
      document.addEventListener('click', f, true); document.addEventListener('pointerup', later, true); };
    box.addEventListener('pointerdown', e => { if (EDIT || e.pointerType === 'mouse' || e.target.closest('[data-more]')) return; const row = e.target.closest('.lrow'); if (!row) return; lpOff(); LP.fired = 0; LP.x = e.clientX; LP.y = e.clientY;
      LP.t = setTimeout(() => { LP.t = 0; LP.fired = Date.now(); swallow(); if (navigator.vibrate) try { navigator.vibrate(10); } catch (e2) {} rowMenu(row.dataset.code, row.querySelector('[data-more]') || row); }, 550); });
    box.addEventListener('pointermove', e => { if (LP.t && Math.hypot(e.clientX - LP.x, e.clientY - LP.y) > 10) lpOff(); });
    ['pointerup', 'pointercancel', 'scroll'].forEach(k => box.addEventListener(k, lpOff, { passive: true }));
    box.addEventListener('contextmenu', e => { const row = e.target.closest('.lrow'); if (!row || EDIT) return; e.preventDefault(); if (LP.fired && Date.now() - LP.fired < 1500) return; rowMenu(row.dataset.code, row.querySelector('[data-more]') || row); });
    box.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('lrow') && !EDIT) { e.preventDefault(); if (window.StockViewer) StockViewer.open(e.target.dataset.code, viewerList()); } });
  }, 0);

  // K 線檢視的排序（render 和「買賣點變了要不要重排」共用）
  function kItems() { const items = W.map(w => { const q = Q[w.code] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN; return { w, q, chg, sig: sigOf(w.code), bs: SORT === 'bs' ? bsRank(w.code) : 9 }; });
    if (SORT === 'chg') items.sort((a, b) => (Number.isFinite(b.chg) ? b.chg : -9) - (Number.isFinite(a.chg) ? a.chg : -9));
    else if (SORT === 'sig') items.sort((a, b) => b.sig.length - a.sig.length);
    else if (SORT === 'stars') items.sort((a, b) => nUp(b.w.code) - nUp(a.w.code) || wUp(b.w.code) - wUp(a.w.code) || (Number.isFinite(b.chg) ? b.chg : -9) - (Number.isFinite(a.chg) ? a.chg : -9));
    else if (SORT === 'bs') items.sort((a, b) => a.bs - b.bs); // 穩定排序：同一級照加入順序
    return items; }
  // K 線檢視：只在「讀到新的買賣點狀態」時檢查順序（K 線圖整頁重畫比較重，不每秒重排）
  const bsOrderChanged = () => kItems().map(x => x.w.code).join() !== ORDER.join();
  function render() {
    const t = now();
    $('#status').innerHTML = `<span><b>${t.date.slice(5).replace('-', '/')} ${t.hm}</b></span><span class="muted small">行情 ${QAT || '—'}</span><button id="rf" class="ghost small">更新</button>`; $('#rf').onclick = async () => { await quotes(); render(); };
    document.querySelectorAll('[data-sort]').forEach(b => { b.classList.toggle('on', b.dataset.sort === SORT); b.onclick = () => { SORT = b.dataset.sort; LS.set(gk('wsort'), SORT); render(); }; });
    $('#wCount').textContent = W.length ? `${W.length} 檔` : ''; renderTabs();
    modeUI(); if (MODE !== 'k') { $('#wl').innerHTML = ''; renderList(); return; } $('#ll').innerHTML = ''; if (SPIO) SPIO.disconnect(); VISIBLE.clear();
    const items = kItems();
    $('#wl').innerHTML = items.length ? items.map(({ w, q, chg, sig }) => {
      const badges = sig.slice(0, 3).map(s => `<span class="tag" style="background:${s.kind === 'swing' ? '#ff1f1f' : '#fb923c'};color:#fff">${s.kind === 'swing' ? '波段' : '短線'} ${esc(s.d.slice(5).replace('-', '/'))}</span>`).join('');
      return `<article class="buyc ${sig.some(s => s.kind === 'swing') ? 'swing' : 'plain'} ${OPEN.has(w.code) ? 'open' : ''}" data-code="${esc(w.code)}">
        <div class="row1 tap"><span class="nm">${esc(w.name || q.name || '')} <span class="cd">${esc(w.code)}</span></span><span data-stars="${esc(w.code)}">${starHtml(w.code)}</span>${badges}
          <span class="px ${cls(chg)}" data-px>${fmt(q.price)}</span><span class="${cls(chg)}" data-chg>${pct(chg, 2)}</span><button class="ghost small wdel" data-del="${w.id}" title="從自選股移除">✕</button><span class="chev">▾</span></div>
        ${(x => `<div class="wbs" data-bs="${esc(w.code)}" ${x ? `title="${esc(x.tip)}"` : scHtml(w.code) ? '' : 'hidden'}>${bsHtml(w.code, x)}</div>`)(bsOf(w.code))}
        <div class="wnote"><input data-note="${w.id}" value="${esc(w.note || '')}" placeholder="備註（例如：等回到 20 日線再看）" maxlength="200"></div>
        <div class="mini ${OPEN.has(w.code) ? '' : 'hidden'}"><div class="mtitle muted small">讀取中…</div><canvas></canvas>
          <div class="btns"><a class="btnlink" href="chart.html#${esc(w.code)}">放大看完整走勢</a><a class="btnlink ghostlink" href="pulse.html#${esc(w.code)}">把脈</a><a class="btnlink vtlink" href="paper.html?buy=${esc(w.code)}">模擬買進</a><button class="ghost small" data-del="${w.id}">移除</button></div></div>
      </article>`;
    }).join('') : emptyMsg();
    ORDER = items.map(x => x.w.code);
    document.querySelectorAll('.buyc .tap').forEach(row => row.onclick = e => { if (e.target.closest('[data-del]')) return; const c = row.closest('.buyc'), code = c.dataset.code, m = c.querySelector('.mini');
      if (OPEN.has(code)) { OPEN.delete(code); m.classList.add('hidden'); c.classList.remove('open'); } else { OPEN.add(code); m.classList.remove('hidden'); c.classList.add('open'); MiniChart(sb, code, m, PLANS, WTF); } saveOpen(); });
    document.querySelectorAll('.buyc.open').forEach(c => MiniChart(sb, c.dataset.code, c.querySelector('.mini'), PLANS, WTF));
    $('#wopenall').onclick = () => { OPEN = new Set(W.map(w => w.code)); saveOpen(); render(); };
    $('#wcloseall').onclick = () => { OPEN.clear(); saveOpen(); render(); };
    $('#wtfall').innerHTML = '<span class="muted small">K 線：</span>' + [['d', '日'], ['w', '週'], ['60m', '60分'], ['30m', '30分'], ['15m', '15分'], ['5m', '5分'], ['1m', '1分']].map(([k, t]) => `<button class="ghost small ${WTF === k ? 'on' : ''}" data-wtf="${k}">${t}</button>`).join('');
    $('#wtfall').querySelectorAll('[data-wtf]').forEach(b => b.onclick = () => { WTF = b.dataset.wtf; try { localStorage.setItem('wtf', WTF); } catch (e) {} render(); });
    if (VIEW && ORDER.includes(VIEW)) posRefresh();
    if (0) document.querySelectorAll('.buyc .tap').forEach(row => row.onclick = () => { const c = row.closest('.buyc'); const m = c.querySelector('.mini'); const opening = m.classList.contains('hidden'); m.classList.toggle('hidden'); c.classList.toggle('open', opening); if (opening && !m.dataset.done) { m.dataset.done = '1'; MiniChart(sb, c.dataset.code, m, PLANS); } });
    document.querySelectorAll('[data-note]').forEach(inp => inp.onchange = async () => { const { error } = await sb.from('watchlist').update({ note: inp.value.trim() || null }).eq('id', +inp.dataset.note); $('#wmsg').textContent = error ? '備註儲存失敗：' + error.message : '備註已儲存'; const w = W.find(x => x.id === +inp.dataset.note); if (w && !error) w.note = inp.value.trim(); });
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = async e => { e.stopPropagation(); if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = '確定移除？'; b.classList.add('warnbtn'); setTimeout(() => { if (b.isConnected) { b.dataset.confirm = ''; b.textContent = b.classList.contains('wdel') ? '✕' : '移除'; b.classList.remove('warnbtn'); } }, 4000); return; } const w = W.find(x => x.id === +b.dataset.del); if (w) await removeRow(w); });
  }

  // ---- 每一檔的選單（清單、卡片的「⋯」、長按、右鍵）：看 K 線、上移／下移、移到其他組、移除 ----
  //   只動目前這一組（watchlist 的一列就是「某一組裡的一檔」）；移除要再確認一次，之後 5 秒內可以「復原」
  let UNDO = null;
  function toast(msg, undo) { let el = $('#wundo'); if (!el) { el = document.createElement('div'); el.id = 'wundo'; el.className = 'wundo'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    clearTimeout(toast.t); UNDO = undo || null; el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" data-undo>復原</button>' : ''}<button type="button" class="wux" data-ux aria-label="關閉">✕</button>`; el.classList.add('on');
    el.onclick = async e => { if (e.target.closest('[data-ux]')) { el.classList.remove('on'); UNDO = null; return; } if (!e.target.closest('[data-undo]')) return; const f = UNDO; UNDO = null; el.classList.remove('on'); clearTimeout(toast.t); if (f) await f(); };
    toast.t = setTimeout(() => { el.classList.remove('on'); UNDO = null; }, 5000); }
  const rowOf = (w, g) => MULTI ? { code: w.code, name: w.name || '', grp: g, note: w.note || null } : { code: w.code, name: w.name || '', note: w.note || null };
  async function putBack(row, created) { // 復原：放回原本那一組（保留備註；能的話保留原本的加入時間，「加入順序」不會變）
    let { error } = await sb.from('watchlist').insert(created ? { ...row, created_at: created } : row);
    if (error && created && !/duplicate/i.test(error.message || '')) ({ error } = await sb.from('watchlist').insert(row));
    return error && !/duplicate/i.test(error.message || '') ? error : null; }
  const where1 = () => MULTI && GROUPS.length > 1 ? `「${CUR}」` : '自選股';
  async function removeRow(w) {
    const { error } = await sb.from('watchlist').delete().eq('id', w.id); if (error) { $('#wmsg').textContent = '移除失敗：' + error.message; return; }
    const g = CUR, from = where1(), cord = CORD.length ? CORD.slice() : W.map(x => x.code); CORD = CORD.filter(c => c !== w.code); // 復原時照原本的順序放回去 LS.set(gk('wcustom'), JSON.stringify(CORD)); OPEN.delete(w.code); saveOpen();
    await reload(); render(); $('#wmsg').textContent = '';
    toast(`已移除 ${w.name || w.code}${from === '自選股' ? '' : `（${from}）`}`, async () => { const e2 = await putBack(rowOf(w, g), w.created_at); if (e2) { $('#wmsg').textContent = '復原失敗：' + e2.message; return; }
      LS.set(gk('wcustom', g), JSON.stringify(cord)); if (g === CUR) CORD = cord; await reload(); render(); loadStars([w.code]); toast(`已復原 ${w.name || w.code}`); }); }
  async function moveRow(w, g2) { const g = CUR, had = ALL.some(r => r.code === w.code && r.grp === g2);
    if (!had) { const e1 = await putBack(rowOf(w, g2)); if (e1) { $('#wmsg').textContent = '移動失敗：' + e1.message; return; } }
    const { error } = await sb.from('watchlist').delete().eq('id', w.id); if (error) { $('#wmsg').textContent = '移動失敗：' + error.message; await reload(); render(); return; }
    const cord = CORD.length ? CORD.slice() : W.map(x => x.code); CORD = CORD.filter(c => c !== w.code); LS.set(gk('wcustom'), JSON.stringify(CORD)); await reload(); render(); $('#wmsg').textContent = '';
    toast(`已把 ${w.name || w.code} 移到「${g2}」${had ? '（那組本來就有）' : ''}`, async () => { const e2 = await putBack(rowOf(w, g), w.created_at); if (e2) { $('#wmsg').textContent = '復原失敗：' + e2.message; return; }
      if (!had) await sb.from('watchlist').delete().eq('code', w.code).eq('grp', g2);
      LS.set(gk('wcustom', g), JSON.stringify(cord)); if (g === CUR) CORD = cord; await reload(); render(); loadStars([w.code]); toast(`已復原 ${w.name || w.code}`); }); }
  // 上移／下移：照畫面上看到的順序移一格，之後改用「自訂順序」排（和「編輯」裡的 ▲▼ 同一份順序）
  function moveOrder(code, d) { const a = ORDER.slice(), k = a.indexOf(code), j = k + d; if (k < 0 || j < 0 || j >= a.length) return;
    a.splice(k, 1); a.splice(j, 0, code); CORD = a; LS.set(gk('wcustom'), JSON.stringify(CORD)); LSORT = 'name'; LDIR = 1; LS.set(gk('wlsort'), LSORT); LS.set(gk('wldir'), '1'); modeUI(); renderList();
    const r = $('#ll').querySelector(`.lrow[data-code="${CSS.escape(code)}"]`); if (r) { r.classList.add('lflash'); setTimeout(() => r.classList.remove('lflash'), 700); if (r.scrollIntoView) r.scrollIntoView({ block: 'nearest' }); } }
  async function rowMenu(code, anchor) { const w = W.find(x => x.code === code); if (!w) return; const nm = w.name || code, k = ORDER.indexOf(code), others = MULTI ? GROUPS.filter(g => g !== CUR) : [];
    const acts = [['open', { t: '看 K 線' }], ['up', { t: '上移', disabled: k <= 0 }], ['dn', { t: '下移', disabled: k < 0 || k >= ORDER.length - 1 }],
      ...(others.length ? [['mv', { t: '移到其他組…' }]] : []), ['rm', { t: '移除', sub: MULTI && GROUPS.length > 1 ? `只從「${CUR}」` : '', cls: 'danger' }]];
    const i = await WG.menu(anchor, `${nm} ${code}`, acts.map(x => x[1])); if (i == null) return; const act = acts[i][0];
    if (act === 'open') { if (window.StockViewer) StockViewer.open(code, viewerList()); return; }
    if (act === 'up' || act === 'dn') return moveOrder(code, act === 'up' ? -1 : 1);
    if (act === 'mv') { const j = await WG.menu(anchor, `把 ${nm} 移到哪一組？`, others.map(g => ({ t: g, sub: ALL.some(r => r.code === code && r.grp === g) ? '那組已經有' : '' }))); if (j == null) return; return moveRow(w, others[j]); }
    if (act === 'rm') { const ok = await WG.menu(anchor, `確定從${where1()}移除 ${nm}？`, [{ t: '確定移除', cls: 'danger' }, { t: '取消' }]); if (ok === 0) await removeRow(w); } }

  const emptyMsg = () => `<p class="muted">${MULTI && GROUPS.length > 1 ? `「${esc(CUR)}」還沒有股票` : '還沒有自選股'}。在上面輸入代號或名稱加入，例如 2330。</p>`;
  async function reload() {
    const [mu, { data, error }, sv] = await Promise.all([WG.detect(sb), sb.from('watchlist').select('*').order('created_at'), SAVED === undefined ? WG.loadSaved(sb) : null]); // 三個互不相干，一起讀
    MULTI = mu; if (error) throw error; ALL = data || [];
    if (MULTI) { if (SAVED === undefined) { SAVED = sv; GROUPS = SAVED || []; } GROUPS = WG.groupsFrom(ALL, GROUPS); } // 第一次用存起來的順序，之後用畫面上的（新增、改名、刪除都會先改 GROUPS）
    else { ALL.forEach(r => { r.grp = DEF; }); GROUPS = [DEF]; }
    if (!GROUPS.includes(CUR)) { CUR = GROUPS[0]; loadPrefs(); }
    W = ALL.filter(r => r.grp === CUR);
    if (!WAIN && window.WatchAdd) WatchAdd.feed({ multi: MULTI, groups: GROUPS.slice(), rows: ALL.map(r => ({ code: r.code, grp: r.grp })) }); } // 讓 K 線圖彈窗裡的 ☆ 跟著這頁的改動
  // K 線圖彈窗（或別的分頁）用 ☆ 加入／移除自選股：只重讀清單、重畫分頁和這一組（不整頁重載）；新加入的股票補讀報價和三條線
  let WAIN = false, WAT = null;
  window.addEventListener('watchadd:change', e => { clearTimeout(WAT); WAT = setTimeout(async () => { WAIN = true;
    try { if (MULTI) { const sv = await WG.loadSaved(sb); if (Array.isArray(sv)) { SAVED = sv; GROUPS = WG.groupsFrom([], sv); } } // 彈窗裡可能新增了分頁
      await reload(); render(); const miss = W.map(w => w.code).filter(c => !Q[c]); if (miss.length) { await quotes(miss); render(); }
      const ns = W.map(w => w.code).filter(c => !STARS[c]); if (ns.length) loadStars(ns); } catch (er) {} finally { WAIN = false; } }, 150); });
  // ---- 分頁列：點別的組切換；點目前這組（⋯）可以改名、刪除；最後的「＋」新增一組 ----
  let GEDIT = false, GDEL = 0;
  function renderTabs() { WG.style(); const box = $('#wgroups'); if (!box) return;
    if (!MULTI) { box.innerHTML = '<p class="muted small wgnote">多組自選股需要先完成資料庫升級</p>'; return; }
    const n = g => ALL.filter(r => r.grp === g).length;
    box.innerHTML = `<div class="wgtabs" role="tablist">${GROUPS.map((g, i) => `<button type="button" role="tab" data-gi="${i}" class="${g === CUR ? 'on' : ''}" aria-selected="${g === CUR}" title="${g === CUR ? '再點一次可以改名、刪除' : '切換到這一組'}">${esc(g)} <small class="muted">${n(g)}</small>${g === CUR ? '<i>⋯</i>' : ''}</button>`).join('')}<button type="button" class="wgadd" data-gadd title="新增一組自選股">＋</button></div>`
      + (GEDIT ? `<div class="wgedit"><input id="wgname" value="${esc(CUR)}" maxlength="${WG.MAXLEN}" aria-label="這一組的名稱" placeholder="例如：AI 概念"><button type="button" id="wgsave" class="small">改名</button>${GROUPS.length > 1 ? `<button type="button" id="wgdel" class="ghost small ${GDEL ? 'warnbtn' : ''}">${GDEL ? `確定刪除「${esc(CUR)}」（${n(CUR)} 檔）？` : '刪除這組'}</button>` : ''}<button type="button" id="wgx" class="ghost small">取消</button><p class="wgerr" id="wgerr">${GROUPS.length > 1 ? '' : '<span class="muted">最後一組不能刪除</span>'}</p></div>` : '');
    const on = box.querySelector('.wgtabs .on'); if (on && on.scrollIntoView && !GEDIT) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    box.querySelectorAll('[data-gi]').forEach(b => b.onclick = () => { const g = GROUPS[+b.dataset.gi]; if (g === CUR) { GEDIT = !GEDIT; GDEL = 0; renderTabs(); if (GEDIT) $('#wgname').focus(); return; } GEDIT = false; switchGroup(g); });
    box.querySelector('[data-gadd]').onclick = addGroup;
    if (!GEDIT) return;
    const err = t => { $('#wgerr').textContent = t; };
    $('#wgx').onclick = () => { GEDIT = false; GDEL = 0; renderTabs(); };
    $('#wgname').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#wgsave').click(); } if (e.key === 'Escape') $('#wgx').click(); };
    $('#wgsave').onclick = async () => { const c = WG.checkName($('#wgname').value, GROUPS, CUR); if (c.err) return err(c.err); if (c.name === CUR) { GEDIT = false; renderTabs(); return; }
      const old = CUR; if (ALL.some(r => r.grp === old)) { const { error } = await sb.from('watchlist').update({ grp: c.name }).eq('grp', old); if (error) return err('改名失敗：' + error.message); }
      GROUPS = GROUPS.map(g => g === old ? c.name : g); const e2 = await WG.saveGroups(sb, GROUPS);
      for (const k of GKEYS) { const v = LS.get(gk(k, old), null); if (v != null) { LS.set(gk(k, c.name), v); if (old !== DEF) try { localStorage.removeItem(gk(k, old)); } catch (e) {} } }
      CUR = c.name; LS.set('wgrp', CUR); GEDIT = false; await reload(); render(); $('#wmsg').textContent = e2 ? '組名已改，但組別順序沒存成功：' + (e2.message || e2) : `已改名為「${CUR}」。`; };
    const del = $('#wgdel'); if (del) del.onclick = async () => { if (!GDEL) { GDEL = 1; renderTabs(); setTimeout(() => { if (GDEL && GEDIT) { GDEL = 0; renderTabs(); } }, 4000); return; }
      const g = CUR, i = GROUPS.indexOf(g); const { error } = await sb.from('watchlist').delete().eq('grp', g); if (error) return err('刪除失敗：' + error.message);
      GROUPS = GROUPS.filter(x => x !== g); const e2 = await WG.saveGroups(sb, GROUPS); if (g !== DEF) for (const k of GKEYS) try { localStorage.removeItem(gk(k, g)); } catch (e) {}
      GEDIT = false; GDEL = 0; $('#wmsg').textContent = e2 ? '已刪除，但組別順序沒存成功：' + (e2.message || e2) : `已刪除「${g}」。`; await switchGroup(GROUPS[Math.max(0, i - 1)], true); }; }
  async function addGroup() { const g = WG.nextName(GROUPS); GROUPS = [...GROUPS, g]; const e = await WG.saveGroups(sb, GROUPS);
    if (e) { GROUPS = GROUPS.filter(x => x !== g); $('#wmsg').textContent = '新增失敗：' + (e.message || e); return; }
    GEDIT = true; GDEL = 0; await switchGroup(g); const inp = $('#wgname'); if (inp) { inp.focus(); inp.select(); } }
  async function switchGroup(g, keepMsg) { CUR = g; LS.set('wgrp', CUR); loadPrefs(); if (!keepMsg) $('#wmsg').textContent = ''; EDIT = false; if (GROUPS.indexOf(g) < 0) GROUPS.push(g);
    if (VIEW) { VIEW = null; $('#wview').classList.add('hidden'); $('#wvbar').classList.add('hidden'); }
    if (!GEDIT) GDEL = 0; await reload(); render();
    const miss = W.map(w => w.code).filter(c => !Q[c]); if (miss.length) { await quotes(miss); render(); }
    const ns = W.map(w => w.code).filter(c => !STARS[c] || bsDue(c)); if (ns.length) loadStars(ns); if (LIVE) LIVE(true); }
  // 買賣點狀態多久重讀一次：平日 08:55～14:35 每 5 分鐘（盤中訊號、13:31 後的收盤確認），其他時間 30 分鐘；只讀目前這一組，頁面在背景就停
  const bsHot = () => { const t = now(); return t.dow > 0 && t.dow < 6 && t.hm >= '08:55' && t.hm < '14:35'; };
  const bsDue = c => !BSAT[c] || Date.now() - BSAT[c] > (bsHot() ? 300e3 : 30 * 60e3); // 盤中 5 分鐘（以前 90 秒：每次整組幾十檔都要伺服器重算 K 線，太吃 CPU 和請求額度；盤中即時的變化另外每 3 秒由 wlive 更新）
  let BSBUSY = false;
  function bsTimer() { if (document.hidden || !W.length) return; patchList(); bsPaintK(); // 時段換了（例如 09:00 開盤、13:30 收盤）標籤文字跟著變
    const due = W.map(w => w.code).filter(bsDue); if (!due.length || BSBUSY) return; BSBUSY = true; loadStars(due).finally(() => { BSBUSY = false; }); }
  let LIVE = null;
  async function quotes(only) { const codes = only || W.map(w => w.code); if (!codes.length) return; try { const r = await authFetch(sb, '/api/quotes?codes=' + codes.join(',')); const j = await r.json(); if (!r.ok || !j.quotes) throw new Error(j.error || r.status); Q = { ...Q, ...j.quotes }; if (STALE) { STALE = ''; staleUI(); } QAT = j.at ? new Date(j.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : ''; } catch (e) { QAT = '讀取失敗' + (STALE ? `（畫面是 ${STALE} 的價格）` : ''); } }
  // 上次看到的清單和價格（只存在這台裝置、登出就清掉）：再打開時先畫出來並變淡、標明時間，背景更新
  let STALE = ''; const staleUI = () => { for (const s of ['#ll', '#wl']) { const e = $(s); if (e) e.style.opacity = STALE ? '.55' : ''; } };
  let UID = '', SNAPT = 0;
  function snapSave(force) { if (!UID || STALE || !ALL.length || (!force && Date.now() - SNAPT < 20e3)) return; SNAPT = Date.now(); const pick = M => Object.fromEntries(ALL.filter(r => M[r.code]).map(r => [r.code, M[r.code]])); const t = now();
    try { localStorage.setItem('wsnap', JSON.stringify({ v: 1, u: UID, t: Date.now(), lab: `${+t.date.slice(5, 7)}/${+t.date.slice(8)} ${String(QAT).slice(0, 5)}`, ALL, GROUPS, MULTI, Q: pick(Q), S: pick(STARS), WS: pick(WSTARS) })); } catch (e) {} }
  function snapLoad() { try { const s = JSON.parse(localStorage.getItem('wsnap')); if (!s || s.v !== 1 || s.u !== UID || !(Date.now() - s.t < 7 * 864e5)) return false;
      ALL = s.ALL; GROUPS = s.GROUPS; MULTI = s.MULTI; if (!GROUPS.includes(CUR)) return false; W = ALL.filter(r => r.grp === CUR); Q = s.Q; Object.assign(STARS, s.S); Object.assign(WSTARS, s.WS); STALE = s.lab; QAT = `${s.lab}（上次看的，更新中…）`; return W.length > 0; } catch (e) { return false; } }
  async function start(uid) {
    try { UID = uid; const had = snapLoad(); if (had) { render(); staleUI(); } if (LinesAPI.warm) LinesAPI.warm();
      // 股票清單（搜尋用）、最近的計畫（標籤用）不擋清單：讀到了再補
      cachedStocks(() => all(() => sb.from('stocks').select('code,name,market').order('code'))).then(st => { STOCKS = st; }, () => { });
      if (window.BuyScore) BuyScore.load(sb).then(ok => { if (ok) document.querySelectorAll('[data-bs]').forEach(el => bsPaint(el, el.dataset.bs)); });
      const plP = sb.from('daily_plan_public').select('d,swing:data->swing,buys:data->buys,mkt:data->strat->mkt').order('d', { ascending: false }).limit(10).then(pl => { PLANS = pl.data || []; }, () => { });
      const q0 = had ? quotes() : null; // 上次的清單多半沒變：報價和清單一起問
      await reload(); if (!had) render(); else if (STALE) { render(); staleUI(); }
      if (q0) await q0; const miss = W.map(w => w.code).filter(c => !Q[c] || STALE); if (miss.length) await quotes(miss); render(); staleUI(); plP.then(() => { patchList(); bsPaintK(); if (PLANS.some(p => (p.swing || []).length || (p.buys || []).length)) render(); });
      BSBUSY = true; loadStars().finally(() => { BSBUSY = false; snapSave(true); });
      // 停在這頁就持續更新：盤中每 3 秒向伺服器要一次「價格＋三顆星＋今天這根 K 棒」，三樣同時更新
      //   （伺服器那邊的報價 2 秒才更新一次；以前每秒問，一個分頁一天就用掉約 1.6 萬次免費請求額度）；讀不到就隔久一點再試（6、12、24…最多 60 秒）
      const mkt = () => { const t = now(); return t.dow > 0 && t.dow < 6 && t.hm >= '08:59' && t.hm < '13:36'; };
      let busy = false, tick = 0, failN = 0, nextAt = 0; const TAB = LiveTab('sl-wlive-' + UID, { codes: () => W.map(w => w.code), got: j => use(j) }); // 開好幾個分頁時只有一個去問（livetab.js）
      async function live(force) { if (busy || document.hidden || !(mkt() || force === true) || !W.length) return; if (force !== true && Date.now() < nextAt) return; busy = true; nextAt = Date.now() + 2900;
        try { if (force !== true && !TAB.turn()) { failN = 0; return; } // 別的分頁在問：等它分過來
          const j = await LinesAPI.wlive(sb, TAB.codes()); // 只跟伺服器要報價，三條線在瀏覽器算（算不出來的那幾檔才問伺服器）
          TAB.send(j); use(j); failN = 0;
        } catch (e) { failN++; nextAt = Date.now() + Math.min(60e3, 3e3 * 2 ** failN); /* 失敗：等久一點再試，不要一直打 */ } finally { busy = false; } }
      function use(j) { if (STALE && Object.keys(j.q || {}).length) { STALE = ''; staleUI(); }
          for (const [c, q] of Object.entries(j.q || {})) Q[c] = { ...(Q[c] || {}), ...q, traded: q.price != null };
          for (const [c, x] of Object.entries(j.s || {})) { STARS[c] = [x.trend, x.flow, x.mom]; LV[c] = { d: x.d, state: x.state, g: x.g, f: x.f }; REF[c] = { ...(REF[c] || {}), state: x.state, ...(x.yh != null ? { yh: x.yh, yl: x.yl, h20: x.h20 } : {}) }; }
          // liveErr：這一秒完全讀不到報價（畫面保留原本的數字）；stale：拿到的是稍早的報價，時間顯示那份報價抓到的時間
          if (j.liveErr) { if (!/讀不到/.test(QAT)) QAT = (QAT ? QAT + '　' : '') + '即時報價暫時讀不到'; }
          else QAT = (j.stale && j.qAt ? new Date(j.qAt).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) + '（稍有延遲）' : j.at ? new Date(j.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : QAT);
          patchRows(); bsAlerts(); document.querySelectorAll('[data-stars]').forEach(el => { const h = starHtml(el.dataset.stars); if (el._h !== h) { el._h = h; el.innerHTML = h; } });
          if (WTF === 'd') document.querySelectorAll('.buyc.open').forEach(c => { const code = c.dataset.code, x = (j.s || {})[code]; if (!x) return; const key = JSON.stringify(x);
            const m = c.querySelector('.mini'); const rc = m.getBoundingClientRect(); const seen = rc.bottom > 0 && rc.top < innerHeight; // 只重畫有變動、而且看得到的圖
            if (seen && m._last !== key) { m._last = key; MiniChart.live(m, x); } });
          // 分 K 每分鐘重讀一次（分 K 的棒子要照時間切，交給伺服器）
          if (WTF !== 'd' && ++tick % 20 === 0) document.querySelectorAll('.buyc.open').forEach(c => MiniChart(sb, c.dataset.code, c.querySelector('.mini'), PLANS, WTF, true));
          snapSave(); }
      LIVE = live; setInterval(live, 1000); live(true); setInterval(sparkSweep, 15000); setInterval(bsTimer, 15000); document.addEventListener('visibilitychange', bsTimer); addEventListener('scroll', () => document.querySelectorAll('.buyc.open .mini').forEach(m => { m._last = ''; }), { passive: true });
      document.addEventListener('visibilitychange', live);
    } catch (e) { $('#status').innerHTML = `<span class="err">讀取失敗：${esc(e.message || e)}</span>`; }
  }
  boot();
  // 「完整走勢」在這頁打開（上一檔／下一檔照自選股順序）
  if (window.StockViewer) StockViewer.bindLinks(() => ((typeof ORDER !== 'undefined' && ORDER.length) ? ORDER : W.map(w => w.code)).map(c => ({ code: c, name: (W.find(w => w.code === c) || {}).name || '' })));
})();
