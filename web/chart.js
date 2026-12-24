// 畫圖：主圖（K 線＋大盤線＋買賣點）、趨勢、資金、動能
// 互動：拖曳左右移動、滾輪／雙指縮放、滑鼠移動或手指點按顯示當日資訊
(function (G) {
  const C = {
    bg: '#0e1520', grid: '#1c2633', axis: '#7b8796', text: '#cfd6df',
    up: '#ef4444', dn: '#22c55e', idx: '#8a9bc4',
    trendUp: 'rgba(248,113,113,.55)', trendDn: 'rgba(52,211,153,.55)', trendLine: '#e5e7eb',
    flowUp: '#f4b740', flowDn: '#5b9cf2', mom: '#c084fc',
    state: ['#ef4444', '#22d3ee', '#e040fb', '#22c55e'], cross: 'rgba(255,255,255,.35)'
  };
  const fmt = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';

  function Chart(canvas, onPick) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.onPick = onPick;
    this.data = null; this.n = 120; this.end = 0; this.pick = null;
    canvas.addEventListener('contextmenu', e => e.preventDefault()); canvas.addEventListener('selectstart', e => e.preventDefault());
    this._bind(); new ResizeObserver(() => this.draw()).observe(canvas);
  }

  // 六個均線交叉（月20／季60／半年120／年240 兩兩相比）：每天的多空格局分數和當天發生的交叉
  const XL = [20, 60, 120, 240], XN = ['月', '季', '半年', '年'], XP = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  Chart.crossNames = XP.map(([a, b]) => [XN[a], XN[b]]);
  Chart.crosses = function (rows) { const n = rows.length, C = rows.map(r => r.c); const MA = XL.map(L => { const o = new Array(n).fill(NaN); let t = 0; for (let i = 0; i < n; i++) { t += C[i]; if (i >= L) t -= C[i - L]; if (i >= L - 1) o[i] = t / L; } return o; });
    const st = [], ev = []; for (let i = 0; i < n; i++) { const ok = MA.every(m => Number.isFinite(m[i])); st.push(ok ? XP.map(([a, b]) => MA[a][i] > MA[b][i]) : null); const e = [];
      if (ok && i > 0 && MA.every(m => Number.isFinite(m[i - 1]))) XP.forEach(([a, b], k) => { const up = MA[a][i] > MA[b][i], was = MA[a][i - 1] > MA[b][i - 1]; if (up !== was) e.push([k, up]); }); ev.push(e); }
    return { st, ev }; };
  Chart.prototype.set = function (data) { // data: {rows, L, idx}
    data.rules = {}; data.swing = {}; // 波段／短線買點已拿掉，圖上不再標
    if (!data.X && data.rows && !data.noCross) data.X = Chart.crosses(data.rows);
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
    if (!this.data) { this._hits = []; this._lines = null; this.view = null; this._hideTip && this._hideTip(); return; } // 清空（讀取失敗）：圖上舊的標記位置也一起清掉
    const { rows, L, idx } = this.data;
    const lay = this._layout(W, H); this.lay = lay;
    const a = Math.max(0, this.end - this.n), b = this.end; // 可見範圍 [a,b)
    const bw = (lay.x1 - lay.x0) / (b - a); this.view = { a, b, bw };
    const X = i => lay.x0 + (i - a + 0.5) * bw;
    const HT = this._hits = []; // 圖上標記的位置（滑過／點一下顯示說明用）：{ k 種類, i 第幾根, x0, x1, y0, y1, ... }
    g.font = '11px system-ui, -apple-system, "Noto Sans TC", sans-serif';

    // ---- 主圖 ----
    const [m0, m1] = lay.P.main;
    let lo = Infinity, hi = -Infinity;
    for (let i = a; i < b; i++) { lo = Math.min(lo, rows[i].l); hi = Math.max(hi, rows[i].h); }
    const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
    const Y = v => m1 - (v - lo) / (hi - lo) * (m1 - m0); this._ys = { lo, hi, m0, m1 };
    this._grid(g, lay, m0, m1, lo, hi, Y, v => fmt(v, v >= 1000 ? 0 : 2));
    // 大盤線：把可見期間的加權指數縮放到價格區間的上半部，只看形狀
    // 大盤線、26 日均線可以用圖上方的開關關掉；畫的位置記在 _lines（滑過／點到線附近時出說明用）
    const MKL = Chart.marks(), LN = this._lines = { idx: null, ma: null };
    const iv = []; if (MKL.idx) for (let i = a; i < b; i++) if (idx[i] > 0) iv.push(idx[i]);
    if (iv.length > 1) {
      const il = Math.min(...iv), ih = Math.max(...iv), yl = m0 + (m1 - m0) * 0.55, yh = m0 + (m1 - m0) * 0.06; LN.idx = {};
      g.strokeStyle = C.idx; g.lineWidth = 1.2; g.setLineDash([4, 3]); g.beginPath(); let st = false;
      for (let i = a; i < b; i++) { if (!(idx[i] > 0)) continue; const y = yl - (idx[i] - il) / (ih - il || 1) * (yl - yh); LN.idx[i] = y; st ? g.lineTo(X(i), y) : g.moveTo(X(i), y); st = true; }
      g.stroke(); g.setLineDash([]);
    }
    // 26 日均線（細線）
    if (MKL.ma) { LN.ma = {}; g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1; g.beginPath(); let st = false;
      for (let i = a; i < b; i++) { const v = L.m26[i]; if (!Number.isFinite(v)) continue; LN.ma[i] = Y(v); st ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)); st = true; } g.stroke(); }
    // 突破新高的持有期間：從「買」到「賣」之間塗很淡的紅色底（一眼看出哪段時間有抱著）
    const BKs = Chart.marks().own ? this.data.brk : null;
    if (BKs && BKs.b) { let inPos = -1; const spans = [];
      for (let i = 0; i < rows.length; i++) { const d = rows[i].d; if (inPos < 0 && BKs.b[d]) inPos = i; else if (inPos >= 0 && BKs.s && BKs.s[d]) { spans.push([inPos, i]); inPos = -1; } }
      if (inPos >= 0) spans.push([inPos, rows.length - 1]);
      g.fillStyle = 'rgba(239,68,68,.09)'; for (const [s0, s1] of spans) { if (s1 < a || s0 >= b) continue; const xa = X(Math.max(s0, a)) - bw / 2, xb = X(Math.min(s1, b - 1)) + bw / 2; g.fillRect(xa, m0, xb - xa, m1 - m0); } }
    // K 線：顏色＝多空狀態（多頭強紅、多頭整理青、空頭反彈桃紅、空頭綠（和股神系統一樣））；資料不足時灰色
    const cw = Math.max(1, Math.min(14, bw * 0.66));
    const NOST = !L.state.some(v => v != null); // 整張圖都算不出狀態（歷史不夠，例如上市不到 3 年的週 K）：改畫一般漲跌（暗紅漲、暗綠跌），不要整片灰
    for (let i = a; i < b; i++) {
      const r = rows[i], s0 = L.state[i], col = s0 == null ? (NOST ? (r.c >= r.o ? '#b56b6b' : '#5f9478') : '#64748b') : C.state[s0], x = X(i);
      g.globalAlpha = r.ghost ? 0.55 : 1; // 模擬的 K 棒：和真的一樣用多空狀態上色，半透明區分
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(Math.round(x) + .5, Y(r.h)); g.lineTo(Math.round(x) + .5, Y(r.l)); g.stroke();
      const y1 = Y(Math.max(r.o, r.c)), y2 = Y(Math.min(r.o, r.c));
      g.fillRect(x - cw / 2, y1, cw, Math.max(1, y2 - y1));
      g.globalAlpha = 1;
    }
    // 歷史例子區（伺服器隨機抽的一段歷史走勢）：虛線分隔＋標示
    const GF = this.data.ghostFrom; if (GF != null && GF >= a && GF < b) { const xg = X(GF) - bw / 2; g.strokeStyle = '#38bdf8'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(xg, m0); g.lineTo(xg, lay.axisY); g.stroke(); g.setLineDash([]); g.fillStyle = '#38bdf8'; g.font = 'bold 12px system-ui'; g.fillText('歷史上一個類似例子（不是預測）▶', xg + 6, m0 + 14); g.font = '11px system-ui, -apple-system, "Noto Sans TC", sans-serif'; }
    // 轉折（和股神系統一樣）：K 棒換顏色的那天標箭頭（標當天實際的最低／最高價，不用還原價，避免早年出現負數）。轉成多頭強／空頭反彈 → 向上箭頭標當天最低價；
    // 轉成多頭整理／空頭 → 向下箭頭標當天最高價。箭頭顏色＝轉成的 K 棒顏色，價格用還原後的價格（跟圖上刻度一致）
    const MK = Chart.marks(), TURN = MK.turn, OWN = MK.own;
    const TR = L.state.map((s, i) => i > 0 && s != null && L.state[i - 1] != null && s !== L.state[i - 1] ? (s === 0 || s === 2 ? 'up' : 'dn') : null);
    const off = TURN ? 20 : 0;
    const px = v => { const r = Math.round(v * 100) / 100; return Number.isInteger(r) ? String(r) : r.toFixed(Math.abs(r * 10 - Math.round(r * 10)) < 1e-6 ? 1 : 2); };
    // 標籤不重疊：每放一個字就記下位置，撞到就往外移一層
    const occ = []; const hit = (x0, x1, y0, y1) => occ.some(o => x0 < o[1] && x1 > o[0] && y0 < o[3] && y1 > o[2]);
    const place = (cx, cy, w, h, dir) => { let y = cy; for (let k = 0; k < 6 && hit(cx - w / 2, cx + w / 2, y - h / 2, y + h / 2); k++) y += dir * (h + 2);
      if (y - h / 2 < m0 || y + h / 2 > m1 || hit(cx - w / 2, cx + w / 2, y - h / 2, y + h / 2)) return null; // 放不下就不寫字（不會跑到 K 線區外面、不會疊字）
      occ.push([cx - w / 2, cx + w / 2, y - h / 2, y + h / 2]); return y; };
    const DENSE = bw < 7, VDENSE = bw < 3.5; // K 棒很窄（看好幾年）時：轉折只畫箭頭不寫字；更窄時連箭頭都不畫
    if (TURN && !VDENSE) for (let i = a; i < b; i++) {
      const s = TR[i]; if (!s || (this.data.ghostFrom != null && i >= this.data.ghostFrom)) continue; const x = X(i), w = Math.max(4, Math.min(6, bw * 0.45)), col = C.state[L.state[i]];
      g.font = 'bold 11px system-ui, -apple-system, sans-serif'; g.textAlign = 'center'; g.fillStyle = col;
      HT.push(s === 'up' ? { k: 'turn', i, up: 1, x0: x - w - 3, x1: x + w + 3, y0: Y(rows[i].l), y1: Y(rows[i].l) + 5 + w * 1.4 + 18 } : { k: 'turn', i, up: 0, x0: x - w - 3, x1: x + w + 3, y0: Y(rows[i].h) - 5 - w * 1.4 - 18, y1: Y(rows[i].h) });
      if (s === 'up') { const y = Y(rows[i].l) + 5; g.beginPath(); g.moveTo(x, y); g.lineTo(x - w, y + w * 1.4); g.lineTo(x + w, y + w * 1.4); g.closePath(); g.fill(); g.fillRect(x - 1, y + w * 1.4, 2, 4);
        if (!this.data.blind && !DENSE) { const t = px(rows[i].rl ?? rows[i].l), tw = g.measureText(t).width; const yy = place(x, y + w * 1.4 + 11, tw + 2, 12, 1); if (yy != null) g.fillText(t, x, yy + 4); } }
      else { const y = Y(rows[i].h) - 5; g.beginPath(); g.moveTo(x, y); g.lineTo(x - w, y - w * 1.4); g.lineTo(x + w, y - w * 1.4); g.closePath(); g.fill(); g.fillRect(x - 1, y - w * 1.4 - 4, 2, 4);
        if (!this.data.blind && !DENSE) { const t = px(rows[i].rh ?? rows[i].h), tw = g.measureText(t).width; const yy = place(x, y - w * 1.4 - 11, tw + 2, 12, -1); if (yy != null) g.fillText(t, x, yy + 4); } }
      g.textAlign = 'left';
    }
    // 前高、前低（看圖輔助，只在日 K、有開「前高前低」時畫）：轉折點 N=5——當天高點嚴格高於前 5 天、且不低於後 5 天，要等到 5 天後才確認；
    // 標最近一個已確認的前高、前低水平線（淡色，不搶買賣點）。價格用還原價畫在刻度上，字寫當天實際價格。
    if (this.showPv && MK.pv && !(this.data.tf && this.data.tf !== 'd') && !TF_INTRADAY(this.data)) {
      const end = this.data.ghostFrom ?? rows.length, P = Chart.pivots(rows, end, 5);
      const pvl = (i, isH) => { if (i == null) return; const p = isH ? rows[i].h : rows[i].l, y = Y(p); if (y < m0 || y > m1) return; const x0 = Math.max(lay.x0, X(i)), x1 = Math.min(lay.x1, X(end - 1) + bw / 2); if (x1 <= x0) return;
        g.strokeStyle = 'rgba(203,213,225,.45)'; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.setLineDash([]);
        const t = `${isH ? '前高' : '前低'}${this.data.blind ? '' : ' ' + px(isH ? (rows[i].rh ?? rows[i].h) : (rows[i].rl ?? rows[i].l))}`; g.font = '10px system-ui, -apple-system, sans-serif'; g.textAlign = 'right'; g.fillStyle = 'rgba(203,213,225,.75)';
        g.fillText(t, x1 - 2, isH ? y - 3 : y + 11); g.textAlign = 'left'; HT.push({ k: 'pv', i, isH, x0: x1 - 2 - g.measureText(t).width - 4, x1, y0: isH ? y - 15 : y - 3, y1: isH ? y + 3 : y + 15 }); };
      pvl(P.h, true); pvl(P.l, false); }
    // ---- 自己畫的線 ----
    const xr = [lay.x0, lay.x1];
    const hline = (p, col, label, dash, from) => { const y = Y(p); if (y < m0 || y > m1) return; const x0 = from != null ? Math.max(xr[0], X(from)) : xr[0];
      g.strokeStyle = col; g.lineWidth = 1; g.setLineDash(dash || []); g.beginPath(); g.moveTo(x0, y); g.lineTo(xr[1], y); g.stroke(); g.setLineDash([]);
      g.fillStyle = col; g.textAlign = 'right'; g.font = '10px system-ui, sans-serif'; g.fillText(label, xr[1] - 4, y - 3); g.textAlign = 'left'; };
    const sline = (i1, p1, i2, p2, col, label) => { // 兩點連線，延伸到最右邊
      const s = (p2 - p1) / (i2 - i1); const ia = Math.max(a, i1), ib = b - 1; if (ib < ia) return;
      g.save(); g.beginPath(); g.rect(xr[0], m0, xr[1] - xr[0], m1 - m0); g.clip();
      g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(ia), Y(p1 + s * (ia - i1))); g.lineTo(X(ib) + bw / 2, Y(p1 + s * (ib + 0.5 - i1))); g.stroke(); g.restore();
      if (label) { const y = Y(p1 + s * (ib - i1)); if (y > m0 && y < m1) { g.fillStyle = col; g.font = '10px system-ui, sans-serif'; g.textAlign = 'right'; g.fillText(label, xr[1] - 4, y + 12); g.textAlign = 'left'; } } };
    // 自己畫的線
    for (const u of (this.data.user || [])) { if (u.kind === 'h') hline(u.p1, '#e2e8f0', `${u.note ? u.note + ' ' : ''}${fmt(u.p1, u.p1 >= 1000 ? 0 : 2)}${u.alert ? ' 🔔' : ''}`, [], null);
      else { const i1 = rows.findIndex(r => r.d >= u.d1), i2 = rows.findIndex(r => r.d >= u.d2); if (i1 >= 0 && i2 > i1) sline(i1, u.p1, i2, u.p2, '#e2e8f0', `${u.note ? u.note + ' ' : ''}${u.alert ? '🔔' : ''}`); } }
    if (this._draft) { const d = this._draft; g.fillStyle = '#e2e8f0'; g.beginPath(); g.arc(X(d.i), Y(d.p), 4, 0, 7); g.fill(); }
    // 均線交叉：價格圖底部標「月↑季」（紅＝黃金交叉）「月↓季」（綠＝死亡交叉）；左上角六個小方格＝長期格局（紅＝短均線在上）
    const XD = this.data.X; if (XD && MK.cross !== false && !TF_INTRADAY(this.data)) {
      g.font = '10px system-ui, -apple-system, sans-serif'; g.textAlign = 'center';
      const lane = []; // 每一層標籤目前最右邊的位置：相鄰幾天的交叉不會左右疊在一起，自動往上一層放
      for (let i = a; i < b; i++) { const e = XD.ev[i]; if (!e || !e.length || (this.data.ghostFrom != null && i >= this.data.ghostFrom)) continue; const x = X(i);
        // 同一天同方向、同一條短均線的交叉合成一個標籤，例如「月↓季、半年」，避免疊在一起
        const grp = {}; for (const [k, up] of e) { const [p, q] = Chart.crossNames[k]; const key = (up ? 'u' : 'd') + p; (grp[key] = grp[key] || { up, p, q: [] }).q.push(q); }
        Object.values(grp).forEach(G2 => { const t = `${G2.p}${G2.up ? '↑' : '↓'}${G2.q.join('、')}`; const w = g.measureText(t).width; let j = 0; while (lane[j] != null && x - w / 2 < lane[j] + 3) j++; lane[j] = x + w / 2;
          g.fillStyle = G2.up ? '#f87171' : '#4ade80'; g.fillText(t, x, m1 - 4 - j * 13); }); }
      const si = this.pick != null && this.pick >= a && this.pick < b ? this.pick : b - 1; const S = XD.st[si];
      if (S) { const sc = S.filter(Boolean).length; let x0 = lay.x0 + 6; const y0 = m0 + 12; g.textAlign = 'left'; g.font = 'bold 13px system-ui, sans-serif';
        S.forEach(up => { g.fillStyle = up ? '#ef4444' : '#22c55e'; g.fillRect(x0, y0 - 9, 8, 8); x0 += 11; }); g.font = '11px system-ui, sans-serif'; g.fillStyle = '#cbd5e1'; g.fillText(`長期格局 ${sc}/6（慢，看長期，不是買賣點）`, x0 + 4, y0 - 1); }
      g.textAlign = 'left';
    }
    // 操作回放的實際買賣（data.trades：[{i, side:'buy'|'sell', px}]）：大一點的「買」「賣」標籤
    const TD = this.data.trades; if (TD) for (const t of TD) { if (t.i < a || t.i >= b) continue; const x = X(t.i), buy = t.side === 'buy';
      const y = buy ? Y(rows[t.i].l) + 30 : Y(rows[t.i].h) - 30; g.fillStyle = buy ? '#dc2626' : '#16a34a'; g.strokeStyle = '#fff'; g.lineWidth = 1.2;
      g.beginPath(); g.roundRect ? g.roundRect(x - 11, y - 9, 22, 18, 4) : g.rect(x - 11, y - 9, 22, 18); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 12px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(buy ? '買' : '賣', x, y); g.textBaseline = 'alphabetic'; g.textAlign = 'left'; }
    // 短線回測買點（A／B／P，隔天開盤買、漲 3～5% 停利）：空心小三角形
    const RS = OWN ? (this.data.rules || {}) : {}, SW = OWN ? (this.data.swing || {}) : {};
    for (let i = a; i < b; i++) {
      const sg = RS[rows[i].d]; if (!sg || SW[rows[i].d]) continue; const x = X(i), sz = Math.max(4, Math.min(6, bw * 0.4)), y = Y(rows[i].l) + 12 + (TR[i] === 'up' ? 6 + off : 0);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - sz, y + sz * 1.6); g.lineTo(x + sz, y + sz * 1.6); g.closePath(); g.strokeStyle = '#fb923c'; g.lineWidth = 1.5; g.stroke();
    }
    // 突破新高策略的買賣點（伺服器算）：紫色 ▲「買」在 K 線下方、紫色 ▼「出」在上方
    const BK = OWN ? this.data.brk : null;
    // 最後一次買賣：圖縮很小時其他買賣只畫小三角，這一個照樣寫「買／賣＋價格」，看得出目前的狀態是從哪裡開始的
    const BLAST = BK ? [...Object.keys(BK.b || {}), ...Object.keys(BK.s || {})].sort().pop() : null;
    if (BK) for (let i = a; i < b; i++) { const d = rows[i].d, x = X(i), sz = Math.max(8, Math.min(12, bw * 0.8));
      const lab = (y, up, t) => { g.beginPath(); if (up) { g.moveTo(x, y); g.lineTo(x - sz, y + sz * 1.6); g.lineTo(x + sz, y + sz * 1.6); } else { g.moveTo(x, y); g.lineTo(x - sz, y - sz * 1.6); g.lineTo(x + sz, y - sz * 1.6); } g.closePath();
        g.fillStyle = up ? '#dc2626' : '#16a34a'; g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.fill(); g.stroke(); g.fillStyle = '#fff'; g.font = `bold ${Math.round(sz * 0.85)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, up ? y + sz * 1.05 : y - sz * 1.05); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; };
      const NT = this.data.tf && this.data.tf !== 'd'; // 週 K／分 K：買賣是哪一天的日 K 決定的，這裡只標位置，不寫價格
      const pr = v => NT ? '' : fmt(v, v >= 1000 ? 0 : 2);
      // 買賣點：只畫一個寫著「買／賣＋價格」的方框，用細線指到那根 K 棒（方框會自動避開別的字）
      const box = (txt, yAnchor, dir, col) => { g.font = 'bold 11px system-ui, sans-serif'; const w = g.measureText(txt).width + 10, hh = 17;
        let y0 = place(x, yAnchor + dir * (hh / 2 + 10), w, hh, dir); if (y0 == null) { y0 = Math.max(m0 + hh / 2, Math.min(m1 - hh / 2, yAnchor + dir * (hh / 2 + 10))); } // 買賣框一定要畫：真的放不下就貼著 K 棒畫
        const bx = Math.max(lay.x0 + w / 2, Math.min(lay.x1 - w / 2, x)); // 方框不超出圖的左右邊
        g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, yAnchor + dir * 2); g.lineTo(x, y0 - dir * hh / 2); g.stroke();
        HT.push({ k: 'brk', i, dir, col, txt, x0: bx - w / 2, x1: bx + w / 2, y0: y0 - hh / 2, y1: y0 + hh / 2 });
        g.fillStyle = col; g.fillRect(bx - w / 2, y0 - hh / 2, w, hh); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, bx, y0 + 0.5); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; };
      const tri = (yA, dir, col) => { const s2 = 5, y = yA + dir * 8; HT.push({ k: 'brk', i, dir, col, x0: x - 8, x1: x + 8, y0: Math.min(y, y + dir * 9) - 3, y1: Math.max(y, y + dir * 9) + 3 }); g.fillStyle = col; g.beginPath(); g.moveTo(x, y); g.lineTo(x - s2, y + dir * s2 * 1.6); g.lineTo(x + s2, y + dir * s2 * 1.6); g.closePath(); g.fill(); };
      if (VDENSE && d !== BLAST) { if (BK.b && BK.b[d]) tri(Y(rows[i].l), 1, '#dc2626'); if (BK.s && BK.s[d]) tri(Y(rows[i].h), -1, '#16a34a'); continue; } // 看好幾年時只畫小三角，放大才寫價格
      const PD = BK.pend && BK.pend.d === d ? BK.pend : null;
      if (PD && !PD.buy) { box(`突破 ${pr(rows[i].rc ?? rows[i].c)}｜${PD.why ? '大盤濾網擋住，不買' : '收盤確認'}`, Y(rows[i].l), 1, '#6b7280'); continue; }
      const WK = (BK.nw && BK.nw[d] ? '｜新股' : '') + (BK.wk && d in BK.wk && !(BK.nw && BK.nw[d]) ? (BK.wk[d] ? '｜週三線✓' : '｜週三線✗') : '');
      const HBk = window.HighBuy, HI = BK.hi && Number.isFinite(BK.hi[d]) && HBk && HBk.is(BK.hi[d]) ? '｜' + HBk.tag(BK.hi[d]) : ''; // 高檔買點（只是提醒，伺服器算好的 brk.hi；字在 web/highbuy.js）
      // 方框標在訊號日（收盤出現買點／賣點的那根），價格寫實際成交價＝隔天開盤價（伺服器給的 bp／sp，和成績、持有中報酬同一個基準）；隔天還沒到的先寫訊號日收盤，並註明明天開盤才成交
      const OVT = BK.ov && BK.ov.b && Number.isFinite(BK.ov.b[d]) ? `｜套牢 ${Math.round(BK.ov.b[d] * 100)}%` : ''; // 上方套牢（買點條件之一，5% 以下才算；伺服器算好的 brk.ov）
      const xp = (M, t) => NT ? t : M && M[d] != null ? `${t} ${pr(M[d])}` : `${t}點 ${pr(rows[i].rc ?? rows[i].c)}｜明天開盤${t}`;
      if (BK.b && BK.b[d]) box(PD ? `買點？收盤站穩 ${pr(Math.max(...rows.slice(Math.max(0, i - 20), i).map(r => r.rc ?? r.c)))} → 明天開盤買${WK}${HI}${OVT}` : `${xp(BK.bp, '買')}${WK}${HI}${d === BLAST ? OVT : ''}`, Y(rows[i].l), 1, PD ? '#f97316' : '#dc2626');
      if (BK.s && BK.s[d]) box(xp(BK.sp, '賣'), Y(rows[i].h), -1, '#16a34a'); }
    // 照規則目前持有中（最後一個買點之後還沒有賣點）：圖上方寫一行字，縮小看好幾年也看得懂淡紅底色是什麼
    if (BK && BLAST && BK.b && BK.b[BLAST] && !this.data.mini && !this.data.blind && !(this.data.tf && this.data.tf !== 'd')) {
      const ib = rows.findIndex(r => r.d === BLAST), il = (this.data.ghostFrom ?? rows.length) - 1, PD = BK.pend && BK.pend.d === BLAST;
      const nx = ib >= 0 && ib < il ? rows[ib + 1] : null; // 買進那天（訊號隔天）；買進價是那天的開盤價
      const bp = nx ? (nx.ro ?? nx.o) : ib >= 0 ? (rows[ib].rc ?? rows[ib].c) : NaN, rr = nx ? rows[il].c / nx.o - 1 : NaN, dd = BLAST.replace(/-/g, '/');
      const ps = Number.isFinite(bp) ? fmt(bp, bp >= 1000 ? 0 : 2) : '', rs = Number.isFinite(rr) ? `${rr >= 0 ? '+' : ''}${(rr * 100).toFixed(1)}%` : '';
      const bk20 = ib > 0 ? Math.max(...rows.slice(Math.max(0, ib - 20), ib).map(r => r.rc ?? r.c)) : NaN, bks = Number.isFinite(bk20) ? fmt(bk20, bk20 >= 1000 ? 0 : 2) : '';
      const TX = PD ? [`今天盤中出現買點：現價 ${ps} 已超過突破價 ${bks}。收盤還在 ${bks} 以上才算數，照規則明天開盤買（買進價是明天的開盤價，現在還不知道）`, `盤中買點：收盤站穩 ${bks} → 明天開盤買`] : ib === il ? [`${dd} 收盤出現買點 ${ps}（照規則下一個交易日開盤買）`, `${dd} 收盤出現買點 ${ps}`]
        : [`買點在 ${dd}（隔天開盤${ps ? ` ${ps}` : ''}），之後還沒出現賣點${rs ? `；照買點買的話到現在 ${rs}` : ''}`, `買點 ${dd}，隔天開盤${ps ? ` ${ps} ` : ''}買進${rs ? `，${rs}` : ''}`, `買點 ${dd}${ps ? ' ' + ps : ''}${rs ? '，至今 ' + rs : ''}`];
      g.font = 'bold 12px system-ui, -apple-system, sans-serif'; const avail = lay.x1 - lay.x0 - 18; // 手機上放不下就換短一點的說法
      const t = TX.find(s => g.measureText(s).width <= avail) || TX[TX.length - 1]; if (g.measureText(t).width > avail) g.font = 'bold 10px system-ui, -apple-system, sans-serif';
      const tw = g.measureText(t).width, ty = m0 + (XD && MK.cross !== false && !TF_INTRADAY(this.data) ? 30 : 14);
      g.fillStyle = 'rgba(14,21,32,.82)'; g.fillRect(lay.x0 + 4, ty - 12, Math.min(tw + 10, lay.x1 - lay.x0 - 8), 17);
      g.fillStyle = PD ? '#fdba74' : '#fca5a5'; g.textAlign = 'left'; g.fillText(t, lay.x0 + 9, ty + 1); }
    // 風險提醒（高檔爆量長黑，不是賣點）：橘色倒三角＋「!」，在 K 線上方
    const SL = OWN && !this.data.mini ? this.data.sells : null; /* 風險提醒只在大圖顯示 */ if (SL) for (let i = a; i < b; i++) {
      const t = SL[rows[i].d]; if (!t) continue; const x = X(i), sz = Math.max(7, Math.min(11, bw * 0.7)), y = Y(rows[i].h) - 10 - (TR[i] === 'dn' ? 6 + off : 0);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - sz, y - sz * 1.6); g.lineTo(x + sz, y - sz * 1.6); g.closePath();
      g.fillStyle = '#f59e0b'; g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.fill(); g.stroke();
      g.fillStyle = '#111'; g.font = `bold ${Math.round(sz * 0.85)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('!', x, y - sz * 1.05); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      HT.push({ k: 'risk', i, t, x0: x - sz - 5, x1: x + sz + 5, y0: y - sz * 1.6 - 5, y1: y + 5 });
    }
    // 上班族波段買點（13:00 尾盤買、抱 40 個交易日）：大紅實心三角形＋「波」
    for (let i = a; i < b; i++) {
      const sg = SW[rows[i].d]; if (!sg) continue; const x = X(i), sz = Math.max(8, Math.min(12, bw * 0.75)), y = Y(rows[i].l) + 12 + (TR[i] === 'up' ? 6 + off : 0);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - sz, y + sz * 1.7); g.lineTo(x + sz, y + sz * 1.7); g.closePath();
      g.fillStyle = '#ff1f1f'; g.strokeStyle = '#fff'; g.lineWidth = 1.4; g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.font = `bold ${Math.round(sz * 0.9)}px system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('波', x, y + sz * 1.15); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    }

    // ---- 三條線：柱狀條（和股神一樣，趨勢黃、資金青、動能桃紅；零軸以上亮、以下稍暗）＋細線 ----
    const bars = (vals, Yz, z, col) => { const w = Math.max(1, Math.min(7, bw * 0.62));
      for (let i = a; i < b; i++) { const v = vals[i]; if (!Number.isFinite(v)) continue; g.globalAlpha = v >= 0 ? 0.95 : 0.6; g.fillStyle = col; const y = Yz(v); g.fillRect(X(i) - w / 2, Math.min(y, z), w, Math.max(1, Math.abs(y - z))); }
      g.globalAlpha = 1; };
    const thin = (vals, Yz, col) => { g.strokeStyle = col; g.lineWidth = 1; g.globalAlpha = 0.7; g.beginPath(); let s2 = false; for (let i = a; i < b; i++) { const v = vals[i]; if (!Number.isFinite(v)) continue; s2 ? g.lineTo(X(i), Yz(v)) : g.moveTo(X(i), Yz(v)); s2 = true; } g.stroke(); g.globalAlpha = 1; };
    this._sub(g, lay, 'trend', '趨勢', L.trend, a, b, X, (vals, Yz, z) => { bars(vals, Yz, z, '#facc15'); thin(vals, Yz, '#fde68a'); });
    this._sub(g, lay, 'flow', '資金', L.flow, a, b, X, (vals, Yz, z) => { bars(vals, Yz, z, '#22d3ee'); });
    this._sub(g, lay, 'mom', '動能', L.mom, a, b, X, (vals, Yz, z) => { bars(vals, Yz, z, '#e040fb'); thin(vals, Yz, '#f5d0fe'); });

    // ---- 日期軸 ----
    g.fillStyle = C.axis; g.textAlign = 'center';
    let lastM = null;
    const TFX = this.data.tf; // 分 K：換日時標日期（1 分 K 標整點）；週 K：每季標一次
    if (TFX && TFX !== 'w') { let last = null; for (let i = a; i < b; i++) { const d = rows[i].d; const key = TFX === '1m' ? d.slice(11, 13) : d.slice(5, 10); if (key !== last) { if (last != null) { const x = X(i) - bw / 2; g.fillText(TFX === '1m' ? key + ':00' : key.replace('-', '/'), x, lay.axisY + 15); g.fillStyle = C.grid; g.fillRect(x, lay.P.main[0], 1, lay.axisY - lay.P.main[0]); g.fillStyle = C.axis; } last = key; } } }
    else if (TFX === 'w') { let last = null; for (let i = a; i < b; i++) { const m = rows[i].d.slice(0, 7); const q = m.slice(0, 4) + 'Q' + Math.ceil(+m.slice(5) / 3); if (q !== last) { if (last != null && /Q1|Q3/.test(q)) { const x = X(i) - bw / 2; g.fillText(q.endsWith('Q1') ? q.slice(0, 4) : '7月', x, lay.axisY + 15); g.fillStyle = C.grid; g.fillRect(x, lay.P.main[0], 1, lay.axisY - lay.P.main[0]); g.fillStyle = C.axis; } last = q; } } }
    else if (!this.data.blind) { // 月份太擠時只標每季（或每年），字不會黏在一起
      const perMonth = bw * 21, every = perMonth >= 34 ? 1 : perMonth >= 12 ? 3 : 12;
      for (let i = a; i < b; i++) { const m = rows[i].d.slice(0, 7); if (m !== lastM) { if (lastM) { const mo = +m.slice(5); if ((mo - 1) % every === 0) { const x = X(i) - bw / 2; g.fillText(mo === 1 ? m.slice(0, 4) : String(mo) + '月', x, lay.axisY + 15); g.fillStyle = C.grid; g.fillRect(x, lay.P.main[0], 1, lay.axisY - lay.P.main[0]); g.fillStyle = C.axis; } } lastM = m; } } }

    // ---- 十字線 ----
    if (this.pick != null && this.pick >= a && this.pick < b) {
      const x = X(this.pick); g.strokeStyle = C.cross; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(Math.round(x) + .5, lay.P.main[0]); g.lineTo(Math.round(x) + .5, lay.axisY); g.stroke(); g.setLineDash([]);
      const r = rows[this.pick]; const y = Y(r.c);
      g.fillStyle = '#334155'; g.fillRect(lay.x1 + 2, y - 9, 60, 18); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(fmt(r.rc, r.rc >= 1000 ? 0 : 2), lay.x1 + 6, y + 4);
    }
  };

  Chart.prototype._grid = function (g, lay, y0, y1, lo, hi, Y, lab) {
    g.strokeStyle = C.grid; g.fillStyle = C.axis; g.lineWidth = 1; g.textAlign = 'left';
    // 刻度用「畫面最右邊那天的實際價格」標，而且取整數（例如 300、400），不會出現 297.08 這種數字
    //   比例還原：實際價格＝還原價 ÷ fa（舊格式沒有 fa 時用 adj：實際價格＝還原價＋adj）
    const r0 = this.data.rows[this.end - 1] || {}, fa = r0.fa > 0 ? r0.fa : null, adj = fa ? 0 : (r0.adj || 0);
    const toV = r => fa ? r * fa : r - adj, toR = v => fa ? v / fa : v + adj;
    const step = niceStep((toR(hi) - toR(lo)) / 5);
    for (let r = Math.ceil(toR(lo) / step) * step; toV(r) <= hi; r += step) { const v = toV(r), y = Math.round(Y(v)) + .5; g.beginPath(); g.moveTo(lay.x0, y); g.lineTo(lay.x1, y); g.stroke(); g.fillText(lab(r), lay.x1 + 6, y + 4); }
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
  Chart.prototype.priceAt = function (y) { const s = this._ys; if (!s || y < s.m0 || y > s.m1) return null; return s.lo + (s.m1 - y) / (s.m1 - s.m0) * (s.hi - s.lo); };
  Chart.prototype.pan = function (bars) { if (!this.data) return; const N = this.data.rows.length; this.end = Math.max(this.n, Math.min(N, Math.round(this.end - bars))); this.draw(); };
  Chart.prototype.step = function (d) { if (!this.data) return; const N = this.data.rows.length; this.pick = Math.max(0, Math.min(N - 1, (this.pick ?? N - 1) + d)); const v = this.view; if (this.pick < v.a) this.pan(v.a - this.pick); if (this.pick >= v.b) this.pan(-(this.pick - v.b + 1)); this.draw(); this._emit(); };

  // ---- 圖上標記的說明：電腦滑過去、手機點一下就出現小提示框（點到標記時優先顯示說明，不換成點那天的資料）----
  const PRI = { risk: 0, brk: 1, turn: 2, pv: 3 };
  // 標記優先；沒點到標記時，再看是不是在大盤線／26 日均線附近（滑鼠 5px、手指 9px 內，取比較近的那條）
  Chart.prototype._hitAt = function (p, touch) { const H = this._hits; let best = null;
    if (H) for (const h of H) if (p.x >= h.x0 && p.x <= h.x1 && p.y >= h.y0 && p.y <= h.y1 && (!best || PRI[h.k] < PRI[best.k])) best = h;
    return best || this._lineAt(p, touch); };
  Chart.prototype._lineAt = function (p, touch) { const LN = this._lines, v = this.view, lay = this.lay; if (!LN || !v || !lay) return null;
    const f = (p.x - lay.x0) / v.bw - 0.5 + v.a, i0 = Math.floor(f), t = f - i0, tol = touch ? 9 : 5; let best = null;
    for (const k of ['ma', 'idx']) { const P = LN[k]; if (!P) continue; const ya = P[i0], yb = P[i0 + 1];
      const y = ya != null && yb != null ? ya + (yb - ya) * t : ya != null && t < 0.5 ? ya : yb != null && t >= 0.5 ? yb : null; if (y == null) continue;
      const d = Math.abs(p.y - y); if (d <= tol && (!best || d < best.d)) best = { k, d, i: Math.max(v.a, Math.min(v.b - 1, Math.round(f))) }; }
    return best; };
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SNAMES = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
  Chart.prototype._tipHtml = function (h) { const D = this.data, R = D.rows, r = R[h.i], blind = D.blind, NT = D.tf && D.tf !== 'd';
    const day = blind || !r ? '' : `<span class="ctd">${escH(String(r.d).slice(0, 10).replace(/-/g, '/'))}${NT ? (D.tf === 'w' ? ' 那一週' : ' ' + escH(String(r.d).slice(11, 16))) : ''}</span>`;
    const pr = v => blind || !Number.isFinite(v) ? '' : ' ' + fmt(v, v >= 1000 ? 0 : 2);
    if (h.k === 'risk') { // 條件和數字照 shared/sellsig.js（伺服器判斷 top：高檔爆量長黑）
      const i = h.i, C = j => R[j].c, avg = (f, j0, j1) => { let t = 0, n = 0; for (let j = j0; j <= j1; j++) if (R[j]) { t += f(j); n++; } return n ? t / n : NaN; };
      let hh = -Infinity; for (let j = Math.max(0, i - 55); j < i; j++) hh = Math.max(hh, C(j));
      const vr = r.v / avg(j => R[j].v, i - 20, i - 1), body = r.o > 0 ? r.c / r.o - 1 : NaN, near = i > 0 ? C(i - 1) / hh : NaN;
      const now = [Number.isFinite(vr) && vr > 0 ? `量是前 20 日均量的 ${vr.toFixed(1)} 倍` : '', Number.isFinite(body) ? `收盤比開盤跌 ${(-body * 100).toFixed(1)}%` : '', Number.isFinite(near) ? `前一天收盤在 55 日高點的 ${(near * 100).toFixed(0)}%` : ''].filter(Boolean).join('、');
      return `<b class="ctr">▽! 高檔爆量長黑</b>${day}<p>股價在高檔、成交量放大、收長黑 K。</p>`
        + `<p class="ctm">判斷條件（三個都成立）：前一天收盤在前 55 個交易日最高收盤的 95% 以上；當天成交量超過前 20 日平均量的 2.5 倍；收盤比開盤跌超過 3%。</p>`
        + (now ? `<p class="ctm">這一天：${now}。</p>` : '')
        + `<p class="ctm">回測（2015–2026）：之後 20 個交易日內大跌 15% 以上的機率比平常高，60 天後的表現也比較差；但大多數時候沒有大跌。</p>`
        + `<p><b>這是風險提醒，不是賣點</b>：突破新高的買賣規則不會因為它賣出。</p>`; }
    if (h.k === 'brk') { const pend = h.col === '#6b7280' || h.col === '#f97316', blk = h.col === '#6b7280';
      const head = h.txt ? escH(h.txt) : h.dir > 0 ? '買點' : '賣點';
      const why = blk ? '收盤突破了，但大盤濾網擋住，照規則這次不買。' : pend ? '盤中出現買點：收盤還站在突破價之上才算數，照規則明天開盤買。'
        : h.dir > 0 ? '突破新高策略的買點：這天收盤出現買點，照規則下一個交易日開盤買；方框的價格是實際成交價（隔天開盤價）。'
        : '突破新高策略的賣點：這天收盤出現賣點，照規則下一個交易日開盤賣；方框的價格是實際成交價（隔天開盤價）。';
      const hb = window.HighBuy, hv = h.dir > 0 && !blk && r && D.brk && D.brk.hi ? D.brk.hi[r.d] : null; // 高檔買點的說明（只是提醒，不改規則）
      const hiP = hb && hb.is(hv) ? `<p class="ctm" style="color:#fbbf24">${escH(hb.text(hv))}${pend ? '（盤中用現價算，收盤才確認）' : ''}</p>` : '';
      const ovv = h.dir > 0 && r && D.brk && D.brk.ov && D.brk.ov.b ? D.brk.ov.b[r.d] : null, ovP = Number.isFinite(ovv) ? `<p class="ctm">上方套牢 ${(ovv * 100).toFixed(1)}%：前 250 個交易日的成交量裡，買在更高價位的比例。5% 以下才算買點。</p>` : '';
      return `<b style="color:${h.dir > 0 ? '#fca5a5' : '#86efac'}">${head}</b>${day}<p>${why}</p>${ovP}${hiP}${NT ? '<p class="ctm">週 K／分 K 只標位置，買賣是日 K 決定的。</p>' : ''}`; }
    if (h.k === 'turn') { const L = D.L, s1 = L.state[h.i], s0 = L.state[h.i - 1];
      const px = h.up ? (r.rl ?? r.l) : (r.rh ?? r.h);
      return `<b style="color:${C.state[s1] || '#e2e8f0'}">${h.up ? '▲' : '▼'} 轉折價位${pr(px)}</b>${day}<p>K 棒在這天從「${SNAMES[s0] || '—'}」變成「${SNAMES[s1] || '—'}」，標當天的${h.up ? '最低' : '最高'}價，當參考價看。</p><p class="ctm">不是買賣訊號（回測和隨便選差不多）。</p>`; }
    if (h.k === 'pv') { const px = h.isH ? (r.rh ?? r.h) : (r.rl ?? r.l);
      return `<b>${h.isH ? '前高' : '前低'}${pr(px)}</b>${day}<p>最近一個已確認的轉折${h.isH ? '高' : '低'}點（比前 5 天${h.isH ? '高' : '低'}，後 5 天也沒有${h.isH ? '更高' : '更低'}）。</p><p class="ctm">歷史上價格碰到前高或前低時，約六成會在 10 天內穿過去，不要假設壓力或支撐一定擋得住（2016–2026）。</p>`; }
    if (h.k === 'idx') { const iv = D.idx && D.idx[h.i];
      return `<b style="color:${C.idx}">⋯ 大盤線（加權指數）</b>${day}<p>只看形狀：把畫面上這段期間的加權指數縮放到圖的上半部，和右邊刻度無關${blind || !(iv > 0) ? '' : `（這天加權 ${fmt(iv, 0)}）`}。</p>`; }
    if (h.k === 'ma') { const mv = D.L && D.L.m26 ? D.L.m26[h.i] : NaN;
      return `<b>— 26 日均線（這檔股票）</b>${day}<p>這檔股票最近 26 個交易日收盤價的平均${pr(mv) ? `：${pr(mv).trim()}` : ''}，看右邊刻度。</p>`; }
    return ''; };
  let tipCss = false;
  Chart.prototype._showTip = function (h, cx, cy) { const html = this._tipHtml(h); if (!html) return this._hideTip();
    if (!tipCss) { tipCss = true; const st = document.createElement('style'); st.textContent = '.ctip{position:fixed;z-index:400;max-width:min(300px,calc(100vw - 16px));background:#111a26;color:#e2e8f0;border:1px solid #334155;border-radius:10px;padding:8px 10px;font:13px/1.55 system-ui,-apple-system,"Noto Sans TC",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.55);pointer-events:none}.ctip p{margin:4px 0 0}.ctip .ctm{color:#a8b8c8;font-size:12px}.ctip .ctd{color:#94a3b8;font-size:12px;margin-left:8px}.ctip .ctr{color:#fbbf24}'; document.head.appendChild(st); }
    let el = this._tip; if (!el) { el = this._tip = document.createElement('div'); el.className = 'ctip'; el.setAttribute('role', 'tooltip'); document.body.appendChild(el); }
    if (el._h !== html) { el._h = html; el.innerHTML = html; } el.style.display = 'block'; this._tipOn = h;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight, w = el.offsetWidth, ht = el.offsetHeight;
    let x = cx + 14, y = cy - ht - 12; if (x + w > vw - 8) x = Math.max(8, cx - w - 14); if (x < 8) x = 8; if (y < 8) y = Math.min(vh - ht - 8, cy + 18);
    el.style.left = Math.round(x) + 'px'; el.style.top = Math.round(Math.max(8, y)) + 'px'; };
  Chart.prototype._hideTip = function () { if (this._tip && this._tipOn) { this._tip.style.display = 'none'; this._tipOn = null; } };

  Chart.prototype._bind = function () {
    const cv = this.cv; const pts = new Map(); let dragX = null, moved = 0, pinch = null;
    const rel = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') this._hideTip(); cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); moved = 0; if (pts.size === 1) dragX = rel(e).x; if (pts.size === 2) { const [p, q] = [...pts.values()]; pinch = { d: Math.abs(p.x - q.x) || 1, n: this.n }; } });
    cv.addEventListener('pointermove', e => {
      const p = rel(e);
      if (pts.has(e.pointerId)) {
        pts.set(e.pointerId, p);
        if (pts.size === 2 && pinch) { const [u, w] = [...pts.values()]; const d = Math.abs(u.x - w.x) || 1; const target = Math.round(pinch.n * pinch.d / d); this.zoom(target / this.n, (u.x + w.x) / 2); return; }
        if (dragX != null && this.view) { const dx = p.x - dragX; moved += Math.abs(dx); if (moved >= 6) this._hideTip(); if (Math.abs(dx) >= this.view.bw) { const bars = Math.trunc(dx / this.view.bw); this.pan(bars); dragX += bars * this.view.bw; } }
      } else if (e.pointerType === 'mouse') { this.pick = this._idxAt(p.x); this.draw(); this._emit(); const h = this._hitAt(p); if (h) this._showTip(h, e.clientX, e.clientY); else this._hideTip(); cv.style.cursor = h ? 'pointer' : ''; }
    });
    const up = e => { const p = rel(e); if (this.onDraw && pts.has(e.pointerId) && moved < 6 && pts.size === 1) { const pr = this.priceAt(p.y); pts.delete(e.pointerId); dragX = null; if (pr != null) this.onDraw(this._idxAt(p.x), pr); return; } if (pts.has(e.pointerId) && moved < 6 && pts.size === 1) { const h = this._hitAt(p, e.pointerType !== 'mouse'); if (h) { this._showTip(h, e.clientX, e.clientY); pts.delete(e.pointerId); pinch = null; dragX = null; return; } this.pick = this._idxAt(p.x); this.draw(); this._emit(); } pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) dragX = null; };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { this._hideTip(); cv.style.cursor = ''; } });
    document.addEventListener('pointerdown', e => { if (e.target !== cv) this._hideTip(); }, true); // 點別的地方收起提示
    window.addEventListener('scroll', () => this._hideTip(), { passive: true });
    // 手機上下滑動時，瀏覽器接手捲動頁面並送出 pointercancel：只清狀態，不當成點選
    cv.addEventListener('pointercancel', e => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) dragX = null; });
    cv.addEventListener('wheel', e => { e.preventDefault(); this._hideTip(); if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.pan(-e.deltaX / (this.view ? this.view.bw : 8)); else this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, rel(e).x); }, { passive: false });
    window.addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; if (e.key === 'ArrowLeft') this.step(-1); if (e.key === 'ArrowRight') this.step(1); if (e.key === '+' || e.key === '=') this.zoom(1 / 1.2); if (e.key === '-') this.zoom(1.2); });
  };

  // 圖上要標什麼：轉折（股神式箭頭＋價格）、買賣點（我們回測的波段／短線買點、賣點）；記在這台裝置
  const TF_INTRADAY = d => d.rows && d.rows.length && String(d.rows[0].d).length > 10;
  // 轉折價位（K 棒換色那天的高低價，看圖用的參考價，不是買賣訊號）、前高前低可以開關；均線交叉／長期格局已拿掉（固定關閉）
  // 前高前低只畫在有設 chart.showPv 的大圖（K 線圖頁、歷史練習），markBar 要傳 { pv: true } 才有開關和說明
  Chart.marks = () => { let M = {}; try { M = JSON.parse(localStorage.getItem('chartMarks2') || '{}'); } catch (e) {} return { own: true, turn: true, pv: true, idx: true, ma: true, ...M, cross: false }; };
  // 最近一個已確認的轉折高點／低點（N 根）：只看 [0, end)；第 t 根要到 t+N 才確認，所以 t ≤ end-1-N
  Chart.pivots = function (rows, end, N = 5) { const H = i => rows[i].h, Lo = i => rows[i].l; let h = null, l = null;
    for (let t = end - 1 - N; t >= N && (h == null || l == null); t--) { let okh = h == null, okl = l == null;
      for (let q = t - N; q <= t + N && (okh || okl); q++) { if (q === t) continue; if (q < t) { if (H(q) >= H(t)) okh = false; if (Lo(q) <= Lo(t)) okl = false; } else { if (H(q) > H(t)) okh = false; if (Lo(q) < Lo(t)) okl = false; } }
      if (okh) h = t; if (okl) l = t; }
    return { h, l }; };
  Chart.markBar = function (onChange, opt) { const pv = !!(opt && opt.pv); const box = document.createElement('span'); box.className = 'markbar';
    const draw = () => { const M = Chart.marks(); box.innerHTML = `<button class="ghost small ${M.turn ? 'on' : ''}" data-mk="turn">轉折價位</button><button class="ghost small ${M.own ? 'on' : ''}" data-mk="own">買賣點</button><button class="ghost small ${M.idx ? 'on' : ''}" data-mk="idx" title="虛線：加權指數，只看形狀">大盤線</button><button class="ghost small ${M.ma ? 'on' : ''}" data-mk="ma" title="細實線：這檔股票的 26 日均線">均線</button>${pv ? `<button class="ghost small ${M.pv ? 'on' : ''}" data-mk="pv">前高前低</button>${M.pv ? '<span class="pvnote muted small">前高、前低只是看圖輔助：歷史上價格碰到前高或前低時，約六成會在 10 天內穿過去，不要假設壓力或支撐一定擋得住（2016–2026）。</span>' : ''}` : ''}`; };
    draw(); box.onclick = e => { const t = e.target.closest('[data-mk]'); if (!t) return; const M = Chart.marks(); M[t.dataset.mk] = !M[t.dataset.mk]; try { localStorage.setItem('chartMarks2', JSON.stringify(M)); } catch (e2) {} draw(); onChange && onChange(); };
    return box; };
  G.Chart = Chart; G.ChartColors = C;
})(window);
