// 買點分數（3 個好條件 − 3 個警訊）：只給人挑股票時參考，不影響買賣規則、排序、模擬持股。2026-12-25 起取代「符合 幾/6」（updater/fivesig.js）。
//   研究（rs/learn 的定案分數 D；買點 2016–2026、扣成本）：照規則會買的（上方套牢 5% 以下）裡面，3 分平均每筆 +10.2%、2 分 +6.6%、1 分 +3.0%、0 分 +1.9%、−1 分以下 −2.6%。營收、外資、財報沒有 2015 年以前的資料，只有套牢通過早年考試
//   好（good 位元）：1 上方套牢 ≤ 5%｜2 營收加速：近 3 個月營收年增率比 63 個交易日前高｜4 外資持股比 13 週增加（最近一個結束的週 − 再往前 13 週）
//   警（warn 位元）：1 近 60 個交易日內除權，或現金殖利率 6% 以上的除息｜2 體質差：財報 6 項只過 0～2 項，或總資產一年增 20% 以上｜4 當天量 ≥ 前 20 日均量 5 倍
//   na 位元（資料不足，那一項算 0 分）：1 營收｜2 外資｜4 財報｜8 套牢
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { overAt, OV_MAX } = require('../shared/overhang.js');
const DATA = path.join(__dirname, '..', 'data');
const addM = (ym, k) => { const n = +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1 + k; return `${Math.floor(n / 12)}-${String(n % 12 + 1).padStart(2, '0')}`; };
// 這一天可以用哪個月的營收：每月 11 日（含）起第 3 個交易日才換成上個月，之前用上上個月（公司最晚 10 日公布，遇假日順延）。days：交易日（到 d 為止）
function revMonth(days, d) { const m = d.slice(0, 7), k = days.filter(x => x <= d && x.slice(0, 7) === m && +x.slice(8, 10) >= 11).length; return addM(m, k >= 3 ? -1 : -2); }
// data/revenue/YYYY.csv → {代號: {年月: [營收, 去年同月營收]}}
function loadRev(year, dir = path.join(DATA, 'revenue')) { const R = {}; for (let y = year - 1; y <= year; y++) { let t; try { t = fs.readFileSync(path.join(dir, `${y}.csv`), 'utf8'); } catch (e) { continue; }
    const L = t.trim().split('\n'), H = L[0].replace(/^\ufeff/, '').split(','), ic = H.indexOf('code'), iy = H.indexOf('ym'), ir = H.indexOf('rev'), il = H.indexOf('rev_ly'); for (const l of L.slice(1)) { const p = l.split(','); (R[p[ic]] = R[p[ic]] || {})[p[iy]] = [+p[ir], +p[il]]; } } return R; }
// 近 3 個月營收合計的年增率；缺任何一個月、或去年是 0 就回 null
function rev3(o, ym) { if (!o) return null; let s = 0, l = 0; for (let k = 0; k < 3; k++) { const z = o[addM(ym, -k)]; if (!(z && z[0] > 0 && z[1] > 0)) return null; s += z[0]; l += z[1]; } return s / l - 1; }
// data/fund/financials/YYYY.csv.gz（損益是年初累計）→ {代號: [{k: 年×4＋季, q, avail, rev, gr, op, as, ca, cl, li}]}（照季排序）
function loadFin(year, dir = path.join(DATA, 'fund', 'financials')) { const Q = {}; const nu = x => x === '' || x === undefined ? NaN : +x; for (let y = year - 3; y <= year; y++) { let t; try { t = zlib.gunzipSync(fs.readFileSync(path.join(dir, `${y}.csv.gz`))).toString(); } catch (e) { continue; }
    const L = t.trim().split('\n'), H = L[0].replace(/^\ufeff/, '').replace(/\r/, '').split(','), I = Object.fromEntries(['code', 'y', 'q', 'avail', 'rev', 'gross', 'opInc', 'assets', 'curAssets', 'curLiab', 'liab'].map(k => [k, H.indexOf(k)]));
    for (const l of L.slice(1)) { const p = l.replace(/\r/, '').split(','); (Q[p[I.code]] = Q[p[I.code]] || []).push({ k: +p[I.y] * 4 + +p[I.q], q: +p[I.q], avail: p[I.avail], rev: nu(p[I.rev]), gr: nu(p[I.gross]), op: nu(p[I.opInc]), as: nu(p[I.assets]), ca: nu(p[I.curAssets]), cl: nu(p[I.curLiab]), li: nu(p[I.liab]) }); } }
  for (const c in Q) Q[c].sort((a, b) => a.k - b.k); return Q; }
// 體質：回傳 { f: 六項過幾項（算不出來 null）, ag: 總資產年增率（算不出來 null） }；d 那天已經可以用、而且還沒過期（可用日起 200 個日曆天內）的最新一季
function fin(list, d) { const none = { f: null, ag: null }; if (!list) return none; const x = list.filter(r => r.avail <= d).pop(); if (!x || Date.parse(d) - Date.parse(x.avail) > 200 * 864e5) return none; const at = k => list.find(r => r.k === k), p = at(x.k - 4); if (!p) return none;
  const one = (k, f) => { const a = at(k); if (!a) return NaN; if (a.q === 1) return a[f]; const b = at(k - 1); return b ? a[f] - b[f] : NaN; }, ttm = (k, f) => { let s = 0; for (let q = 0; q < 4; q++) s += one(k - q, f); return s; };
  const ag = x.as > 0 && p.as > 0 ? x.as / p.as - 1 : null, o = ttm(x.k, 'op'), r = ttm(x.k, 'rev'), g = ttm(x.k, 'gr'), o0 = ttm(x.k - 4, 'op'), r0 = ttm(x.k - 4, 'rev'), g0 = ttm(x.k - 4, 'gr');
  const v = [o, r, g, o0, r0, g0, x.ca / x.cl, p.ca / p.cl]; if (v.some(z => !Number.isFinite(z))) return { f: null, ag };
  return { f: (o > 0) + (o / r > o0 / r0) + (g / r > g0 / r0) + (r / x.as > r0 / p.as) + (x.li / x.as < p.li / p.as) + (x.ca / x.cl > p.ca / p.cl), ag }; }

