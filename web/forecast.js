// 後續 N 個交易日的「歷史相似情況」範圍（畫圖用）。統計和分組都在伺服器（/api/lines 回傳 fc），這裡只負責畫。
// 這不是預測：是「過去跟現在很像的時候，之後怎麼走」的統計範圍。
(function (G) {
  const at = (c, n) => { const D = c.days; let j = D.findIndex(d => d >= n); if (j < 0) j = D.length - 1; if (D[j] === n || j === 0) return { q: c.q[j], up: c.up[j] }; const a = D[j - 1], b = D[j], t = (n - a) / (b - a); return { q: c.q[j].map((v, k) => c.q[j - 1][k] + (v - c.q[j - 1][k]) * t), up: c.up[j - 1] + (c.up[j] - c.up[j - 1]) * t }; };
  const f2 = v => v >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(2);
  const pc = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  function text(c, price, n) { if (!c) return ''; const x = at(c, n); return `歷史上類似情況，${n} 個交易日後：一半的機會落在 ${f2(price * (1 + x.q[1]))}～${f2(price * (1 + x.q[3]))}（${pc(x.q[1])}～${pc(x.q[3])}），中間值 ${f2(price * (1 + x.q[2]))}，上漲機率 ${Math.round(x.up * 100)}%`; }
  // 扇形圖：深色＝一半的機會（25～75%）、淺色＝八成的機會（10～90%）、白線＝中間值
  function svg(c, price, n, W = 560, H = 170) {
    if (!c) return ''; const steps = []; for (let d = 0; d <= n; d++) { if (d === 0) steps.push({ d, q: [0, 0, 0, 0, 0] }); else steps.push({ d, q: at(c, d).q }); }
    const vals = steps.flatMap(s => [s.q[0], s.q[4]]); const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0); const m = { l: 6, r: 74, t: 10, b: 20 };
    const X = d => m.l + (W - m.l - m.r) * d / n, Y = v => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo || 1));
    const band = (a, b) => steps.map((s, i) => `${i ? 'L' : 'M'}${X(s.d).toFixed(1)},${Y(s.q[a]).toFixed(1)}`).join('') + steps.slice().reverse().map(s => `L${X(s.d).toFixed(1)},${Y(s.q[b]).toFixed(1)}`).join('') + 'Z';
    const mid = steps.map((s, i) => `${i ? 'L' : 'M'}${X(s.d).toFixed(1)},${Y(s.q[2]).toFixed(1)}`).join('');
    const e = steps.at(-1).q; const lab = (v, col) => `<text x="${W - m.r + 4}" y="${Y(v) + 4}" fill="${col}" font-size="11">${f2(price * (1 + v))}（${pc(v)}）</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="後續 ${n} 個交易日的歷史相似情況範圍">
      <line x1="${m.l}" x2="${W - m.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="#64748b" stroke-dasharray="3 3"/>
      <path d="${band(0, 4)}" fill="rgba(56,189,248,.16)"/><path d="${band(1, 3)}" fill="rgba(56,189,248,.34)"/><path d="${mid}" fill="none" stroke="#e5e7eb" stroke-width="1.6"/>
      ${lab(e[4], '#94a3b8')}${lab(e[3], '#7dd3fc')}${lab(e[2], '#e5e7eb')}${lab(e[1], '#7dd3fc')}${lab(e[0], '#94a3b8')}
      <text x="${m.l}" y="${H - 5}" fill="#8391a3" font-size="10">今天 ${f2(price)}</text><text x="${W - m.r}" y="${H - 5}" fill="#8391a3" font-size="10" text-anchor="end">${n} 個交易日後</text></svg>`;
  }
  // 一整塊（含天數選擇）放進 box；price 用原始收盤
  function mount(box, c, price, key = 'fcN', onSim) {
    if (!c) { box.innerHTML = '<p class="muted small">資料不足，算不出歷史相似情況（例如剛上市、指標還在暖身）。</p>'; return; }
    let n = 20; try { n = +localStorage.getItem(key) || 20; } catch (e) {}
    const draw = () => { box.innerHTML = `<div class="fchead"><b>後續走勢模擬</b><span class="fcn">${[5, 10, 20, 40, 60].map(d => `<button class="ghost small ${d === n ? 'on' : ''}" data-fn="${d}">${d} 天</button>`).join('')}</span></div>${svg(c, price, n)}<p class="small">${text(c, price, n)}。</p><p class="muted small">這<b>不是預測</b>：是 2015 年以來上市股票裡，「三條線狀態、動能、大盤位置」和現在很像的 ${c.n.toLocaleString()} 個情況，之後實際走勢的分布。深色是一半的機會、淺色是八成的機會；還有一成的機會比上緣更高、一成比下緣更低。${key === 'rpFcN' ? '<br>注意：這份統計用的是 2015～2026 年的全部資料，可能包含練習日期之後的行情，只當參考。' : ''}</p>`;
      if (onSim) { box.insertAdjacentHTML('afterbegin', `<div class="fchead fcsim"><b>模擬後續 K 棒（畫在上面的 K 線右邊）</b><span class="fcn">${[['off', '不顯示'], ['bear', '偏悲觀'], ['mid', '中間'], ['bull', '偏樂觀'], ['rand', '隨機一條']].map(([k, t]) => `<button class="ghost small ${SIM === k ? 'on' : ''}" data-sim="${k}">${t}</button>`).join('')}</span></div><p class="muted small">模擬的 K 棒是<b>歷史上真的發生過</b>、而且當時情況和現在很像的一段走勢，套到現在的價格上；長度跟著下面選的天數。這只是其中一種可能，不是預測。</p>`);
        box.querySelectorAll('[data-sim]').forEach(b => b.onclick = () => { SIM = b.dataset.sim; draw(); onSim(SIM === 'off' ? null : SIM, n); }); }
      box.querySelectorAll('[data-fn]').forEach(b => b.onclick = () => { n = +b.dataset.fn; try { localStorage.setItem(key, n); } catch (e) {} draw(); if (onSim && SIM !== 'off') onSim(SIM, n); }); };
    let SIM = 'off';
    draw();
  }
  G.Forecast = { at, text, svg, mount };
})(window);
