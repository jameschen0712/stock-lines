// 每天收盤後，把當天的買點加進「歷史練習」的資料（web/data/replay/YYYY-MM.json），格式和 tools/gen_replay.js 相同
const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, '..', 'web', 'data', 'replay');
const T = { swing: 'w', short: 's', three: 't', flip: 'f', breakout: 'b', pullback: 'p' };
const rd = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')); } catch (e) { return d; } };
function appendDay(plan, rows) {
  if (!fs.existsSync(OUT)) return 'no replay dir';
  const d = plan.d, ym = d.slice(0, 7);
  const names = rd('names.json', {}); const idx = rd('index.json', { months: [], first: d, last: d });
  const M = rd(ym + '.json', { days: [], m: {}, s: {}, w: {}, b: {} });
  if (!M.days.includes(d)) { M.days.push(d); M.days.sort(); }
  M.m[d] = [Math.round(plan.market.close * 100) / 100, Math.round(plan.market.ma60), Math.round(plan.market.ma20)];
  M.s[d] = plan.signals.slice(0, 200).map(x => { names[x.code] = x.name; const r = (rows[x.code] || []).at(-1) || { c: x.close, v: 0 }; return [x.code, x.close, x.chg, x.types.map(k => T[k]).join(''), Math.round(x.val20 / 1e6), Math.round(r.c * r.v / 1e6)]; });
  M.w[d] = plan.swing.map(x => { names[x.code] = x.name; return [x.code, x.rules]; });
  M.b[d] = plan.buys.map(x => { names[x.code] = x.name; return [x.code, x.rule]; });
  if (!idx.months.includes(ym)) { idx.months.push(ym); idx.months.sort(); }
  if (d > idx.last) idx.last = d;
  fs.writeFileSync(path.join(OUT, ym + '.json'), JSON.stringify(M)); fs.writeFileSync(path.join(OUT, 'names.json'), JSON.stringify(names)); fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(idx));
  return `歷史練習資料加入 ${d}（買點 ${M.s[d].length}）`;
}
module.exports = { appendDay };
