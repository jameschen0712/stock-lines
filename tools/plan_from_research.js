// 用研究資料（gsresearch/data/panel.json）產生某天的計畫，拿來比對與做示範資料
// 用法：node tools/plan_from_research.js [YYYY-MM-DD] [out.json]
const fs = require('fs'); const { buildPlan } = require('../updater/plan');
const P = JSON.parse(fs.readFileSync('/home/claude/gsresearch/data/panel.json', 'utf8'));
const end = process.argv[2] || P.dates.at(-1); const N = P.dates.indexOf(end) + 1; const S = Math.max(0, N - 200);
const dates = P.dates.slice(S, N);
const index = dates.map((d, k) => ({ d, c: P.idx[S + k] }));
const stocks = [], rows = {};
for (const code of P.codes) {
  const r = []; let prevC = null;
  for (let i = S; i < N; i++) { const c = P.C[code][i]; if (!(c > 0)) continue;
    const x = !!P.X[code][i]; r.push({ d: P.dates[i], o: P.O[code][i], h: P.H[code][i], l: P.L[code][i], c, v: P.V[code][i], ref: x ? null : prevC, x }); prevC = c; }
  if (r.length) { rows[code] = r; stocks.push({ code, name: P.names[code], market: 'TWSE' }); }
}
const plan = buildPlan(stocks, rows, index);
console.log(plan.d, '大盤', plan.market.close, '60MA', plan.market.ma60.toFixed(0), '恐慌', plan.market.panicCount, '| 買', plan.buys.map(b => b.rule + ':' + b.code + b.name).join(' '), '| 預備', plan.watch.length);
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(plan));
