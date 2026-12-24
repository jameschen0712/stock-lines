// K 線圖的組裝（純計算，不讀網路、不碰資料庫）：伺服器 functions/api/lines.js 和瀏覽器（shared/calcworker.js，打包成 web/calc/*.js）共用這一份。
//   mergeDb   資料庫那段＋2025 以前的靜態檔 → 原始日 K、加權指數日曆
//   applyLive 接上即時報價那一根、Yahoo 日線補的日子
//   calcDay   還原 → 三條線、賣點、突破新高買賣點、歷史相似情況（tf=d、w）
//   cutOut    只留最後 nMax 根，變成 /api/lines 的回應（欄位、四捨五入都在這裡）
//   **買賣點規則在 shared/brkstate.js、sellsig.js；這裡只是組裝，不要在這裡改規則。改了這裡或它用到的檔案，要重跑 node tools/build_calc.mjs**
import { adjust, compute, weekly, weekAt } from './calc.js';
import { makeCal } from './adjust2.js';
import { brkMachine, brkPx, brkMaMemo } from './brkstate.js';
import { overAt, overPx, OV_MAX } from './overhang.js';
import { fcKey, fcCell, vol20 } from './forecast.js';
import './sellsig.js';
import './highbuy.js';
const SellSig = globalThis.SellSig, HighBuy = globalThis.HighBuy;
// 賣點標記只留回測有效的；現在只有 top（高檔爆量長黑）一種，它一定要「收黑超過 3%」，其他天可以直接跳過（只省時間，結果相同；有效的種類改了就不跳）
const ONLY_TOP = Object.keys(SellSig.TYPES).filter(k => SellSig.TYPES[k].good).join() === 'top';
export const r2 = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null, r4 = v => Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : null;
// 回應裡的還原因子 fa（原始價 × fa＝還原價，最後一根＝1）取 10 位有效數字；adj＝原始收盤 − 還原收盤（舊欄位，相容用；網頁改用 fa）
export const rfa = v => Number.isFinite(v) && v > 0 ? +v.toPrecision(10) : 1, adjOf = r => r2(r2(r.rc) - r2(r.c));
export const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
// 靜態檔 /hist/<代號>.json → 資料列（t00 只有收盤）
export function histRows(j, code) { if (!j) return null;
  const rows = j.d.map((d, i) => code === 't00' ? { d: ymd(d), c: j.c[i] } : { d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] }); rows.market = j.market || null; return rows; }
// 市場日曆（makeCal 的結果，只讀）：同一份交易日＋同一個市場只建一次（多數請求的日曆完全一樣）
const CALS = new Map();
export function calOf(dates, market) { const k = market + '|' + dates.join(','); let c = CALS.get(k); if (!c) { c = makeCal(dates, market); CALS.set(k, c); if (CALS.size > 6) CALS.delete(CALS.keys().next().value); } return c; }

