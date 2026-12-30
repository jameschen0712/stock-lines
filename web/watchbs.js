// 自選股的「今天的買賣點」標籤：純函式（不碰畫面），網頁和 node 單元測試共用。
// 規則和 K 線圖、雷達同一套：買賣點本身來自 /api/lines 的 brk（functions/api/lines.js 的 brkCalc＋shared/brkstate.js），這裡只判斷「現在是哪個時段、要怎麼說」。
// 盤中的即時判斷（每秒用現價重算）用的條件和 shared/brkstate.js 的買點／月線跌破季線相同：
//   買點：現價 > 前 20 日最高收盤、> 季線（含今天）、> 月線站上季線的臨界價（t2060）、≥ 上方套牢 5% 以下的門檻價（ovp）、今天的 K 棒不是空頭反彈
//   賣點：現價 < 臨界價（月線會跌破季線）；另外兩種賣點（賺過 30%／50% 後轉弱）要看 K 棒狀態，用伺服器算好的今天那根（約 1～2 分鐘更新一次）
(function (G) {
  const SW = { m2060: '月線跌破季線', weak2: '賺過 30% 後連 2 天多頭整理', weakma: '賺過 50% 後連 2 天收在月線下' };
  const md = d => { const s = String(d || ''); return +s.slice(5, 7) + '/' + +s.slice(8, 10); };
  const pf = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
  const px = v => (+v.toFixed(v >= 1000 ? 1 : 2)).toLocaleString('en-US', { maximumFractionDigits: 2 }); // 價格：去掉多餘的 0
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

  // 從 /api/lines（tf=d，n ≥ 61）的回應留下要用的部分。at：這份資料是台北時間幾點讀到的（HH:MM，判斷「今天那根是不是已經收盤」用）
  function prep(J, at) {
    const R = (J && J.rows) || [], B = (J && J.brk) || null; if (!R.length || !B) return null;
    const n = R.length, D = R.map(r => String(r.d).slice(0, 10));
    return { lastD: D[n - 1], prevD: n > 1 ? D[n - 2] : null, at: at || '00:00', liveErr: !!(J && J.liveErr),
      C: R.slice(-61).map(r => r.c), TR: R.slice(-61).map(r => r.c > 0 && r.rc > 0 ? r.rc / r.c : 1), // TR：還原價 × TR＝當時實際股價（比例還原；最後一根＝1）
      b: B.b || {}, s: B.s || {}, sw: B.sw || {}, bp: B.bp || {}, hi: B.hi || {}, t2060: B.t2060, tday: B.tday ? String(B.tday).slice(0, 10) : null, stl: B.stl ?? null, ov: B.ov ? { p: B.ov.p, nx: B.ov.nx } : null };
  }

  // 時段：today／hm／dow 是台北時間；qDate 是即時報價的日期（開盤後還不是今天＝今天沒開市，例如國定假日）
  //   'pre'  ：平日 09:00 前（今天會開盤）
  //   'mkt'  ：平日 09:00～13:30，或 13:30 後但 /api/lines 還沒拿到 13:31 以後的今天收盤（收盤確認中，最晚到 14:30）
  //   'post' ：今天收盤已確認（/api/lines 的最後一根是今天、而且是 13:31 以後讀到的）
  //   'late' ：平日 14:30 後，今天的收盤一直沒拿到（例如即時報價讀不到）：不再當盤中，上一個交易日的訊號照樣是「今天」
  //   'off'  ：週末、國定假日（今天不開市）
  function phase(info, ctx) {
    const wk = ctx.dow >= 1 && ctx.dow <= 5, hm = ctx.hm;
    const closed = wk && ctx.qDate && hm >= '09:05' && ctx.qDate < ctx.today; // 開盤時間過了，報價還停在以前的日子：今天沒開市
    if (!wk || closed) return 'off';
    if (hm < '09:00') return 'pre';
    if (info && info.lastD === ctx.today && info.at >= '13:31') return 'post';
    if (hm < '13:30') return 'mkt';
    return hm < '14:30' ? 'mkt' : 'late';
  }

  // 已確認的買賣點（不含今天盤中那根）＋盤中要用的臨界價
  function base(info, ctx) {
    const ph = phase(info, ctx);
    const liveRow = info.lastD === ctx.today && ph !== 'post'; // 最後一根是今天、還沒收盤確認
    const LC = liveRow ? info.prevD : info.lastD; // 上一根已確認的 K 棒日期
    const keys = M => Object.keys(M).filter(d => d <= LC).sort();
    const lb = keys(info.b).pop() || null, ls = keys(info.s).pop() || null;
    const holding = !!lb && (!ls || lb > ls);
    // 今天這根要用的臨界價（還原價 × 最後一根已確認 K 棒的換算比例＝當時的實際股價）
    const C = liveRow ? info.C.slice(0, -1) : info.C.slice(), TR = liveRow ? info.TR.slice(0, -1) : info.TR.slice();
    let thr = null;
    if (C.length >= 59 && C.slice(-59).every(Number.isFinite)) {
      const k = (TR.at(-1) || 1) * (!liveRow && info.lastD < ctx.today && ctx.f > 0 && ctx.f !== 1 ? ctx.f : 1); // 今天除權息、減資（wlive 的 f）：以前的價格都乘上 f
      const s59 = C.slice(-59).reduce((a, v) => a + v, 0), s19 = C.slice(-19).reduce((a, v) => a + v, 0);
      thr = { h20: Math.max(...C.slice(-20)) * k, ma60: s59 / 59 * k, t2060: (s59 - 3 * s19) / 2 * k, ovp: info.ov ? (liveRow ? info.ov.p : info.ov.nx != null ? info.ov.nx * (k / (TR.at(-1) || 1)) : null) : null };
    } else if (liveRow && info.tday === ctx.today && Number.isFinite(info.t2060)) thr = { t2060: info.t2060 };
    return { ph, liveRow, LC, lb, ls, holding, thr };
  }

  // 回傳 null（沒有標籤）或 { r 優先順序 1～5, k 種類, t 標籤, sub 小字, tip 點開的說明, d 訊號日, live 是不是盤中訊號 }
  //   ctx：{ today, hm, dow, qDate, price 現價, st 今天 K 棒狀態（wlive；沒有就用伺服器的）, h20（wlive 的前 20 日最高收盤，備用）, f（今天除權息、減資的還原因子，1＝沒有）}
  // 高檔買點（只是提醒，見 web/highbuy.js）：買點那天收盤離季線 30% 以上的，標籤多一個 hi（離季線多少），說明後面加上回測的話；買賣判斷完全不變
  const HB = () => G.HighBuy || null;
  // 大盤沒過關（ctx.mk：每日計畫的大盤收盤、季線、半年線）：買點照樣標出來，但寫明照規則先不買，和今日頁、雷達說法一致
  const mkBad = m => !!(m && m.close > 0 && m.ma60 > 0 && m.ma120 > 0 && !(m.close > m.ma60 && m.close >= m.ma120 * 0.97));
  function mkGate(x, ctx) { if (!x || !/^buy(Open|Close)$/.test(x.k) || !mkBad(ctx.mk)) return x; const m = ctx.mk, cur = m.d === x.d;
    return { ...x, weak: true, t: `${x.d === ctx.today ? '今天' : md(x.d)} 收盤出現買點`.replace('今天 ', '今天'), sub: cur ? '大盤沒過關，照規則先不買' : `大盤到 ${md(m.d)} 還沒過關，先不買`, tip: `${md(x.d)} 收盤符合買點條件（創 20 日新高、站上季線、月線在季線上、上方套牢 5% 以下），但加權 ${md(m.d)} 收盤還沒過關，照規則先不買突破買點，只供觀察。` }; }
  function tag(info, ctx) { const x = mkGate(tag0(info, ctx), ctx); if (!x || !/^(buy|hold)/.test(x.k) || !HB()) return x;
    const X = x.k === 'buyLive' ? base(info, ctx) : null, hi = x.k === 'buyLive' ? (X && X.thr && Number.isFinite(X.thr.ma60) ? HB().live(ctx.price, X.thr.ma60) : null) : info.hi && Number.isFinite(info.hi[x.d]) ? info.hi[x.d] : null;
    return HB().is(hi) ? { ...x, hi, tip: `${x.tip} ${HB().text(hi)}${x.live ? '（盤中用現價算，收盤才確認）' : ''}` } : x; }
  function tag0(info, ctx) {
    if (!info) return null;
    const X = base(info, ctx), { ph, liveRow, LC, lb, ls, holding, thr } = X;
    const p = ctx.price > 0 ? ctx.price : NaN;
    const fri = ctx.dow === 5;
    // ---- 1、2：上一個交易日（或今天收盤後的今天）收盤出現的買賣點 ----
    const fresh = LC && dayDiff(LC, ctx.today) <= 12; // 資料太舊（好幾天沒更新）就不說「今天」；12 天涵蓋春節長假
    if (fresh && ls === LC && lb && lb < ls) {
      const why = SW[info.sw[LC]] || '賣點';
      if (LC === ctx.today) return { r: 1, k: 'sellClose', d: LC, t: `今天收盤出現賣點 → ${fri ? '下個交易日' : '明天'}開盤賣`, sub: why, tip: `今天（${md(LC)}）收盤出現賣點：${why}。照規則${fri ? '下個交易日' : '明天'}開盤賣出。` };
      const when = ph === 'off' ? '下個交易日' : '今天';
      return { r: 1, k: 'sellOpen', d: LC, t: `${when}開盤賣`, sub: why, tip: `${md(LC)} 收盤出現賣點：${why}。照規則${when}開盤賣出。` };
    }
    if (fresh && lb === LC) {
      const bp = info.bp[LC];
      if (LC === ctx.today) return { r: 2, k: 'buyClose', d: LC, t: `今天收盤出現買點 → ${fri ? '下個交易日' : '明天'}開盤買`, sub: '', tip: `今天（${md(LC)}）收盤創 20 日新高、站上季線、月線在季線上、上方套牢 5% 以下：照規則${fri ? '下個交易日' : '明天'}開盤買進；開盤沒買到的話，中午前買也是可接受的替代做法。` };
      const when = ph === 'off' ? '下個交易日' : '今天';
      const sub = Number.isFinite(bp) && when === '今天' ? `開盤 ${px(bp)}${p > 0 ? '，現價 ' + pf(p / bp - 1) : ''}` : `${md(LC)} 收盤出現買點`;
      return { r: 2, k: 'buyOpen', d: LC, t: `${when}開盤買`, sub, tip: `${md(LC)} 收盤出現買點（創 20 日新高、站上季線、月線在季線上、上方套牢 5% 以下）。照規則${when}開盤買進；開盤沒買到的話，中午前買也是可接受的替代做法。` };
    }
    // ---- 3、4：盤中（用現價每秒重算；收盤還成立才算）----
    if (ph === 'mkt' && p > 0 && (!ctx.qDate || ctx.qDate === ctx.today)) { // 報價還是昨天的（今天還沒成交）就不判斷
      if (holding) {
        let why = null;
        if (thr && Number.isFinite(thr.t2060) && p < thr.t2060) why = 'm2060';
        else if (liveRow && info.s[info.lastD] && info.sw[info.lastD] !== 'm2060') why = info.sw[info.lastD]; // 賺過 30%／50% 後轉弱：伺服器算好的今天那根
        else if (!thr && liveRow && info.s[info.lastD]) why = info.sw[info.lastD];
        if (why) { const k = SW[why] || '賣點', x = why === 'm2060' && thr ? `（收盤低於 ${px(thr.t2060)}）` : '';
          return { r: 3, k: 'sellLive', live: true, d: ctx.today, t: '盤中賣點，看收盤', sub: k + x, tip: `持有中（買點 ${md(lb)}），現價 ${px(p)} 讓「${k}」暫時成立${x}。要收盤還成立才算賣點，照規則隔天開盤賣；盤中訊號約一半到收盤會翻掉。` }; }
      } else {
        const st = ctx.st ?? (liveRow ? info.stl : null);
        let ok = null, X20 = null;
        if (thr && Number.isFinite(thr.h20)) { X20 = thr.h20; ok = p > thr.h20 && p > thr.ma60 && p > thr.t2060 && !(thr.ovp > 0 && p < thr.ovp) && st !== 2; }
        else if (liveRow && info.b[info.lastD]) { ok = true; X20 = ctx.h20 > 0 ? ctx.h20 : null; } // 臨界價算不出來時用伺服器的盤中買點
        if (ok) { const X = Math.max(X20 || 0, thr && Number.isFinite(thr.t2060) ? thr.t2060 : 0, thr && Number.isFinite(thr.ma60) ? thr.ma60 : 0, thr && thr.ovp > 0 ? thr.ovp : 0); // 通常就是前 20 日最高收盤；臨界價更高時用臨界價
          return { r: 4, k: 'buyLive', live: true, d: ctx.today, t: '盤中買點，看收盤', sub: X > 0 ? `收盤站穩 ${px(X)} → ${fri ? '下個交易日' : '明天'}開盤買` : `收盤還成立 → ${fri ? '下個交易日' : '明天'}開盤買`, tip: `現價 ${px(p)} 已經符合買點條件（高過前 20 日最高收盤${X20 > 0 ? ' ' + px(X20) : ''}、站上季線、月線在季線上${thr && Number.isFinite(thr.t2060) ? '（臨界價 ' + px(thr.t2060) + '）' : ''}、上方套牢 5% 以下、K 棒不是空頭反彈）。要收盤還成立才算買點，照規則${fri ? '下個交易日' : '明天'}開盤買；盤中訊號約一半到收盤會翻掉。`, x: X }; }
      }
    }
    // ---- 5：買點之後、還沒賣 ----
    if (holding) {
      const bp = info.bp[lb]; const cur = p > 0 ? p : (info.C.at(-1) * (info.TR.at(-1) || 1));
      const sub = Number.isFinite(bp) && cur > 0 ? `現價比買進價 ${pf(cur / bp - 1)}（買進 ${px(bp)}）` : '';
      return { r: 5, k: 'hold', d: lb, t: `買點在 ${md(lb)}，還沒賣`, sub, tip: `${md(lb)} 收盤出現買點，隔天開盤買進${Number.isFinite(bp) ? '（' + px(bp) + '）' : ''}，到目前還沒出現賣點。賣點：月線跌破季線；或賺過 30% 後連 2 天多頭整理；或賺過 50% 後連 2 天收在月線下。` };
    }
    return null;
  }
  G.WatchBS = { mkBad, prep, phase, base, tag, SW, md };
  if (typeof module !== 'undefined') module.exports = G.WatchBS;
})(typeof window !== 'undefined' ? window : globalThis);
