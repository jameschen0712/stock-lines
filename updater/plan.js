// 收盤後算出「明天的操作計畫」：明天開盤要買的股票、盤中要盯的預備名單、大盤狀態。
// 規則與參數來自 2015–2026 回測（研究程式 research/winrate/）。只用上市普通股（上櫃尚未回測）。
//
// 輸入：stocks [{code,name,market}]，rowsByCode {code: [{d,o,h,l,c,v,ref}] 依日期排序，未還原}，index [{d,c}]
// 輸出：{ d, market, rules, buys:[...], watch:[...], strong:[...], r20cut }

const SellSig = require('../shared/sellsig.js');
const RULES = {
  A: { name: '強勢股急殺', tp: 0.05, maxDays: 20,
       how: '近一個月漲幅排在前 20% 的強勢股，收盤卻跌到 26 日均線下 10% 以上',
       stats: '2015–2026 回測 337 筆，勝率 95%，每筆平均 +4.2%，最差一筆 −18%' },
  B: { name: '超跌跳空', tp: 0.03, maxDays: 20,
       how: '股價跌到 26 日均線下 10% 以上、大盤在 60 日線下，當天最低價還高於前一天最高價（跳空沒回補）',
       stats: '2015–2026 回測 1353 筆，勝率 97%，每筆平均 +2.1%，最差一筆 −33%' },
  P: { name: '恐慌反轉日', tp: 0.05, maxDays: 20,
       how: '同一天有 30 檔以上上市股跌到 26 日均線下 10% 以上又收長紅（漲超過 4%），買其中成交值最大的 10 檔',
       stats: '2015–2026 共 18 次，18 次都賺；158 筆，勝率 96%，每筆平均 +4.3%，最差一筆 −18%' },
};
const MIN_VALUE = 5e7, PANIC_N = 30;

const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };

// 還原：和 K 線圖同一份（shared/calc.js adjust → shared/adjust2.js 比例還原，含外部事件表），每根多一個 raw＝原始的 {d,o,h,l,c,v,ref}
//   opts：{ cal 交易日, market, code, ev 外部事件表 }（見 updater/adjctx.js）；還原價 × (raw.c ÷ c)＝原始價（最後一根＝1）
const calc = require('../shared/calc.js'); const { overAt, overOk, overPx } = require('../shared/overhang.js'); // 上方套牢（買點條件之一）
function adjust(rows, opts = {}) {
  return calc.adjust(rows, opts).map((r, i) => ({ ...r, raw: rows[i] }));
}

