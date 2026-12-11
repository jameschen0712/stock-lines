// 今日買點：波段（13:00 尾盤買、抱 40 天）＋短線（隔天開盤買），點開直接看 K 線
(function () {
  const A = window.APP; const $ = s => document.querySelector(s);
  document.querySelectorAll('.brand').forEach(e => e.textContent = A.name);
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const RN = { A: '強勢股急殺', B: '超跌跳空', P: '恐慌反轉日' };
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), dow: new Date(Date.now() + 8 * 3600e3).getUTCDay() }; };
  const addTD = (d, n) => { let t = Date.parse(d + 'T00:00:00Z'); while (n > 0) { t += 864e5; const w = new Date(t).getUTCDay(); if (w > 0 && w < 6) n--; } return new Date(t).toISOString().slice(5, 10).replace('-', '/'); };

  async function boot() { const { data } = await sb.auth.getSession(); if (!data.session) { $('#login').classList.remove('hidden'); return; } $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); start(); }
  $('#loginForm').addEventListener('submit', async e => { e.preventDefault(); const { error } = await sb.auth.signInWithPassword({ email: (v => v.includes('@') ? v : v + '@gumai.tw')($('#email').value.trim()), password: $('#password').value }); if (error) { $('#loginErr').textContent = '帳號或密碼不正確'; return; } boot(); });
  $('#logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

  let PLANS = [], PLAN = null, Q = {}, QAT = '', SIGS = null;
  const quotes = async codes => { const r = await authFetch(sb, '/api/quotes?codes=' + codes.join(',')); if (!r.ok) throw new Error('即時行情 ' + r.status); return r.json(); };

  // 盤中即時：用昨天收盤的觀察名單＋現價判斷（和今日操作頁同一套）
  function live() {
    if (!PLAN) return null; const ix = Q.t00 && Q.t00.price; const hits = []; const panic = [];
    for (const w of PLAN.watch || []) {
      const q = Q[w.code]; if (!q || !q.traded || !q.price) continue;
      const p = q.price, S25 = w.pMom * 25.1 / 0.9, mom = p / ((S25 + p) / 26) - 1, r20 = p / w.base20 - 1;
      if (!(p < w.pMom)) continue;
      const base = { code: w.code, name: w.name, price: p, prev: w.prevClose, mom, r20, val20: w.val20 };
      if (r20 >= PLAN.r20cut) hits.push({ ...base, rule: 'A', why: `現價比 26 日均線低 ${(-mom * 100).toFixed(1)}%，近 20 天漲跌 ${(r20 * 100).toFixed(1)}% 仍在前 20%（強勢股急殺）。` });
      if (ix && ix < PLAN.market.thrNext && q.low > w.prevHigh) hits.push({ ...base, rule: 'B', why: `現價比 26 日均線低 ${(-mom * 100).toFixed(1)}%，大盤在季線下，今天最低 ${fmt(q.low)} 仍高於昨天最高 ${fmt(w.prevHigh)}（超跌跳空）。` });
      if (q.open && p / q.open - 1 > 0.04 && p > w.prevClose) panic.push({ ...base, rule: 'P', why: `比 26 日均線低 ${(-mom * 100).toFixed(1)}%，從開盤拉上 ${pct(p / q.open - 1)}。` });
    }
    if (panic.length >= PLAN.panicN) panic.sort((a, b) => b.val20 - a.val20).slice(0, 10).forEach(x => hits.push({ ...x, why: `全市場已有 ${panic.length} 檔超跌後拉長紅（恐慌反轉日）。` + x.why }));
    return { hits, panicCount: panic.length };
  }
  const merge = list => { const m = {}; for (const h of list) { const k = h.code; if (!m[k]) m[k] = { ...h, rules: '' , whys: [] }; m[k].rules += h.rule || h.rules || ''; m[k].whys.push(h.why); } return Object.values(m); };

  function card(x, kind, extra) {
    const chg = x.prev ? x.price / x.prev - 1 : NaN;
    const tags = [...new Set(String(x.rules))].map(r => `<span class="tag r${r}">${RN[r]}</span>`).join('');
    return `<article class="buyc ${kind}" data-code="${esc(x.code)}">
      <div class="row1 tap"><span class="nm">${esc(x.name)} <span class="cd">${esc(x.code)}</span></span>${kind === 'swing' ? '<span class="tag" style="background:#ff1f1f;color:#fff">波段</span>' : ''}${tags}
        <span class="px ${cls(chg)}">${fmt(x.price)}</span><span class="${cls(chg)}">${pct(chg, 2)}</span><span class="chev">▾</span></div>
      <p class="why">${x.whys.map(esc).join('')}</p>
      ${extra || ''}
      <div class="mini hidden"><div class="mtitle muted small">讀取中…</div><canvas></canvas>
        <div class="btns"><a class="btnlink" href="chart.html#${esc(x.code)}">完整走勢</a><a class="btnlink ghostlink" href="pulse.html#${esc(x.code)}">把脈</a></div></div>
    </article>`;
  }

  function render() {
    const t = now(); const open = t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && t.hm < '13:31';
    const todayPlan = PLANS.find(p => p.d === t.date) || null; PLAN = PLANS.find(p => p.d < t.date) || null;
    $('#status').innerHTML = `<span><b>${t.date.slice(5).replace('-', '/')} ${t.hm}</b> <span class="tag ph-${open ? 'open' : 'closed'}">${open ? '盤中' : '非盤中'}</span></span><span class="muted small">收盤資料 ${PLANS[0] ? PLANS[0].d : '—'}｜行情 ${QAT || '—'}</span><button id="rf" class="ghost small">更新</button>`;
    $('#rf').onclick = () => load(true);
    // 波段
    let sw = [], sub = '';
    if (todayPlan) { sw = merge(todayPlan.swing || []).map(x => ({ ...x, price: x.close, prev: null })); sub = `今天（${todayPlan.d}）收盤確認的波段買點。若 13:00～13:25 有尾盤買到，抱 40 個交易日（約到 ${addTD(todayPlan.d, 40)}）收盤賣。現在才看到的話，今天的時機已過。`; }
    else if (open || (t.hm >= '13:31' && t.dow > 0 && t.dow < 6)) { const L = live(); sw = L ? merge(L.hits.filter(h => h.rule !== 'B')) : []; sub = t.hm < '13:00' ? `盤中即時檢查（現在 ${t.hm}）。條件到 13:00～13:25 仍成立才尾盤買，現在先觀察。` : `13:00 尾盤時段：條件仍成立就尾盤買，抱 40 個交易日（約到 ${addTD(t.date, 40)}）收盤賣。`; if (L) sub += `恐慌計數 ${L.panicCount} / ${PLAN.panicN}。`; }
    else { sub = '還沒開盤，09:00 後開始即時檢查，13:00 是尾盤買的時間。'; }
    $('#swSub').textContent = sub; $('#swCount').textContent = sw.length ? `${sw.length} 檔` : '';
    $('#sw').innerHTML = sw.length ? sw.map(x => card(x, 'swing', `<p class="act small">買法：13:00～13:25 尾盤買，<b>抱 40 個交易日</b>收盤賣，中間不用盯盤。</p>`)).join('') : '<p class="muted">目前沒有波段買點。這種買點不常出現，大多在大跌之後。</p>';
    // 短線：最近一份計畫的 buys（隔天開盤買）
    const P0 = PLANS[0]; const st = P0 ? merge((P0.buys || []).map(b => ({ ...b, price: b.close, prev: null }))) : [];
    $('#stSub').textContent = P0 ? `${P0.d} 收盤出現，${P0.d < t.date ? '今天' : '下一個交易日'}開盤買；漲 3～5% 停利，最多抱 20 個交易日。` : '';
    $('#stCount').textContent = st.length ? `${st.length} 檔` : '';
    $('#st').innerHTML = st.length ? st.map(x => card(x, 'short')).join('') : '<p class="muted">沒有短線買點。</p>';
    // 歷史
    const H = []; for (const p of PLANS) { if (p.d === t.date) continue; for (const s of p.swing || []) H.push({ d: p.d, ...s }); }
    $('#hist').innerHTML = H.length ? `<div class="scroll"><table class="tbl"><tr><th>日期</th><th>股票</th><th>規則</th><th>當天收盤</th><th>現價</th><th>之後漲跌</th><th>到期日</th></tr>${H.map(h => { const q = Q[h.code] || {}; const ch = q.price ? q.price / h.close - 1 : NaN;
      return `<tr><td>${esc(h.d.slice(5).replace('-', '/'))}</td><td><a href="chart.html#${esc(h.code)}">${esc(h.name)} ${esc(h.code)}</a></td><td>${[...h.rules].map(r => RN[r]).join('＋')}</td><td>${fmt(h.close)}</td><td>${fmt(q.price)}</td><td class="${cls(ch)}">${pct(ch)}</td><td>${addTD(h.d, 40)}</td></tr>`; }).join('')}</table></div>` : '<p class="muted">最近 10 個交易日沒有波段買點。</p>';
    bindCards();
  }

  // 點開：直接畫 K 線
  function bindCards() {
    document.querySelectorAll('.buyc .tap').forEach(row => row.onclick = () => { const c = row.closest('.buyc'); const m = c.querySelector('.mini'); const opening = m.classList.contains('hidden'); m.classList.toggle('hidden'); c.classList.toggle('open', opening); if (opening && !m.dataset.done) { m.dataset.done = '1'; mini(c.dataset.code, m); } });
  }
  async function mini(code, box) {
    try {
      if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, w: {} }));
      const r = await authFetch(sb, '/api/chart?code=' + encodeURIComponent(code)); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status);
      const raw = j.bars.map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v * 1000, ref: null }));
      const rows = Lines.adjust(raw), L = Lines.compute(rows); const IX = Object.fromEntries(j.index.map(x => [x.d, x.c]));
      const rules = {}, swing = {}; for (const [d, rr, ret, days] of (SIGS.s[code] || [])) rules[d] = { r: rr, ret, days }; for (const [d, rr, ret] of ((SIGS.w || {})[code] || [])) swing[d] = { r: rr, ret };
      for (const p of PLANS) { for (const s of p.swing || []) if (s.code === code) swing[p.d] = swing[p.d] || { r: s.rules, ret: null }; for (const b of p.buys || []) if (b.code === code) rules[p.d] = rules[p.d] || { r: b.rule }; }
      const cv = box.querySelector('canvas'); const ch = new Chart(cv, i => { const x = rows[i]; box.querySelector('.mtitle').textContent = `${x.d}　收 ${fmt(x.rc)}　動能 ${(L.mom[i] * 100).toFixed(1)}%${swing[x.d] ? '　▲ 波段買點' : ''}`; });
      ch.set({ rows, L, idx: rows.map(x => IX[x.d]), rules, swing });
    } catch (e) { box.querySelector('.mtitle').textContent = '走勢讀取失敗：' + (e.message || e); }
  }

  async function load(force) {
    try {
      if (!PLANS.length || force) { const { data, error } = await sb.from('daily_plan').select('d,data').order('d', { ascending: false }).limit(10); if (error) throw error; PLANS = (data || []).map(r => ({ d: r.d, ...r.data })); }
      const t = now(); const P = PLANS.find(p => p.d < t.date);
      const codes = ['t00', ...new Set([...(P ? P.watch.map(w => w.code) : []), ...PLANS.flatMap(p => (p.swing || []).map(s => s.code)), ...(PLANS[0] ? PLANS[0].buys.map(b => b.code) : [])])];
      const r = await quotes(codes.slice(0, 600)); Q = r.quotes || {}; QAT = r.at ? new Date(r.at).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '';
    } catch (e) { $('#status').innerHTML = `<span class="err">讀取失敗：${esc(e.message || e)}</span>`; }
    render();
  }
  function start() { load(); setInterval(() => { const t = now(); if (!document.hidden && t.dow > 0 && t.dow < 6 && t.hm >= '09:00' && t.hm < '13:31') load(); }, 60000); }
  boot();
})();
