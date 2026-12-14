// 盤中即時買點：用前一天收盤的狀態（plan.state）＋現價，算出今天的六種買點
// 公式和收盤後的 updater/plan.js 相同（今天的值＝把現價當成今天收盤）。
(function (G) {
  const VCURVE = [[0, 0], [5, 0.07], [15, 0.14], [30, 0.22], [60, 0.34], [90, 0.44], [120, 0.52], [150, 0.6], [180, 0.67], [210, 0.74], [240, 0.81], [265, 0.89], [270, 1]];
  const frac = hm => { const [h, m] = String(hm || '13:30').split(':').map(Number); const t = (h - 9) * 60 + m; if (t <= 0) return null; if (t >= 270) return 1; for (let i = 1; i < VCURVE.length; i++) if (t <= VCURVE[i][0]) { const [a, fa] = VCURVE[i - 1], [b, fb] = VCURVE[i]; return fa + (fb - fa) * (t - a) / (b - a); } return 1; };
  // plan：前一天的計畫；Q：{code:{price,open,high,low,vol(張),prev}}；hm：現在時間；ixPrice：加權現價
  function liveSignals(plan, Q, hm, ixPrice) {
    const out = []; const panic = []; const S = plan.state || {}; const f = frac(hm);
    const M = plan.market || {}; const gap = ixPrice && M.thrNext ? ixPrice / ((M.thrNext * 59 + ixPrice) / 60) - 1 : (M.close && M.ma60 ? M.close / M.ma60 - 1 : null); const deep = gap != null && gap < -0.10;
    for (const [code, st] of Object.entries(S)) {
      const q = Q[code]; if (!q || !q.price) continue;
      const [name, c1, s25, s19, s59, s71, xAgo, hh55, v20, g0, q0, p3prev, bull0, all30, touched, base20, val20, prevHigh] = st;
      const p = q.price, hi = q.high || p, lo = q.low || p, vol = (q.vol || 0) * 1000;
      const mom = p / ((s25 + p) / 26) - 1, m20 = (s19 + p) / 20, m60 = (s59 + p) / 60, m72 = (s71 + p) / 72;
      const trend = (p - m72) - xAgo, r20 = p / base20 - 1;
      const p3 = (hi + lo + p) / 3, k = 2 / 9;
      const g1 = Math.max(p3 - p3prev, 0) * vol * k + g0 * (1 - k), q1 = Math.max(p3prev - p3, 0) * vol * k + q0 * (1 - k);
      const flow = (g1 + q1) > 0 ? g1 / (g1 + q1) - 0.5 : 0;
      const bull = mom > 0 || (trend > 0 && flow > 0), all3 = trend > 0 && flow > 0 && mom > 0;
      const projVol = f ? vol / f : vol;
      const types = []; const whys = [];
      if (!deep && mom < -0.10 && r20 >= plan.r20cut) { types.push('swing'); whys.push(`比 26 日均線低 ${(-mom * 100).toFixed(1)}%，近 20 天漲跌 ${(r20 * 100).toFixed(1)}% 仍在前 20%（強勢股急殺）。`); }
      if (mom < -0.10 && ixPrice && ixPrice < plan.market.thrNext && lo > prevHigh) { types.push('short'); whys.push(`比 26 日均線低 ${(-mom * 100).toFixed(1)}%，大盤在季線下，今天最低仍高於昨天最高（超跌跳空）。`); }
      if (mom < -0.10 && q.open && p / q.open - 1 > 0.04 && p > c1) panic.push({ code, name, val20, mom });
      if (all3 && !all30) types.push('three');
      if (bull && !bull0) types.push('flip');
      if (trend > 0 && p > hh55 && projVol > 2 * v20 && mom < 0.2) types.push('breakout');
      if (trend > 0 && p > m60 && bull && !bull0 && touched) types.push('pullback');
      if (types.length) out.push({ code, name, price: p, prev: c1, val20, mom, above60: p > m60, trendUp: trend > 0, types, whys });
    }
    const isPanic = panic.length >= (plan.panicN || 30);
    if (isPanic && !deep) for (const x of panic.sort((a, b) => b.val20 - a.val20).slice(0, 10)) { let o = out.find(y => y.code === x.code); if (!o) { const q = Q[x.code]; o = { code: x.code, name: x.name, price: q.price, prev: S[x.code][1], val20: x.val20, mom: x.mom, types: [], whys: [] }; out.push(o); } if (!o.types.includes('swing')) o.types.push('swing'); o.whys.unshift(`全市場已有 ${panic.length} 檔超跌後拉長紅（恐慌反轉日）。`); }
    return { list: out, panicCount: panic.length, isPanic, deep, gap };
  }
  G.LiveSig = { liveSignals, frac };
  if (typeof module !== 'undefined') module.exports = { liveSignals };
})(typeof window !== 'undefined' ? window : globalThis);