// 2025 年以前（靜態檔）＋資料庫：資料庫有的日子一律以資料庫為準。H、HX：histRows；db0、ix0：資料庫（照日期）
export function mergeIx(HX, ix0, inR = () => true) { const ixF = ix0.length ? ix0[0].d : '9999-99-99'; return new Map((HX || []).filter(r => r.d < ixF && inR(r.d)).concat(ix0).map(r => [r.d, +r.c])); }
export function mergeDb({ code, H, db0, inR = () => true }) {
  const first = db0.length ? db0[0].d : '9999-99-99';
  const db = (H || []).filter(r => r.d < first && inR(r.d)).map(r => code === 't00' ? { d: r.d, o: r.c, h: r.c, l: r.c, c: r.c, v: 0 } : r).concat(db0);
  return db.map(r => ({ d: r.d, o: +r.o || +r.c, h: +r.h || +r.c, l: +r.l || +r.c, c: +r.c, v: +r.v || 0, ref: r.ref == null ? null : +r.ref }));
}
// 最新的日子（今天盤中、資料庫還沒有的）用 Yahoo 補；官方日線不到 30 根的，較早的日子也補在前面。會改 IX（呼叫端給自己的一份）、不改 raw，回傳新的 raw
//   bars、ixBars：Yahoo 日線（shared/yahoo.js charts 的一檔）；q：即時報價（quotes 的一檔，沒有就 null）
//   today 有給＝降級（即時報價讀不到）：今天這根一律不放（沒有即時報價，盤中的 K 棒不能當成已收盤）
export const PRE_MIN = 30;
export function applyLive(raw, IX, { code, q = null, bars = [], ixBars = [], today = null }) {
  const old = today ? b => b.d < today : () => true;
  const yb = (bars || []).filter(old).map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: code === 't00' ? null : b.v * 1000, ref: null, yf: 1 })); // yf：Yahoo 補的（沒有參考價，不代表除權息）
  const last = raw.length ? raw.at(-1).d : '', first = raw.length ? raw[0].d : '9999';
  const v20 = raw.slice(-20).reduce((a, r) => a + r.v, 0) / Math.max(1, Math.min(20, raw.length));
  // 上市櫃前的興櫃價（Yahoo 會一起回）不能混進來：會冒出上市前的假買賣點、和回測用的官方資料不同；只有官方日線不到 PRE_MIN 根時才借來畫圖
  raw = yb.filter(b => b.d < first && raw.length < PRE_MIN).concat(raw, yb.filter(b => b.d > last)); for (const r of raw) if (r.v == null) r.v = v20;
  // 今天盤中的 K 棒：用即時報價（15 秒快取）蓋過日線（日線快取 30 分鐘，開盤後常常還沒有今天這根）
  if (q && !today && q.traded && q.date && q.open && q.high && q.low && q.date > last && (!raw.length || q.date >= raw.at(-1).d)) {
    const bar = { d: q.date, o: q.open, h: Math.max(q.high, q.price), l: Math.min(q.low, q.price), c: q.price, v: code === 't00' ? v20 : (q.vol || 0) * 1000, ref: code === 't00' ? null : (q.prev || null), live: 1 }; // ref：Yahoo 平盤價（除權息日是除權息後的參考價，和 /api/livescan 相同）
    if (raw.length && raw.at(-1).d === q.date) raw[raw.length - 1] = bar; else raw.push(bar);
  }
  for (const b of ixBars || []) if (old(b) && !IX.has(b.d)) IX.set(b.d, b.c);
  return raw;
}
// 事件表／靜態檔的市場，都沒有才看 Yahoo 代號
export const marketOf = (EV, H, sym) => (EV && EV.m) || (H && H.market) || (/\.TWO$/.test(sym || '') ? 'TPEx' : /\.TW$/.test(sym || '') ? 'TWSE' : null);
// 還原（比例還原：日曆＝加權指數有的日子）；tf=w 併成週 K，日 K 留給買賣點用
export function toRows(raw, IX, { code, tf, market, ev }) {
  let rows = adjust(raw, { cal: calOf([...IX.keys()].sort(), market), market, code, ev }), dayRows = null, dayIdx = null;
  if (tf === 'w') { dayRows = rows; dayIdx = rows.map(r => IX.get(r.d) ?? null); rows = weekly(rows); }
  return { rows, idx: rows.map(r => IX.get(r.d) ?? null), dayRows, dayIdx };
}

