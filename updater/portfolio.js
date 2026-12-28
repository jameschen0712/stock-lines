// 策略模擬持股（系統自己照規則操作 100 萬）：每天收盤後，從「前一個交易日的計畫」接著算今天發生的買賣，再排好明天的動作。
// 同一天重跑會得到同樣結果（永遠從 d 之前最後一份計畫接續）。
//   gm 股脈祕法、mom 強勢順勢、brk 突破新高：前一天收盤的名單 → 今天開盤買；前一天收盤觸發賣點 → 今天開盤賣；最多 10 檔，每檔分總資產 1/10
//   safe 撿便宜：今天 13:00 的波段買點 → 今天收盤買；抱 40 個交易日收盤賣
// 閒置資金：gm 在大盤季線上時放 0050（用大盤漲跌近似），safe 一律放 0050。
const { adjust } = require('./plan');
const DIP_STOP = 0.15; // 急跌買進的部位整體跌 15% 就全賣（2026-12-25 起；和 shared/advice.js 相同）
const KEYS = ['gm', 'mom', 'brk', 'safe'], SLOTS = 10, CAP = 1e6, FEE = 0.001425, TAX = 0.003;
const fee = a => Math.max(1, Math.round(a * FEE));
const r2 = v => Math.round(v * 100) / 100;
const sma = (a, n, k) => { let t = 0; for (let j = k - n + 1; j <= k; j++) t += a[j]; return t / n; };
// K 棒狀態（0 多頭強、1 多頭整理、2 空頭反彈、3 空頭），和網站同一套公式；每檔只算一次
function stK(s) { if (!s) return null; if (s._st) return s._st; const R = s.R, C = s.C, n = C.length; if (n < 150) return (s._st = null);
  const m = (k, w) => { let t = 0; for (let j = k - w + 1; j <= k; j++) t += C[j]; return t / w; }; const X = C.map((c, k) => k >= 71 ? c - m(k, 72) : NaN);
  const P = R.map(r => (r.h + r.l + r.c) / 3), V = R.map(r => r.v || 0); let U = 0, D = 0; const a = 2 / 9; const st = new Array(n).fill(null); // 量用還原量（和 K 線圖相同）
  for (let k = 0; k < n; k++) { const up = k ? Math.max(P[k] - P[k - 1], 0) * V[k] : 0, dn = k ? Math.max(P[k - 1] - P[k], 0) * V[k] : 0; U = k ? U + a * (up - U) : up; D = k ? D + a * (dn - D) : dn;
    if (k < 143) continue; const tr = X[k] - X[k - 72], mo = C[k] / m(k, 26) - 1, q = U / (U + D) - 0.5, fl = Number.isFinite(q) ? q : 0; const u = mo > 0 || (tr > 0 && fl > 0); st[k] = tr > 0 ? (u ? 0 : 1) : (u ? 2 : 3); }
  return (s._st = st); }

