// 股脈「把脈」：把一檔股票的日線、即時報價、法人、融資、同類股，整理成持股人看得懂的病歷卡。
// 純計算，不抓資料。網站（functions/api/pulse.js）和 Telegram（worker）共用。
//
// 重要：這裡的「建議」都是條件式的參考價位與解讀，不是回測過的賣出規則，也不是投資建議。
// 回測過的只有買進規則 A／B／P（見 research/winrate）。

import './sellsig.js';
import { fcCell } from './forecast.js';
const SellSig = globalThis.SellSig;

export const STATE_NAMES = ['多頭強', '多頭整理', '空頭反彈', '空頭'];

// ---------- 小工具 ----------
export const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
const ema = (a, n) => { const k = 2 / (n + 1); const o = []; let e = a[0]; for (let i = 0; i < a.length; i++) { e = i ? a[i] * k + e * (1 - k) : a[i]; o.push(e); } return o; };
const sum = a => a.reduce((x, y) => x + (Number.isFinite(y) ? y : 0), 0);
const median = a => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return NaN; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
export const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
export const rnd = p => Number.isFinite(p) ? +(Math.round(p / tick(p)) * tick(p)).toFixed(2) : NaN;
export const fmt = v => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
export const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
const p0 = v => Number.isFinite(v) ? Math.round(v * 100) + '%' : '—';
const zhang = v => Number.isFinite(v) ? (v >= 0 ? '買超 ' : '賣超 ') + Math.abs(Math.round(v)).toLocaleString() + ' 張' : '—';

// ---------- 三條線（和 shared/calc.js 同一套公式） ----------
export function lines(bars) {
  const C = bars.map(r => r.c);
  const m26 = sma(C, 26), m72 = sma(C, 72);
  const mom = C.map((v, i) => v / m26[i] - 1);
  const X = C.map((v, i) => v - m72[i]);
  const trend = X.map((v, i) => i >= 72 ? v - X[i - 72] : NaN);
  const P = bars.map(r => (r.h + r.l + r.c) / 3);
  const up = P.map((v, i) => i ? Math.max(v - P[i - 1], 0) * bars[i].v : 0), dn = P.map((v, i) => i ? Math.max(P[i - 1] - v, 0) * bars[i].v : 0);
  const U = ema(up, 8), D = ema(dn, 8);
  const flow = U.map((u, i) => { const q = u / (u + D[i]) - 0.5; return Number.isFinite(q) ? q : 0; });
  const shortUp = C.map((_, i) => Number.isFinite(mom[i]) ? (mom[i] > 0 || (trend[i] > 0 && flow[i] > 0)) : null);
  const state = shortUp.map((s, i) => s === null || !Number.isFinite(trend[i]) ? null : (trend[i] > 0 ? (s ? 0 : 1) : (s ? 2 : 3)));
  const sig = shortUp.map((s, i) => i && s !== null && shortUp[i - 1] !== null && s !== shortUp[i - 1] ? (s ? 'buy' : 'sell') : null);
  return { mom, trend, flow, state, sig };
}

// 歷史勝算表（web/data/stats.json）
export function oddsCell(stats, state, mom, above) {
  if (!stats || state == null) return null; const E = stats.momEdges; let k = 0; while (k < E.length && mom >= E[k]) k++;
  return stats.cells[`${state}_${k}_${above ? 1 : 0}`] || null;
}
export const probReach = (arr, g) => { if (!arr) return null; if (g <= 0) return 1; let k = 0; while (k < arr.length && arr[k] < g) k++; if (k >= arr.length) return 0; if (k === 0) return 1; const lo = arr[k - 1], hi = arr[k]; const f = (k - 1 + (g - lo) / ((hi - lo) || 1)) / (arr.length - 1); return 1 - f; };

// 台股一天的成交量大致分布（09:00 起算的分鐘 → 累積占全天比例）。開盤和收盤集合競價量大。
const VCURVE = [[0, 0], [5, 0.07], [15, 0.14], [30, 0.22], [60, 0.34], [90, 0.44], [120, 0.52], [150, 0.6], [180, 0.67], [210, 0.74], [240, 0.81], [265, 0.89], [270, 1]];
export function volFraction(hm) {
  const [h, m] = String(hm || '').split(':').map(Number); if (!Number.isFinite(h)) return null;
  const t = (h - 9) * 60 + m; if (t <= 0) return null; if (t >= 270) return 1;
  for (let i = 1; i < VCURVE.length; i++) if (t <= VCURVE[i][0]) { const [a, fa] = VCURVE[i - 1], [b, fb] = VCURVE[i]; return fa + (fb - fa) * (t - a) / (b - a); }
  return 1;
}

