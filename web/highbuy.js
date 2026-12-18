// 「高檔買點」提醒（只是提醒，不改買賣規則：買點、賣點、張數、動作全部照舊）
//   定義：買點那天（訊號日）收盤 ≥ 季線（60 日均線，和 K 線圖同一份還原價）× 1.30
//   研究（2016–2026，12,968 筆突破買點，見研究報告 rs/high/report.md）：
//     離季線 ≥30% 的買點，大賠（≤ −20%）約 21～26%（一般買點不到 1/15），賺 50% 以上的大贏家也是一般的 2 倍多，平均報酬不輸一般買點（約 +4% 對 +3%）；
//     提早賣（跌破月線、回落 15%／20%、連 2 天多頭整理）、只買半份、不買，組合回測 2021–26 都明顯變差 → 規則不改，只加提醒。
// 伺服器（functions/api/lines.js 的 brk.hi、updater/brkheld.js 的 brkNew／brkHeld、updater/plan.js 的 strat.brk）算好「離季線多少」，
// 網站、Telegram 只負責照這裡的字顯示。**web/highbuy.js 必須和這個檔一模一樣**（node tools/test_highbuy_sync.mjs 檢查）。
(function (G) {
  const HIGH = 0.3;
  // 收盤離季線多少（比例，小數 4 位）；算不出來回 null
  const ratio = (close, ma60) => Number.isFinite(close) && Number.isFinite(ma60) && ma60 > 0 ? Math.round((close / ma60 - 1) * 1e4) / 1e4 : null;
  // 盤中：用今天的現價 p 當收盤。b59 是「前 59 天收盤的平均」（還原到今天的價格尺度；雷達基準表 brkAll 的第 4 欄、自選股的 thr.ma60 就是這個數）
  //   季線（含今天）＝(59 × b59 + p) ÷ 60
  const live = (p, b59) => Number.isFinite(p) && p > 0 && Number.isFinite(b59) && b59 > 0 ? ratio(p, (59 * b59 + p) / 60) : null;
  const is = r => Number.isFinite(r) && r >= HIGH - 1e-9;
  const pctN = r => Math.floor(r * 100 + 1e-6); // 無條件捨去：寫「已高於季線 X%」不會多寫
  const tag = r => is(r) ? `高檔 +${pctN(r)}%` : ''; // 短版標籤
  const TXT = '2016–2026 回測，這類買點約每 4–5 筆就有 1 筆賠超過 20%（一般買點不到 1/15），但賺 50% 以上的大贏家也是一般的 2 倍多，平均報酬不輸一般買點（約 +4% 對 +3%）。提早賣回測反而更差，照規則操作；買之前先確認能承受較大的回檔。';
  const text = r => is(r) ? `高檔買點：收盤已高於季線 ${pctN(r)}%（30% 以上）。${TXT}` : ''; // 完整說明
  // 已經買進的持股（導師建議）：副標用
  const held = r => is(r) ? `高檔買點買進（買點那天收盤高於季線 ${pctN(r)}%）：回檔可能比較大，照規則操作，不提早賣` : '';
  // 網頁用的小標籤（滑過看說明；點一下跳出說明，不會打開 K 線圖）。伺服器用不到，放這裡是為了網頁和伺服器同一份字
  const chip = (r, sep = '') => is(r) ? `<span class="hbw" data-hbtip="${pctN(r)}" title="${text(r)}">${tag(r)}</span>${sep}` : '';
  if (typeof document !== 'undefined' && document.addEventListener && !G.__hbtip) { G.__hbtip = 1;
    const close = () => { const o = document.getElementById('hbpop'); if (o) o.remove(); };
    document.addEventListener('click', e => { const t = e.target && e.target.closest && e.target.closest('[data-hbtip]'); close(); if (!t) return;
      e.preventDefault(); e.stopPropagation(); const d = document.createElement('div'); d.id = 'hbpop'; d.className = 'hbpop'; d.setAttribute('role', 'dialog');
      d.textContent = text(+t.dataset.hbtip / 100 + 1e-6); document.body.appendChild(d); const b = t.getBoundingClientRect(), w = Math.min(320, innerWidth - 16);
      d.style.width = w + 'px'; d.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.left)) + 'px'; d.style.top = (b.bottom + 6 + scrollY) + 'px'; }, true);
    document.addEventListener('scroll', close, { passive: true }); }
  const X = { HIGH, ratio, live, is, tag, text, held, chip, TXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = X;
  G.HighBuy = X;
})(typeof globalThis !== 'undefined' ? globalThis : this);