function buildPlan(stocks, rowsByCode, index, chips = {}, adjOpt = () => ({})) { // adjOpt(代號, 市場) → adjust 的 opts（日曆、外部事件表）
  const days = index.map(r => r.d); const N = days.length; const d = days[N - 1];
  const IX = index.map(r => +r.c); const TX60 = sma(IX, 60), TX20 = sma(IX, 20);
  const market = { d, close: IX[N - 1], ma60: TX60[N - 1], below60: IX[N - 1] < TX60[N - 1],
    thrNext: IX.slice(N - 59).reduce((a, b) => a + b, 0) / 59, // 明天收盤低於這個數字 = 在 60 日線下
    ma20: TX20[N - 1], thr20Next: IX.slice(N - 19).reduce((a, b) => a + b, 0) / 19, r5: IX[N - 1] / IX[N - 6] - 1, r20: IX[N - 1] / IX[N - 21] - 1 };
  const U = [];
  for (const st of stocks) {
    if (!['TWSE', 'TPEx'].includes(st.market) || !/^[1-9]\d{3}$/.test(st.code)) continue;
    const raw = rowsByCode[st.code]; if (!raw || raw.length < 151) continue;
    if (raw[raw.length - 1].d !== d) continue; // 今天沒成交
    const R = adjust(raw, adjOpt(st.code, st.market)); const n = R.length;
    // 流動性：近 20 天每天都有成交、平均成交值 ≥ 5000 萬
    const last20 = raw.slice(n - 20); if (last20.length < 20 || days.indexOf(last20[0].d) !== N - 20) continue;
    const val20 = last20.reduce((a, r) => a + r.c * r.v, 0) / 20; if (val20 < MIN_VALUE) continue;
    const C = R.map(r => r.c); const m26 = sma(C, 26);
    const mom = k => C[k] / m26[k] - 1;
    U.push({ tw: st.market === 'TWSE', ind: st.ind || null, ch: st.ch || null, code: st.code, name: st.name, R, C, n, val20, mom0: mom(n - 1), mom1: mom(n - 2),
      r20: C[n - 1] / C[n - 21] - 1, r20p: C[n - 2] / C[n - 22] - 1 });
  }
  // 舊的規則（波段、短線、交叉…）只回測過上市股；策略名單（強勢順勢、多頭拉回）用上市＋上櫃
  const UA = U.slice(); for (let k = U.length - 1; k >= 0; k--) if (!U[k].tw) U.splice(k, 1);
  // 月漲幅排名（前 20%）
  const cut = arr => { const s = arr.filter(Number.isFinite).sort((a, b) => b - a); return s[Math.floor(s.length * 0.2)]; };
  const r20cut = cut(U.map(u => u.r20)), r20cutPrev = cut(U.map(u => u.r20p));
  const below60Prev = IX[N - 2] < TX60[N - 2];
  const condA = (mom, r20, c) => mom < -0.10 && r20 >= c;
  const condB = (u, k, below) => mom(u, k) < -0.10 && below && u.R[k].l > u.R[k - 1].h;
  function mom(u, k) { return k === u.n - 1 ? u.mom0 : u.mom1; }
  const condP = (u, k) => mom(u, k) < -0.10 && u.R[k].c / u.R[k].o - 1 > 0.04 && u.R[k].c > u.R[k - 1].c;
  const buys = []; const k0 = u => u.n - 1, k1 = u => u.n - 2;
  const panicList = U.filter(u => condP(u, k0(u)) && !condP(u, k1(u)));
  market.panicCount = panicList.length; market.panic = panicList.length >= PANIC_N;
  const pct = x => (x * 100).toFixed(1) + '%';
  for (const u of U) {
    const last = u.R[u.n - 1], prev = u.R[u.n - 2];
    const base = { code: u.code, name: u.name, close: last.raw.c, high: last.raw.h, low: last.raw.l, open: last.raw.o, prevHigh: prev.raw.h, mom: +u.mom0.toFixed(4), r20: +u.r20.toFixed(4), val20: Math.round(u.val20) };
    if (condA(u.mom0, u.r20, r20cut) && !condA(u.mom1, u.r20p, r20cutPrev))
      buys.push({ ...base, rule: 'A', why: `收盤 ${last.raw.c} 元，比 26 日均線低 ${pct(-u.mom0)}；但近 20 天仍漲 ${pct(u.r20)}，排在上市股前 20%（門檻 ${pct(r20cut)}）。` });
    if (condB(u, k0(u), market.below60) && !condB(u, k1(u), below60Prev))
      buys.push({ ...base, rule: 'B', why: `收盤 ${last.raw.c} 元，比 26 日均線低 ${pct(-u.mom0)}；大盤 ${market.close.toFixed(0)} 在 60 日線 ${market.ma60.toFixed(0)} 下；今天最低 ${last.raw.l} 高於昨天最高 ${prev.raw.h}，跳空沒回補。` });
  }
  if (market.panic) panicList.sort((a, b) => b.val20 - a.val20).slice(0, 10).forEach(u => {
    const last = u.R[u.n - 1];
    buys.push({ code: u.code, name: u.name, close: last.raw.c, high: last.raw.h, low: last.raw.l, open: last.raw.o, mom: +u.mom0.toFixed(4), r20: +u.r20.toFixed(4), val20: Math.round(u.val20), rule: 'P',
      why: `今天共 ${panicList.length} 檔同時超跌又收長紅（門檻 30 檔）。這檔比 26 日均線低 ${pct(-u.mom0)}，今天從 ${last.raw.o} 拉到 ${last.raw.c}（+${pct(last.raw.c / last.raw.o - 1)}），成交值排在這批前 10。` });
  });
  // 明天盤中預備名單：明天價格只要跌到 pMom 以下，動能就 < −10%。只留跌停內碰得到的股票
  const watch = [];
  for (const u of U) {
    const n = u.n, last = u.R[n - 1];
    const S25 = u.C.slice(n - 25).reduce((a, b) => a + b, 0);
    const pMom = 0.9 * S25 / 25.1; // p < pMom ⇔ p / ((S25 + p)/26) − 1 < −10%
    if (pMom < last.raw.c * 0.9) continue;
    watch.push({ code: u.code, name: u.name, prevClose: last.raw.c, prevHigh: last.raw.h, pMom: +pMom.toFixed(3),
      base20: +u.C[n - 20].toFixed(3), // 明天的 20 日漲幅 = 明天價格 ÷ base20 − 1
      val20: Math.round(u.val20),
      todayA: condA(u.mom0, u.r20, r20cut), todayB: condB(u, n - 1, market.below60), todayP: condP(u, n - 1) });
  }
  watch.sort((a, b) => b.val20 - a.val20);
  // 強勢股觀察名單：半年漲幅最強、長線趨勢向上、在季線上、還沒過熱（動能 < 15%）
  // 回測（2015–2026）：這類股票平均報酬高但中位數為負，20 天內跌逾 20% 的機率約 9%——只當「換股候選」觀察，不是買進訊號。
  const strong = [];
  for (const u of U) {
    const C = u.C, n = u.n; if (n < 150) continue;
    const m20 = sma(C, 20)[n - 1], m60 = sma(C, 60)[n - 1], m72 = sma(C, 72);
    const X = k => C[k] - m72[k]; const trend = X(n - 1) - X(n - 73);
    const r120 = C[n - 1] / C[n - 121] - 1;
    // 期間內有超過漲跌停的日變動＝參考價重設（減資、分割…），漲幅不可信，略過
    let jump = false; for (let k = n - 120; k < n; k++) if (Math.abs(C[k] / C[k - 1] - 1) > 0.105) { jump = true; break; } if (jump) continue;
    if (!(trend > 0 && u.mom0 > 0 && u.mom0 < 0.15 && C[n - 1] > m60)) continue;
    strong.push({ code: u.code, name: u.name, close: u.R[n - 1].raw.c, r120: +r120.toFixed(4), r20: +u.r20.toFixed(4), mom: +u.mom0.toFixed(4),
      m20: +(m20 * (u.R[n - 1].raw.c / C[n - 1])).toFixed(2), val20: Math.round(u.val20) });
  }
  strong.sort((a, b) => b.r120 - a.r120); strong.splice(15);
  // 上班族波段買點（13:00 尾盤買、抱 40 個交易日）：強勢股急殺（每天都可成立）＋恐慌反轉日前 10 大
  const swing = [];
  const panicTop = new Set(market.panic ? panicList.slice().sort((a, b) => b.val20 - a.val20).slice(0, 10).map(u => u.code) : []);
  for (const u of U) {
    const a = condA(u.mom0, u.r20, r20cut), p = panicTop.has(u.code); if (!a && !p) continue;
    const last = u.R[u.n - 1];
    swing.push({ code: u.code, name: u.name, close: last.raw.c, open: last.raw.o, high: last.raw.h, low: last.raw.l, mom: +u.mom0.toFixed(4), r20: +u.r20.toFixed(4), val20: Math.round(u.val20), rules: (p ? 'P' : '') + (a ? 'A' : ''),
      why: (p ? `恐慌反轉日（${market.panicCount} 檔同時超跌後拉長紅），成交值前 10 大。` : '') + (a ? `比 26 日均線低 ${pct(-u.mom0)}，但近 20 天漲跌 ${pct(u.r20)} 仍在上市股前 20%（強勢股急殺）。` : '') });
  }
  swing.sort((a, b) => b.rules.length - a.rules.length || b.val20 - a.val20);
  // 大跌市況（加權比 60 日線低 10% 以上）：波段買點暫停，只留在 swingPaused 給網頁顯示「觀察」
  market.gap60 = +(IX[N - 1] / TX60[N - 1] - 1).toFixed(4); market.deep = market.gap60 < -0.10;
  const swingPaused = market.deep ? swing.splice(0) : [];

  // 全部買點（給「今日買點」頁篩選）：回測有效的（波段、短線）＋常見但回測和隨便買差不多的（列出來但標明）
  const ema = (a, n) => { const k = 2 / (n + 1); const o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o.push(e); } return o; };
  const swingSet = new Map(swing.map(x => [x.code, x.rules])); const buySet = new Map(); for (const b of buys) buySet.set(b.code, (buySet.get(b.code) || '') + b.rule);
  const signals = [], sells = [];
  for (const u of U) {
    const R = u.R, C = u.C, n = u.n; if (n < 150) continue;
    const V = R.map(r => r.v), m20 = sma(C, 20), m26 = sma(C, 26), m60 = sma(C, 60), m72 = sma(C, 72); // 量用還原量（和 K 線圖相同：分割、減資之前的量換算成現在的股數）
    const X = C.map((c, i) => c - m72[i]), trend = k => X[k] - X[k - 72];
    const P3 = R.map(r => (r.h + r.l + r.c) / 3);
    const G = ema(P3.map((x, i) => i ? Math.max(x - P3[i - 1], 0) * V[i] : 0), 8), Qd = ema(P3.map((x, i) => i ? Math.max(P3[i - 1] - x, 0) * V[i] : 0), 8);
    const flow = k => { const r = G[k] / (G[k] + Qd[k]) - 0.5; return Number.isFinite(r) ? r : 0; };
    const mom = k => C[k] / m26[k] - 1;
    const bull = k => mom(k) > 0 || (trend(k) > 0 && flow(k) > 0);
    const all3 = k => trend(k) > 0 && flow(k) > 0 && mom(k) > 0;
    const k = n - 1, v20 = V.slice(n - 21, n - 1).reduce((a, b) => a + b, 0) / 20;
    let hh55 = -Infinity; for (let j = n - 56; j < n - 1; j++) hh55 = Math.max(hh55, C[j]);
    let touched = false; for (let j = n - 6; j < n - 1; j++) if (R[j].l <= m20[j] * 1.01) touched = true;
    { const st = SellSig.detect(C, R.map(r => r.o), V, k, bull(k) === false && bull(k - 1) === true); // 賣點
      if (st.length) sells.push({ code: u.code, name: u.name, close: R[k].raw.c, chg: +(R[k].raw.c / R[k - 1].raw.c - 1).toFixed(4), val20: Math.round(u.val20), types: st }); }
    const types = [];
    if (swingSet.has(u.code)) types.push('swing');
    if (buySet.has(u.code)) types.push('short');
    if (all3(k) && !all3(k - 1)) types.push('three');
    if (bull(k) && !bull(k - 1)) types.push('flip');
    if (trend(k) > 0 && C[k] > hh55 && V[k] > 2 * v20 && mom(k) < 0.2) types.push('breakout');
    if (trend(k) > 0 && C[k] > m60[k] && bull(k) && !bull(k - 1) && touched) types.push('pullback');
    if (!types.length) continue;
    const last = R[n - 1], prev = R[n - 2];
    signals.push({ code: u.code, name: u.name, close: last.raw.c, chg: +(last.raw.c / prev.raw.c - 1).toFixed(4), val20: Math.round(u.val20), mom: +mom(k).toFixed(4), r20: +u.r20.toFixed(4),
      above60: C[k] > m60[k], trendUp: trend(k) > 0, types, rules: (swingSet.get(u.code) || '') + (buySet.get(u.code) || '') });
  }
  signals.sort((a, b) => b.val20 - a.val20);
  sells.sort((a, b) => (SellSig.good(b.types).length - SellSig.good(a.types).length) || b.val20 - a.val20);

  // 盤中即時用的狀態：每檔昨天收盤後的累計值，網頁拿現價就能算出今天的所有買點（不用等收盤）
  // [名稱, 昨收, 近25日收盤和, 近19日和, 近59日和, 近71日和, 72天前的X, 近55日最高收盤, 20日均量(股), 資金EMA上, 資金EMA下, 昨天(高+低+收)/3, 昨天短線多(1/0), 昨天三線多(1/0), 近5天碰過20日線(1/0), 20天前收盤, 20日均成交值, 昨天最高]
  const state = {};
  for (const u of U) {
    const R = u.R, C = u.C, n = u.n; if (n < 150) continue;
    const V = R.map(r => r.v), m20 = sma(C, 20), m26 = sma(C, 26), m72 = sma(C, 72);
    const X = C.map((c, i) => c - m72[i]);
    const P3 = R.map(r => (r.h + r.l + r.c) / 3);
    const G = ema(P3.map((x, i) => i ? Math.max(x - P3[i - 1], 0) * V[i] : 0), 8), Qd = ema(P3.map((x, i) => i ? Math.max(P3[i - 1] - x, 0) * V[i] : 0), 8);
    const k = n - 1, sum = (a, b) => { let t = 0; for (let j = a; j <= b; j++) t += C[j]; return t; };
    const flow = G[k] / (G[k] + Qd[k]) - 0.5, mom = C[k] / m26[k] - 1, tr = X[k] - X[k - 72];
    const bull = mom > 0 || (tr > 0 && flow > 0), all3 = tr > 0 && flow > 0 && mom > 0;
    let hh = -Infinity; for (let j = n - 55; j <= k; j++) hh = Math.max(hh, C[j]);
    let touched = 0; for (let j = n - 5; j <= k; j++) if (R[j].l <= m20[j] * 1.01) touched = 1;
    const r = x => +x.toFixed(3);
    state[u.code] = [u.name, R[k].raw.c, r(sum(n - 25, k)), r(sum(n - 19, k)), r(sum(n - 59, k)), r(sum(n - 71, k)), r(X[n - 72]), r(hh),
      Math.round(V.slice(n - 20).reduce((a, b) => a + b, 0) / 20), Math.round(G[k]), Math.round(Qd[k]), r(P3[k]), bull ? 1 : 0, all3 ? 1 : 0, touched, r(C[n - 20]), Math.round(u.val20), R[k].raw.h];
  }
  // 六個均線交叉（月20／季60／半年120／年240 兩兩相比）：今天發生交叉的股票，加上多空格局分數（6 組裡短均線在上的組數）
  const XL = [20, 60, 120, 240], XP = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  const crosses = [];
  for (const u of U) { if (u.n < 242) continue; const ma = (len, k) => { let t = 0; for (let j = k - len + 1; j <= k; j++) t += u.C[j]; return t / len; };
    const A = XL.map(L => ma(L, u.n - 1)), B = XL.map(L => ma(L, u.n - 2)); const g = [], dn = []; let score = 0;
    XP.forEach(([a, b], k) => { if (A[a] > A[b]) score++; if (A[a] > A[b] && B[a] <= B[b]) g.push(k); if (A[a] < A[b] && B[a] >= B[b]) dn.push(k); });
    if (g.length || dn.length) { const last = u.R[u.n - 1].raw, prev = u.R[u.n - 2].raw; crosses.push({ code: u.code, name: u.name, close: last.c, chg: +(last.c / prev.c - 1).toFixed(4), val20: Math.round(u.val20), g, d: dn, score }); } }
  crosses.sort((a, b) => b.val20 - a.val20);
  // 策略名單（研究：gsresearch/src/aggr.js，2015–2026 投組回測）
  //   mom 強勢順勢：大盤在 60 日線上、近半年漲幅排前 5%（全市場排名，只買上市）、三線短線多 → 隔天開盤買；收盤跌破 60 日線、或大盤跌破 60 日線 3% 就賣
  //   gm 股脈祕法：大盤在 60 日線上、近 60 日漲幅排全市場最前面（取前 5 名，最多 5 檔）→ 隔天開盤買；收盤跌破 60 日線、或大盤跌破 60 日線 3% 就賣；空檔資金在大盤季線上時放 0050
  //   brk 突破新高：大盤在 60 日線上、收盤創 20 日新高、站在 60 日線上、月線在季線上、上方套牢 5% 以下（shared/overhang.js）→ 隔天開盤買；20 日線跌破 60 日線就賣
  //   pull 多頭拉回：長線趨勢向上、三線短線多、拉回到 10 日線下但還在 60 日線上（20 日線 > 60 日線）→ 隔天開盤買；收盤跌破 60 日線就賣
  const strat = { gm: [], mom: [], pull: [], brk: [] };
  { const SU = []; for (const u of UA) { const C = u.C, n = u.n; if (n < 152) continue;
      let jump = false; for (let k = n - 121; k < n; k++) if (Math.abs(u.R[k].raw.c / u.R[k - 1].raw.c - 1) > 0.105 && !(u.R[k].ref > 0)) { jump = true; break; } if (jump) continue;
      const V = u.R.map(r => r.v), m10 = sma(C, 10), m20 = sma(C, 20), m26 = sma(C, 26), m60 = sma(C, 60), m72 = sma(C, 72);
      const X = C.map((c, i) => c - m72[i]); const P3 = u.R.map(r => (r.h + r.l + r.c) / 3);
      const G = ema(P3.map((x, i) => i ? Math.max(x - P3[i - 1], 0) * V[i] : 0), 8), Qd = ema(P3.map((x, i) => i ? Math.max(P3[i - 1] - x, 0) * V[i] : 0), 8);
      const at = k => { const tr = X[k] - X[k - 72], mo = C[k] / m26[k] - 1, fl = (q => Number.isFinite(q) ? q : 0)(G[k] / (G[k] + Qd[k]) - 0.5);
        return { r120: C[k] / C[k - 120] - 1, r60: C[k] / C[k - 60] - 1, bull: mo > 0 || (tr > 0 && fl > 0), pull: tr > 0 && (mo > 0 || (tr > 0 && fl > 0)) && C[k] < m10[k] && C[k] > m60[k] && m20[k] > m60[k], hi: C[k] > Math.max(...C.slice(k - 20, k)) && C[k] > m60[k] && m20[k] > m60[k] && !(tr <= 0 && mo > 0) && overOk(C, V, k) }; }; // 突破新高（K 棒還在空頭反彈的不算：2026-12 正式資料回測全期差不多，2021 後較好、2016–2020 略差）：買的時候月線也要在季線上（和賣點一致，避免買了隔天就賣）
      SU.push({ u, t: at(n - 1), y: at(n - 2), hi: m60[n - 1] > 0 ? Math.round((C[n - 1] / m60[n - 1] - 1) * 1e4) / 1e4 : null }); } // hi：今天收盤離季線多少（高檔買點提醒用，≥ 0.3 才顯示，見 shared/highbuy.js）
    const rank = key => { const a = SU.slice().sort((p, q) => q[key].r120 - p[key].r120); a.forEach((x, i) => x[key].rk = i / a.length); };
    // 分三套（測試，updater/tri.js）的兩份名單：只給系統模擬帳戶並排比較用，不影響買賣點。算不出來就沒有這一份
    try { const Tri = require('./tri'); const pool = SU.map(({ u }) => { const C = u.C, n = u.n, m26 = sma(C, 26)[n - 1], m72 = sma(C, 72), X = k => C[k] - m72[k]; return { code: u.code, name: u.name, close: u.R[n - 1].raw.c, C, V: u.R.map(r => r.v), weak: X(n - 1) - X(n - 73) <= 0 && C[n - 1] / m26 - 1 > 0 }; });
      strat.tri = Tri.rankAll(pool, days, Tri.loadRev(+d.slice(0, 4))); } catch (e) { console.log('分三套名單計算失敗：', e.message); }
    // 一半大一半小（測試，updater/half.js）的小型股名單：同樣只給系統模擬帳戶並排比較用
    try { strat.small = require('./half').list(stocks, rowsByCode, index, adjOpt, adjust).slice(0, 60); } catch (e) { console.log('小型股名單計算失敗：', e.message); }
    rank('t'); rank('y');
    const rank60 = key => { const a = SU.slice().sort((p, q) => q[key].r60 - p[key].r60); a.forEach((x, i) => x[key].rk60 = i / a.length); }; rank60('t'); rank60('y');
    const mk = IX[N - 1] > TX60[N - 1], mkY = IX[N - 2] > TX60[N - 2];
    const TX120 = sma(IX, 120), stop120 = IX[N - 1] < TX120[N - 1] * 0.97; // 突破新高的大盤濾網：跌破 120 日線 3% 不買、全部出場
    const item = x => ({ code: x.u.code, name: x.u.name, close: x.u.R[x.u.n - 1].raw.c, chg: +(x.u.R[x.u.n - 1].raw.c / x.u.R[x.u.n - 2].raw.c - 1).toFixed(4), r120: +x.t.r120.toFixed(4), rk: +x.t.rk.toFixed(4), val20: Math.round(x.u.val20), otc: !x.u.tw, ch: chips[x.u.code] || null });
    for (const x of SU) {
      if (mk && x.u.tw && x.t.rk < 0.05 && x.t.bull) strat.mom.push({ ...item(x), new: !(mkY && x.y.rk < 0.05 && x.y.bull) });
      if (mk && x.t.rk60 < 0.05) strat.gm.push({ ...item(x), r60: +x.t.r60.toFixed(4), rk60: +x.t.rk60.toFixed(4), new: !(mkY && x.y.rk60 < 0.05) });
      if (x.t.pull) strat.pull.push({ ...item(x), new: !x.y.pull });
      // 突破新高（2026-12 重測過的版本）：每天只要「收盤高於前 20 天最高、站在季線上、月線在季線上」就列入（不限第一天），成交值大的排前面
      if (mk && !stop120 && x.t.hi) strat.brk.push({ ...item(x), new: !x.y.hi, hi: x.hi });
    }
    strat.mom.sort((a, b) => a.rk - b.rk); strat.pull.sort((a, b) => a.rk - b.rk); strat.brk.sort((a, b) => b.val20 - a.val20); strat.gm.sort((a, b) => a.rk60 - b.rk60);
    // 盤中預覽：明天的名單（用即時價當作明天收盤）要的基準價（已換成原始價）
    { const cut = (key, f) => { const v = SU.map(x => x.t[f]).filter(Number.isFinite).sort((a, b) => b - a); return v[Math.floor(v.length * 0.05)]; };
      const ovNext = u => { const n = u.n, p = overPx(u.C, u.R.map(r => r.v), n); return p == null ? null : Math.floor(p * (u.R[n - 1].raw.c / u.C[n - 1]) * 100 + 1e-6) / 100; }; // 明天的門檻價（原始價）
      const raw = (u, i) => +(u.C[i] * (u.R[u.n - 1].raw.c / u.C[u.n - 1])).toFixed(2); // 比例還原：還原價 × (原始收盤 ÷ 還原收盤)
      const top = (f, m) => SU.slice().sort((a, b) => b.t[f] - a.t[f]).slice(0, m);
      strat.near = { gm: { cut: +cut('gm', 'r60').toFixed(4), list: top('r60', 120).map(x => [x.u.code, x.u.name, raw(x.u, x.u.n - 60)]) },
        mom: { cut: +cut('mom', 'r120').toFixed(4), list: top('r120', 120).map(x => [x.u.code, x.u.name, raw(x.u, x.u.n - 120), x.t.bull ? 1 : 0]) },
        brk: { list: SU.filter(x => { if (x.t.hi) return false; const C = x.u.C, n = x.u.n; let a = 0, b = 0; for (let j = n - 20; j < n; j++) a += C[j]; for (let j = n - 60; j < n; j++) b += C[j]; return a / 20 > b / 60; }).map(x => { const u = x.u, n = u.n; let hh = -Infinity, s59 = 0; for (let j = n - 20; j < n; j++) hh = Math.max(hh, u.C[j]); for (let j = n - 59; j < n; j++) s59 += u.C[j];
          const tr = u.R[n - 1].raw.c / u.C[n - 1]; return [u.code, u.name, +(hh * tr).toFixed(2), +(s59 / 59 * tr).toFixed(2), u.R[n - 1].raw.c, Math.round(u.val20), ovNext(u)]; }).filter(z => z[4] >= z[2] * 0.95).sort((a, b) => b[5] - a[5]).slice(0, 120) },
        // 雷達「今日買點」盤中判斷：[代號, 名稱, 前 20 日最高收盤, 站上季線要的價, 月線在季線上要的價, 昨收, 20 日均成交值, 昨天 K 棒空頭反彈 1/0, 明天收盤要到這個價（含）上方套牢才會在 5% 以下]（都已換成原始價）
        brkAll: SU.filter(x => x.u.val20 >= 5e7).map(x => { const u = x.u, n = u.n; let hh = -Infinity, s59 = 0, s19 = 0; for (let j = n - 20; j < n; j++) hh = Math.max(hh, u.C[j]); for (let j = n - 59; j < n; j++) s59 += u.C[j]; for (let j = n - 19; j < n; j++) s19 += u.C[j];
          const tr = u.R[n - 1].raw.c / u.C[n - 1]; const m72a = sma(u.C, 72), m26a = sma(u.C, 26); const trk = (u.C[n - 1] - m72a[n - 1]) - (u.C[n - 73] - m72a[n - 73]), mok = u.C[n - 1] / m26a[n - 1] - 1;
          return [u.code, u.name, +(hh * tr).toFixed(2), +(s59 / 59 * tr).toFixed(2), +((s59 - 3 * s19) / 2 * tr).toFixed(2), u.R[n - 1].raw.c, Math.round(u.val20), trk <= 0 && mok > 0 ? 1 : 0, ovNext(u)]; }).filter(z => z[5] >= z[2] * 0.9).sort((a, b) => b[6] - a[6]).slice(0, 300) }; }
    // 大盤急跌買大盤：加權比季線低 10% → 用空手的錢買 0050；站回季線 → 賣（2015 起 8 次，前 7 次都賺，第 8 次 2026-11-05 起進行中；樣本少）
    const E50 = rowsByCode['0050']; const etf = E50 && E50.length && E50[E50.length - 1].d === d ? { code: '0050', name: '元大台灣50', close: E50[E50.length - 1].c } : null;
    // 急跌時要買的：成交值前 10 大的普通股（2026-12 研究：急跌改買這 10 檔，全期比買 0050 多約 3 個百分點；樣本只有 6 次）
    const dipList = UA.filter(u => /^[1-9]\d{3}$/.test(u.code) && u.val20 >= 5e7 && u.R[u.n - 1].d === d).sort((a, b) => b.val20 - a.val20).slice(0, 10).map(u => ({ code: u.code, name: u.name, close: u.R[u.n - 1].raw.c }));
    strat.mkt = { dipList, above60: mk, close: IX[N - 1], ma60: +TX60[N - 1].toFixed(2), exit: IX[N - 1] < TX60[N - 1] * 0.97, ma120: +TX120[N - 1].toFixed(2), stop120,
      dipBuy: IX[N - 1] < TX60[N - 1] * 0.9, dipExit: IX[N - 1] > TX60[N - 1], dipLine: Math.round(TX60[N - 1] * 0.9), etf };
  }
  const { scan, breadth } = buildScan(UA, days);
  // 2026-12-14 重新回測（含股息、扣成本，和同一天隨便買比）：波段和短線買點的勝率主要來自「大跌後的時機」，
  // 選股本身的好處很小（短線 A 幾乎為 0、B/P 約 +0.6%、波段約 +3%），全部拿掉：不再輸出買點、觀察名單
  return { d, generated: new Date().toISOString(), market, rules: RULES, r20cut: +r20cut.toFixed(4), panicN: PANIC_N, buys: [], watch: [], strong, swing: [], swingPaused: [], signals, sells, state, crosses, strat, scan, breadth };
}

