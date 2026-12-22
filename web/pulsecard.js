// 把脈卡片的畫面（今日操作頁和個股把脈頁共用）
(function (G) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const p0 = v => Number.isFinite(v) ? Math.round(v * 100) + '%' : '—';
  const LIGHT = { green: ['偏強', '#dc2626'], yellow: ['觀望', '#d97706'], red: ['偏弱', '#16a34a'] }; // 台股習慣：紅＝強、綠＝弱
  const card = (c, open) => {
      const L = LIGHT[c.light], H = c.hold || {}, n = c.now;
      const lv = c.levels.filter(l => ['lo20', 'm20', 'm60', 'cost', 'stop', 'target'].includes(l.key));
      const ch = c.chips;
      return `<article class="pc" style="border-left-color:${L[1]}">
        <div class="row1"><a class="nm" href="pulse.html#${esc(c.code)}">${esc(c.name)} <span class="cd">${esc(c.code)}</span></a><span class="tag" style="background:${L[1]};color:#fff">${L[0]}</span>
          <span class="px ${cls(c.chg)}">${fmt(c.price)}</span><span class="${cls(c.chg)}">${pct(c.chg, 2)}</span></div>
        ${(c.sells || []).length && window.SellSig ? `<p class="sl">${c.sells.map(t => { const T = SellSig.TYPES[t]; return `<span class="tag ${T.good ? 'srisk' : 'sgray'}" title="${esc(T.stat)}">${T.good ? '▽!' : '▼'} ${esc(T.name)}</span>`; }).join(' ')}${SellSig.good(c.sells).length ? '<span class="muted small"> 風險提醒，不是賣點（照規則續抱）</span>' : '<span class="muted small"> 常見訊號，回測和繼續抱差不多，只當參考</span>'}</p>` : ''}
        <p class="hd">${esc(c.head)}</p>
        ${c.mixDays != null ? `<p class="small muted">⚠️ 正式上市櫃才 ${c.mixDays} 天，均線還含先前的興櫃價，建議僅供參考（滿 80 天就會排除）。</p>` : ''}
        ${window.Forecast && c.ind ? (t => t ? `<p class="fcline small">📈 ${esc(t)}。<span class="muted">（歷史統計，不是預測）</span></p>` : '')(Forecast.text(c.ind.fc, c.price, 20)) : ''}
        ${n ? `<p class="nw"><b>盤中：</b>${esc(n.text)}</p>` : ''}
        <div class="meta">${c.hold ? `<span>損益 <b class="${cls(H.pnl)}">${pct(H.pnlPct)}</b>（${fmt(H.pnl, 0)}）</span><span>占 ${p0(H.weight)}</span>` : ''}<span>${esc(c.ind.stateName)}</span>${ch && ch.read[0] ? `<span>${esc(ch.read[0].replace(/（.*?）/, ''))}</span>` : ''}</div>
        <div class="lv">${lv.map(l => `<span class="${l.price < c.price ? 'below' : 'above'}"><i>${esc(l.label)}</i>${fmt(l.price)}</span>`).join('')}</div>
        ${window.MiniChart ? `<details class="pck" data-code="${esc(c.code)}"><summary>看 K 線（轉折箭頭）</summary><div class="mini"><div class="mtitle muted small">讀取中…</div><canvas></canvas></div></details>` : ''}
        <details${open ? ' open' : ''}><summary>看完整病歷</summary>${detailHtml(c)}</details>
      </article>`;
    };
  function detailHtml(c) {
    const H = c.hold, I = c.ind, n = c.now, o = c.odds, ch = c.chips;
    const rows = [];
    rows.push(`<h4>條件式計畫</h4><ul>${c.plan.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`);
    rows.push(`<h4>為什麼是「${esc(c.lightName)}」</h4><ul>${c.factors.map(f => `<li>${f.good ? '👍' : '👎'} ${esc(f.t)}</li>`).join('')}</ul>`);
    if (n) rows.push(`<h4>盤中 4 件事（${esc(n.hm)}）</h4><table class="tbl"><tr><td>跟大盤比</td><td>${pct(n.chg, 2)} vs 大盤 ${pct(n.ixChg, 2)} → ${n.rel <= -0.01 ? '比大盤弱' : n.rel >= 0.01 ? '比大盤強' : '同步'}</td></tr>
      <tr><td>成交量</td><td>${n.volRatio ? `預估全天 ${n.volRatio.toFixed(2)} 倍 20 日均量${n.volRatio >= 1.5 ? '（爆量）' : n.volRatio <= 0.7 ? '（量縮）' : ''}` : '開盤太早，還不準'}</td></tr>
      <tr><td>關鍵價位</td><td>${n.flags.length ? n.flags.map(f => esc(f.text)).join('、') : '沒有碰到'}${n.vwapAbove == null ? '' : n.vwapAbove ? '；在今天均價之上' : '；在今天均價之下'}${n.outRatio != null ? `；外盤占 ${p0(n.outRatio)}` : ''}</td></tr>
      <tr><td>同類股</td><td>${Number.isFinite(n.secMed) ? `${esc(c.sectorName)} 前 ${n.secN} 大中位數 ${pct(n.secMed)}，${p0(n.secBreadth)} 下跌；這檔${n.vsSec <= -0.015 ? '比同業弱' : n.vsSec >= 0.015 ? '比同業強' : '和同業差不多'}` : '—'}</td></tr></table>`);
    if (H) rows.push(`<h4>你的持股</h4><p>${H.shares.toLocaleString()} 股，平均成本 ${fmt(H.cost)}，損益 ${pct(H.pnlPct)}（${fmt(H.pnl, 0)} 元，未扣費用）。${H.need > 0 ? `回本要漲 <b>${pct(H.need)}</b>；歷史上相似情況，60 個交易日內最高價漲到這個幅度的機率約 <b>${p0(H.reach60)}</b>，120 個交易日內約 <b>${p0(H.reach120)}</b>。` : ''}</p>`);
    if (o) rows.push(`<h4>歷史勝算</h4><p>${esc(o.text)} 5 個交易日後上漲機率 ${p0(o.up5)}；20 個交易日常見範圍 ${pct(o.lo20)} 到 ${pct(o.hi20)}，期間最大跌幅一半超過 ${pct(o.ddMed)}。</p><p class="muted small">全體上市股票 2015–2026 的統計，同一天很多檔一起出現，實際把握度比數字低。</p>`);
    if (ch) rows.push(`<h4>籌碼（${esc(ch.asOf || '')}）</h4><ul>${ch.read.map(x => `<li>${esc(x)}</li>`).join('')}${ch.fHold != null ? `<li>外資持股 ${ch.fHold}%${ch.fHoldChg20 != null ? `，20 個交易日${ch.fHoldChg20 >= 0 ? '增加' : '減少'} ${Math.abs(ch.fHoldChg20).toFixed(2)} 個百分點` : ''}</li>` : ''}</ul>`);
    rows.push(`<h4>位置</h4><table class="tbl"><tr><td>20／60／240 日線</td><td>${fmt(I.m20)}／${fmt(I.m60)}／${fmt(I.m240)}</td></tr><tr><td>近一年高／低</td><td>${fmt(I.hi250)}／${fmt(I.lo250)}（離高點 ${pct(c.price / I.hi250 - 1)}）</td></tr>
      <tr><td>近 5／20／60 個交易日</td><td>${pct(I.ret5)}／${pct(I.ret20)}／${pct(I.ret60)}（大盤 ${pct(I.ixRet5)}／${pct(I.ixRet20)}／${pct(I.ixRet60)}）</td></tr><tr><td>每天平均波動</td><td>${fmt(I.atr)}（${(I.atrPct * 100).toFixed(1)}%）</td></tr></table>`);
    rows.push(`<h4>關鍵價位</h4><table class="tbl">${c.levels.map(l => `<tr><td>${esc(l.label)}</td><td><b>${fmt(l.price)}</b>（${pct(l.dist)}）</td><td class="muted">${esc(l.why)}</td></tr>`).join('')}</table>`);
    rows.push('<p class="muted small">這些是依資料整理的條件與參考價位，不是回測過的賣出規則，也不是投資建議。</p>');
    return `<div class="det">${rows.join('')}</div>`;
  }
  // 病歷卡的 K 線：打開時才讀
  document.addEventListener('toggle', e => { const d = e.target; if (!d.classList || !d.classList.contains('pck') || !d.open || d.dataset.loaded) return; d.dataset.loaded = 1; if (window.MiniChart && window.__sb) MiniChart(window.__sb, d.dataset.code, d.querySelector('.mini'), []); }, true);
  G.PulseUI = { card, detail: detailHtml, LIGHT, p0 };
})(window);