// ---------- 指數 ----------
export function readIndex(name, bars, q) {
  if (!bars || bars.length < 70) return null;
  const C = bars.map(r => r.c), n = C.length - 1;
  const m20 = sma(C, 20)[n], m60 = sma(C, 60)[n];
  const L = lines(bars); const st = L.state[n];
  const price = (q && q.price) || C[n], prev = (q && q.prev) || C[n - 1];
  const chg = price / prev - 1;
  const lo20 = Math.min(...bars.slice(-21, -1).map(r => r.l));
  const parts = [];
  parts.push(`${name} ${fmt(price)}（${pct(chg, 2)}）`);
  parts.push(price > m60 ? `在 60 日線（${fmt(m60)}）之上` : `在 60 日線（${fmt(m60)}）之下`);
  parts.push(`多空狀態：${STATE_NAMES[st] || '—'}`);
  if (price < lo20) parts.push('跌破近 20 個交易日低點');
  let mood = chg <= -0.03 ? '重挫' : chg <= -0.01 ? '偏弱' : chg >= 0.03 ? '大漲' : chg >= 0.01 ? '偏強' : '平盤附近';
  return { name, price, prev, chg, m20, m60, above60: price > m60, state: st, stateName: STATE_NAMES[st] || '—', lo20, mood, text: parts.join('，') + '。', date: bars[n].d };
}