// 突破新高策略的買賣點（日 K）：抽成函式，週 K 也直接用已讀進來的日 K 算（不用再呼叫一次自己）
// 日期（brk.b／brk.s 的 key）一律是「訊號日」（收盤出現買點／賣點的那天）；成交在隔天開盤：brk.bp／brk.sp 是那一筆的實際成交價（隔天開盤的原始價；還沒有隔天資料的不給），brk.sw 是賣出原因（m2060／weak2／weakma，和模擬帳號同一組代碼）
export function brkCalc(rows, L, E, idx) { const brk = { b: {}, s: {}, sw: {}, bp: {}, sp: {} }; const C = rows.map(r => r.c);
      // 買賣點的持有狀態機在 shared/brkstate.js（每日更新的「買點已過、還沒賣」名單共用同一份，才不會和圖對不上）
      const px = brkPx(rows, C, E), ma = brkMaMemo(C); // 均線記住算過的值（同一個算式，結果相同）
      for (const [i, t, w] of brkMachine(rows, C, L.state, E, ma).ev) { const d = rows[i].d; if (t === 'b') brk.b[d] = 1; else { brk.s[d] = 1; brk.sw[d] = w; } }
      for (const [M, P] of [[brk.b, brk.bp], [brk.s, brk.sp]]) for (let i = 61; i < E; i++) if (M[rows[i].d]) { const p = px(i); if (p.nx) P[rows[i].d] = r2(p.r); }
      // 高檔買點（只是提醒，不改規則；見 shared/highbuy.js）：買點那天收盤離季線 30% 以上的，記下離季線多少（比例）
      brk.hi = {}; for (let i = 61; i < E; i++) if (brk.b[rows[i].d]) { const r = HighBuy.ratio(C[i], ma(C, 60, i)); if (HighBuy.is(r)) brk.hi[rows[i].d] = r; }
      // 上方套牢（買點條件之一，見 shared/overhang.js）：k 最後一根的套牢比例、p 最後一根要收在多少以上（原始價）才會在 5% 以下、nx 下一根的門檻價；b 每個買點那天的比例；x 其他條件都符合、只差套牢太多的突破日 → 比例
      { const V = rows.map(r => r.v || 0), k = E - 1, tr = k >= 0 ? (rows[k].rc ?? C[k]) / C[k] : 1, fl = v => v == null ? null : Math.floor(v * tr * 100 + 1e-6) / 100, o = { k: k > 0 ? r4(overAt(C, V, k)) : null, p: k > 0 ? fl(overPx(C, V, k)) : null, nx: k > 0 ? fl(overPx(C, V, k + 1)) : null, b: {}, x: {} };
        for (let i = 61; i < E; i++) { const d = rows[i].d; if (brk.b[d]) { o.b[d] = r4(overAt(C, V, i)); continue; } if (L.state[i] === 2 || !(C[i] > ma(C, 60, i) && ma(C, 20, i) > ma(C, 60, i))) continue; let h = -Infinity; for (let q = i - 20; q < i; q++) h = Math.max(h, C[q]); if (!(C[i] > h)) continue; const v = overAt(C, V, i); if (v != null && v > OV_MAX) o.x[d] = r4(v); }
        brk.ov = o; }
      // 突破但月線還在季線下（還不是買點）：只標每段的第一天，讓使用者看得到它在突破
      brk.w = {}; { let hold2 = false, prevW = false; for (let i = 61; i < E; i++) { const d = rows[i].d; if (brk.b[d]) hold2 = true; else if (brk.s[d]) hold2 = false;
        let h = -Infinity; for (let q = i - 20; q < i; q++) h = Math.max(h, C[q]); const w = !hold2 && !brk.b[d] && C[i] > h && C[i] > ma(C, 60, i) && !(ma(C, 20, i) > ma(C, 60, i));
        if (w && !prevW) brk.w[d] = 1; prevW = w || (prevW && !hold2 && C[i] > ma(C, 60, i)); } }
      // 週線三線：看「本週到那一天為止」的週 K 三線是否都翻多。2026-12-24 起不再等一週收完（使用者要即時）：
      //   回測（2016–2026 突破買點，rs/check/wk.mjs）即時✓ 勝率 36.1%、上週收完✓ 36.3%，沒有比較差；但盤中會變：週一即時翻成三紅的約 69% 撐到週五收完，週四約 86%
      try { const W = weekly(rows.slice(0, E)), LW = compute(W); const w3 = q => q >= 0 && LW.trend[q] > 0 && LW.flow[q] > 0 && LW.mom[q] > 0, at = weekAt(rows.slice(0, E)), IR = new Map(rows.slice(0, E).map((r, i) => [r.d, i])), w3d = d => { const z = at(IR.get(d)); return z.t > 0 && z.f > 0 && z.m > 0; };
        const wkOf = d => { const t = new Date(d.slice(0, 10) + 'T00:00:00Z'); return new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); };
        const WK = W.map(w => wkOf(w.d)); const idxW = new Map(WK.map((k, q) => [k, q])); brk.wk = {};
        brk.nw = {}; for (const d of [...Object.keys(brk.b), ...Object.keys(brk.w)]) { const q = idxW.get(wkOf(d)); if (q != null) { brk.wk[d] = w3d(d) ? 1 : 0; if (q < 150 && rows[0].d > '2015-02-01') brk.nw[d] = 1; } } // 資料從 2015 年初就有的，是更早上市的老股票 // 上市不到約 3 年（150 週）的突破標「新股」：歷史上大賠超過 20% 的機率約是老股的 1.7 倍（2016–2020 約 2 倍、2021 後約 1.6 倍），飆股也有，平均不輸老股但起伏大很多
        { const k = E - 1, toRaw = (rows[k].rc ?? C[k]) / C[k]; let s19 = 0, s59 = 0; for (let q = k - 19; q < k; q++) s19 += C[q]; for (let q = k - 59; q < k; q++) s59 += C[q]; // 比例還原：還原價 × toRaw＝原始價（最後一根 toRaw＝1）
          brk.t2060 = +((s59 - 3 * s19) / 2 * toRaw).toFixed(2); brk.tday = rows[k].d; brk.stl = L.state[k] ?? null; } // 今天收盤要高過這個價，月線才會在季線上
        const L2 = W.length - 1; brk.wnow = { na: !(Number.isFinite(LW.trend[L2]) && Number.isFinite(LW.mom[L2])) ? 1 : 0, nw: W.length, done: w3(L2) ? 1 : 0, t: +(LW.trend[L2] ?? NaN).toFixed(2), f: +(LW.flow[L2] ?? NaN).toFixed(3), m: +(LW.mom[L2] ?? NaN).toFixed(4) }; } catch (e) { }
      // 最後一根是盤中的 K 棒：買點要等收盤確認
      { const d = rows[E - 1].d; if (rows[E - 1].live && brk.b[d]) brk.pend = { d, live: true, why: '', buy: true }; }
      // 這檔照規則的歷史成績（和回測同一個基準：訊號隔天開盤買、賣點訊號的隔天開盤賣；最後一天還沒有隔天資料時用收盤；扣手續費和證交稅；實際只同時抱 10 檔，不一定每次都買得到）
      // 報酬用還原價相除（比例還原，含股息）：賣出還原價 ÷ 買進還原價
      const RT = (p0, p1) => (p1.a / p0.a) * (1 - 0.00585) - 1;
      const T = []; let bi = null, bd = null, bp = null; for (let i = 0; i < E; i++) { const d = rows[i].d; if (brk.b[d]) { bi = i; bd = d; bp = 1; } else if (brk.s[d] && bp) { const p0 = px(bi), p1 = px(i); let pk = -Infinity; for (let q = p0.i; q <= i; q++) pk = Math.max(pk, C[q]); T.push({ d0: bd, d1: d, r: RT(p0, p1), pk: pk / p0.a - 1 }); bp = null; } }
      if (T.length) { const W = T.filter(t => t.r > 0), Lo = T.filter(t => t.r <= 0); const tot = T.reduce((a, t) => a * (1 + t.r), 1) - 1;
        brk.st = { n: T.length, w: W.length, l: Lo.length, tot: r4(tot), aw: W.length ? r4(W.reduce((a, t) => a + t.r, 0) / W.length) : null, al: Lo.length ? r4(Lo.reduce((a, t) => a + t.r, 0) / Lo.length) : null,
          pk: r4(T.reduce((a, t) => a + t.pk, 0) / T.length), avg: r4(T.reduce((a, t) => a + t.r, 0) / T.length), from: T[0].d0, hold: bp ? (p0 => ({ d: bd, r: r4(C[E - 1] / p0.a - 1) }))(px(bi)) : null, // 持有中：從買進價（隔天開盤）到最後一根收盤，還沒賣所以不扣費用
          bh: (() => { const p0 = px(rows.findIndex(r => r.d === T[0].d0)); return r4(C[E - 1] / p0.a - 1); })() }; } return brk; }


