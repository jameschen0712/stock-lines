// 模擬投資：「模擬持股」每一檔的卡片（手機一檔一張；桌面寬卡片）
//   規則狀態標籤：和自選股同一套，判斷全部在 watchbs.js（WatchBS.prep／tag／base），這裡只拿資料、畫出來
//   資料：/api/brkbatch?full=1&n=61 一批 12 檔（每檔就是 /api/lines?tf=d&n=61 的回應）；平日 08:55～14:35 每 90 秒重讀、其他時間 30 分鐘；頁面在背景就停
//   三顆星、週三線、K 棒狀態：和自選股一樣取最後一根（J.L、J.brk.wnow）
//   持有期間最高曾賺：max(持有期間已收盤的日 K 最高收盤, 今天現價（還沒收盤時）) ÷ 你的平均成本 − 1；持有超過 61 根的，另外讀一次較長的日 K
//   持股總覽（標題列下方）：持股市值、總成本、未實現損益、今天持股損益；和卡片同一個成本口徑（含買進手續費），跟著即時價一起更新
(function (G) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const md = d => { const s = String(d || ''); return +s.slice(5, 7) + '/' + +s.slice(8, 10); };
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3); const s = t.toISOString(); return { date: s.slice(0, 10), hm: s.slice(11, 16), dow: t.getUTCDay() }; };
  const dnorm = d => { d = String(d || ''); return /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : ''; };
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  const STARN = ['趨勢線', '資金線', '動能線'], SNAME = ['多頭強', '多頭整理', '空頭反彈', '空頭'], SCOL = ['#ef4444', '#22d3ee', '#e040fb', '#22c55e'];
  const BSK = { sellOpen: 'b1', sellClose: 'b1', buyOpen: 'b2', buyClose: 'b2', sellLive: 'b3', buyLive: 'b4', hold: 'b5' };

  let O = null; // init 的設定：{ sb, positions(), quotes(), sell(code, sh), sig: 買進時標籤表 }
  const H = {}, AT = {}, LONG = {}, EXPL = new Set(); let BUSY = false;

  // ---- 讀資料 ----
  function use(code, J) {
    const R = (J && J.rows) || []; if (!R.length) return;
    const L = J.L || {}, n = R.length, w = J.brk && J.brk.wnow;
    H[code] = { info: G.WatchBS ? G.WatchBS.prep(J, now().hm) : null,
      stars: L.trend ? [L.trend.at(-1), L.flow.at(-1), L.mom.at(-1)] : null,
      wst: !w ? null : w.na ? 'na' : [w.t, w.f, w.m],
      state: L.state ? L.state[n - 1] : null,
      rows: R.map(r => ({ d: String(r.d).slice(0, 10), c: +r.c, rc: +(r.rc ?? r.c) })) };
    AT[code] = Date.now();
  }
  async function load(codes) {
    const parts = []; for (let i = 0; i < codes.length; i += 12) parts.push(codes.slice(i, i + 12)); let k = 0;
    const one = async c => { try { use(c, await G.LinesAPI(O.sb, c, { tf: 'd', n: 61 })); } catch (e) { } };
    await Promise.all([0, 1, 2].map(async () => { while (k < parts.length) { const L = parts[k++]; let j = null;
      try { const r = await G.authFetch(O.sb, '/api/brkbatch?full=1&n=61&codes=' + L.join(',')); if (r.ok) j = await r.json(); } catch (e) { }
      if (!j || !j.r) { await Promise.all(L.map(one)); continue; }
      for (const c of L) { const x = j.r[c]; if (!x || x._s || x.error) continue; try { use(c, G.LinesUnpack(x)); } catch (e) { } } } }));
    // 持有比 61 根日 K 還久：另外讀一次夠長的日 K（只為了「持有期間最高曾賺」「持有幾天」；6 小時內不重讀）
    const P = O.positions().filter(p => +p.shares > 0);
    await Promise.all(P.map(async p => { const fb = String(p.first_buy || '').slice(0, 10), h = H[p.code]; if (!fb || !h || !h.rows.length || h.rows[0].d <= fb) return;
      const lg = LONG[p.code]; if (lg && lg.fb === fb && Date.now() - lg.t < 6 * 3600e3) return;
      const n = Math.min(3000, Math.ceil(dayDiff(fb, now().date) * 5 / 7) + 30);
      try { const J = await G.LinesAPI(O.sb, p.code, { tf: 'd', n, basic: 1 }); LONG[p.code] = { fb, t: Date.now(), rows: (J.rows || []).map(r => ({ d: String(r.d).slice(0, 10), c: +r.c, rc: +(r.rc ?? r.c) })) }; } catch (e) { } }));
  }
  const hot = () => { const t = now(); return t.dow > 0 && t.dow < 6 && t.hm >= '08:55' && t.hm < '14:35'; };
  const due = c => !AT[c] || Date.now() - AT[c] > (hot() ? 90e3 : 30 * 60e3);
  async function tick(force) {
    if (!O || (document.hidden && !force)) return; paint();
    const codes = O.positions().filter(p => +p.shares > 0).map(p => p.code).filter(c => force ? !H[c] || due(c) : due(c));
    if (!codes.length || BUSY) return; BUSY = true;
    try { await load([...new Set(codes)]); } finally { BUSY = false; } paint();
  }

  // ---- 算 ----
  function ctxOf(code) { const t = now(), q = O.quotes()[code] || {}, h = H[code];
    let h20; if (h) { const qd = dnorm(q.date), R = h.rows, e = qd && R.length && R[R.length - 1].d >= qd ? R.length - 1 : R.length; if (e >= 20) h20 = Math.max(...R.slice(e - 20, e).map(r => r.rc)); }
    return { today: t.date, hm: t.hm, dow: t.dow, qDate: dnorm(q.date), price: q.price, st: undefined, h20, g: 0 }; }
  // 持股卡片的規則標籤：以導師建議（shared/advice.js，和開盤的單、導師建議同一份）的結論為準——持有中的股票只會是「開盤賣／續抱／轉成急跌持股／參考」，不會出現買進標籤。
  //   導師建議還沒算好時，先用自選股那一套（WatchBS.tag），但買進類的標籤不顯示（已經持有）。自選股頁不受影響。
  const CLSN = { brk: '突破持股', dip: '急跌持股', own: '自己判斷' };
  function advTag(code) { const r = O.advice ? O.advice(code) : undefined; if (!r) return r;
    const t = r.action === 'sell' ? `${r.sellDay || ''}開盤賣` : r.action === 'toDip' ? '轉成急跌持股（不賣）' : r.action === 'refSell' ? '參考：規則屬於要出場' : r.pending ? '盤中暫時碰到賣點，看收盤' : '續抱';
    const k = r.action === 'sell' ? 'sellOpen' : r.action === 'refSell' || r.pending ? 'sellLive' : 'hold';
    return { k, t, sub: `${CLSN[r.cls] || ''}｜${r.reason || ''}`, tip: `${r.short}。類別：${CLSN[r.cls] || ''}（${r.classWhy}）。${r.hiTip ? r.hiTip + ' ' : ''}和上面開盤的單、導師建議同一份。`, adv: true, hi: r.hi || null }; } // hi：高檔買點買進（只是提醒）
  const tagOf = code => { const a = advTag(code); if (a !== undefined) return a;
    try { const x = H[code] && H[code].info ? G.WatchBS.tag(H[code].info, ctxOf(code)) : null; return x && /^buy/.test(x.k) ? null : x; } catch (e) { return null; } };
  // 持有幾個交易日、持有期間最高收盤（換算成買進那天的實際股價：還原價的漲跌幅 × 買進那天的實際收盤，除權息不會讓最高曾賺變少）
  function held(p) {
    const fb = String(p.first_buy || '').slice(0, 10), h = H[p.code]; if (!fb || !h) return null;
    const m = new Map(); for (const r of (LONG[p.code] && LONG[p.code].fb === fb ? LONG[p.code].rows : [])) m.set(r.d, r); for (const r of h.rows) m.set(r.d, r);
    const R = [...m.values()].sort((a, b) => a.d < b.d ? -1 : 1); const t = now();
    if (!R.length || R[0].d > fb) return { fb, wait: true, cal: dayDiff(fb, t.date) };
    const ph = G.WatchBS.phase(h.info, ctxOf(p.code));
    const days = R.filter(r => r.d > fb && r.d <= t.date).length;
    const b = R.find(r => r.d >= fb); const k = b && b.c > 0 ? b.rc / b.c : 1;
    let hi = -Infinity, hd = null, last = ''; for (const r of R) { if (r.d < fb || (r.d === t.date && ph !== 'post') || !(r.c > 0)) continue; last = r.d; const v = r.c * k; if (v > hi) { hi = v; hd = r.d; } }
    // 最新成交價（還沒有收進日 K 的那一天，通常是今天盤中）也算進來，避免「最高曾賺」比目前損益還低
    const q = O.quotes()[p.code] || {}, qd = dnorm(q.date); let live = false;
    if (q.price > 0 && qd && qd >= fb && qd > last && q.price * k > hi) { hi = q.price * k; hd = qd; live = true; }
    return { fb, days, cal: dayDiff(fb, t.date), hi: hd ? hi : null, hd, live, liveToday: live && qd === t.date && ph !== 'post' };
  }
  // 賣點臨界價：月線（20 日）會不會跌破季線（60 日）的那個收盤價，算法在 WatchBS.base
  function thrOf(code) { const h = H[code]; if (!h || !h.info) return null;
    try { const ctx = ctxOf(code), X = G.WatchBS.base(h.info, ctx); const t = X.thr && X.thr.t2060; if (!Number.isFinite(t)) return null;
      const C = X.liveRow ? h.info.C.slice(0, -1) : h.info.C; const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
      const up = C.length >= 60 ? avg(C.slice(-20)) > avg(C.slice(-60)) : null;
      const todayBar = X.liveRow || (h.info.lastD < ctx.today && X.ph !== 'off');
      return { t, up, when: todayBar ? '今天' : '下個交易日' }; } catch (e) { return null; } }

  // ---- 畫 ----
  const st3 = (lab, s, tip) => `<span class="wstars" title="${tip}"><small class="muted">${lab}</small>${s.map(v => `<i class="${v > 0 ? 'sup' : 'sdn'}">★</i>`).join('')}</span>`;
  function starHtml(code) { const h = H[code]; if (!h || !h.stars) return '<span class="wstars muted"><small>日</small>☆☆☆</span><span class="wstars muted"><small>週</small>☆☆☆</span>';
    const tip = (nm, a) => nm + '：' + a.map((v, i) => `${STARN[i]}${v > 0 ? '翻多' : '翻空'}`).join('、');
    return st3('日', h.stars, tip('日 K', h.stars)) + (h.wst === 'na' ? '<span class="wstars muted" title="上市太短，週 K 三條線算不出來"><small>週</small>新股</span>' : h.wst ? st3('週', h.wst, tip('週 K（上一個收完的週）', h.wst)) : '<span class="wstars muted"><small>週</small>☆☆☆</span>'); }
  // 今天的小 K 棒（一般畫法：現價高於開盤紅 K、低於開盤綠 K、相等灰色十字；中間＝昨收，至少畫出 ±3.5%）
  function kSvg(q) { const p = q.price, o = q.open || p, pv = q.prev || o;
    if (!(p > 0) || !(o > 0)) return '<svg class="phk" viewBox="0 0 9 30" aria-hidden="true"></svg>';
    const hh = Math.max(q.high || p, p, o), l = Math.min(q.low || p, p, o);
    const span = Math.max(pv * 0.035, hh - pv, pv - l) * 1.05, Y = v => (15 - (v - pv) / span * 13).toFixed(1);
    const col = p > o ? '#ef4444' : p < o ? '#22c55e' : '#9ca3af', y1 = +Y(Math.max(o, p)), y2 = +Y(Math.min(o, p));
    return `<svg class="phk" viewBox="0 0 9 30" aria-label="今天的 K 棒"><line x1="4.5" x2="4.5" y1="${Y(hh)}" y2="${Y(l)}" stroke="${col}" stroke-width="1.2"/><rect x="1.2" width="6.6" y="${y1}" height="${Math.max(1.2, y2 - y1).toFixed(1)}" fill="${col}"/></svg>`; }
  function card(p) {
    const code = p.code, q = O.quotes()[code] || {}, h = H[code], t = now();
    const sh = +p.shares, avg = +p.cost / sh, px = q.price, pl = px ? px * sh / +p.cost - 1 : NaN;
    const qd = dnorm(q.date), chg = px && q.prev ? px / q.prev - 1 : NaN, old = qd && qd < t.date;
    const s = O.sig[p.signal || 'none'] || O.sig.none;
    const x = tagOf(code), st = h && [0, 1, 2, 3].includes(h.state) ? h.state : null;
    const hd = h ? held(p) : null, th = thrOf(code);
    const peak = hd && hd.hi ? hd.hi / avg - 1 : NaN;
    const bs = x ? `<div class="lbs phbs" data-phx="${esc(code)}" title="${esc(x.tip)}" role="button" tabindex="0"><span class="bsp ${BSK[x.k]}">${esc(x.t)}</span>${x.sub ? `<span class="bss">${esc(x.sub)}</span>` : ''}${x.hi && G.HighBuy ? ' ' + G.HighBuy.chip(x.hi) : ''}<i class="bsi">${EXPL.has(code) ? '▴' : 'ⓘ'}</i>${EXPL.has(code) ? `<span class="bsx">${esc(x.tip)}</span>` : ''}</div>`
      : `<div class="phbs muted small">${O.advice && O.advice(code) === undefined ? '導師建議計算中…' : h ? '照規則：目前沒有買賣點標籤（不在規則的持有期間）' : '規則狀態讀取中…'}</div>`;
    const days = !hd ? '<b>—</b><span class="muted">讀取中</span>' : hd.wait ? `<b>${hd.cal} 天</b><span class="muted">日曆天</span>` : hd.days === 0 ? `<b>${hd.fb === t.date ? '今天買進' : '0 個交易日'}</b><span class="muted">${md(hd.fb)} 買進</span>` : `<b>${hd.days} 個交易日</b><span class="muted">日曆 ${hd.cal} 天</span>`;
    const pk = !hd ? '<b>—</b><span class="muted">讀取中</span>' : !hd.hi ? `<b>—</b><span class="muted">${hd.wait ? '讀取中' : '還沒有收盤'}</span>`
      : `<b class="${cls(peak)}">${pct(peak)}</b><span class="muted">${hd.live ? (hd.liveToday ? `今天盤中（還沒收盤）${fmt(hd.hi)}` : `${md(hd.hd)} 最新成交 ${fmt(hd.hi)}`) : `${md(hd.hd)} 收盤 ${fmt(hd.hi)}`}${peak >= 0.5 ? '｜<i class="phhit">賺過 50%</i>' : peak >= 0.3 ? '｜<i class="phhit">賺過 30%</i>' : ''}</span>`;
    let thr = '';
    if (th) { const ref = qd === t.date && th.when === '今天' ? q.prev : px, lo = ref > 0 ? ref * 0.9 : NaN, hi = ref > 0 ? ref * 1.1 : NaN; // 漲跌停約 ±10%
      const T = `<b>${fmt(th.t)}</b>`;
      const say = th.up === false
        ? (th.t > hi ? `月線在季線下，而且離得還遠：${th.when}就算漲停，月線也還站不回季線（要收盤 ${T} 以上）` : `月線已在季線下，${th.when}收盤要站上 ${T} 月線才回到季線上${px ? `（現價差 ${pct(th.t / px - 1)}）` : ''}`)
        : (th.t <= 0 || th.t < lo ? `月線離季線還遠：${th.when}就算跌停，月線也不會跌破季線（不會因為這一天出現「月線跌破季線」的賣點）`
          : px && px < th.t ? `現價已經低於 ${T}：${th.when}收盤還在 ${T} 以下，月線就會跌破季線（照規則的賣點）`
          : `${th.when}收盤跌破 ${T}，月線會跌破季線（照規則的賣點）${px ? `｜現價離臨界價 ${pct(px / th.t - 1)}` : ''}`);
      thr = `<div class="phthr small"><b>賣點臨界價</b>：${say}</div>`; }
    return `<div class="phc" data-code="${esc(code)}">
      <div class="ph1">${kSvg(q)}<a class="phn" href="chart.html#${esc(code)}" data-phv="${esc(code)}" title="在這頁打開 K 線圖"><b>${esc(p.name)}</b> <span class="cd">${esc(code)}</span></a>
        <span class="tag phsig" style="background:${s[1]};color:#fff" title="這是下單當下記錄的（買進時系統有沒有出現買點），和下面導師的持股分類不同">買進時：${s[0]}</span><span class="grow"></span><button class="ghost small" data-phsell="${esc(code)}" data-sh="${sh}">賣出</button></div>
      <div class="ph2">
        <div><small>現價｜${old ? md(qd) : '今天'}</small><b class="${cls(chg)}">${fmt(px)}</b><span class="${cls(chg)}">${pct(chg, 2)}</span></div>
        <div class="phpl" title="（現價 × 股數 − 總成本）÷ 總成本；總成本含買進手續費，還沒扣賣出的手續費和證交稅"><small>目前損益</small><b class="${cls(pl)}">${pct(pl)}</b><span class="${cls(pl)}">${px ? (px * sh >= +p.cost ? '+' : '') + fmt(px * sh - +p.cost, 0) + ' 元' : '—'}</span></div>
        <div><small>股數｜平均成本</small><b>${fmt(sh, 0)}</b><span class="muted">${fmt(avg)}</span></div>
        <div title="從第一次模擬買進（${esc(md(String(p.first_buy || '').slice(0, 10)))}）的下一個交易日算到今天；今天有開盤就算一天"><small>持有</small>${days}</div>
        <div title="持有期間最高價 ÷ 你的平均成本 − 1：已收盤的日 K 取最高收盤，今天還沒收盤就和現價比、取高的；已含除權息還原"><small>持有期間最高曾賺</small>${pk}</div>
      </div>
      <div class="ph3">${starHtml(code)}<span class="lst"><i class="sdot" style="background:${st == null ? '#475569' : SCOL[st]}"></i>${st == null ? '—' : SNAME[st]}</span></div>
      ${realHtml(p, px)}${bs}${thr}
    </div>`;
  }
  // 帶入的真實持股（只有 shared/vimport.js MODE='price' 才有 import_px）：模擬成本是帶入那天的價格；你在券商的真實成本另外寫一行當參考。MODE='real'（目前）卡片成本就是真實成本，這行不顯示
  function realHtml(p, px) { if (!p.import_px) return ''; const A = O.account ? O.account() : null, I = A && A.imp, it = I && I.items ? I.items.find(x => x.code === p.code) : null;
    if (!it || it.realCost == null) return `<div class="phreal small muted">帶入的真實持股：模擬成本用 ${md(p.first_buy)} 的價格 ${fmt(p.import_px)}。</div>`;
    const avg = it.realCost / it.shares, sh = Math.min(+p.shares, it.shares), pl = px > 0 ? (px - avg) * sh : NaN;
    return `<div class="phreal small muted" title="只當參考，不算進模擬成績">帶入的真實持股：模擬成本用 ${md(p.first_buy)} 的價格 ${fmt(p.import_px)}｜你的真實成本均價 ${fmt(avg)}${Number.isFinite(pl) ? `，以現價算真實損益 <span class="${cls(pl)}">${pl >= 0 ? '+' : ''}${fmt(pl, 0)}</span>` : ''}（參考，不算進模擬成績）</div>`; }
  function inner() { const P = O.positions().filter(p => +p.shares > 0); return P.map(card).join(''); }
  // 持股總覽：和卡片同一個成本口徑（p.cost 含買進手續費）
  const sgn = v => (v > 0 ? '+' : '') + fmt(v, 0);
  function sumHtml() {
    const P = O.positions().filter(p => +p.shares > 0); if (!P.length) return ''; const Q = O.quotes(), t = now();
    let mv = 0, cost = 0, miss = 0, td = 0, tdBase = 0, tdN = 0, qdMax = '';
    for (const p of P) { const q = Q[p.code] || {}, sh = +p.shares, c = +p.cost, px = q.price > 0 ? q.price : c / sh; if (!(q.price > 0)) miss++;
      mv += px * sh; cost += c; const qd = dnorm(q.date); if (qd > qdMax) qdMax = qd; }
    // 今天持股損益：最新交易日的漲跌 × 股數；那天才買進的，用（現價 × 股數 − 成本）
    for (const p of P) { const q = Q[p.code] || {}, sh = +p.shares, c = +p.cost, qd = dnorm(q.date); if (!(q.price > 0) || !qdMax || qd !== qdMax) continue;
      const fb = String(p.first_buy || '').slice(0, 10);
      if (fb && fb >= qd) { td += q.price * sh - c; tdBase += c; tdN++; } else if (q.prev > 0) { td += (q.price - q.prev) * sh; tdBase += q.prev * sh; tdN++; } }
    const un = mv - cost, unp = cost > 0 ? un / cost : NaN, tdp = tdBase > 0 ? td / tdBase : NaN;
    const tdLab = !qdMax ? '今天持股損益' : qdMax === t.date ? '今天持股損益' : `${md(qdMax)} 持股損益`;
    const A = O.account ? O.account() : null; let rel = '';
    if (A && Number.isFinite(A.total) && Number.isFinite(A.start)) { const d = A.total - A.start, r = A.realized, gap = d - r - un;
      rel = `<br>總資產 ${fmt(A.total, 0)} ＝ 現金 ${fmt(A.cash, 0)} ＋ 持股市值 ${fmt(mv, 0)}${A.short ? ` ＋ 放空部位 ${fmt(A.short, 0)}` : ''}；總資產 − 起始資金 ＝ <b class="${cls(d)}">${sgn(d)}</b> ＝ 已實現 ${sgn(r)} ＋ 未實現 ${sgn(un)}${Math.abs(gap) >= 1 ? ` ＋ 其他 ${sgn(gap)}（放空部位等）` : ''}。`; }
    return `<div class="phsum">
      <div><small>持股市值</small><b>${fmt(mv, 0)}</b></div>
      <div><small>總成本</small><b>${fmt(cost, 0)}</b></div>
      <div class="phsu"><small>未實現損益</small><b class="${cls(un)}">${sgn(un)}</b><span class="${cls(un)}">${pct(unp, 2)}</span></div>
      <div><small>${tdLab}</small><b class="${cls(td)}">${tdN ? sgn(td) : '—'}</b><span class="${cls(td)}">${tdN ? pct(tdp, 2) : ''}</span></div>
    </div>${miss ? `<p class="muted small">有 ${miss} 檔查不到現價，先用成本價算。</p>` : ''}<details class="why small muted phsumn"><summary>未實現損益還沒扣賣出的手續費和證交稅。<span class="whyq">怎麼算？</span></summary><p>總成本＝買進金額＋買進手續費（和每張卡片的「目前損益」同一個口徑）；未實現損益＝持股市值 − 總成本，還沒扣賣出時的手續費和證交稅。${tdLab}＝每檔（最新價 − 前一天收盤）× 股數，當天才買的用（最新價 × 股數 − 成本）。${rel}</p></details>`;
  }
  function html(mid = '') { return `<div id="phsumw">${sumHtml()}</div>${mid}<div id="phold" class="phl">${inner()}</div>
    <p class="muted small phnote">規則狀態標籤、日／週三線星星（紅＝翻多、綠＝翻空）、K 棒狀態和自選股同一套；點股票名稱在這頁開 K 線圖，點標籤看說明。<br>「持有」從第一次模擬買進的下一個交易日算起（今天有開盤就算一天），另外寫日曆天。「持有期間最高曾賺」＝持有期間最高價（已收盤的日 K 取收盤價；今天還沒收盤就和現價比，取高的，寫「今天盤中（還沒收盤）」）÷ <b>你的模擬平均成本（含手續費）</b>，照規則「賺過 30%／50% 後」的賣法看這個；但規則本身是用<b>照規則的買進價</b>（買點隔天開盤價，標籤「買點在 M/D，還沒賣」寫的那個價）算，兩者不一定一樣。<br>名稱旁的「買進時：…」是下單當下系統記錄的（那時有沒有買點），和卡片下面導師的持股分類（突破持股／急跌持股／自己判斷）不同。</p>`; }
  let LAST = '', LASTS = '';
  function paint() { const sw = document.getElementById('phsumw'); if (sw) { const s = sumHtml(); if (s !== LASTS || !sw.childElementCount) { LASTS = s; sw.innerHTML = s; } }
    const el = document.getElementById('phold'); if (!el) return; const h = inner(); if (h === LAST && el.childElementCount) return; LAST = h; el.innerHTML = h; }

  function viewList() { return O.positions().filter(p => +p.shares > 0).map(p => ({ code: p.code, name: p.name })); }
  function init(opts) {
    O = opts;
    document.addEventListener('click', e => {
      const v = e.target.closest('[data-phv]'); if (v) { if (e.metaKey || e.ctrlKey || e.shiftKey || !G.StockViewer) return; e.preventDefault(); e.stopPropagation(); G.StockViewer.open(v.dataset.phv, viewList()); return; }
      const x = e.target.closest('[data-phx]'); if (x) { const c = x.dataset.phx; if (EXPL.has(c)) EXPL.delete(c); else EXPL.add(c); paint(); return; }
      const b = e.target.closest('[data-phsell]'); if (b) O.sell(b.dataset.phsell, +b.dataset.sh);
    }, true);
    document.addEventListener('keydown', e => { const x = e.target.closest && e.target.closest('[data-phx]'); if (x && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); x.click(); } });
    setInterval(tick, 15000); document.addEventListener('visibilitychange', () => tick());
  }
  // 畫完整頁後呼叫：馬上用手上的資料畫，缺的／過期的再讀
  function after() { LAST = ''; LASTS = ''; paint(); tick(true); }
  G.PaperHold = { init, html, after, repaint: () => { LAST = ''; LASTS = ''; paint(); }, _H: H };
})(window);