// ---------- 個股病歷卡 ----------
// 參數：
//   q      即時報價（yahoo.quotes 的一筆）
//   bars   日線（舊到新，可能含今天盤中那根）
//   ix     對應指數日線（上市用加權、上櫃用櫃買）；taiex 加權日線（勝算表用）
//   inst   法人（新到舊）；cred 融資（新到舊）；peers 同類股報價
//   hold   { shares, cost, stop, target, alert, rule, buy_date }（沒持有就 null）
//   plan   daily_plan 的 data；stats 勝算表；total 持股總市值（算比重）
export function diagnose({ q, bars, ix, taiex, inst, cred, peers, hold, plan, stats, total, now }) {
  if (!bars || bars.length < 80) return { code: q && q.code, name: q && q.name, error: `歷史資料不足（${bars ? bars.length : 0} 個交易日）` };
  const today = now && now.date;
  const live = !!(q && q.traded && q.date === today && bars.at(-1).d === today);
  const n = bars.length - 1;
  const B = bars, C = B.map(r => r.c);
  const hist = live ? B.slice(0, -1) : B; // 不含今天的歷史（算昨天低點等）
  const price = (q && q.price) || C[n];
  const prev = live ? (q.prev || C[n - 1]) : C[n - 1];
  const chg = price / prev - 1;
  const ma = k => sma(C, k)[n];
  const m20 = ma(20), m60 = ma(60), m240 = B.length >= 240 ? ma(240) : NaN;
  const m20_5 = sma(C, 20)[n - 5];
  const tr = B.map((r, i) => i ? Math.max(r.h, B[i - 1].c) - Math.min(r.l, B[i - 1].c) : r.h - r.l); const atr = sma(tr, 20)[n];
  const last = k => hist.slice(-k);
  const hi250 = Math.max(...B.slice(-250).map(r => r.h)), lo250 = Math.min(...B.slice(-250).map(r => r.l));
  const lo20 = Math.min(...last(20).map(r => r.l)), lo60 = Math.min(...last(60).map(r => r.l)), hi20 = Math.max(...last(20).map(r => r.h));
  const prevLow = hist.at(-1).l, prevHigh = hist.at(-1).h;
  const vol20 = sum(last(20).map(r => r.v)) / 20;
  const ret = k => C[n] / C[n - k] - 1;
  const ixAt = d => { let v = null; for (const r of ix || []) { if (r.d <= d) v = r.c; else break; } return v; };
  const ixRet = k => { const a = ixAt(B[n - k].d), b = ixAt(B[n].d); return a && b ? b / a - 1 : NaN; };
  const L = lines(B); const st = L.state[n];
  let lastSig = null; for (let i = n; i >= Math.max(0, n - 60); i--) if (L.sig[i]) { lastSig = { t: L.sig[i], d: B[i].d, ago: n - i }; break; }
  const tx = taiex || ix || []; const txC = tx.map(r => r.c); const tx60 = sma(txC, 60).at(-1); const above = txC.at(-1) > tx60;
  const cell = oddsCell(stats, st, L.mom[n], above);

  const ind = { st3: [L.state[n - 2], L.state[n - 1], L.state[n]], c0: C[n], c1: C[n - 1], m20p: sma(C, 20)[n - 1], m10: ma(10), m20, m60, m240, m20up: m20 > m20_5, hi250, lo250, lo20, lo60, hi20, prevLow, prevHigh, atr, atrPct: atr / price, vol20,
    ret5: ret(5), ret20: ret(20), ret60: ret(60), ixRet5: ixRet(5), ixRet20: ixRet(20), ixRet60: ixRet(60),
    state: st, stateName: STATE_NAMES[st] || '—', mom: L.mom[n], trend: L.trend[n], flow: L.flow[n], lastSig, marketAbove60: above };
  ind.fc = fcCell(st, L.mom[n], above !== false);

  const odds = cell ? { n: cell.n, up5: cell.up5, med5: cell.med5, up20: cell.up20, med20: cell.med20, lo20: cell.r20q[0], hi20: cell.r20q[4], ddMed: cell.dd20q[2], ddBad: cell.dd20q[0],
    text: `歷史上和現在相似的情況（${STATE_NAMES[st]}、動能 ${pct(L.mom[n])}、加權${above ? '在' : '在'} 60 日線${above ? '上' : '下'}）共 ${cell.n.toLocaleString()} 次，20 個交易日後上漲機率 ${p0(cell.up20)}，中位數 ${pct(cell.med20)}。` } : null;

  // ---- 籌碼 ----
  let chips = null;
  if ((inst && inst.length) || (cred && cred.length)) {
    const I = inst || [], R = cred || [];
    const s = (k, f) => sum(I.slice(0, k).map(f));
    const f5 = s(5, r => r.foreign), f20 = s(20, r => r.foreign), t5 = s(5, r => r.trust), t20 = s(20, r => r.trust), d5 = s(5, r => r.dealer);
    const fHold = I[0] ? I[0].foreignHold : null, fHold20 = I[Math.min(19, I.length - 1)] ? I[Math.min(19, I.length - 1)].foreignHold : null;
    const mg = R[0] ? R[0].margin : null, mg5 = R[5] ? R[5].margin : null, mg20 = R[Math.min(19, R.length - 1)] ? R[Math.min(19, R.length - 1)].margin : null;
    let streak = 0; for (const r of I) { if (!streak) streak = Math.sign(r.foreign) || 0; else if (Math.sign(r.foreign) === Math.sign(streak)) streak += Math.sign(streak); else break; }
    const read = [];
    if (I.length) read.push(`外資近 5 個交易日${zhang(f5)}、近 20 個交易日${zhang(f20)}${Math.abs(streak) >= 3 ? `（連 ${Math.abs(streak)} 個交易日${streak > 0 ? '買' : '賣'}）` : ''}`);
    if (I.length && (Math.abs(t5) >= 50 || Math.abs(t20) >= 200)) read.push(`投信近 5 個交易日${zhang(t5)}`);
    if (mg != null && mg20 != null && mg20 > 0) {
      const c20 = mg / mg20 - 1;
      read.push(`融資餘額 ${mg.toLocaleString()} 張，20 個交易日${c20 >= 0 ? '增加' : '減少'} ${Math.abs(c20 * 100).toFixed(0)}%` + (c20 > 0.05 && ret(20) < 0 ? '（股價跌、融資卻增加：散戶在接，籌碼變亂）' : c20 < -0.05 && ret(20) < 0 ? '（融資退場，籌碼變乾淨）' : ''));
    }
    chips = { f5, f20, t5, t20, d5, streak, fHold, fHoldChg20: fHold != null && fHold20 != null ? fHold - fHold20 : null,
      margin: mg, marginChg5: mg != null && mg5 ? mg / mg5 - 1 : null, marginChg20: mg != null && mg20 ? mg / mg20 - 1 : null,
      marginUse: R[0] ? R[0].marginUse : null, asOf: (I[0] || R[0] || {}).d || null, read };
  }

  // ---- 持股 ----
  let H = null;
  if (hold && hold.shares > 0) {
    const value = price * hold.shares, costV = hold.cost * hold.shares;
    const need = hold.cost / price - 1;
    H = { ...hold, value, costV, pnl: value - costV, pnlPct: price / hold.cost - 1, todayPnl: live ? (price - prev) * hold.shares : 0,
      weight: total ? value / total : null, need,
      reach60: need > 0 && cell ? probReach(cell.h60, need) : null, reach120: need > 0 && cell ? probReach(cell.h120, need) : null };
    // 停利參考（只顯示，不是賣點）：目前賺幾 %、買進後最高賺幾 %、吐回多少、收盤低於多少月線會跌破季線
    try { const p = x => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`; const parts = [`目前 ${p(H.pnlPct)}`];
      if (hold.buy_date) { const pk = Math.max(price, ...B.filter(r => r.d >= hold.buy_date).map(r => r.c)); const pkPct = pk / hold.cost - 1, give = price / pk - 1;
        H.peakPct = pkPct; H.give = give; if (pkPct > 0.005) parts.push(`買進後最高 ${p(pkPct)}${give < -0.005 ? `，已從高點回落 ${(-give * 100).toFixed(1)}%` : '（現在就在高點）'}`); }
      const hc = hist.map(r => r.c), k = hc.length; if (k >= 60) { const s19 = hc.slice(k - 19).reduce((a, b) => a + b, 0), s59 = hc.slice(k - 59).reduce((a, b) => a + b, 0); const thr = (s59 - 3 * s19) / 2;
        H.thr = thr > 0 ? thr : null;
        parts.push(sma(C, 20)[n] < sma(C, 60)[n] ? '月線已在季線下（照規則該賣）' : thr > 0 ? `下一個收盤低於 ${fmt(Math.round(thr * 100) / 100)} 月線就會跌破季線（照規則要賣）` : '月線離跌破季線還遠'); }
      H.refTxt = '獲利參考：' + parts.join('；') + '。'; } catch (e) { }
  }

  // ---- 關鍵價位 ----
  const levels = [];
  const add = (key, label, p, why, exact) => { if (Number.isFinite(p) && p > 0) levels.push({ key, label, price: exact ? +(+p).toFixed(2) : rnd(p), why, dist: p / price - 1 }); };
  // 下方
  add('lo20', '短線防守', lo20, '近 20 個交易日最低價。收盤跌破＝短線再破底');
  if (lo60 < lo20 * 0.995) add('lo60', '最後防線', lo60, '近 60 個交易日最低價。跌破代表新一段下跌');
  // 上方
  if (m20 > price) add('m20', '轉強線', m20, '20 日線。收盤站回，短線才算止跌');
  if (m60 > price) add('m60', '反彈壓力', m60, '60 日線（季線）。空頭時反彈常在這裡停下');
  if (Number.isFinite(m240) && m240 > price && m240 < price * 1.5) add('m240', '年線', m240, '240 日線。站回才算長線轉多');
  if (m20 <= price && m60 <= price) add('m20', '多方支撐', m20, '20 日線。多頭時回檔常在這裡止跌');
  if (H && H.need > 0) add('cost', '解套價', hold.cost, '你的平均成本', true);
  if (H && hold.stop) add('stop', '你的停損', hold.stop, '你自己設定的', true);
  if (H && hold.target) add('target', '你的目標', hold.target, '你自己設定的', true);
  if (H && hold.alert) add('alert', '你的提醒價', hold.alert, '你自己設定的', true);
  levels.sort((a, b) => b.price - a.price);

  // ---- 盤中解讀（4 件事）----
  let nowRead = null;
  if (live) {
    const ixq = now.indexQuote; const ixChg = ixq && ixq.prev ? ixq.price / ixq.prev - 1 : NaN;
    const rel = chg - ixChg;
    const frac = volFraction(q.hm); const proj = frac && frac >= 0.05 ? q.vol / frac : null; const vr = proj && vol20 ? proj / vol20 : null;
    let secMed = NaN, breadth = null, secN = 0;
    if (peers && peers.length) {
      const P = peers.filter(p => p.traded && p.prev && p.code !== q.code).sort((a, b) => (b.turnoverM || 0) - (a.turnoverM || 0)).slice(0, 20);
      secN = P.length; const ch = P.map(p => p.price / p.prev - 1); secMed = median(ch); breadth = ch.filter(x => x < 0).length / (ch.length || 1);
    }
    const vsSec = chg - secMed;
    const flags = [];
    const broke = levels.filter(l => ['lo20', 'lo60', 'stop'].includes(l.key) && price < l.price);
    for (const l of broke) flags.push({ level: 'red', text: `跌破${l.label} ${fmt(l.price)}` });
    if (price < prevLow) flags.push({ level: 'yellow', text: `跌破昨天低點 ${fmt(prevLow)}` });
    if (price > prevHigh) flags.push({ level: 'green', text: `突破昨天高點 ${fmt(prevHigh)}` });
    for (const l of levels.filter(l => ['m20', 'm60', 'target'].includes(l.key) && prev < l.price && price >= l.price)) flags.push({ level: 'green', text: `站上${l.label} ${fmt(l.price)}` });
    const s = [];
    // 1 跟大盤比
    const relTxt = !Number.isFinite(rel) ? '' : rel <= -0.01 ? `比大盤多跌 ${Math.abs(rel * 100).toFixed(1)}%` : rel >= 0.01 ? `比大盤強 ${(rel * 100).toFixed(1)}%` : '和大盤差不多';
    // 4 同族群
    let who = '';
    if (Number.isFinite(secMed)) {
      if (chg < -0.01 && vsSec > -0.01) who = `同類股（${q.sectorName}）中位數 ${pct(secMed)}，是跟著族群跌，不是自己出事`;
      else if (chg < -0.01 && vsSec <= -0.015) who = `同類股（${q.sectorName}）中位數只有 ${pct(secMed)}，這檔比同業更弱，要找原因`;
      else if (chg > 0.01 && vsSec >= 0.015) who = `比同類股（中位數 ${pct(secMed)}）更強`;
      else who = `同類股（${q.sectorName}）中位數 ${pct(secMed)}`;
    }
    // 2 量能
    const volTxt = vr == null ? '' : vr >= 1.5 ? `預估全天量 ${vr.toFixed(1)} 倍（爆量）` : vr <= 0.7 ? `預估全天量 ${vr.toFixed(1)} 倍（量縮）` : `預估全天量 ${vr.toFixed(1)} 倍（正常）`;
    const volMean = vr == null ? '' : chg < 0 && vr >= 1.5 ? '，爆量下跌代表有人急著賣' : chg < 0 && vr <= 0.7 ? '，量縮下跌代表賣壓不大' : chg > 0 && vr >= 1.5 ? '，帶量上漲比較可信' : '';
    // 均價、內外盤
    const vw = q.avg ? (price >= q.avg ? '在今天均價之上（盤中買方較強）' : '在今天均價之下（盤中賣方較強）') : '';
    const outR = q.inVol && q.outVol ? q.outVol / (q.inVol + q.outVol) : null;
    s.push(`${pct(chg, 2)}，${relTxt}`);
    if (volTxt) s.push(volTxt + volMean);
    if (who) s.push(who);
    if (vw) s.push(vw);
    if (broke.length) s.push(`⚠️ ${broke.map(l => '跌破' + l.label + ' ' + fmt(l.price)).join('、')}${vr && vr >= 1.2 ? '，而且有量' : '，量不大，收盤前站回就不算'}`);
    nowRead = { chg, ixChg, rel, proj, volRatio: vr, frac, secMed, secBreadth: breadth, secN, vsSec, vwapAbove: q.avg ? price >= q.avg : null, outRatio: outR, flags, text: s.join('；') + '。', hm: q.hm };
  }

  // ---- 燈號 ----
  const factors = [];
  const f = (good, t) => factors.push({ good, t });
  f(st === 0 || st === 1, `多空狀態：${STATE_NAMES[st] || '—'}`);
  f(price > m60, price > m60 ? '在季線（60 日線）之上' : '在季線（60 日線）之下');
  const rs = ret(20) - ixRet(20); f(rs > 0, `近 20 個交易日${rs > 0 ? '強於' : '弱於'}大盤 ${Math.abs(rs * 100).toFixed(1)}%`);
  if (chips && inst && inst.length) f(chips.f20 > 0, `外資近 20 個交易日${chips.f20 > 0 ? '買超' : '賣超'}`);
  if (chips && chips.marginChg20 != null) f(!(chips.marginChg20 > 0.05 && ret(20) < 0), chips.marginChg20 > 0.05 && ret(20) < 0 ? '跌勢中融資增加' : '融資沒有亂增');
  const score = factors.reduce((a, x) => a + (x.good ? 1 : -1), 0);
  let light = score >= 2 ? 'green' : score <= -2 ? 'red' : 'yellow';
  if (nowRead && nowRead.flags.some(x => x.level === 'red')) light = 'red';
  const lightName = { green: '偏強', yellow: '觀望', red: '偏弱' }[light];

  // ---- 一句話與條件式計畫 ----
  const guard = levels.find(l => l.key === 'lo20'), last2 = levels.find(l => l.key === 'lo60');
  const up1 = levels.filter(l => l.price > price && ['m20', 'm60', 'm240'].includes(l.key)).sort((a, b) => a.price - b.price)[0];
  const inBuys = plan && (plan.buys || []).filter(b => b.code === q.code);
  const inWatch = plan && (plan.watch || []).find(w => w.code === q.code);
  const plan_ = [];
  if (guard) plan_.push(`收盤跌破 ${fmt(guard.price)}（${guard.label}）→ 短線再破底，${H ? '考慮先減碼，控制損失' : '不宜進場'}`);
  if (last2) plan_.push(`跌破 ${fmt(last2.price)}（${last2.label}）→ 新一段下跌，${H ? '持股比重應該降下來' : '避開'}`);
  const bearBounce = H && st >= 2 && Number.isFinite(m60) && m60 > price;
  if (up1 && !(bearBounce && up1.key === 'm60')) plan_.push(`收盤站回 ${fmt(up1.price)}（${up1.label}）→ ${up1.key === 'm20' ? '短線止跌，可以續抱觀察' : up1.key === 'm60' ? '中期轉強' : '長線轉多'}`);
  if (bearBounce) plan_.push(`反彈到 ${fmt(rnd(m60))}（季線）→ 空頭時反彈常在這裡停下；收盤站穩才算中期轉強，站不上去而你想降比重或換股，在這裡做比殺低好`);
  if (H && hold.target) plan_.push(`漲到你的目標 ${fmt(hold.target)} → 依計畫獲利了結或分批`);
  const addTxt = inBuys && inBuys.length ? `今天符合回測過的買進規則（${inBuys.map(b => plan.rules && plan.rules[b.rule] ? plan.rules[b.rule].name : b.rule).join('、')}），歷史上短線反彈機率高` :
    inWatch ? '在盤中觀察名單：如果今天再急跌到超跌區，可能觸發「超跌跳空」或「恐慌反轉日」規則' : '目前不符合任何回測過的買進規則 → 回測不支持現在攤平';
  plan_.push('加碼：' + addTxt);

  let head;
  if (light === 'red') head = H && H.pnlPct < -0.2 ? '趨勢和籌碼偏弱，先別攤平；守住防守價，反彈再考慮調整' : '偏弱，先守防守價';
  else if (light === 'yellow') head = up1 ? `方向未明，守 ${fmt(guard ? guard.price : NaN)}、等站回 ${fmt(up1.price)} 再說` : '方向未明，守防守價觀察';
  else head = guard ? `走勢偏強，續抱；跌破 ${fmt(guard.price)} 再檢討` : '走勢偏強，續抱';
  if (H && H.weight != null && H.weight > 0.4) head += `。這檔占你持股 ${Math.round(H.weight * 100)}%，太集中`;

  // 需要動作的事（給首頁「3 秒」那行和 Telegram）
  const alerts = [];
  if (nowRead) for (const x of nowRead.flags) if (x.level === 'red') alerts.push(x.text);
  if (H && hold.target && price >= hold.target) alerts.push(`到達目標價 ${fmt(hold.target)}`);
  if (H && hold.alert && q.low != null && q.high != null && live && q.low <= hold.alert && q.high >= hold.alert) alerts.push(`碰到提醒價 ${fmt(hold.alert)}`);

  // 賣點（shared/sellsig.js；回測有效的才變成建議，常見但沒用的只標示）
  let sells = []; try { sells = SellSig.detect(C, B.map(r => r.o), B.map(r => r.v), n, L.sig[n] === 'sell'); } catch (e) {}
  if (H && SellSig.good(sells).length) alerts.push(`出現賣點：${SellSig.good(sells).map(t => SellSig.TYPES[t].name).join('、')}`);

  return {
    sells,
    code: q.code, name: q.name, symbol: q.symbol, exchange: q.exchange, sectorId: q.sectorId, sectorName: q.sectorName,
    price, prev, chg, live, asOf: live ? `${today} ${q.hm}` : B[n].d,
    ind, odds, chips, hold: H, levels, now: nowRead, light, lightName, score, factors, head, plan: plan_, alerts,
  };
}

// ---------- 整體持股 ----------
export function portfolio(cards) {
  const C = cards.filter(c => c.hold);
  const value = sum(C.map(c => c.hold.value)), cost = sum(C.map(c => c.hold.costV)), today = sum(C.map(c => c.hold.todayPnl));
  const bySec = {}; for (const c of C) bySec[c.sectorName || '其他'] = (bySec[c.sectorName || '其他'] || 0) + c.hold.value;
  const weights = C.map(c => ({ code: c.code, name: c.name, w: value ? c.hold.value / value : 0 })).sort((a, b) => b.w - a.w);
  const sectors = Object.entries(bySec).map(([k, v]) => ({ name: k, w: value ? v / value : 0 })).sort((a, b) => b.w - a.w);
  const notes = [];
  if (weights[0] && weights[0].w > 0.4) notes.push(`${weights[0].name} 占持股市值 ${Math.round(weights[0].w * 100)}%：一檔出事就影響全部，建議單檔不超過 30%～40%`);
  const semi = sectors.filter(s => /半導體|電子/.test(s.name)).reduce((a, s) => a + s.w, 0);
  if (semi > 0.7) notes.push(`電子／半導體類合計 ${Math.round(semi * 100)}%：同一個產業循環，跌的時候會一起跌`);
  const reds = C.filter(c => c.light === 'red');
  if (reds.length) notes.push(`偏弱 ${reds.length} 檔：${reds.map(c => c.name).join('、')}`);
  return { value, cost, pnl: value - cost, pnlPct: cost ? value / cost - 1 : 0, today, todayPct: value - today ? today / (value - today) : 0, weights, sectors, notes, n: C.length };
}

// 首頁最上面那一行（3 秒看懂）
export function headline(cards, market, plan) {
  const act = cards.filter(c => c.alerts && c.alerts.length);
  const buys = plan && plan.buys ? plan.buys.length : 0;
  if (act.length) return { level: 'red', text: `要注意：${act.map(c => `${c.name}${c.alerts[0]}`).join('；')}` };
  const m = market && market.t00;
  const mk = m ? `加權${m.mood}（${pct(m.chg, 2)}）` : '';
  return { level: 'green', text: `今天持股沒有碰到關鍵價，不用動作${mk ? '。' + mk : ''}${buys ? `。另有 ${buys} 檔符合買進規則` : ''}` };
}

// ---------- 導師建議：持股調節、弱勢換強勢 ----------
// 回測依據（research/winrate/data/mentor.txt，2015–2026 上市普通股、扣成本、之後 60 個交易日）：
//   大盤在季線上：弱勢股平均 +1.5%（全部 +3.1%），深套股 -2.3%（上漲機率 39%）→ 換股有道理
//   大盤在季線下：深套股平均 +12.8%（上漲機率 69%，集中在大跌後的反彈），強勢股 +5.2% 但一半以上下跌 → 不宜殺低換股
//   弱勢股等反彈到 20 日線再賣：比馬上賣平均多 0.6%，60% 的情況比較好；45% 等不到（20 個交易日後照賣）
//   強勢股：平均報酬高、中位數為負，20 個交易日內跌逾 20% 的機率約 9%（一般股票 3%）
export const MENTOR_CAP = 0.3;
const lotsTxt = sh => sh >= 1000 ? `約 ${Math.floor(sh / 1000)} 張${sh % 1000 >= 100 ? ` ${Math.round((sh % 1000) / 100) * 100} 股` : ''}` : `約 ${sh} 股（零股）`;
export function advise(cards, market, plan, cap = MENTOR_CAP) {
  const C = cards.filter(c => !c.error && c.hold);
  const total = C.reduce((a, c) => a + c.hold.value, 0); if (!total) return { items: [], strong: [] };
  const bull = market && market.t00 ? market.t00.above60 : null;
  const held = new Set(C.map(c => c.code));
  const strong = ((plan && plan.strong) || []).filter(s => !held.has(s.code)).slice(0, 5);
  const strongTxt = strong.length ? strong.slice(0, 3).map(s => `${s.name}（${s.code}）`).join('、') : '強勢股觀察名單裡的股票';
  const items = [];
  for (const c of C) {
    if (c.hold && (c.hold.dip || c.code === '0050')) continue; // 急跌買進的部位：大盤站回季線才賣，不照個股規則
    const H = c.hold, I = c.ind, w = H.value / total; const m20 = I.m20, belowM20 = c.price < m20;
    const deep = I.hi250 && c.price < 0.6 * I.hi250;
    const weak = c.light === 'red' || (I.state === 3 && c.price < I.m60 && I.ixRet20 > I.ret20);
    const sellAt = belowM20 ? `反彈到 ${fmt(rnd(m20))}（20 日線）附近分批賣` : '已經在 20 日線之上，可以直接分批賣';
    const gs = SellSig.good(c.sells || []);
    if (gs.length) {
      let sh = Math.floor(H.shares / 2); if (sh >= 1000) sh = Math.floor(sh / 1000) * 1000; if (sh < 1) sh = H.shares;
      const T = SellSig.TYPES; const nm = gs.map(t => T[t].name).join('、'); const gain = c.price / H.cost - 1;
      items.push({ kind: 'sellsig', level: gs.includes('top') || gs.includes('fade') ? 'red' : 'yellow', code: c.code, name: c.name, sh, price: c.price,
        title: `${c.name} 出現賣點：${nm}`,
        action: `今天賣一半（${lotsTxt(sh)}，約 ${fmt(Math.round(sh * c.price))} 元）${gain > 0 ? '，先鎖住獲利' : ''}；剩下的設防守價 ${fmt(rnd(Math.min(c.price * 0.92, I.m20)))}，跌破再賣。`,
        why: gs.map(t => `${T[t].name}：${T[t].stat}`).join('。') + '。這是風險變高的訊號，不是一定會跌；所以建議先賣一半，而不是全部賣掉。',
        history: '回測（2015–2026）：常見的賣點（三線翻空、跌破 20 日線）之後的報酬和繼續抱差不多；「過熱」「過熱後轉弱」之後波動很大，但 60 天平均反而比大盤多賺，所以不當賣點。只有「高檔爆量長黑」之後大跌的機率明顯變高。',
        ifWrong: '如果賣掉後繼續漲，你還有一半在手上；如果之後大跌，你已經先收回一半。' });
      continue;
    }
    if (w > cap + 0.02) {
      const sh = Math.floor((w - cap) * total / c.price);
      items.push({ kind: 'trim', level: w > 0.5 ? 'red' : 'yellow', code: c.code, name: c.name,
        title: `${c.name} 占 ${Math.round(w * 100)}%，建議降到 ${Math.round(cap * 100)}% 以下`,
        action: `減碼 ${lotsTxt(sh)}（約 ${fmt(Math.round(sh * c.price))} 元）：${sellAt}；20 個交易日內等不到就照賣。`,
        why: `一檔占太多，它出事你的整體資產就跟著大傷。這一步不是預測它會跌，而是控制風險：單檔不超過 ${Math.round(cap * 100)}%，任何一檔腰斬，總資產最多少 ${Math.round(cap * 50)}%。`,
        history: belowM20 ? '回測：弱勢股等反彈到 20 日線再賣，比馬上賣平均多賣到 0.6%，60% 的情況比較好；但約 45% 的時候 20 個交易日內等不到反彈。' : '',
        ifWrong: `如果之後它大漲，你少賺的只有超出 ${Math.round(cap * 100)}% 的那部分；如果大跌，損失會小很多。`,
        sh, price: belowM20 ? rnd(m20) : c.price });
    }
    // 賺過一段之後的兩種賣法（2026-12-14 改版；前後段互考沒有通過「兩段都贏 1 個百分點」，屬於報酬不輸、回檔略小、大賺的交易吐回比較少）
    //   (乙) 最高賺過 30%：K 棒連 2 天多頭整理（多頭轉弱）；(丙) 最高賺過 50%：連 2 天「收盤低於 20 日線、K 棒不是多頭強」
    { const s3 = I.st3, free = !(I.m20 < I.m60) && !items.some(x => x.code === c.code && x.kind === 'sellsig');
      const weak2 = free && H.peakPct >= 0.3 && s3 && s3[1] === 1 && s3[2] === 1;
      const weakma = free && !weak2 && H.peakPct >= 0.5 && s3 && s3[1] !== 0 && s3[2] !== 0 && I.c0 < I.m20 && I.c1 < I.m20p;
      if (weak2) items.push({ kind: 'brksell', sub: 'weak2', level: 'red', code: c.code, name: c.name, sh: H.shares, price: c.price,
        title: `${c.name} 買進後最高賺過 ${Math.round(H.peakPct * 100)}%，K 棒已經連 2 天多頭整理（多頭轉弱）`,
        action: `照「突破新高」的賣法：明天開盤賣出 ${lotsTxt(H.shares)}，先把獲利收起來。`,
        why: '賺過 30% 之後，多頭轉弱（K 棒從多頭強變多頭整理、連 2 天）就收手，不等月線跌破季線。回測的報酬不輸原本的賣法，最大回檔略小，大賺的交易吐回比較少；但差距不大，還不算驗證有效。',
        history: '', ifWrong: '如果賣了又漲，等它重新創 20 日新高、站上季線、K 棒是多頭強時再買回來。' });
      else if (weakma) items.push({ kind: 'brksell', sub: 'weakma', level: 'red', code: c.code, name: c.name, sh: H.shares, price: c.price,
        title: `${c.name} 買進後最高賺過 ${Math.round(H.peakPct * 100)}%，已經連 2 天收盤低於 20 日線、K 棒不是多頭強`,
        action: `照「突破新高」的賣法：明天開盤賣出 ${lotsTxt(H.shares)}，先把獲利收起來。`,
        why: '賺過 50% 之後，連 2 天收盤都在 20 日線（月線）下面、K 棒也不是多頭強（紅色），就收手，不等月線跌破季線。回測的報酬不輸原本的賣法，大賺的交易吐回少約 3～4 個百分點；但差距不大，還不算驗證有效。',
        history: '', ifWrong: '如果賣了又漲，等它重新創 20 日新高、站上季線、K 棒是多頭強時再買回來。' }); }
    // 突破新高的賣點：20 日線（月線）跌破 60 日線（季線）→ 明天開盤賣（2026-12 重測：這套買賣法含股息年化 31.4%，大盤 19.1%）
    if (Number.isFinite(I.m20) && Number.isFinite(I.m60) && I.m20 < I.m60 && !items.some(x => x.code === c.code && x.kind === 'sellsig')) {
      items.push({ kind: 'brksell', level: 'red', code: c.code, name: c.name, sh: H.shares, price: c.price,
        title: `${c.name} 月線（${fmt(rnd(I.m20))}）已經在季線（${fmt(rnd(I.m60))}）下面`,
        action: `照「突破新高」的賣法：明天開盤賣出 ${lotsTxt(H.shares)}。`,
        why: '月線跌破季線代表這一段漲勢結束。這套規則不設買價停損，只看這個條件出場；回測（2016–2026，含股息、扣成本）年化 31.4%，同期大盤 19.1%。',
        history: '單看一次出場不一定賣在好位置（月線跌破季線比較慢，常已從高點回落一段），但整套規則長期比抱大盤好。', ifWrong: '如果賣了又漲，等它重新創 20 日新高、站上季線再買回來。' });
    }
  }
  const MK = plan && plan.strat && plan.strat.mkt;
  const DIPC = C.filter(c => c.hold && (c.hold.dip || c.code === '0050'));
  if (MK && MK.dipExit && DIPC.length) items.unshift({ kind: 'dipsell', level: 'yellow', code: DIPC[0].code, name: DIPC.map(c => c.name).join('、'), title: '大盤已站回季線', action: `照「急跌買進」：${DIPC.map(c => c.name).join('、')} 明天開盤全部賣出，資金回到突破新高。`, why: '急跌買進只抓大跌後的反彈那段，站回季線就收手。', history: '2015 起 6 次急跌，買成交值前 10 大有 4 次比買 0050 好（樣本少）。', ifWrong: '' });
  if (MK && MK.dipBuy && !DIPC.length) { const L = (MK.dipList || []).map(x => x.name).join('、'); items.unshift({ kind: 'dipbuy', level: 'yellow', title: `大盤比季線低 10% 以上（約 ${fmt(MK.dipLine)} 以下）`, action: `照「急跌買進」：空手的錢平均分成 10 份，明天開盤買成交值前 10 大${L ? `（${L}）` : ''}；等大盤站回季線再全部賣。`, why: '大跌後的反彈常常很快，成交值最大的股票反彈通常比大盤多。突破新高這時已經空手，這筆錢先放這裡。', history: '2016–2026 回測：急跌改買成交值前 10 大，整套年化比買 0050 多約 3 個百分點；但只有 6 次急跌，2018、2024 年那兩次比 0050 差。', ifWrong: '如果跌不回頭（像 2008 年），會比買 0050 虧更多；照規則抱到大盤站回季線，不另外停損。' }); }
  if (MK && MK.stop120 && C.some(c => !(c.hold.dip || c.code === '0050'))) items.unshift({ kind: 'mkstop', level: 'red', title: `大盤跌破 120 日線（約 ${fmt(Math.round(MK.ma120))}）3%`, action: '照「突破新高」的大盤濾網：持股全部出場、先不買，等大盤站回 120 日線再開始。',
    why: '大盤濾網是這套規則裡唯一能明顯降低回檔的部分（回測最大回檔從 −45% 降到 −37% 左右，報酬還變高）。', history: '', ifWrong: '如果出場後大盤馬上反彈，等站回再進場，少賺一段是為了避開大跌。' });
  if (!items.length) items.push({ kind: 'ok', level: 'green', title: '持股配置目前沒問題', action: '照每檔卡片上的防守價和轉強線操作即可。', why: `沒有單檔超過 ${Math.round(cap * 100)}%，也沒有需要換掉的弱勢股。`, history: '', ifWrong: '' });
  return { items, strong, bull, cap };
}
