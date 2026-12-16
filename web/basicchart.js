// 一般看盤的 K 線圖：紅黑 K、均線、布林通道、成交量、KD／MACD／RSI、三大法人、融資融券
// 這些都是公開的常見指標；互動（拖曳、縮放、點選）沿用 chart.js 的 Chart
(function (G) {
  const C = { bg: '#0e1520', grid: '#1c2633', axis: '#7b8796', up: '#ef4444', dn: '#22c55e', flat: '#cbd5e1', cross: 'rgba(255,255,255,.35)',
    ma: { 5: '#facc15', 10: '#38bdf8', 20: '#f472b6', 60: '#a3e635', 120: '#fb923c', 240: '#c084fc' }, bb: 'rgba(148,163,184,.7)',
    k: '#facc15', d: '#38bdf8', dif: '#facc15', sig: '#38bdf8', rsi6: '#facc15', rsi12: '#38bdf8', fi: '#f472b6', it: '#38bdf8', dl: '#facc15', mb: '#ef4444', sb: '#22c55e' };
  const fmt = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const MAS = [5, 10, 20, 60, 120, 240];
  // ---- 指標 ----
  const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
  const ema = (a, n) => { const k = 2 / (n + 1); const o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o.push(e); } return o; };
  function indicators(rows) {
    const C_ = rows.map(r => r.c), H = rows.map(r => r.h), L = rows.map(r => r.l), n = rows.length, X = {};
    for (const m of MAS) X['ma' + m] = sma(C_, m);
    { const m = X.ma20; X.bbU = []; X.bbL = []; for (let i = 0; i < n; i++) { if (i < 19) { X.bbU.push(NaN); X.bbL.push(NaN); continue; } let s = 0; for (let j = i - 19; j <= i; j++) s += (C_[j] - m[i]) ** 2; const sd = Math.sqrt(s / 20); X.bbU.push(m[i] + 2 * sd); X.bbL.push(m[i] - 2 * sd); } }
    { let k = 50, d = 50; X.K = []; X.D = []; for (let i = 0; i < n; i++) { const a = Math.max(0, i - 8); let hh = -Infinity, ll = Infinity; for (let j = a; j <= i; j++) { hh = Math.max(hh, H[j]); ll = Math.min(ll, L[j]); } const rsv = hh > ll ? (C_[i] - ll) / (hh - ll) * 100 : 50; k = k * 2 / 3 + rsv / 3; d = d * 2 / 3 + k / 3; X.K.push(i >= 8 ? k : NaN); X.D.push(i >= 8 ? d : NaN); } }
    { const e12 = ema(C_, 12), e26 = ema(C_, 26); X.DIF = C_.map((_, i) => e12[i] - e26[i]); X.SIG = ema(X.DIF, 9); X.OSC = X.DIF.map((v, i) => v - X.SIG[i]); for (let i = 0; i < Math.min(n, 33); i++) { X.DIF[i] = X.SIG[i] = X.OSC[i] = NaN; } }
    const rsi = p => { const o = []; let up = 0, dn = 0; for (let i = 0; i < n; i++) { if (!i) { o.push(NaN); continue; } const ch = C_[i] - C_[i - 1]; const u = Math.max(ch, 0), w = Math.max(-ch, 0); if (i <= p) { up += u / p; dn += w / p; } else { up = (up * (p - 1) + u) / p; dn = (dn * (p - 1) + w) / p; } o.push(i < p ? NaN : dn === 0 ? 100 : 100 - 100 / (1 + up / dn)); } return o; };
    X.RSI6 = rsi(6); X.RSI12 = rsi(12);
    return X;
  }

  function BasicChart(canvas, onPick) { G.Chart.call(this, canvas, onPick); this.opt = BasicChart.load(); }
  BasicChart.prototype = Object.create(G.Chart.prototype);
  BasicChart.DEF = { ma: [5, 20, 60], bb: false, sub1: 'kd', sub2: 'inst', inst: 'all' };
  BasicChart.load = () => { try { return { ...BasicChart.DEF, ...JSON.parse(localStorage.getItem('basicOpt') || '{}') }; } catch (e) { return { ...BasicChart.DEF }; } };
  BasicChart.prototype.setOpt = function (o) { Object.assign(this.opt, o); try { localStorage.setItem('basicOpt', JSON.stringify(this.opt)); } catch (e) {} this.draw(); this._emit(); };
  BasicChart.prototype.set = function (data) { data.X = indicators(data.rows); G.Chart.prototype.set.call(this, data); };

  BasicChart.prototype._layout = function (W, H) {
    const top = 8, axisH = 22, padR = 64, gap = 8, hasChips = !!(this.data && this.data.chips);
    const avail = H - top - axisH; const mainH = Math.round(avail * (hasChips ? 0.46 : 0.56)); const rest = avail - mainH - gap * (hasChips ? 3 : 2);
    const vH = Math.round(rest * (hasChips ? 0.26 : 0.45)), s1 = Math.round(rest * (hasChips ? 0.3 : 0.55)), s2 = rest - vH - s1;
    let y = top; const P = {}; P.main = [y, y + mainH]; y += mainH + gap; P.vol = [y, y + vH]; y += vH + gap; P.s1 = [y, y + s1]; y += s1; if (hasChips) { y += gap; P.s2 = [y, y + s2]; }
    return { P, x0: 6, x1: W - padR, axisY: H - axisH };
  };

  BasicChart.prototype.draw = function () {
    const cv = this.cv, dpr = window.devicePixelRatio || 1; const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = this.ctx; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = C.bg; g.fillRect(0, 0, W, H); if (!this.data) return;
    const { rows, X, chips } = this.data, O = this.opt; const lay = this._layout(W, H); this.lay = lay;
    const a = Math.max(0, this.end - this.n), b = this.end; const bw = (lay.x1 - lay.x0) / (b - a); this.view = { a, b, bw };
    const Xp = i => lay.x0 + (i - a + 0.5) * bw; g.font = '11px system-ui, -apple-system, "Noto Sans TC", sans-serif';
    const line = (vals, color, Y, w = 1.2) => { g.strokeStyle = color; g.lineWidth = w; g.beginPath(); let on = false; for (let i = a; i < b; i++) { const v = vals[i]; if (!Number.isFinite(v)) { on = false; continue; } const x = Xp(i), y = Y(v); on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; } g.stroke(); };
    const lab = (y, t, color) => { g.fillStyle = color || C.axis; g.textAlign = 'left'; g.fillText(t, lay.x1 + 6, y); };
    const ghost = this.data.ghostFrom ?? Infinity;
    // 主圖
    const [m0, m1] = lay.P.main; let lo = Infinity, hi = -Infinity;
    for (let i = a; i < b; i++) { lo = Math.min(lo, rows[i].l); hi = Math.max(hi, rows[i].h); for (const m of O.ma) { const v = X['ma' + m][i]; if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } if (O.bb && Number.isFinite(X.bbU[i])) { lo = Math.min(lo, X.bbL[i]); hi = Math.max(hi, X.bbU[i]); } }
    const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad; const Y = v => m1 - (v - lo) / (hi - lo) * (m1 - m0);
    this._grid(g, lay, m0, m1, lo, hi, Y, v => fmt(v, v >= 1000 ? 0 : 2));
    if (O.bb) { line(X.bbU, C.bb, Y, 1); line(X.bbL, C.bb, Y, 1); }
    const colOf = i => { const r = rows[i], p = rows[i - 1]; return r.c > r.o ? C.up : r.c < r.o ? C.dn : p ? (r.c > p.c ? C.up : r.c < p.c ? C.dn : C.flat) : C.flat; };
    for (let i = a; i < b; i++) { const r = rows[i], x = Xp(i), col = colOf(i); g.globalAlpha = i >= ghost ? 0.5 : 1; g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(Math.round(x) + .5, Y(r.h)); g.lineTo(Math.round(x) + .5, Y(r.l)); g.stroke();
      const y1 = Y(Math.max(r.o, r.c)), y2 = Y(Math.min(r.o, r.c)), w = Math.max(1, bw * 0.7); g.fillRect(x - w / 2, y1, w, Math.max(1, y2 - y1)); }
    g.globalAlpha = 1; for (const m of O.ma) line(X['ma' + m], C.ma[m], Y);
    // 圖例
    { let x = lay.x0 + 4; const i = this.pick ?? b - 1; g.textAlign = 'left'; for (const m of O.ma) { const t = `MA${m} ${fmt((v => rows[b - 1].fa > 0 ? v / rows[b - 1].fa : v + (rows[b - 1].adj || 0))(X['ma' + m][i]), X['ma' + m][i] >= 1000 ? 0 : 2)}`; g.fillStyle = C.ma[m]; g.fillText(t, x, m0 + 12); x += g.measureText(t).width + 10; } }
    // 成交量
    { const [v0, v1] = lay.P.vol; let mv = 0; for (let i = a; i < b; i++) mv = Math.max(mv, rows[i].v); mv = mv || 1; const V5 = sma(rows.map(r => r.v), 5), V20 = sma(rows.map(r => r.v), 20);
      g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(lay.x0, v0, lay.x1 - lay.x0, v1 - v0);
      for (let i = a; i < b; i++) { const r = rows[i], p = rows[i - 1]; g.fillStyle = p && r.c < p.c ? C.dn : C.up; g.globalAlpha = i >= ghost ? 0.4 : 0.85; const h = r.v / mv * (v1 - v0 - 4); g.fillRect(Xp(i) - Math.max(1, bw * 0.7) / 2, v1 - h, Math.max(1, bw * 0.7), h); }
      g.globalAlpha = 1; const Yv = v => v1 - v / mv * (v1 - v0 - 4); line(V5, C.ma[5], Yv, 1); line(V20, C.ma[20], Yv, 1);
      const i = this.pick ?? b - 1; lab(v0 + 12, '成交量'); lab(v0 + 26, `${fmt(rows[i].v / 1000, 0)} 張`, '#cfd6df'); }
    // 副圖 1：KD／MACD／RSI
    { const [s0, s1] = lay.P.s1; g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(lay.x0, s0, lay.x1 - lay.x0, s1 - s0); const i = this.pick ?? b - 1;
      if (O.sub1 === 'macd') { let m = 0; for (let k = a; k < b; k++) for (const v of [X.DIF[k], X.SIG[k], X.OSC[k]]) if (Number.isFinite(v)) m = Math.max(m, Math.abs(v)); m = m || 1; const mid = (s0 + s1) / 2, Yz = v => mid - v / m * ((s1 - s0) / 2 - 3);
        g.strokeStyle = C.grid; g.beginPath(); g.moveTo(lay.x0, mid); g.lineTo(lay.x1, mid); g.stroke();
        for (let k = a; k < b; k++) { const v = X.OSC[k]; if (!Number.isFinite(v)) continue; g.fillStyle = v >= 0 ? C.up : C.dn; const y = Yz(v); g.fillRect(Xp(k) - Math.max(1, bw * 0.5) / 2, Math.min(y, mid), Math.max(1, bw * 0.5), Math.abs(y - mid)); }
        line(X.DIF, C.dif, Yz); line(X.SIG, C.sig, Yz); lab(s0 + 12, 'MACD'); lab(s0 + 26, `DIF ${fmt(X.DIF[i])}`, C.dif); lab(s0 + 40, `MACD ${fmt(X.SIG[i])}`, C.sig);
      } else { const keys = O.sub1 === 'rsi' ? [['RSI6', C.rsi6], ['RSI12', C.rsi12]] : [['K', C.k], ['D', C.d]]; const Yp = v => s1 - 3 - v / 100 * (s1 - s0 - 6);
        g.strokeStyle = C.grid; g.setLineDash([3, 3]); for (const v of O.sub1 === 'rsi' ? [30, 70] : [20, 80]) { g.beginPath(); g.moveTo(lay.x0, Yp(v)); g.lineTo(lay.x1, Yp(v)); g.stroke(); } g.setLineDash([]);
        keys.forEach(([k, c]) => line(X[k], c, Yp)); lab(s0 + 12, O.sub1 === 'rsi' ? 'RSI' : 'KD'); keys.forEach(([k, c], j) => lab(s0 + 26 + j * 14, `${k} ${fmt(X[k][i], 1)}`, c)); } }
    // 副圖 2：三大法人／融資融券
    if (lay.P.s2) { const [s0, s1] = lay.P.s2; g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(lay.x0, s0, lay.x1 - lay.x0, s1 - s0); const i = this.pick ?? b - 1; const ci = chips[i];
      if (O.sub2 === 'margin') { const ser = k => chips.map(c => c && c[k] != null ? c[k] : NaN); const mb = ser(3), sbv = ser(4);
        const rng = v => { let l = Infinity, h = -Infinity; for (let k = a; k < b; k++) if (Number.isFinite(v[k])) { l = Math.min(l, v[k]); h = Math.max(h, v[k]); } return h > l ? [l, h] : [l - 1, h + 1]; };
        const [la, ha] = rng(mb), [lb, hb] = rng(sbv); line(mb, C.mb, v => s1 - 3 - (v - la) / (ha - la) * (s1 - s0 - 6)); line(sbv, C.sb, v => s1 - 3 - (v - lb) / (hb - lb) * (s1 - s0 - 6));
        lab(s0 + 12, '融資融券'); lab(s0 + 26, `資 ${ci && ci[3] != null ? fmt(ci[3], 0) : '—'}`, C.mb); lab(s0 + 40, `券 ${ci && ci[4] != null ? fmt(ci[4], 0) : '—'}`, C.sb);
      } else { // 三大法人：長條＝買賣超（張），灰線＝股價
        const K = O.inst || 'all', NM = { all: '三大法人', fi: '外資', it: '投信', dl: '自營商' }, idxK = { fi: 0, it: 1, dl: 2 }[K];
        const val = chips.map(c => !c ? NaN : K === 'all' ? (c[0] || 0) + (c[1] || 0) + (c[2] || 0) : (c[idxK] ?? NaN));
        let m = 0; for (let k = a; k < b; k++) if (Number.isFinite(val[k])) m = Math.max(m, Math.abs(val[k])); m = m || 1;
        const mid = (s0 + s1) / 2, Yz = v => mid - v / m * ((s1 - s0) / 2 - 3); g.strokeStyle = C.grid; g.beginPath(); g.moveTo(lay.x0, mid); g.lineTo(lay.x1, mid); g.stroke();
        for (let k = a; k < b; k++) { const v = val[k]; if (!Number.isFinite(v)) continue; g.fillStyle = v >= 0 ? C.up : C.dn; const y = Yz(v); g.fillRect(Xp(k) - Math.max(1, bw * 0.6) / 2, Math.min(y, mid), Math.max(1, bw * 0.6), Math.max(1, Math.abs(y - mid))); }
        { let lo2 = Infinity, hi2 = -Infinity; for (let k = a; k < b; k++) { lo2 = Math.min(lo2, rows[k].c); hi2 = Math.max(hi2, rows[k].c); } if (hi2 <= lo2) hi2 = lo2 + 1; line(rows.map(r => r.c), 'rgba(226,232,240,.75)', v => s1 - 4 - (v - lo2) / (hi2 - lo2) * (s1 - s0 - 8), 1.2); }
        lab(s0 + 12, NM[K] + '(張)'); lab(s0 + 26, Number.isFinite(val[i]) ? fmt(val[i], 0) : '—', Number.isFinite(val[i]) && val[i] < 0 ? C.dn : C.up); lab(s0 + 40, '灰線＝股價', C.axis); } }
    // 時間軸
    { g.fillStyle = C.axis; g.textAlign = 'center'; let lastM = null; if (!this.data.blind) for (let i = a; i < b; i++) { const m = rows[i].d.slice(0, 7); if (m !== lastM) { if (lastM) { const x = Xp(i) - bw / 2; g.fillText(+m.slice(5) === 1 ? m.slice(0, 4) : String(+m.slice(5)) + '月', x, lay.axisY + 15); g.strokeStyle = C.grid; g.beginPath(); g.moveTo(Math.round(x) + .5, lay.P.main[0]); g.lineTo(Math.round(x) + .5, lay.axisY); g.stroke(); } lastM = m; } } }
    if (Number.isFinite(ghost) && ghost >= a && ghost < b) { const x = Xp(ghost) - bw / 2; g.strokeStyle = '#94a3b8'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x, lay.P.main[0]); g.lineTo(x, lay.axisY); g.stroke(); g.setLineDash([]); }
    // 十字線
    if (this.pick != null && this.pick >= a && this.pick < b) { const x = Xp(this.pick); g.strokeStyle = C.cross; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(Math.round(x) + .5, lay.P.main[0]); g.lineTo(Math.round(x) + .5, lay.axisY); g.stroke(); g.setLineDash([]);
      const r = rows[this.pick]; const y = Y(r.c); g.fillStyle = '#334155'; g.fillRect(lay.x1 + 2, y - 9, 60, 18); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(fmt(r.rc, r.rc >= 1000 ? 0 : 2), lay.x1 + 6, y + 4); }
  };
  // 工具列（勾均線、布林、切換副圖）
  BasicChart.toolbar = function (chart, hasChips) {
    const O = chart.opt; const box = document.createElement('div'); box.className = 'bctool';
    const draw = () => { box.innerHTML = `<span class="bcg">${MAS.map(m => `<button class="ghost small ${O.ma.includes(m) ? 'on' : ''}" data-ma="${m}" style="${O.ma.includes(m) ? `border-color:${C.ma[m]};color:${C.ma[m]}` : ''}">${m}日</button>`).join('')}<button class="ghost small ${O.bb ? 'on' : ''}" data-bb="1">布林</button></span>
      <span class="bcg">${[['kd', 'KD'], ['macd', 'MACD'], ['rsi', 'RSI']].map(([k, t]) => `<button class="ghost small ${O.sub1 === k ? 'on' : ''}" data-s1="${k}">${t}</button>`).join('')}</span>
      ${hasChips ? `<span class="bcg">${[['inst', '法人'], ['margin', '融資融券']].map(([k, t]) => `<button class="ghost small ${O.sub2 === k ? 'on' : ''}" data-s2="${k}">${t}</button>`).join('')}</span>${O.sub2 === 'inst' ? `<span class="bcg">${[['all', '三大法人'], ['fi', '外資'], ['it', '投信'], ['dl', '自營商']].map(([k, t]) => `<button class="ghost small ${(O.inst || 'all') === k ? 'on' : ''}" data-inst="${k}">${t}</button>`).join('')}</span>` : ''}` : ''}`; };
    draw(); box.onclick = e => { const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.ma) { const m = +t.dataset.ma; const ma = O.ma.includes(m) ? O.ma.filter(x => x !== m) : [...O.ma, m].sort((x, y) => x - y); chart.setOpt({ ma }); }
      if (t.dataset.bb) chart.setOpt({ bb: !O.bb }); if (t.dataset.s1) chart.setOpt({ sub1: t.dataset.s1 }); if (t.dataset.s2) chart.setOpt({ sub2: t.dataset.s2 }); if (t.dataset.inst) chart.setOpt({ inst: t.dataset.inst }); draw(); if (chart.onOpt) chart.onOpt(); };
    return box;
  };
  // 點選某天時顯示的文字
  BasicChart.info = function (data, i) { const r = data.rows[i], p = data.rows[i - 1], c = data.chips && data.chips[i]; const chg = p ? r.rc / p.rc - 1 : NaN;
    return `開 ${fmt(r.ro)} 高 ${fmt(r.rh)} 低 ${fmt(r.rl)} 收 ${fmt(r.rc)}${Number.isFinite(chg) ? `（${chg >= 0 ? '+' : ''}${(chg * 100).toFixed(2)}%）` : ''}　量 ${fmt(r.v / 1000, 0)} 張${c && c[0] != null ? `　法人 外 ${fmt(c[0], 0)}／投 ${fmt(c[1], 0)}／自 ${fmt(c[2], 0)}` : ''}${c && c[3] != null ? `　資 ${fmt(c[3], 0)}／券 ${fmt(c[4], 0)}` : ''}`; };
  // 籌碼表（最近 n 天，新的在上）：法人買賣超或資券餘額，和看盤軟體一樣
  BasicChart.chipTable = function (data, n = 20, which = 'inst', dateLbl = d => d.slice(5).replace('-', '/')) {
    const { rows, chips } = data; if (!chips) return ''; const cl = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : ''; const f0 = v => v == null || !Number.isFinite(v) ? '—' : fmt(v, 0);
    const out = []; for (let i = rows.length - 1; i >= 0 && out.length < n; i--) { const c = chips[i]; if (!c) continue; const p = chips[i - 1];
      if (which === 'margin') { const dm = p && c[3] != null && p[3] != null ? c[3] - p[3] : null, ds = p && c[4] != null && p[4] != null ? c[4] - p[4] : null;
        out.push(`<tr><td>${dateLbl(rows[i].d)}</td><td>${f0(c[3])}</td><td class="${cl(dm)}">${dm == null ? '—' : (dm > 0 ? '+' : '') + f0(dm)}</td><td>${f0(c[4])}</td><td class="${cl(ds)}">${ds == null ? '—' : (ds > 0 ? '+' : '') + f0(ds)}</td></tr>`); }
      else { const t = (c[0] || 0) + (c[1] || 0) + (c[2] || 0); out.push(`<tr><td>${dateLbl(rows[i].d)}</td><td class="${cl(c[0])}">${f0(c[0])}</td><td class="${cl(c[1])}">${f0(c[1])}</td><td class="${cl(c[2])}">${f0(c[2])}</td><td class="${cl(t)}"><b>${f0(t)}</b></td></tr>`); } }
    if (!out.length) return '<p class="muted small">這段期間還沒有籌碼資料。</p>';
    return `<div class="scroll"><table class="tbl ctbl">${which === 'margin' ? '<tr><th>日期</th><th>融資餘額</th><th>增減</th><th>融券餘額</th><th>增減</th></tr>' : '<tr><th>日期</th><th>外資</th><th>投信</th><th>自營商</th><th>三大法人</th></tr>'}${out.join('')}</table></div><p class="muted small">單位：張。${which === 'margin' ? '融資增加代表散戶借錢買進變多，融券增加代表放空變多。' : '紅色是買超、綠色是賣超。'}</p>`;
  };
  BasicChart.indicators = indicators;
  G.BasicChart = BasicChart;
})(window);
