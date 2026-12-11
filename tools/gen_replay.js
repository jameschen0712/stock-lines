// 產生「歷史回放練習」用的每日資料：每個交易日收盤後的大盤狀態、全部買點、波段、短線
// 用法：node tools/gen_replay.js 2024-01-02  → 寫到 web/data/replay/YYYY-MM.json（每月一檔）＋ names.json
const fs = require('fs'); const { buildPlan } = require('../updater/plan');
const P = JSON.parse(fs.readFileSync('/home/claude/gsresearch/data/panel.json', 'utf8'));
const from = process.argv[2] || '2024-01-02'; const OUT = __dirname + '/../web/data/replay/';
const SL = { top: 'T', fade: 'F', hot: 'H', flipdn: 'd', brk20: 'm', low20: 'l' };
const T = { swing: 'w', short: 's', three: 't', flip: 'f', breakout: 'b', pullback: 'p' };
const names = {}; const months = {};
const i0 = P.dates.findIndex(d => d >= from);
const t0 = Date.now();
for (let N = i0 + 1; N <= P.dates.length; N++) {
  const S = Math.max(0, N - 200); const dates = P.dates.slice(S, N);
  const index = dates.map((d, k) => ({ d, c: P.idx[S + k] }));
  const stocks = [], rows = {};
  for (const code of P.codes) {
    const r = []; let prevC = null;
    for (let i = S; i < N; i++) { const c = P.C[code][i]; if (!(c > 0)) continue; const x = !!P.X[code][i];
      r.push({ d: P.dates[i], o: P.O[code][i], h: P.H[code][i], l: P.L[code][i], c, v: P.V[code][i], ref: x ? null : prevC, x }); prevC = c; }
    if (r.length > 150) { rows[code] = r; stocks.push({ code, name: P.names[code], market: 'TWSE' }); }
  }
  const p = buildPlan(stocks, rows, index); const d = p.d; const ym = d.slice(0, 7);
  const M = months[ym] || (months[ym] = { days: [], m: {}, s: {}, w: {}, b: {} });
  M.days.push(d); M.m[d] = [Math.round(p.market.close * 100) / 100, Math.round(p.market.ma60), Math.round(p.market.ma20)];
  // [代號, 收盤, 漲跌, 買點類型, 20日均成交值(百萬), 今天成交值(百萬)]
  M.s[d] = p.signals.slice(0, 200).map(x => { names[x.code] = x.name; const r = rows[x.code].at(-1); return [x.code, x.close, x.chg, x.types.map(k => T[k]).join(''), Math.round(x.val20 / 1e6), Math.round(r.c * r.v / 1e6)]; });
  // 賣點：[代號, 收盤, 漲跌, 類型字母]（T 高檔爆量長黑、F 過熱後轉弱、H 過熱、d 短線翻空、m 跌破20日線、l 跌破20日低點）
  M.x = M.x || {}; M.x[d] = (p.sells || []).slice(0, 200).map(x => { names[x.code] = x.name; return [x.code, x.close, x.chg, x.types.map(t => SL[t]).join('')]; });
  M.w[d] = p.swing.map(x => { names[x.code] = x.name; return [x.code, x.rules]; });
  M.b[d] = p.buys.map(x => { names[x.code] = x.name; return [x.code, x.rule]; });
  if (N % 20 === 0) console.log(d, ((Date.now() - t0) / 1000).toFixed(0) + 's', 'sig', p.signals.length);
}
for (const [ym, M] of Object.entries(months)) fs.writeFileSync(OUT + ym + '.json', JSON.stringify(M));
const idx = { months: Object.keys(months).sort(), first: Object.values(months)[0].days[0], last: P.dates.at(-1) };
fs.writeFileSync(OUT + 'names.json', JSON.stringify(names)); fs.writeFileSync(OUT + 'index.json', JSON.stringify(idx));
console.log('done', idx.months.length, 'months');
