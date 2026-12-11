// 畫圖：主圖（K 線＋大盤線＋買賣點）、趨勢、資金、動能
// 互動：拖曳左右移動、滾輪／雙指縮放、滑鼠移動或手指點按顯示當日資訊
(function (G) {
  const C = {
    bg: '#0e1520', grid: '#1c2633', axis: '#7b8796', text: '#cfd6df',
    up: '#ef4444', dn: '#22c55e', idx: '#8a9bc4',
    trendUp: 'rgba(248,113,113,.55)', trendDn: 'rgba(52,211,153,.55)', trendLine: '#e5e7eb',
    flowUp: '#f4b740', flowDn: '#5b9cf2', mom: '#c084fc',
    state: ['#ef4444', '#f59e0b', '#38bdf8', '#22c55e'], cross: 'rgba(255,255,255,.35)'
  };
  const fmt = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';

  function Chart(canvas, onPick) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.onPick = onPick;
    this.data = null; this.n = 120; this.end = 0; this.pick = null;
    canvas.addEventListener('contextmenu', e => e.preventDefault()); canvas.addEventListener('selectstart', e => e.preventDefault());
    this._bind(); new ResizeObserver(() => this.draw()).observe(canvas);
  }

  Chart.prototype.set = function (data) { // data: {rows, L, idx}
    this.data = data; this.end = data.rows.length; this.n = Math.min(this.cv.clientWidth < 640 ? 60 : 120, data.rows.length); this.pick = data.rows.length - 1; this.draw(); this._emit();
  };

  Chart.prototype._layout = function (W, H) {
    const top = 8, axisH = 22, padR = 64;
    const avail = H - top - axisH;
    const mainH = Math.round(avail * 0.52), gap = 10;
    const rest = avail - mainH - gap * 3;
    const tH = Math.round(rest * 0.36), fH = Math.round(rest * 0.32), mH = rest - tH - fH;
    let y = top; const P = {};
    P.main = [y, y + mainH]; y += mainH + gap;
    P.trend = [y, y + tH]; y += tH + gap;
    P.flow = [y, y + fH]; y += fH + gap;
    P.mom = [y, y + mH]; y += mH;
    return { P, x0: 6, x1: W - padR, axisY: H - axisH };
  };

  Chart.prototype.draw = function () {
    const cv = this.cv, dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = this.ctx; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
    if (!this.data) return;
    const { rows, L, idx } = this.data;
    const lay = this._layout(W, H); this.lay = lay;
    const a = Math.max(0, this.end - this.n), b = this.end; // 可見範圍 [a,b)
    const bw = (lay.x1 - lay.x0) / (b - a); this.view = { a, b, bw };
    const X = i => lay.x0 + (i - a + 0.5) * bw;
    g.font = '11px system-ui, -apple-system, "Noto Sans TC", sans-serif';

    // ---- 主圖 ----
    const [m0, m1] = lay.P.main;
    let lo = Infinity, hi = -Infinity;
    for (let i = a; i < b; i++) { lo = Math.min(lo, rows[i].l); hi = Math.max(hi, rows[i].h); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const Y = v => m1 - (v - lo) / (hi - lo) * (m1 - m0);
    this._grid(g, lay, m0, m1, lo, hi, Y, v => fmt(v, v >= 1000 ? 0 : 2));
    // 大盤線：把可見期間的加權指數縮放到價格區間的上半部，只看形狀
    const iv = []; for (let i = a; i < b; i++) if (idx[i] > 0) iv.push(idx[i]);
    if (iv.length > 1) {
      const il = Math.min(...iv), ih = Math.max(...iv), yl = m0 + (m1 - m0) * 0.55, yh = m0 + (m1 - m0) * 0.06;
      g.strokeStyle = C.idx; g.lineWidth = 1.2; g.setLineDash([4, 3]); g.beginPath(); let st = false;
      for (let i = a; i < b; i++) { if (!(idx[i] > 0)) continue; const y = yl - (idx[i] - il) / (ih - il || 1) * (yl - yh); st ? g.lineTo(X(i), y) : g.moveTo(X(i), y); st = true; }
      g.stroke(); g.setLineDash([]);
    }
    // 26 日均線（細線）
    g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1; g.beginPath(); let st = false;
    for (let i = a; i < b; i++) { const v = L.m26[i]; if (!Number.isFinite(v)) continue; st ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)); st = true; } g.stroke();
    // K 線：顏色＝多空狀態（多頭強紅、多頭整理橘、空頭反彈藍、空頭綠）；資料不足時灰色
    const cw = Math.max(1, Math.min(14, bw * 0.66));
    for (let i = a; i < b; i++) {
      const r = rows[i], s0 = L.state[i], col = r.ghost ? (r.c >= r.o ? '#f87171' : '#4ade80') : s0 == null ? '#64748b' : C.state[s0], x = X(i);
      g.globalAlpha = r.ghost ? 0.45 : 1;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(Math.round(x) + .5, Y(r.h)); g.lineTo(Math.round(x) + .5, Y(r.l)); g.stroke();
      const y1 = Y(Math.max(r.o, r.c)), y2 = Y(Math.min(r.o, r.c));
      g.fillRect(x - cw / 2, y1, cw, Math.max(1, y2 - y1));
      g.globalAlpha = 1;
    }
    // 模擬區：虛線分隔＋標示
    const GF = this.data.ghostFrom; if (GF != null && GF >= a && GF < b) { const xg = X(GF) - bw / 2; g.strokeStyle = '#38bdf8'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(xg, m0); g.lineTo(xg, lay.axisY); g.stroke(); g.setLineDash([]); g.fillStyle = '#38bdf8'; g.font = 'bold 12px system-ui'; g.fillText('模擬（歷史相似走勢）▶', xg + 6, m0 + 14); g.font = '11px system-ui, -apple-system, "Noto Sans TC", sans-serif'; }
    // 一般買賣點（三條線短線翻多／翻空）：小而淡——回測顯示它們本身沒有比隨機好
    for (let i = a; i < b; i++) {
      const s = L.sig[i]; if (!s) continue; const x = X(i), rad = Math.max(2, Math.min(3.2, bw * 0.22));
      g.beginPath(); g.globalAlpha = 0.6;
      if (s === 'buy') { g.fillStyle = C.up; g.arc(x, Y(rows[i].l) + 7, rad, 0, 7); g.fill(); }
      else { g.strokeStyle = C.dn; g.lineWidth = 1.3; g.arc(x, Y(rows[i].h) - 7, rad, 0, 7); g.stroke(); }
      g.globalAlpha = 1;
    }
    // 短線回測買點（A／B／P，隔天開盤買、漲 3～5% 停利）：空心小三角形
    const RS = this.data.rules || {}, SW = this.data.swing || {};
    for (let i = a; i < b; i++) {
      const sg = RS[rows[i].d]; if (!sg || SW[rows[i].d]) continue; const x = X(i), sz = Math.max(4, Math.min(6, bw * 0.4)), y = Y(rows[i].l) + 12 + (L.sig[i] === 'buy' ? 6 : 0);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - sz, y + sz * 1.6); g.lineTo(x + sz, y + sz * 1.6); g.closePath(); g.strokeStyle = '#fb923c'; g.lineWidth = 1.5; g.stroke();
    }
    // 賣點（回測有效的風險警示）：綠色倒三角＋「賣」，在 K 線上方
    const SL = this.data.sells; if (SL) for (let i = a; i < b; i++) {
      const t = SL[rows[i].d]; if (!t) continue; const x = X(i), sz = Math.max(7, Math.min(11, bw * 0.7)), y = Y(rows[i].h) - 10 - (L.sig[i] === 'sell' ? 6 : 0);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - sz, y - sz * 1.6); g.lineTo(x + sz, y - sz * 1.6); g.closePath();
      g.fillStyle = '#16a34a'; g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = `bold ${Math.round(sz * 0.85)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('賣', x, y - sz * 1.05); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }
    // 上班族波段買點（13:00 尾盤買、抱 40 個交易日）：大紅實心三角形＋「波」
    for (let i = a; i < b; i++) {
      const sg = SW[rows[i].d]; if (!sg) continue; const x = X(i), sz = Math.max(8, Math.min(12, bw * 0.75)), y = Y(rows[i].l) + 12 + (L.sig[i] === 'buy' ? 6 : 0);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - sz, y + sz * 1.7); g.lineTo(x + sz, y + sz * 1.7); g.closePath();
      g.fillStyle = '#ff1f1f'; g.strokeStyle = '#fff'; g.lineWidth = 1.4; g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = `bold ${Math.round(sz * 0.9)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('波', x, y + sz * 1.15); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }

    // ---- 趨勢（面積） ----
    this._sub(g, lay, 'trend', '趨勢', L.trend, a, b, X, (vals, Yz, z) => {
      for (const sgn of [1, -1]) {
        g.fillStyle = sgn > 0 ? C.trendUp : C.trendDn; g.beginPath(); g.moveTo(X(a), z);
        for (let i = a; i < b; i++) { const v = vals[i]; g.lineTo(X(i), Yz(Number.isFinite(v) && Math.sign(v) === sgn ? v : 0)); }
        g.lineTo(X(b - 1), z); g.closePath(); g.fill();
      }
      g.strokeStyle = C.trendLine; g.lineWidth = 1; g.beginPath(); let s2 = false;
      for (let i = a; i < b; i++) { const v = vals[i]; if (!Number.isFinite(v)) continue; s2 ? g.lineTo(X(i), Yz(v)) : g.moveTo(X(i), Yz(v)); s2 = true; } g.stroke();
    });
    // ---- 資金（細柱） ----
    this._sub(g, lay, 'flow', '資金', L.flow, a, b, X, (vals, Yz, z) => {
      const w = Math.max(1, Math.min(6, bw * 0.4));
      for (let i = a; i < b; i++) { const v = vals[i]; if (!Number.isFinite(v)) continue; g.fillStyle = v >= 0 ? C.flowUp : C.flowDn; const y = Yz(v); g.fillRect(X(i) - w / 2, Math.min(y, z), w, Math.max(1, Math.abs(y - z))); }
    });
    // ---- 動能（曲線） ----
    this._sub(g, lay, 'mom', '動能', L.mom, a, b, X, (vals, Yz) => {
      g.strokeStyle = C.mom; g.lineWidth = 1.6; g.beginPath(); let s2 = false;
      for (let i = a; i < b; i++) { const v = vals[i]; if (!Number.isFinite(v)) continue; s2 ? g.lineTo(X(i), Yz(v)) : g.moveTo(X(i), Yz(v)); s2 = true; } g.stroke();
    });

    // ---- 日期軸 ----
    g.fillStyle = C.axis; g.textAlign = 'center';
    let lastM = null;
    const TFX = this.data.tf; // 分 K：換日時標日期（1 分 K 標整點）；週 K：每季標一次
    if (TFX && TFX !== 'w') { let last = null; for (let i = a; i < b; i++) { const d = rows[i].d; const key = TFX === '1m' ? d.slice(11, 13) : d.slice(5, 10); if (key !== last) { if (last != null) { const x = X(i) - bw / 2; g.fillText(TFX === '1m' ? key + ':00' : key.replace('-', '/'), x, lay.axisY + 15); g.fillStyle = C.grid; g.fillRect(x, lay.P.main[0], 1, lay.axisY - lay.P.main[0]); g.fillStyle = C.axis; } last = key; } } }
    else if (TFX === 'w') { let last = null; for (let i = a; i < b; i++) { const m = rows[i].d.slice(0, 7); const q = m.slice(0, 4) + 'Q' + Math.ceil(+m.slice(5) / 3); if (q !== last) { if (last != null && /Q1|Q3/.test(q)) { const x = X(i) - bw / 2; g.fillText(q.endsWith('Q1') ? q.slice(0, 4) : '7月', x, lay.axisY + 15); g.fillStyle = C.grid; g.fillRect(x, lay.P.main[0], 1, lay.axisY - lay.P.main[0]); g.fillStyle = C.axis; } last = q; } } }
    else if (!this.data.blind) for (let i = a; i < b; i++) { const m = rows[i].d.slice(0, 7); if (m !== lastM) { if (lastM) { const x = X(i) - bw / 2; g.fillText(+m.slice(5) === 1 ? m.slice(0, 4) : String(+m.slice(5)) + '月', x, lay.axisY + 15); g.fillStyle = C.grid; g.fillRect(x, lay.P.main[0], 1, lay.axisY - lay.P.main[0]); g.fillStyle = C.axis; } lastM = m; } }

    // ---- 十字線 ----
    if (this.pick != null && this.pick >= a && this.pick < b) {
      const x = X(this.pick); g.strokeStyle = C.cross; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(Math.round(x) + .5, lay.P.main[0]); g.lineTo(Math.round(x) + .5, lay.axisY); g.stroke(); g.setLineDash([]);
      const r = rows[this.pick]; const y = Y(r.c);
      g.fillStyle = '#334155'; g.fillRect(lay.x1 + 2, y - 9, 60, 18); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(fmt(r.rc, r.rc >= 1000 ? 0 : 2), lay.x1 + 6, y + 4);
    }
  };

  Chart.prototype._grid = function (g, lay, y0, y1, lo, hi, Y, lab) {
    const step = niceStep((hi - lo) / 5);
    g.strokeStyle = C.grid; g.fillStyle = C.axis; g.lineWidth = 1; g.textAlign = 'left';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Math.round(Y(v)) + .5; g.beginPath(); g.moveTo(lay.x0, y); g.lineTo(lay.x1, y); g.stroke(); g.fillText(lab(v + this.data.rows[this.end - 1].adj), lay.x1 + 6, y + 4); }
  };

  Chart.prototype._sub = function (g, lay, key, title, vals, a, b, X, paint) {
    const [y0, y1] = lay.P[key];
    let m = 0; for (let i = a; i < b; i++) if (Number.isFinite(vals[i])) m = Math.max(m, Math.abs(vals[i]));
    m = m || 1; const mid = (y0 + y1) / 2, half = (y1 - y0) / 2 - 3;
    const Yz = v => mid - v / m * half;
    g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(lay.x0, y0, lay.x1 - lay.x0, y1 - y0);
    g.strokeStyle = C.grid; g.beginPath(); g.moveTo(lay.x0, Math.round(mid) + .5); g.lineTo(lay.x1, Math.round(mid) + .5); g.stroke();
    paint(vals, Yz, mid);
    g.fillStyle = C.axis; g.textAlign = 'left'; g.fillText(title, lay.x1 + 6, y0 + 12);
  };

  function niceStep(s) { const p = Math.pow(10, Math.floor(Math.log10(s))); const f = s / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; }

  Chart.prototype._idxAt = function (x) { const v = this.view, lay = this.lay; if (!v) return null; const i = Math.floor((x - lay.x0) / v.bw) + v.a; return Math.max(v.a, Math.min(v.b - 1, i)); };
  Chart.prototype._emit = function () { if (this.onPick && this.data && this.pick != null) this.onPick(this.pick); };
  Chart.prototype.zoom = function (f, cx) {
    if (!this.data) return; const N = this.data.rows.length; const old = this.n;
    const n = Math.max(20, Math.min(N, Math.round(old * f))); if (n === old) return;
    const v = this.view; const anchor = cx != null ? this._idxAt(cx) : this.end - 1; const frac = (anchor - v.a) / old;
    let a = Math.round(anchor - frac * n); a = Math.max(0, Math.min(N - n, a)); this.n = n; this.end = a + n; this.draw();
  };
  Chart.prototype.pan = function (bars) { if (!this.data) return; const N = this.data.rows.length; this.end = Math.max(this.n, Math.min(N, Math.round(this.end - bars))); this.draw(); };
  Chart.prototype.step = function (d) { if (!this.data) return; const N = this.data.rows.length; this.pick = Math.max(0, Math.min(N - 1, (this.pick ?? N - 1) + d)); const v = this.view; if (this.pick < v.a) this.pan(v.a - this.pick); if (this.pick >= v.b) this.pan(-(this.pick - v.b + 1)); this.draw(); this._emit(); };

  Chart.prototype._bind = function () {
    const cv = this.cv; const pts = new Map(); let dragX = null, moved = 0, pinch = null;
    const rel = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); moved = 0; if (pts.size === 1) dragX = rel(e).x; if (pts.size === 2) { const [p, q] = [...pts.values()]; pinch = { d: Math.abs(p.x - q.x) || 1, n: this.n }; } });
    cv.addEventListener('pointermove', e => {
      const p = rel(e);
      if (pts.has(e.pointerId)) {
        pts.set(e.pointerId, p);
        if (pts.size === 2 && pinch) { const [u, w] = [...pts.values()]; const d = Math.abs(u.x - w.x) || 1; const target = Math.round(pinch.n * pinch.d / d); this.zoom(target / this.n, (u.x + w.x) / 2); return; }
        if (dragX != null && this.view) { const dx = p.x - dragX; moved += Math.abs(dx); if (Math.abs(dx) >= this.view.bw) { const bars = Math.trunc(dx / this.view.bw); this.pan(bars); dragX += bars * this.view.bw; } }
      } else if (e.pointerType === 'mouse') { this.pick = this._idxAt(p.x); this.draw(); this._emit(); }
    });
    const up = e => { const p = rel(e); if (pts.has(e.pointerId) && moved < 6 && pts.size === 1) { this.pick = this._idxAt(p.x); this.draw(); this._emit(); } pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) dragX = null; };
    cv.addEventListener('pointerup', up);
    // 手機上下滑動時，瀏覽器接手捲動頁面並送出 pointercancel：只清狀態，不當成點選
    cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) dragX = null; });
    cv.addEventListener('wheel', e => { e.preventDefault(); if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.pan(-e.deltaX / (this.view ? this.view.bw : 8)); else this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, rel(e).x); }, { passive: false });
    window.addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; if (e.key === 'ArrowLeft') this.step(-1); if (e.key === 'ArrowRight') this.step(1); if (e.key === '+' || e.key === '=') this.zoom(1 / 1.2); if (e.key === '-') this.zoom(1.2); });
  };

  G.Chart = Chart; G.ChartColors = C;
})(window);