// 週 K、分 K 也標買賣點：用日 K 算好的買賣日期（B＝日 K 的 brk），標到那一週／那一天的 K 棒上
export function brkOnto(rows, tf, B) {
  const brk = { b: {}, s: {}, wk: {} }; const keyOf = d => tf === 'w' ? (t => new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10))(new Date(d.slice(0, 10) + 'T00:00:00Z')) : d.slice(0, 10);
  const first = new Map(); for (const r of rows) { const k = keyOf(r.d); if (!first.has(k)) first.set(k, r.d); } // 每一週／每一天的第一根（週 K 每週只有一根）
  const at = d => first.get(keyOf(d)); for (const d of Object.keys(B.b || {})) { const x = at(d); if (x) { brk.b[x] = 1; if (B.wk && d in B.wk) brk.wk[x] = B.wk[d]; if (B.nw && B.nw[d]) (brk.nw = brk.nw || {})[x] = 1; if (B.hi && B.hi[d] != null) (brk.hi = brk.hi || {})[x] = B.hi[d]; } } for (const d of Object.keys(B.s || {})) { const x = at(d); if (x) brk.s[x] = 1; }
  return brk; }

// 三條線＋標記（還沒裁切、還沒四捨五入）。sim：歷史類似例子（只有伺服器有走勢檔）：(rows, state, mom, above) → { G: 模擬 K 棒, pick } 或 null
export function calcAll({ code, tf, until = null, rows, idx, dayRows = null, dayIdx = null, sim = null }) {
  let L = compute(rows); const k = rows.length - 1;
  // 大盤在 60 日線上嗎（歷史相似情況的分組用）
  const iv = idx.filter(Number.isFinite); const above = iv.length >= 60 ? iv.at(-1) > iv.slice(-60).reduce((a, b) => a + b, 0) / 60 : true;
  let fc = null, ghostFrom = null, ghostPick = null;
  const now = { state: null, mom: null, above };
  if (tf === 'd' && code !== 't00') {
    fc = fcCell(L.state[k], L.mom[k], above, vol20(rows));
    const S = sim && sim(rows, L.state[k], L.mom[k], above); if (S && S.G.length) { ghostFrom = rows.length; ghostPick = S.pick; rows = rows.concat(S.G); idx = idx.concat(S.G.map(() => null)); L = compute(rows); }
  }
  now.state = L.state[k]; now.mom = r4(L.mom[k]);
  // 賣點（只留回測有效的，給圖上標記）
  const sells = {}; if (tf === 'd') { const C = rows.map(r => r.c), O = rows.map(r => r.o), V = rows.map(r => r.v); for (let i = 60; i < (ghostFrom ?? rows.length); i++) { if (ONLY_TOP && !(O[i] > 0 && C[i] / O[i] - 1 < -0.03)) continue; /* 回測有效的只有 top（高檔爆量長黑，要收黑超過 3%）：不是長黑的那天一定是空的，不用判斷 */ const t = SellSig.detect(C, O, V, i, false).filter(x => SellSig.TYPES[x].good); if (t.length) sells[rows[i].d] = t; } }
  // 突破新高策略的買賣點：大盤在季線上且沒跌破 120 日線 3% 時，收盤創 20 日新高、站上季線、月線在季線上、上方套牢 5% 以下 → 買；月線跌破季線、或大盤跌破 120 日線 3% → 出
  let brk = null; if (tf === 'd' && code !== 't00' && code !== 'o00') brk = brkCalc(rows, L, ghostFrom ?? rows.length, idx);
  // 週 K：日 K 已經讀進來了，直接算（和另外呼叫 tf=d 的結果相同）；分 K 由伺服器另外處理（lines.js）
  if (tf === 'w' && dayRows && code !== 't00' && code !== 'o00' && !until) { try { brk = brkOnto(rows, tf, brkCalc(dayRows, compute(dayRows), dayRows.length, dayIdx)); } catch (e) { } }
  return { code, tf, until, rows, idx, L, sells, brk, fc, now, ghostFrom, ghostPick };
}
// 只回傳最後 nMax 根（指標已經用完整資料算好）
export function cutOut(F, nMax) {
  const { rows, ghostFrom, ghostPick, L } = F, s0 = Math.max(0, rows.length - nMax - (ghostFrom != null ? rows.length - ghostFrom : 0)); const cut = a => a.slice(s0);
  return { code: F.code, tf: F.tf, until: F.until, ghostFrom: ghostFrom != null ? ghostFrom - s0 : null, ...(ghostPick != null ? { ghostPick } : {}),
    rows: cut(rows).map(r => ({ d: r.d, o: r2(r.o), h: r2(r.h), l: r2(r.l), c: r2(r.c), v: Math.round(r.v || 0), ro: r2(r.ro), rh: r2(r.rh), rl: r2(r.rl), rc: r2(r.rc), ref: r.ref == null ? null : r2(r.ref), fa: rfa(r.fa), adj: adjOf(r), ...(r.ghost ? { ghost: 1 } : {}) })),
    L: { trend: cut(L.trend).map(r4), flow: cut(L.flow).map(r4), mom: cut(L.mom).map(r4), state: cut(L.state), sig: cut(L.sig), m26: cut(L.m26).map(r2) },
    idx: cut(F.idx), sells: F.sells, brk: F.brk, fc: F.fc, now: F.now };
}