// rows：還原後日線（shared/calc.js adjust；最後一根＝d 那天）；days：交易日（到 d 為止）；rev、fi：這一檔的 loadRev／loadFin；fo：這一檔外資持股比 13 週變化（百分點），null＝沒有資料
// 回傳 [好位元, 警位元, 資料不足位元, 上方套牢 %（整數，算不出來 null）, 明細]
//   明細（K 線圖寫給人看的數字；算不出來 null）：[近 3 個月營收年增 %, 一季前的, 外資 13 週持股變化（百分點）, 財報 6 項過幾項, 總資產年增 %, 今天量是前 20 日均量的幾倍]
function score(rows, days, { rev, finq, fo = null }) { const n = rows.length, i = n - 1, d = days[days.length - 1]; let g = 0, w = 0, na = 0; if (!n || rows[i].d !== d) return [0, 0, 15, null];
  const C = rows.map(r => r.c), V = rows.map(r => r.v || 0), ov = overAt(C, V, i); if (ov == null) na |= 8; else if (ov <= OV_MAX) g |= 1;
  const a = rev3(rev, revMonth(days, d)), b = days.length > 63 ? rev3(rev, revMonth(days.slice(0, days.length - 63), days[days.length - 64])) : null; if (a == null || b == null) na |= 1; else if (a > b) g |= 2;
  if (fo == null) na |= 2; else if (fo > 0) g |= 4;
  const from = days[Math.max(0, days.length - 60)]; for (let k = i; k > 0 && rows[k].d >= from; k--) { const e = rows[k].ev; if (!e || !(e.f > 0)) continue; if (/權/.test(e.why || '') || (e.f < 1 && 1 - e.f >= 0.06)) { w |= 1; break; } }
  const F = fin(finq, d); if (F.f == null && F.ag == null) na |= 4; if ((F.f != null && F.f <= 2) || (F.ag != null && F.ag >= 0.2)) w |= 2;
  let vx = null; { let s = 0, k = 0; for (let q = 1; q <= 20 && i - q >= 0; q++) if (V[i - q] > 0) { s += V[i - q]; k++; } if (k > 10 && V[i] >= 5 * s / k) w |= 4; if (k > 10) vx = V[i] * k / s; }
  const r = (x, m) => x == null || !Number.isFinite(x) ? null : Math.round(x * m[0]) / m[1], P = [100, 1], T = [10, 10];
  return [g, w, na, ov == null ? null : Math.round(ov * 100), [r(a, P), r(b, P), r(fo, T), F.f, r(F.ag, P), r(vx, T)]]; }
const bits = x => (x & 1) + (x >> 1 & 1) + (x >> 2 & 1), total = z => bits(z[0]) - bits(z[1]);

// 外資持股比：證交所、櫃買每天公布的「全體外資持股比率」。只抓 4 份：最近一個已經結束的週的最後交易日、再往前 13 週的最後交易日（那天沒資料就往前一週，最多 3 週，和研究相同）
//   回傳 代號 → 13 週變化（百分點）；抓不到就一律回 null（這一項當資料不足，不影響其他）
const wkOf = d => { const t = Date.parse(d + 'T00:00:00Z'); return t - ((new Date(t).getUTCDay() + 6) % 7) * 864e5; };
async function foreign13(days, get, log = console.log) { const last = new Map(); for (const d of days) last.set(wkOf(d), d); const w0 = wkOf(days[days.length - 1]);
  const nu = x => { const v = +String(x ?? '').replace(/[,%\s]/g, ''); return Number.isFinite(v) ? v : null; };
  const src = { 上市: [d => `https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date=${d.replace(/-/g, '')}&selectType=ALLBUT0999&response=json`, j => (j.data || []).map(r => [String(r[0]).trim(), nu(r[7])]), 500],
    上櫃: [d => `https://www.tpex.org.tw/www/zh-tw/insti/qfii?date=${d.replace(/-/g, '/')}&response=json`, j => ((j.tables && j.tables[0] && j.tables[0].data) || []).map(r => [String(r[1]).trim(), nu(r[7])]), 300] };
  const out = new Map(); for (const [name, [url, pick, min]] of Object.entries(src)) { const M = []; for (const back of [1, 14]) { let m = null; for (let z = 0; z < 3 && !m; z++) { const d = last.get(w0 - (back + z) * 7 * 864e5); if (!d) continue;
        try { const L = pick(await get(url(d))).filter(x => /^[1-9]\d{3}$/.test(x[0]) && x[1] != null); if (L.length >= min) m = new Map(L); } catch (e) { } if (!m) log(`外資持股 ${name} ${d} 沒有資料`); } M.push(m); }
    if (M[0] && M[1]) for (const [c, v] of M[0]) if (M[1].has(c)) out.set(c, v - M[1].get(c)); }
  log('外資持股 13 週變化', out.size, '檔'); return c => out.has(c) ? out.get(c) : null; }
module.exports = { score, total, revMonth, loadRev, rev3, loadFin, fin, foreign13 };
