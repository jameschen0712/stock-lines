// 分三套（測試）：系統用 100 萬模擬，資金分三份、各用一套規則、各拿 5 檔。只給人和「現在的規則」並排比較，不影響任何買賣點、開盤的單、導師建議、提醒。
//   1 now ：現在的突破新高規則（plan.strat.brk，成交值大的先買）
//   2 rev ：業績買點＝「上方套牢少、營收加速、近 3 個月營收年增高」三個名次相加，全體前 5%（分數高的先買）
//   3 calm：穩定的業績買點＝同樣三項再加「近 60 天每日漲跌幅的波動小」，前 5%
//   三套共用：大盤濾網（季線上、沒跌破 120 日線 3% 才買；跌破 120 日線 3% 全賣）、個股賣點和現在的規則相同；2、3 另外「名次跌出前一半」也賣。隔天開盤成交；每年第一個交易日把三份調回平均（只調現金，不為了調整賣股票）
//   研究：rs/day/mll（2026-12-27，R4）。回測 2016–2026 年化 29.9%、最大回檔 −27%（同期現在的規則 32.0%、−37%）；2005–2014 上市 20.1%、−29%（16.8%、−35%）。看過同一批歷史才組出來的，要打折看
const S3 = require('./score3'); const { overAt } = require('../shared/overhang.js');
const KS = ['now', 'rev', 'calm'], SLOTS = 5, CAP = 1e6, TOP = 0.95, OUT = 0.5;
const addM = (ym, k) => { const n = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + k; return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`; };
// 哪個月的營收可以用：這個月 10 日（含）以後的下一個交易日起用上個月，之前用上上個月（和研究相同）
function revMonth(days, d) { const m = d.slice(0, 7); return addM(m, days.some(x => x < d && x.slice(0, 7) === m && +x.slice(8, 10) >= 10) ? -1 : -2); }
// 單月年增率限制在 −90%～+300% 再平均；有幾個月算幾個月，都沒有就 null
const yoy = (o, ym) => { const z = o && o[ym]; return z && z[0] > 0 && z[1] > 0 ? Math.max(-0.9, Math.min(3, z[0] / z[1] - 1)) : null; };
function avgYoy(o, ym, from) { const a = []; for (let k = from; k < from + 3; k++) { const x = yoy(o, addM(ym, -k)); if (x != null) a.push(x); } return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; }
function vol60(C) { const n = C.length; let k = 0, s = 0, ss = 0; for (let i = Math.max(1, n - 60); i < n; i++) { const r = C[i] / C[i - 1] - 1; if (!Number.isFinite(r)) continue; k++; s += r; ss += r * r; } return k >= 45 ? Math.sqrt(Math.max(ss / k - (s / k) ** 2, 0)) : null; }
// 名次（−0.5～0.5，大的在上；同值平均；沒有資料算中間 0）
function rank(v) { const o = v.map((x, i) => [x, i]).filter(x => x[0] != null && Number.isFinite(x[0])).sort((a, b) => a[0] - b[0]), r = new Array(v.length).fill(0); for (let i = 0; i < o.length;) { let k = i; while (k < o.length && o[k][0] === o[i][0]) k++; for (let q = i; q < k; q++) r[o[q][1]] = (i + k - 1) / 2 / Math.max(1, o.length - 1) - 0.5; i = k; } return r; }
// pool：[{ code, name, close, C 還原收盤, V 還原量, weak K 棒空頭反彈 }]（20 日均成交值 5000 萬以上、歷史 130 天以上）；rev：score3.loadRev 的結果
function rankAll(pool, days, rev) { const d = days[days.length - 1], ym = revMonth(days, d); const L = pool.map(x => { const i = x.C.length - 1, m3 = avgYoy(rev[x.code], ym, 0), q3 = avgYoy(rev[x.code], ym, 3); return { x, ov: overAt(x.C, x.V, i), m3, ac: m3 != null && q3 != null ? m3 - q3 : null, vo: vol60(x.C) }; });
  const ov = rank(L.map(z => z.ov == null ? null : -z.ov)), ac = rank(L.map(z => z.ac)), m3 = rank(L.map(z => z.m3)), vo = rank(L.map(z => z.vo == null ? null : -z.vo)); const n = L.length, rk = {}, out = { ym, n, rk };
  L.forEach(z => { rk[z.x.code] = [0, 0]; }); const r4 = v => v == null ? null : +v.toFixed(4);
  [['rev', i => ov[i] + ac[i] + m3[i]], ['calm', i => ov[i] + ac[i] + m3[i] + vo[i]]].forEach(([k, f], q) => { const o = L.map((z, i) => [f(i), i]).sort((a, b) => a[0] - b[0]); o.forEach(([, i], t) => { rk[L[i].x.code][q] = (t + 0.5) / n; });
    out[k] = o.reverse().filter(([, i]) => rk[L[i].x.code][q] >= TOP && !L[i].x.weak).map(([, i]) => { const z = L[i]; return { code: z.x.code, name: z.x.name, close: z.x.close, ov: r4(z.ov), m3: r4(z.m3), ac: r4(z.ac), vo: r4(z.vo) }; }); });
  return out; }

const r2 = v => Math.round(v * 100) / 100, pct = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(0) + '%';
const whyOf = (k, c) => k === 'now' ? '創 20 日新高、站上季線、上方套牢少' : `套牢 ${c.ov == null ? '—' : (c.ov * 100).toFixed(0) + '%'}${c.m3 == null ? '' : `、近 3 個月營收 ${pct(c.m3)}`}${c.ac == null ? '' : `、比前一季${c.ac >= 0 ? '加快' : '放慢'}`}${k === 'calm' ? '、股價波動小' : ''}`;
// 分幾份、各用什麼名單的設定；預設＝分三套。updater/half.js（一半大一半小）用同一份模擬、另一份設定
//   ks 每一份的代號；slots 每一份最多幾檔；src(k) 今天的候選名單；rk(k) 名次表的第幾欄（沒有就不看名次賣）；lot(k) 只買整張；top(k) 大盤沒過關時也列前 5 名
const TRI = { ks: KS, slots: SLOTS, src: (strat, k) => k === 'now' ? (strat.brk || []) : (strat.tri ? strat.tri[k] : []), rk: k => k === 'now' ? -1 : k === 'rev' ? 0 : 1, lot: () => false, top: k => k !== 'now', why: whyOf };
// prev：前一天的 port.tri（沒有就從今天開始）；io：updater/portfolio.js 提供的工具（S 個股資料、exitOf 個股賣點、fee、FEE、TAX）
function step(prev, plan, io, cfg = TRI) { const SL = cfg.slots, NK = cfg.ks.length; const { d, days, S, exitOf, fee, FEE, TAX, ix } = io; const strat = plan.strat || {}, T = strat.tri || null; let st = prev ? JSON.parse(JSON.stringify(prev)) : null;
  if (!st) st = { start: d, ix0: ix, sub: cfg.ks.map((k, i) => ({ k, cash: Math.floor(CAP / NK) + (i ? 0 : CAP - NK * Math.floor(CAP / NK)), hold: [], act: null })), eq: [[d, CAP]], done: [] };
  else { st.ev = [];
    for (const a of st.sub) { const act = a.act || { sell: [], buy: [] }; const eq0 = a.v != null ? a.v : a.cash;
      for (const h of a.hold) { const s = S(h.code); if (!s || !s.today || Math.abs(s.x - 1) < 1e-6) continue; const pc = s.prev.raw.c; // 除權息、分割（和 portfolio.js 相同）
        if (s.x < 0.85 || s.x > 1.18) { const f = 1 / s.x; h.sh = Math.round(h.sh * f); h.ep = r2(h.ep / f); } else if (s.x < 1) { const c = Math.round(pc * (1 - s.x) * h.sh); if (c > 0) { a.cash += c; h.div = (h.div || 0) + c; } } }
      for (const h of [...a.hold]) { if (!h.exit) continue; const s = S(h.code); if (!s || !s.today || !(s.today.raw.o > 0)) continue; const t = s.today.raw; if (t.h === t.l && t.o <= s.prev.raw.c * 0.905) continue; // 一字跌停賣不掉，隔天再賣
        const amt = t.o * h.sh, net = amt - fee(amt) - Math.round(amt * TAX), c0 = h.inv + fee(h.inv), pnl = net + (h.div || 0) - c0; a.cash += net; a.hold.splice(a.hold.indexOf(h), 1); st.done.unshift({ s: a.k, code: h.code, name: h.name, d0: h.d, d1: d, ep: h.ep, xp: r2(t.o), pnl: Math.round(pnl), r: +(pnl / c0).toFixed(4), why: h.exit }); st.ev.push(['sell', a.k, h.code]); }
      const per = eq0 / SL; let slots = SL - a.hold.length;
      for (const c of act.buy) { if (slots <= 0) break; if (a.hold.some(h => h.code === c.code)) continue; const s = S(c.code); if (!s || !s.today || !(s.today.raw.o > 0)) continue; const t = s.today.raw, pc = s.prev.raw.c; if (t.o === t.h && t.o === t.l && t.o >= pc * 1.095) { slots--; st.ev.push(['skip', a.k, c.code]); continue; } // 一字漲停買不到，那一格今天空著（和研究相同）
        const amt = Math.min(per, a.cash); if (amt < per * 0.4) break; let sh = Math.floor(amt / (t.o * (1 + FEE))); if (cfg.lot(a.k)) { const one = t.o * 1000 * (1 + FEE) + 1; let c1 = Math.round(per / one); while (c1 > 0 && c1 * one > a.cash) c1--; sh = c1 * 1000; } /* 只買整張：四捨五入到最接近的張數，錢不夠就少買一張 */ if (sh < 1) continue; const inv = sh * t.o; a.cash -= inv + fee(inv); a.hold.push({ code: c.code, name: c.name, d, ep: t.o, sh, inv, div: 0, why: c.why }); slots--; st.ev.push(['buy', a.k, c.code]); } }
    if (st.done.length > 60) st.done.length = 60; }
  const val = a => a.cash + a.hold.reduce((x, h) => { const s = S(h.code); return x + h.sh * (s ? s.R[s.k].raw.c : h.ep); }, 0);
  if (prev && prev.d && prev.d.slice(0, 4) !== d.slice(0, 4)) { const V = st.sub.map(val), g = V.reduce((x, y) => x + y, 0) / NK; const give = st.sub.map((a, i) => Math.max(0, Math.min(a.cash, V[i] - g))), need = V.map(v => Math.max(0, g - v)), G = give.reduce((x, y) => x + y, 0), N = need.reduce((x, y) => x + y, 0), m = Math.min(G, N); if (m > 0) st.sub.forEach((a, i) => { a.cash += m * need[i] / N - m * give[i] / G; }); }
  st.d = d; st.ix = ix; for (const a of st.sub) { a.cash = Math.round(a.cash); a.v = Math.round(val(a)); } const eq = st.sub.reduce((x, a) => x + a.v, 0); if (prev) { st.eq.push([d, eq]); if (st.eq.length > 400) st.eq.splice(0, st.eq.length - 400); }
  // 收盤後：明天開盤要賣、要買的
  const mk = strat.mkt || {}, open = !!(mk.above60 && !mk.stop120); st.open = open; if (cfg === TRI) st.ym = T ? T.ym : null; 
  st.sub.forEach(a => { const q = cfg.rk(a.k); for (const h of a.hold) { const s = S(h.code); h.px = s ? s.R[s.k].raw.c : h.ep; h.exit = s ? exitOf(s, h) : null; if (!h.exit && q >= 0 && T && T.rk[h.code] && T.rk[h.code][q] < OUT) h.exit = 'rank'; }
    const keep = a.hold.filter(h => !h.exit).length, L = cfg.src(strat, a.k) || [], src = open ? L : []; const n = Math.max(0, SL - keep);
    a.act = { sell: a.hold.filter(h => h.exit).map(h => ({ code: h.code, name: h.name, sh: h.sh, why: h.exit })), slots: n, buy: n ? src.filter(x => !a.hold.some(h => h.code === x.code)).slice(0, n + 5).map(x => ({ code: x.code, name: x.name, close: x.close, why: cfg.why(a.k, x) })) : [] };
    a.top = !cfg.top(a.k) || !L.length ? undefined : L.slice(0, 5).map(x => ({ code: x.code, name: x.name, close: x.close, why: cfg.why(a.k, x) })); }); // top：大盤沒過關時也看得到前 5 名（只供參考）
  return st; }
module.exports = { rankAll, rank, revMonth, avgYoy, vol60, step, loadRev: S3.loadRev };
