// 買點「符合幾項」：六個過去和表現有關的條件，只給人挑股票時參考，不影響買賣規則、排序、模擬持股。
//   研究：2016–2026 約 1.3 萬個買點（大盤過關時），門檻只用 2016–2020 定、2021 後驗證。2021 後符合 5～6 項勝率 44%、平均每筆 +6.9%；0～1 項 32%、+0.3%。
//   bits（成立）：1 月營收創兩年新高｜2 收盤離一年最高收盤 5% 以內｜4 21 日均線 ≥ 200 日均線 × 1.05｜8 扣掉大盤後近 120 日仍強（殘差加總 ÷ 殘差標準差 ÷ √120 ≥ 1）｜16 近 120 日盤中（開盤到收盤）累積漲跌 ≥ −5%（對數）｜32 外資前 4 個完整交易週合計買超（不含這一週）
//   na：同樣的位元，1＝資料不足、算不出來（上市太短、營收還沒公布）。全部只用當天收盤前已知的資料。
const fs = require('fs'), path = require('path');
const T = { mad: 1.05, res: 1, intr: -0.05, near: 0.95 };
const addM = (ym, k) => { const n = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + k; return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`; };
// 這一天可以用哪個月的營收：每月 11 日（含）起第 3 個交易日才換成上個月，之前用上上個月（公司最晚 10 日公布，遇假日順延）。days：交易日（到 d 為止）
function revMonth(days, d) { const m = d.slice(0, 7), k = days.filter(x => x <= d && x.slice(0, 7) === m && +x.slice(8, 10) >= 11).length; return addM(m, k >= 3 ? -1 : -2); }
// data/revenue/YYYY.csv → {代號: {年月: 營收}}（只讀需要的三年）
function loadRev(year, dir = path.join(__dirname, '..', 'data', 'revenue')) { const R = {}; for (let y = year - 3; y <= year; y++) { let t; try { t = fs.readFileSync(path.join(dir, `${y}.csv`), 'utf8'); } catch (e) { continue; }
    const L = t.trim().split('\n'), H = L[0].replace(/^\ufeff/, '').split(','), ic = H.indexOf('code'), iy = H.indexOf('ym'), ir = H.indexOf('rev'); for (const l of L.slice(1)) { const p = l.split(','); (R[p[ic]] = R[p[ic]] || {})[p[iy]] = +p[ir]; } } return R; }
function revHigh(o, ym) { if (!o || !(o[ym] > 0)) return null; let mx = 0, n = 0; for (let k = 1; k < 24; k++) { const v = o[addM(ym, -k)]; if (v !== undefined) { mx = Math.max(mx, v); n++; } } return n >= 23 * 0.8 ? o[ym] > mx : null; }
// rows：還原後日線（shared/calc.js adjust 的結果，最後一根＝d 那天）；index：加權指數 [{d, c}]（到 d 為止，至少 251 天）；rev：這一檔的 {年月: 營收}
//   fo：這一檔前 4 週外資合計（foreign4 的結果）；null＝資料不足
function five(rows, index, rev, ym, fo = null) { let bits = 0, na = 0; const put = (b, v) => { if (v === null) na |= b; else if (v) bits |= b; }; put(32, fo === null ? null : fo > 0);
  put(1, revHigh(rev, ym)); const by = new Map(rows.slice(-420).map(r => [r.d, r])), n = index.length, X = index.slice(-251), at = i => by.get(X[i].d), m = X.length, last = rows[rows.length - 1];
  if (!last || m < 251 || last.d !== index[n - 1].d) return { bits: bits & 33, na: na | 30 };
  let hi = 0; for (let i = 1; i < m; i++) { const r = at(i); if (r) hi = Math.max(hi, r.c); } put(2, last.c >= hi * T.near);
  let a = 0, na1 = 0, b = 0, nb = 0; for (let i = m - 200; i < m; i++) { const r = at(i); if (!r) continue; b += r.c; nb++; if (i >= m - 21) { a += r.c; na1++; } } put(4, nb < 150 || !na1 ? null : (a / na1) / (b / nb) >= T.mad);
  const x = [], y = [], q = []; for (let i = 1; i < m; i++) { const r = at(i), p = at(i - 1); if (r && p) { y.push(r.c / p.c - 1); x.push(X[i].c / X[i - 1].c - 1); q.push(m - 1 - i); } }
  const k = x.length; if (k < 180) put(8, null); else { const mx = x.reduce((s, v) => s + v, 0) / k, my = y.reduce((s, v) => s + v, 0) / k; let sxy = 0, sxx = 0; for (let i = 0; i < k; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
    const be = sxy / sxx, al = my - be * mx; let s = 0, ss = 0; for (let i = 0; i < k; i++) { const e = y[i] - be * x[i]; if (q[i] < 120) s += e; ss += (e - al) ** 2; } put(8, ss > 0 ? s / Math.sqrt(ss / k) / Math.sqrt(120) >= T.res : null); }
  let g = 0, ng = 0; for (let i = m - 120; i < m; i++) { const r = at(i); if (r && r.o > 0) { g += Math.log(r.c / r.o); ng++; } } put(16, ng < 96 ? null : g >= T.intr);
  return { bits, na }; }
// 前 4 個完整交易週（週一～週五，不含 d 這一週）的外資買賣超合計。days：交易日（到 d 為止）；CH：chips 的列 [{code, d, fi}]
//   回傳 代號 → 張數；那 4 週有四分之一以上的日子沒資料就一律回 null（當資料不足）；有資料但這檔沒列出來＝沒買賣＝0
function foreign4(days, CH) { const wk = d => { const t = Date.parse(d + 'T00:00:00Z'); return t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5; }, W = [...new Set(days.map(wk))].slice(-5, -1), D = new Set(days.filter(d => W.includes(wk(d))));
  const S = {}, seen = {}; for (const r of CH || []) if (D.has(r.d)) { S[r.code] = (S[r.code] || 0) + (+r.fi || 0); const m = /^[1-9]\d{3}$/.test(r.code) && +r.fi ? 1 : 0; seen[r.d] = (seen[r.d] || 0) + m; }
  const good = [...D].filter(d => seen[d] >= 300).length; return W.length < 4 || good < D.size * 0.75 ? () => null : c => S[c] || 0; }
module.exports = { foreign4, five, revMonth, loadRev, revHigh, T };