function step(prevPlan, plan, rowsByCode, index, adjOpt = () => ({})) { // adjOpt(代號) → 還原的 opts（日曆、市場、外部事件表，見 updater/adjctx.js）
  const d = plan.d, days = index.map(r => r.d), n = days.length, IX = index.map(r => +r.c);
  const ix = IX[n - 1], ixPrev = IX[n - 2], tx60 = sma(IX, 60, n - 1), s59ix = IX.slice(n - 59).reduce((a, b) => a + b, 0);
  const mkUp = ix > tx60;
  const tx120 = IX.length >= 120 ? sma(IX, 120, n - 1) : NaN, stop120 = ix < tx120 * 0.97; // 突破新高的大盤濾網：跌破 120 日線 3% 全部出場
  // 個股資料（原始價、還原價、今天的事件因子）只在需要時算；比例還原：還原價 × tr＝原始價（最後一根 tr＝1）
  const cacheS = {};
  const S = code => { if (code in cacheS) return cacheS[code]; const raw = rowsByCode[code]; if (!raw || !raw.length) return (cacheS[code] = null);
    const R = adjust(raw, adjOpt(code)); const k = R.length - 1; const C = R.map(r => r.c); const tr = R[k].raw.c / C[k];
    const today = R[k].d === d ? R[k] : null, prev = today ? R[k - 1] : R[k];
    const x = today && k > 0 && R[k - 1].fa > 0 && today.fa > 0 ? R[k - 1].fa / today.fa : 1; // 今天的事件因子（參考價 ÷ 昨收；1＝沒有事件）
    const o = { R, k, C, tr, today, prev, x, name: null }; return (cacheS[code] = o); };
  const names = {}; for (const L of [plan.buys || [], plan.swing || [], ...Object.values(plan.strat || {}).filter(Array.isArray)]) for (const x of L) if (x.code) names[x.code] = x.name;
  const prevPort = (prevPlan && prevPlan.port) || {};
  const out = { d, mkUp, tx120: r2(tx120), stop120, ix: r2(ix), tx60: r2(tx60), ixSellBelow: r2(0.97 * s59ix / (60 - 0.97)), ixBuyAbove: r2(s59ix / 59) };
  for (const key of KEYS) {
    const P = prevPort[key] ? JSON.parse(JSON.stringify(prevPort[key])) : null;
    if (!P || !prevPlan || prevPlan.d >= d) { out[key] = plan_(key, { start: d, cash: CAP, park: 0, hold: [], done: [], eq: [[d, CAP]], ev: [] }); continue; }
    const st = P; st.ev = []; // 今天發生的事
    const eqPrev = st.eq.length ? st.eq[st.eq.length - 1][1] : CAP;
    if (st.park && (key === 'gm' || key === 'safe')) st.park *= ix / ixPrev;
    // 1. 除權息、分割、減資（今天的事件因子 x：< 0.85 或 > 1.18 當股數變動，持股 ÷ x；0.85～1 當現金股利，每股 昨收 × (1 − x)）
    for (const h of st.hold) { const s = S(h.code); if (!s || !s.today || Math.abs(s.x - 1) < 1e-6) continue; const pc = s.prev.raw.c;
      if (s.x < 0.85 || s.x > 1.18) { const f = 1 / s.x; h.sh = Math.round(h.sh * f); h.ep = r2(h.ep / f); st.ev.push(['split', h.code, h.sh]); }
      else if (s.x < 1) { const g = pc * (1 - s.x); if (!(g > 0.005)) continue; const c = Math.round(g * h.sh); st.cash += c; h.div = (h.div || 0) + c; st.ev.push(['div', h.code, c]); } }
    if (st.dip && st.dip.items) for (const it of st.dip.items) { const s = S(it.code); if (!s || !s.today || Math.abs(s.x - 1) < 1e-6) continue; // 急跌部位也照除權息、分割調整，不然會被當成大跌
      if (s.x < 0.85 || s.x > 1.18) { const f = 1 / s.x; it.sh = Math.round(it.sh * f); it.ep = r2(it.ep / f); } else if (s.x < 1) { const c = Math.round(s.prev.raw.c * (1 - s.x) * it.sh); if (c > 0) { st.cash += c; it.div = (it.div || 0) + c; st.ev.push(['div', it.code, c]); } } }
    if (key !== 'safe') {
      // 2. 開盤賣（昨天收盤觸發的）
      for (const h of [...st.hold]) { if (!h.exit) continue; const s = S(h.code); if (!s || !s.today) continue; sell(st, h, s.today.raw.o, h.exit); }
      // 2b. 急跌買進（只有突破新高）：昨天收盤加權比季線低 10% → 今天開盤用空手的錢平均買「成交值前 10 大」；站回季線 → 全部開盤賣
      if (key === 'brk') { if (st.dip && st.dip.sh) st.dip = { d: st.dip.d, items: [{ code: '0050', name: '元大台灣50', sh: st.dip.sh, ep: st.dip.ep, inv: st.dip.inv, etf: 1 }] }; // 舊格式（買 0050）
        if (st.dip && P.act && P.act.dipSell) { const left = [];
          for (const it of st.dip.items) { const s = S(it.code); const o = s && s.today ? s.today.raw.o : null; if (!o) { left.push(it); continue; }
            const amt = o * it.sh, net = amt - fee(amt) - Math.round(amt * (it.etf ? 0.001 : TAX)); st.cash += net; const pnl = net + (it.div || 0) - it.inv - fee(it.inv);
            st.done.unshift({ code: it.code, name: it.name, d0: st.dip.d, d1: d, ep: it.ep, xp: r2(o), sh: it.sh, pnl: Math.round(pnl), r: +(pnl / (it.inv + fee(it.inv))).toFixed(4), why: P.act.dipWhy || 'dipExit' }); st.ev.push(['sell', it.code, it.sh, r2(o), P.act.dipWhy || 'dipExit']); }
          st.dip = left.length ? { d: st.dip.d, items: left } : null; if (st.done.length > 60) st.done.length = 60; }
        const DL = (P.act && P.act.dipList) || [];
        if (!st.dip && P.act && P.act.dipBuy && DL.length && st.cash > 0) { const per = st.cash / DL.length; const items = [];
          for (const c of DL) { const s = S(c.code); const o = s && s.today ? s.today.raw.o : null; if (!o) continue; const sh = Math.floor(per / (o * (1 + FEE))); if (sh <= 0) continue;
            const inv = sh * o; st.cash -= inv + fee(inv); items.push({ code: c.code, name: c.name, sh, ep: o, inv }); st.ev.push(['buy', c.code, sh, o, 'dip']); }
          if (items.length) st.dip = { d, items }; } }
      // 3. 開盤買（昨天收盤的名單，照順序補滿）
      const per = eqPrev / SLOTS;
      for (const c of (P.act && P.act.buy) || []) { if (st.hold.length >= SLOTS) break; if (st.hold.some(h => h.code === c.code) || (st.dip && st.dip.items && st.dip.items.some(x => x.code === c.code))) continue; const s = S(c.code); if (!s || !s.today) continue;
        const t = s.today.raw, pc = s.prev.raw.c; if (t.o === t.h && t.o === t.l && t.o >= pc * 1.095) { st.ev.push(['skip', c.code, '一字漲停買不到']); continue; }
        if (key === 'gm' && t.o > pc * 1.06) { st.ev.push(['skip', c.code, '跳空超過 6% 不追']); continue; }
        if (st.cash < per && st.park > 0) { const tk = Math.min(per - st.cash, st.park); st.park -= tk; st.cash += tk; }
        const amt = Math.min(per, st.cash); if (amt < per * 0.3) break; const sh = Math.floor(amt / (t.o * (1 + FEE))); if (sh < 1) break;
        const inv = sh * t.o; st.cash -= inv + fee(inv); st.hold.push({ code: c.code, name: c.name, d, ep: t.o, sh, inv, div: 0, why: c.why || '' }); st.ev.push(['buy', c.code, sh, t.o]); }
    } else {
      // 撿便宜：收盤賣（抱滿 40 個交易日）、收盤買（今天的波段買點）
      for (const h of [...st.hold]) { const held = days.length - 1 - days.indexOf(h.d); const s = S(h.code); if (!s || !s.today) continue; if (days.indexOf(h.d) >= 0 && held >= 40) sell(st, h, s.today.raw.c, 'hold40'); }
      const eq0 = st.cash + st.park + st.hold.reduce((a, h) => { const s = S(h.code); return a + h.sh * (s ? s.R[s.k].raw.c : h.ep); }, 0), per = eq0 / SLOTS;
      for (const x of plan.swing || []) { if (st.hold.length >= SLOTS) break; if (st.hold.some(h => h.code === x.code)) continue; const s = S(x.code); if (!s || !s.today) continue; const t = s.today.raw;
        if (t.h === t.l && t.c >= s.prev.raw.c * 1.095) continue; if (st.cash < per) { const tk = Math.min(per - st.cash, st.park); st.park -= tk; st.cash += tk; }
        const amt = Math.min(per, st.cash); if (amt < per * 0.3) break; const sh = Math.floor(amt / (t.c * (1 + FEE))); if (sh < 1) break; const inv = sh * t.c; st.cash -= inv + fee(inv);
        st.hold.push({ code: x.code, name: x.name, d, ep: t.c, sh, inv, div: 0, why: x.why || '' }); st.ev.push(['buy', x.code, sh, t.c]); }
      if (st.cash > 0) { st.park += st.cash * (1 - FEE); st.cash = 0; }
    }
    if (key === 'gm') { if (mkUp) { st.park += st.cash; st.cash = 0; } else { st.cash += st.park; st.park = 0; } }
    // 4. 收盤市值
    const dipV = st.dip && st.dip.items ? st.dip.items.reduce((a, it) => { const s = S(it.code); return a + it.sh * (s ? s.R[s.k].raw.c : it.ep); }, 0) : 0;
    const eq = st.cash + st.park + dipV + st.hold.reduce((a, h) => { const s = S(h.code); return a + h.sh * (s ? s.R[s.k].raw.c : h.ep); }, 0);
    st.eq.push([d, Math.round(eq)]); if (st.eq.length > 400) st.eq.splice(0, st.eq.length - 400);
    out[key] = plan_(key, st);
  }
  try { out.tri = require('./tri').step(prevPlan && prevPlan.d < d ? prevPort.tri : null, plan, { d, days, ix, S, exitOf: brkExit, fee, FEE, TAX }); } catch (e) { out.tri = prevPort.tri || null; console.log('分三套模擬計算失敗：', e.message); } // 測試用的並排模擬，壞了不影響別的
  try { out.half = require('./half').step(prevPlan && prevPlan.d < d ? prevPort.half : null, plan, { d, days, ix, S, exitOf: brkExit, fee, FEE, TAX }); } catch (e) { out.half = prevPort.half || null; console.log('一半大一半小模擬計算失敗：', e.message); }
  return out;

  function sell(st, h, px, why) { const amt = px * h.sh, net = amt - fee(amt) - Math.round(amt * TAX); st.cash += net; const pnl = net + (h.div || 0) - h.inv - fee(h.inv);
    st.done.unshift({ code: h.code, name: h.name, d0: h.d, d1: d, ep: h.ep, xp: r2(px), sh: h.sh, pnl: Math.round(pnl), r: +(pnl / (h.inv + fee(h.inv))).toFixed(4), why }); if (st.done.length > 60) st.done.length = 60;
    st.hold.splice(st.hold.indexOf(h), 1); st.ev.push(['sell', h.code, h.sh, r2(px), why]); }

  // 個股賣點（突破新高的規則；分三套的三套也用同一份）：寫進 h.exit、h.pk、h.thr
  function brkExit(s, h) { const { C, k, tr } = s; h.exit = null; const m20 = sma(C, 20, k), m60 = sma(C, 60, k); const i0 = s.R.findIndex(r => r.d >= h.d); let pk = -Infinity; if (i0 >= 0) for (let q = i0; q <= k; q++) pk = Math.max(pk, C[q]); const e0 = i0 >= 0 ? s.R[i0] : null, eo = e0 && e0.raw.o > 0 && Number.isFinite(e0.o); // 買進後最高曾賺（和回測、K 線圖同一個定義）：買進日起最高還原收盤 ÷ 買進價（買進日開盤價）− 1；沒有開盤價才用當天收盤
        const g = e0 ? pk / (eo ? e0.o : C[i0]) - 1 : 0; h.pk = +g.toFixed(4); // 比例還原：還原價相除（含息）
        const S3 = stK(s); if (m20 < m60) h.exit = 'm2060'; else if (g >= 0.3 && S3 && S3[k] === 1 && S3[k - 1] === 1) h.exit = 'weak2'; // (乙) 賺過 30% 後 K 棒連 2 天多頭整理（舊紀錄裡的 weak3 是連 3 天的舊版）
        else if (g >= 0.5 && S3 && C[k] < m20 && S3[k] !== 0 && C[k - 1] < sma(C, 20, k - 1) && S3[k - 1] !== 0) h.exit = 'weakma'; // (丙) 賺過 50% 後連 2 天「收盤低於 20 日線、K 棒不是多頭強」
        else if (stop120) h.exit = 'mk120';
        const s59 = C.slice(k - 58, k + 1).reduce((a, b) => a + b, 0), s19 = C.slice(k - 18, k + 1).reduce((a, b) => a + b, 0); h.thr = r2((s59 - 3 * s19) / 2 * tr); h.thrWhy = '月線跌破季線';
    return h.exit; }

  // 收盤後：標出明天開盤要賣的、明天要買的、盤中要盯的價位
  function plan_(key, st) {
    for (const h of st.hold) { const s = S(h.code); h.exit = null; h.px = s ? s.R[s.k].raw.c : h.ep; if (!s) continue; const { C, k, tr } = s; h.name = h.name || names[h.code] || h.code;
      if (key === 'safe') { const i0 = days.indexOf(h.d); h.left = i0 >= 0 ? 40 - (n - 1 - i0) : null; continue; }
      if (key === 'brk') brkExit(s, h);
      else { if (C[k] < sma(C, 60, k)) h.exit = 'ma60'; else if (ix < tx60 * 0.97) h.exit = 'mk';
        const s59 = C.slice(k - 58, k + 1).reduce((a, b) => a + b, 0); h.thr = r2(s59 / 59 * tr); h.thrWhy = '跌破季線'; } }
    const L = key === 'safe' ? [] : ((plan.strat || {})[key] || []);
    const keep = st.hold.filter(h => !h.exit).length;
    const buy = L.filter(x => !st.hold.some(h => h.code === x.code)).slice(0, Math.max(0, SLOTS - keep) + 5).map(x => ({ code: x.code, name: x.name, close: x.close,
      why: key === 'gm' ? `近三個月漲 ${(x.r60 * 100).toFixed(1)}%（前 ${(x.rk60 * 100).toFixed(1)}%）` : key === 'mom' ? `近半年漲 ${(x.r120 * 100).toFixed(1)}%（前 ${(x.rk * 100).toFixed(1)}%）` : '創 20 日新高、站上季線、上方套牢少' }));
    st.act = { sell: st.hold.filter(h => h.exit).map(h => ({ code: h.code, name: h.name, sh: h.sh, why: h.exit })), buy, slots: Math.max(0, SLOTS - keep) };
    if (key === 'brk') { const mk = (plan.strat || {}).mkt || {}; if (mk.dipExit) st.dipDone = false; // 大盤站回季線：這一段急跌結束，下次急跌才會再買
      // 急跌部位整體（市值＋期間股利）比買進成本低 15% 以上 → 明天開盤全賣，而且這一段急跌不再買
      const it = (st.dip && st.dip.items) || [], cost = it.reduce((a, x) => a + (x.inv || 0), 0), val = it.reduce((a, x) => { const s = S(x.code); return a + x.sh * (s ? s.R[s.k].raw.c : x.ep) + (x.div || 0); }, 0);
      const g = cost > 0 ? val / cost - 1 : null; if (g != null) st.dip.g = +g.toFixed(4); const cut = g != null && g <= -DIP_STOP; if (cut) st.dipDone = true;
      st.act.dipBuy = !!(mk.dipBuy && !st.dip && !st.dipDone); st.act.dipSell = !!(st.dip && (mk.dipExit || cut)); if (st.act.dipSell) st.act.dipWhy = mk.dipExit ? 'dipExit' : 'dipStop'; st.act.dipList = st.act.dipBuy ? (mk.dipList || []) : []; }
    return st;
  }
}
module.exports = { step };
