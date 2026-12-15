// 卡片裡的小 K 線圖（今日買點、自選股共用）：Yahoo 日線＋三條線＋波段／短線買點標記
(function (G) {
  let SIGS = null;
  const fmt = v => Number.isFinite(v) ? v.toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
  // 伺服器這次沒拿到即時報價（J.liveErr）：圖照畫，只在圖上方加一行小字
  const liveNote = (box, on) => { let n = box.querySelector('.livewarn'); if (!on) { if (n) n.remove(); return; }
    if (!n) { n = document.createElement('div'); n.className = 'livewarn small'; n.style.cssText = 'color:#fbbf24;margin:2px 0'; const t = box.querySelector('.mtitle'); if (t) t.before(n); else box.prepend(n); }
    n.textContent = '即時報價暫時讀不到，圖只到上一個交易日'; };
  G.MiniChart = async function (sb, code, box, plans, tf, quiet) {
    tf = tf || 'd';
    const title = box.querySelector('.mtitle');
    try {
      if (!SIGS) SIGS = await fetch('data/signals.json').then(r => r.json()).catch(() => ({ s: {}, w: {} }));
      const J = await LinesAPI(sb, code, { tf, n: tf === 'd' ? 300 : tf === 'w' ? 260 : 300 }); if (!J.rows) throw new Error('資料不足');
      const rows = J.rows, L = J.L; liveNote(box, !!J.liveErr);
      if (quiet) { const old = box.querySelector('canvas'); const cv = old.cloneNode(); old.replaceWith(cv); }
      const rules = {}, swing = {};
      for (const [d, rr, ret, days] of (SIGS.s[code] || [])) rules[d] = { r: rr, ret, days };
      for (const [d, rr, ret] of ((SIGS.w || {})[code] || [])) swing[d] = { r: rr, ret };
      for (const p of plans || []) { for (const s of p.swing || []) if (s.code === code) swing[p.d] = swing[p.d] || { r: s.rules, ret: null }; for (const b of p.buys || []) if (b.code === code) rules[p.d] = rules[p.d] || { r: b.rule }; }
      const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'];
      const ch = new Chart(box.querySelector('canvas'), i => { const x = rows[i]; title.textContent = `${x.d}　收 ${fmt(x.rc)}　${ST[L.state[i]] || ''}　動能 ${(L.mom[i] * 100).toFixed(1)}%${swing[x.d] ? '　▲ 波段買點' : rules[x.d] ? '　△ 短線買點' : ''}`; });
      ch.set(tf === 'd' ? { rows, L, idx: J.idx.map(v => v ?? undefined), rules, swing, sells: J.sells, brk: J.brk, mini: true } : { rows, L, idx: J.idx.map(v => v ?? undefined), rules: {}, swing: {}, brk: J.brk, mini: true, tf, noCross: true });
      box._mc = { ch, tf, code };
      return { rows, L, swing, rules };
    } catch (e) { if (quiet) return null; title.textContent = '走勢讀取失敗：' + (e.message || e); return null; }
  };
  // 每秒更新：把伺服器算好的今天這根（價格＋三條線＋顏色）接到圖上，不重新讀整張圖、不改使用者正在看的位置
  G.MiniChart.live = function (box, s) {
    const M = box && box._mc; if (!M || M.tf !== 'd' || !s || !M.ch.data) return; const ch = M.ch, D = ch.data, R = D.rows, L = D.L; if (!R || !R.length) return;
    const k0 = R.length - 1; const atEnd = ch.end >= R.length, pickLast = ch.pick === k0;
    const bar = { d: s.d, o: s.o, h: s.h, l: s.l, c: s.c, v: s.v, ro: s.o, rh: s.h, rl: s.l, rc: s.c, adj: 0 };
    let k;
    if (R[k0].d === s.d) { k = k0; R[k] = { ...R[k], ...bar }; }
    else if (R[k0].d < s.d) { R.push(bar); k = R.length - 1; if (D.idx) D.idx.push(undefined); if (s.g) for (let i = 0; i < k; i++) { const r = R[i]; r.o -= s.g; r.h -= s.g; r.l -= s.g; r.c -= s.g; } }
    else return;
    for (const f of ['trend', 'flow', 'mom', 'state', 'm26']) if (L[f]) L[f][k] = s[f];
    if (L.sig) { const up = x => x === 0 || x === 2; L.sig[k] = k > 0 && L.state[k - 1] != null && s.state != null && up(s.state) !== up(L.state[k - 1]) ? (up(s.state) ? 'buy' : 'sell') : null; }
    if (!D.noCross) D.X = Chart.crosses(R);
    liveNote(box, false); // 每秒更新已經把今天這根接上了
    if (atEnd) ch.end = R.length; if (pickLast || ch.pick == null) ch.pick = R.length - 1;
    ch.draw(); if (ch.pick === R.length - 1) ch._emit();
  };
})(window);