// 多空雷達：全市場（上市＋上櫃、流動性過濾後）每檔今天的多空狀態與排序用數字；以及近 120 天每天四種狀態的家數
//   狀態：0 多頭強、1 多頭整理、2 空頭反彈、3 空頭（和 K 棒顏色同一套）
//   scan 每列：[代號, 名稱, 上市1/上櫃0, 產業代碼, 收盤(原始價), 漲跌幅, 狀態, 昨天狀態, 這個狀態第幾天, 趨勢強度(趨勢÷收盤), 動能, 資金,
//               近20日漲幅, 近60日漲幅, 近60日漲幅排名(0=最強), 20日均成交值(百萬), 站上季線1/0, 距55日最高, 今天訊號(1轉多/-1轉空/0),
//               法人20日買超占成交量, 外資連買(+)/連賣(-)天數, 投信連買/連賣天數, 近5日土洋同買天數, 融資20日增減, 券資比, 波動收斂到半年最低1/0, 突破新高買點1/0,
//               多空星星（第 27 欄，signals.js 用 updater/brkheld.js 的 starsOf 補上；和 K 線圖同一份日線算的日、週三條線，算不出來是 null）, 上方套牢 %（第 28 欄，整數；見 shared/overhang.js）]
function buildScan(UA, days) {
  const ema = (a, n) => { const k = 2 / (n + 1); const o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o.push(e); } return o; };
  const H = 120, N = days.length; const cnt = Array.from({ length: H }, () => [0, 0, 0, 0, 0, 0]); // 四種狀態家數、新轉多頭強、新轉空頭
  const rows = [];
  for (const u of UA) {
    const R = u.R, C = u.C, n = u.n; if (n < 150) continue;
    const V = R.map(r => r.v), m26 = sma(C, 26), m60 = sma(C, 60), m72 = sma(C, 72);
    const X = C.map((c, i) => c - m72[i]); const P3 = R.map(r => (r.h + r.l + r.c) / 3);
    const G = ema(P3.map((x, i) => i ? Math.max(x - P3[i - 1], 0) * V[i] : 0), 8), Qd = ema(P3.map((x, i) => i ? Math.max(P3[i - 1] - x, 0) * V[i] : 0), 8);
    const st = new Array(n).fill(null), tr = new Array(n).fill(NaN), mo = new Array(n).fill(NaN), fl = new Array(n).fill(0), up = new Array(n).fill(null);
    for (let k = 144; k < n; k++) { tr[k] = X[k] - X[k - 72]; mo[k] = C[k] / m26[k] - 1; const q = G[k] / (G[k] + Qd[k]) - 0.5; fl[k] = Number.isFinite(q) ? q : 0;
      up[k] = mo[k] > 0 || (tr[k] > 0 && fl[k] > 0); st[k] = tr[k] > 0 ? (up[k] ? 0 : 1) : (up[k] ? 2 : 3); }
    // 家數歷史：照日期對齊（這檔的最後一天＝今天）
    for (let h = 0; h < H; h++) { const k = n - 1 - h, slot = H - 1 - h; if (k < 145 || st[k] == null) continue; cnt[slot][st[k]]++;
      if (st[k] === 0 && st[k - 1] !== 0) cnt[slot][4]++; if (st[k] === 3 && st[k - 1] !== 3) cnt[slot][5]++; }
    const k = n - 1; if (st[k] == null) continue;
    let run = 1; while (run < 99 && k - run >= 144 && st[k - run] === st[k]) run++;
    let hh = -Infinity; for (let j = n - 55; j <= k; j++) hh = Math.max(hh, C[j]);
    const sig = up[k] && !up[k - 1] ? 1 : !up[k] && up[k - 1] ? -1 : 0;
    const r4 = x => Number.isFinite(x) ? +x.toFixed(4) : null;
    // 籌碼（最近 25 天，最後一格＝今天）
    let inst = null, fiRun = 0, itRun = 0, ty5 = 0, mbChg = null, sbr = null;
    const ch = u.ch; if (ch && ch[ch.length - 1]) { const L = ch.length; let s20 = 0, ok = true, v20 = 0; for (let q = L - 20; q < L; q++) { if (!ch[q]) { ok = false; break; } s20 += ch[q][0] + ch[q][1] + ch[q][2]; }
      for (let q = n - 20; q < n; q++) v20 += R[q].raw.v / 1000; if (ok && v20 > 0) inst = s20 / v20;
      const runOf = f => { let r = 0; for (let q = L - 1; q >= 0 && ch[q]; q--) { const x = ch[q][f]; if (r >= 0 && x > 0) r++; else if (r <= 0 && x < 0) r--; else break; } return r; };
      fiRun = runOf(0); itRun = runOf(1); for (let q = L - 5; q < L; q++) if (ch[q] && ch[q][0] > 0 && ch[q][1] > 0) ty5++;
      const now = ch[L - 1], old = ch[L - 21]; if (now[3] > 0 && old && old[3] > 0) mbChg = now[3] / old[3] - 1; if (now[3] > 0 && now[4] != null) sbr = now[4] / now[3]; }
    // 波動收斂：20 日布林寬度是近半年最低
    const bw = q => { let m = 0, s = 0; for (let z = q - 19; z <= q; z++) m += C[z]; m /= 20; for (let z = q - 19; z <= q; z++) s += (C[z] - m) ** 2; return Math.sqrt(s / 20) / m; };
    let sq = 0; { const b = bw(k); let mn = Infinity; for (let q = k - 120; q < k; q++) mn = Math.min(mn, bw(q)); sq = b <= mn ? 1 : 0; }
    rows.push([u.code, u.name, u.tw ? 1 : 0, u.ind, R[k].raw.c, r4(R[k].raw.c / R[k - 1].raw.c - 1), st[k], st[k - 1], run, r4(tr[k] / C[k]), r4(mo[k]), r4(fl[k]),
      r4(C[k] / C[k - 20] - 1), r4(C[k] / C[k - 60] - 1), null, Math.round(u.val20 / 1e6), C[k] > m60[k] ? 1 : 0, r4(C[k] / hh - 1), sig,
      r4(inst), fiRun, itRun, ty5, r4(mbChg), r4(sbr), sq,
      (() => { let h20 = -Infinity, a = 0; for (let j = k - 20; j < k; j++) h20 = Math.max(h20, C[j]); for (let j = k - 19; j <= k; j++) a += C[j]; return C[k] > h20 && C[k] > m60[k] && a / 20 > m60[k] && u.val20 >= 5e7 && overOk(C, V, k) ? 1 : 0; })(), null, (x => x == null ? null : Math.round(x * 100))(overAt(C, V, k))]); // 26：突破新高買點（個股條件）；27 多空星星（signals.js 補）；28 上方套牢 %
  }
  const ord = rows.map((r, i) => [r[13], i]).filter(x => Number.isFinite(x[0])).sort((a, b) => b[0] - a[0]);
  ord.forEach(([, i], j) => { rows[i][14] = +(j / ord.length).toFixed(4); });
  const breadth = cnt.map((c, h) => [days[N - H + h], ...c]).filter(x => x[1] + x[2] + x[3] + x[4] > 0);
  return { scan: rows, breadth };
}
module.exports = { buildPlan, RULES, adjust, buildScan };
