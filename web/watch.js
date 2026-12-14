// 自選股：每個人自己的追蹤清單（Supabase watchlist，只看得到自己的）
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

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  let STARS = {};
  const STARN = ['趨勢線', '資金線', '動能線'];
  const starHtml = code => { const s = STARS[code]; if (!s) return '<span class="wstars muted" title="三條線讀取中">☆☆☆</span>';
    return `<span class="wstars" title="${s.map((v, i) => `${STARN[i]}${v > 0 ? '翻多' : '翻空'}`).join('、')}">${s.map(v => `<i class="${v > 0 ? 'sup' : 'sdn'}">★</i>`).join('')}</span>`; };
  const nUp = code => (STARS[code] || []).filter(v => v > 0).length;
  async function loadStars() { const codes = W.map(w => w.code); let k = 0;
    await Promise.all([0, 1, 2, 3].map(async () => { while (k < codes.length) { const c = codes[k++]; try { const J = await LinesAPI(sb, c, { tf: 'd', n: 1 }); if (J.L) STARS[c] = [J.L.trend.at(-1), J.L.flow.at(-1), J.L.mom.at(-1)]; } catch (e) {} } }));
    document.querySelectorAll('[data-stars]').forEach(el => el.innerHTML = starHtml(el.dataset.stars)); }
  // 不重畫整頁，只更新價格、漲跌、星星（備註輸入、展開的圖都不受影響）
  function patchRows() { for (const a of document.querySelectorAll('.buyc[data-code]')) { const c = a.dataset.code, q = Q[c] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN;
      const px = a.querySelector('[data-px]'), ch = a.querySelector('[data-chg]'); const set = (el, t, k) => { if (el && el.textContent !== t) el.textContent = t; if (el && el.className !== k) el.className = k; }; set(px, fmt(q.price), 'px ' + cls(chg)); set(ch, pct(chg, 2), cls(chg)); }
    const st = document.querySelector('#status .muted'); if (st && st.textContent !== '行情 ' + (QAT || '—')) st.textContent = '行情 ' + (QAT || '—'); }
  let W = [], STOCKS = [], PLANS = [], Q = {}, QAT = '', SORT = (() => { try { return localStorage.getItem('wsort') || 'add'; } catch (e) { return 'add'; } })();
  async function all(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

  // ---- 搜尋加入 ----
  let list = [], sel = -1;
  function suggest() {
    const q = $('#wq').value.trim(); const ul = $('#wsugg'); if (!q) { ul.classList.add('hidden'); return; }
    const ql = q.toLowerCase(); list = STOCKS.filter(s => s.code.toLowerCase().startsWith(ql) || (s.name || '').includes(q)).slice(0, 10); sel = list.length ? 0 : -1;
    ul.innerHTML = list.map((s, i) => `<li data-i="${i}" class="${i === sel ? 'on' : ''}"><span class="code">${esc(s.code)}</span><span>${esc(s.name)}</span><span class="mk">${s.market === 'TWSE' ? '上市' : '上櫃'}</span></li>`).join('') || '<li class="muted">清單裡找不到，按「加入」直接用代號加</li>';
    ul.classList.remove('hidden');
  }
  $('#wq').addEventListener('input', suggest);
  $('#wq').addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!list.length) return; sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; [...$('#wsugg').children].forEach((li, i) => li.classList.toggle('on', i === sel)); } if (e.key === 'Enter') { e.preventDefault(); add(list[sel] || null); } if (e.key === 'Escape') $('#wsugg').classList.add('hidden'); });
  $('#wsugg').addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) add(list[+li.dataset.i]); });
  $('#wgo').onclick = () => add(list[sel] || null);
  document.addEventListener('click', e => { if (!e.target.closest('.wadd')) $('#wsugg').classList.add('hidden'); });
  async function add(s) {
    const raw = $('#wq').value.trim(); let code = s ? s.code : (raw.match(/^[0-9A-Za-z]{4,6}$/) || [])[0]; let name = s ? s.name : null;
    if (!code) { $('#wmsg').textContent = '請輸入正確的代號，或從清單選一檔。'; return; }
    if (W.some(w => w.code === code)) { $('#wmsg').textContent = `${code} 已經在自選股裡了。`; return; }
    if (!name) { try { const r = await authFetch(sb, '/api/quotes?codes=' + code); const j = await r.json(); const q = (j.quotes || {})[code]; if (!q || !q.name) { $('#wmsg').textContent = `查不到 ${code}。`; return; } name = q.name; } catch (e) { $('#wmsg').textContent = '查詢失敗，請稍後再試。'; return; } }
    const { error } = await sb.from('watchlist').insert({ code, name }); if (error) { $('#wmsg').textContent = '加入失敗：' + error.message; return; }
    $('#wq').value = ''; $('#wsugg').classList.add('hidden'); $('#wmsg').textContent = `已加入 ${name}（${code}）。`; await reload(); await quotes(); render();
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

  function render() {
    const t = now();
    $('#status').innerHTML = `<span><b>${t.date.slice(5).replace('-', '/')} ${t.hm}</b></span><span class="muted small">行情 ${QAT || '—'}</span><button id="rf" class="ghost small">更新</button>`; $('#rf').onclick = async () => { await quotes(); render(); };
    document.querySelectorAll('[data-sort]').forEach(b => { b.classList.toggle('on', b.dataset.sort === SORT); b.onclick = () => { SORT = b.dataset.sort; try { localStorage.setItem('wsort', SORT); } catch (e) {} render(); }; });
    $('#wCount').textContent = W.length ? `${W.length} 檔` : '';
    const items = W.map(w => { const q = Q[w.code] || {}; const chg = q.price && q.prev ? q.price / q.prev - 1 : NaN; return { w, q, chg, sig: sigOf(w.code) }; });
    if (SORT === 'chg') items.sort((a, b) => (Number.isFinite(b.chg) ? b.chg : -9) - (Number.isFinite(a.chg) ? a.chg : -9));
    else if (SORT === 'sig') items.sort((a, b) => b.sig.length - a.sig.length);
    else if (SORT === 'stars') items.sort((a, b) => nUp(b.w.code) - nUp(a.w.code) || (Number.isFinite(b.chg) ? b.chg : -9) - (Number.isFinite(a.chg) ? a.chg : -9));
    $('#wl').innerHTML = items.length ? items.map(({ w, q, chg, sig }) => {
      const badges = sig.slice(0, 3).map(s => `<span class="tag" style="background:${s.kind === 'swing' ? '#ff1f1f' : '#fb923c'};color:#fff">${s.kind === 'swing' ? '波段' : '短線'} ${esc(s.d.slice(5).replace('-', '/'))}</span>`).join('');
      return `<article class="buyc ${sig.some(s => s.kind === 'swing') ? 'swing' : 'plain'} ${OPEN.has(w.code) ? 'open' : ''}" data-code="${esc(w.code)}">
        <div class="row1 tap"><span class="nm">${esc(w.name || q.name || '')} <span class="cd">${esc(w.code)}</span></span><span data-stars="${esc(w.code)}">${starHtml(w.code)}</span>${badges}
          <span class="px ${cls(chg)}" data-px>${fmt(q.price)}</span><span class="${cls(chg)}" data-chg>${pct(chg, 2)}</span><button class="ghost small wdel" data-del="${w.id}" title="從自選股移除">✕</button><span class="chev">▾</span></div>
        <div class="wnote"><input data-note="${w.id}" value="${esc(w.note || '')}" placeholder="備註（例如：等回到 20 日線再看）" maxlength="200"></div>
        <div class="mini ${OPEN.has(w.code) ? '' : 'hidden'}"><div class="mtitle muted small">讀取中…</div><canvas></canvas>
          <div class="btns"><a class="btnlink" href="chart.html#${esc(w.code)}">放大看完整走勢</a><a class="btnlink ghostlink" href="pulse.html#${esc(w.code)}">把脈</a><a class="btnlink vtlink" href="paper.html?buy=${esc(w.code)}">模擬買進</a><button class="ghost small" data-del="${w.id}">移除</button></div></div>
      </article>`;
    }).join('') : '<p class="muted">還沒有自選股。在上面輸入代號或名稱加入，例如 2330。</p>';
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
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = async e => { e.stopPropagation(); if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = '確定移除？'; b.classList.add('warnbtn'); setTimeout(() => { if (b.isConnected) { b.dataset.confirm = ''; b.textContent = b.classList.contains('wdel') ? '✕' : '移除'; b.classList.remove('warnbtn'); } }, 4000); return; } const { error } = await sb.from('watchlist').delete().eq('id', +b.dataset.del); if (error) { $('#wmsg').textContent = '移除失敗：' + error.message; return; } await reload(); render(); });
  }

  async function reload() { const { data, error } = await sb.from('watchlist').select('*').order('created_at'); if (error) throw error; W = data || []; }
  async function quotes() { if (!W.length) return; try { const r = await authFetch(sb, '/api/quotes?codes=' + W.map(w => w.code).join(',')); const j = await r.json(); Q = j.quotes || {}; QAT = j.at ? new Date(j.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : ''; } catch (e) { QAT = '讀取失敗'; } }
  async function start() {
    try {
      const [st, pl] = await Promise.all([cachedStocks(() => all(() => sb.from('stocks').select('code,name,market').order('code'))).catch(() => []), sb.from('daily_plan_public').select('d,swing:data->swing,buys:data->buys').order('d', { ascending: false }).limit(10)]);
      STOCKS = st; PLANS = (pl.data || []); await reload(); await quotes(); render();
      loadStars();
      // 停在這頁就持續更新：盤中每秒向伺服器要一次「價格＋三顆星＋今天這根 K 棒」，三樣同時更新
      const mkt = () => { const t = now(); return t.dow > 0 && t.dow < 6 && t.hm >= '08:59' && t.hm < '13:36'; };
      let busy = false, tick = 0;
      async function live() { if (busy || document.hidden || !mkt() || !W.length) return; busy = true;
        try { const r = await authFetch(sb, '/api/wlive?codes=' + W.map(w => w.code).join(',')); const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error);
          for (const [c, q] of Object.entries(j.q || {})) Q[c] = { ...(Q[c] || {}), ...q, traded: q.price != null };
          for (const [c, x] of Object.entries(j.s || {})) STARS[c] = [x.trend, x.flow, x.mom];
          QAT = j.at ? new Date(j.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : QAT;
          patchRows(); document.querySelectorAll('[data-stars]').forEach(el => { const h = starHtml(el.dataset.stars); if (el._h !== h) { el._h = h; el.innerHTML = h; } });
          if (WTF === 'd') document.querySelectorAll('.buyc.open').forEach(c => { const code = c.dataset.code, x = (j.s || {})[code]; if (!x) return; const key = JSON.stringify(x);
            const m = c.querySelector('.mini'); const rc = m.getBoundingClientRect(); const seen = rc.bottom > 0 && rc.top < innerHeight; // 只重畫有變動、而且看得到的圖
            if (seen && m._last !== key) { m._last = key; MiniChart.live(m, x); } });
          // 分 K 每分鐘重讀一次（分 K 的棒子要照時間切，交給伺服器）
          if (WTF !== 'd' && ++tick % 60 === 0) document.querySelectorAll('.buyc.open').forEach(c => MiniChart(sb, c.dataset.code, c.querySelector('.mini'), PLANS, WTF, true));
        } catch (e) { /* 這一秒失敗就下一秒再試 */ } finally { busy = false; } }
      setInterval(live, 1000); addEventListener('scroll', () => document.querySelectorAll('.buyc.open .mini').forEach(m => { m._last = ''; }), { passive: true });
      document.addEventListener('visibilitychange', live);
    } catch (e) { $('#status').innerHTML = `<span class="err">讀取失敗：${esc(e.message || e)}</span>`; }
  }
  boot();
  // 「完整走勢」在這頁打開（上一檔／下一檔照自選股順序）
  if (window.StockViewer) StockViewer.bindLinks(() => ((typeof ORDER !== 'undefined' && ORDER.length) ? ORDER : W.map(w => w.code)).map(c => ({ code: c, name: (W.find(w => w.code === c) || {}).name || '' })));
})();
