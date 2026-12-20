// 後續 N 個交易日的「歷史相似情況」範圍（畫圖用）。統計和分組都在伺服器（/api/lines 回傳 fc，已經依這檔的波動度調整），這裡只負責畫。
// 這不是預測：是「過去跟現在很像的時候，之後怎麼走」的統計範圍。
// fc.q[天數] = [下緣, 25%, 中位數, 75%, 上緣]（下緣／上緣是 fc.p 的第 0、4 個百分位，約九成／一成，合起來是「八成」範圍）
(function (G) {
  const at = (c, n) => { const D = c.days; let j = D.findIndex(d => d >= n); if (j < 0) j = D.length - 1; if (D[j] === n || j === 0) return { q: c.q[j], up: c.up[j] }; const a = D[j - 1], b = D[j], t = (n - a) / (b - a); return { q: c.q[j].map((v, k) => c.q[j - 1][k] + (v - c.q[j - 1][k]) * t), up: c.up[j - 1] + (c.up[j] - c.up[j - 1]) * t }; };
  const f2 = v => v >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(2);
  const pc = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  const up5 = v => Math.round(v * 20) * 5; // 上漲比例四捨五入到 5%
  // 回測數字（統計檔附的走前驗證結果；舊檔沒有就用研究時的數字）
  const wf = c => ({ dir: Math.round(((c.wf && c.wf.dir) || 0.52) * 100), cover: Math.round(((c.wf && c.wf.cover) || 0.8) * 100) });
  // 一句話版本（把脈卡用）
  function text(c, price, n) { if (!c) return ''; const x = at(c, n); return `歷史上和現在類似的情況（樣本 ${c.n.toLocaleString()} 次），${n} 個交易日後上漲的比例 ${up5(x.up)}%，中位數 ${pc(x.q[2])}，八成落在 ${pc(x.q[0])}～${pc(x.q[4])}`; }
  // 完整說明（K 線圖下方）
  function note(c, n) { const x = at(c, n), w = wf(c);
    return `歷史上和現在類似的情況（樣本 ${c.n.toLocaleString()} 次），${n} 個交易日後上漲的比例 ${up5(x.up)}%，中位數 ${pc(x.q[2])}，八成落在 ${pc(x.q[0])}～${pc(x.q[4])}。<span class="muted">這是統計範圍，<b>不是預測</b>：逐年回測（${(c.wf && c.wf.from) || 2017}–${(c.wf && c.wf.to) || 2026}），用上漲比例猜方向只對約 ${w.dir}%，和丟銅板差不多；八成範圍實際涵蓋約 ${w.cover}%。</span>`; }
  // 扇形圖：深色＝一半的機會（25～75%）、淺色＝八成的機會、白線＝中位數
  function svg(c, price, n, W = 560, H = 170) {
    if (!c) return ''; const steps = []; for (let d = 0; d <= n; d++) { if (d === 0) steps.push({ d, q: [0, 0, 0, 0, 0] }); else steps.push({ d, q: at(c, d).q }); }
    const vals = steps.flatMap(s => [s.q[0], s.q[4]]); const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0); const m = { l: 6, r: 104, t: 10, b: 20 };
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
  // 一整塊（含天數選擇）放進 box；price 用原始收盤。
  // onSim(on, n, prev, keep)：「歷史上一個類似例子」——on=true 時伺服器隨機抽一條歷史走勢畫在 K 線右邊（prev＝上一次抽到的編號，避免重複；keep=true＝只改天數、沿用同一條），false＝拿掉；回傳抽到的編號
  function mount(box, c, price, key = 'fcN', onSim) {
    if (!c) { box.innerHTML = '<p class="muted small">資料不足，算不出歷史相似情況（例如剛上市、指標還在暖身）。</p>'; return; }
    let n = 20; try { n = +localStorage.getItem(key) || 20; } catch (e) {}
    let SIM = false, PICK = null, BUSY = false;
    const draw = () => { box.innerHTML = `<div class="fchead"><b>後續 ${n} 個交易日的歷史範圍</b><span class="fcn">${[5, 10, 20, 40, 60].map(d => `<button class="ghost small ${d === n ? 'on' : ''}" data-fn="${d}">${d} 天</button>`).join('')}</span></div>${svg(c, price, n)}<p class="small">${note(c, n)}</p><details class="why small muted"><summary>深色＝一半的機會、淺色＝八成的機會；不是預測。<span class="whyq">為什麼？</span></summary><p>深色是一半的機會（25%～75%）、淺色是八成的機會；還有約一成比上緣更高、一成比下緣更低。範圍已經依這檔股票最近 20 天的波動大小調整（波動大的範圍寬）。樣本是 2015 年以來上市櫃普通股裡，「三條線狀態、動能、大盤在 60 日線上下」和現在一樣的情況。${key === 'rpFcN' ? '<br>注意：這份統計用的是 2015～2026 年的全部資料，可能包含練習日期之後的行情，只當參考。' : ''}</p></details>`;
      if (onSim) { box.insertAdjacentHTML('afterbegin', `<div class="fchead fcsim"><b>歷史上一個類似例子（不是預測）</b><span class="fcn"><button class="ghost small ${SIM ? 'on' : ''}" data-sim="1">${SIM ? '再抽一個' : '抽一個畫在 K 線右邊'}</button>${SIM ? '<button class="ghost small" data-sim="0">拿掉</button>' : ''}</span></div><details class="why small muted"><summary>隨機抽一段歷史上真的發生過的類似走勢，<b>不是預測</b>。<span class="whyq">為什麼？</span></summary><p>從歷史上和現在情況相似的走勢裡<b>隨機抽一段真的發生過的</b>，套到現在的價格上（半透明 K 棒）；長度跟著上面選的天數。每次抽到的都不一樣，只是很多可能裡的一個，用來感受「可能會怎麼晃」，<b>不是預測</b>。</p></details>`);
        box.querySelectorAll('[data-sim]').forEach(b => b.onclick = async () => { if (BUSY) return; const on = b.dataset.sim === '1'; BUSY = true;
          try { const k = await onSim(on, n, PICK); SIM = on && k != null; PICK = SIM ? k : null; } finally { BUSY = false; } draw(); }); }
      box.querySelectorAll('[data-fn]').forEach(b => b.onclick = async () => { n = +b.dataset.fn; try { localStorage.setItem(key, n); } catch (e) {} draw();
        if (onSim && SIM) { const k = await onSim(true, n, PICK, true); SIM = k != null; PICK = k; draw(); } }); };
    draw();
  }
  G.Forecast = { at, text, svg, mount };
})(window);
