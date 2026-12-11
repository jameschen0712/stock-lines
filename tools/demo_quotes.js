// 產生示範用的盤中行情（2026-12-11 13:22，虛構），讓預備名單、賣出提醒都有東西可看
const fs = require('fs'); const plan = require('../web/demo/plan.json');
const P = JSON.parse(fs.readFileSync('/home/claude/gsresearch/data/panel.json', 'utf8')); const last = P.dates.length - 1;
let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5; const r = p => +(Math.round(p / tick(p)) * tick(p)).toFixed(2);
const Q = { t00: { code: 't00', name: '發行量加權股價指數', price: 38512.4, prev: 38880.12, open: 38950, high: 39010, low: 38420, traded: true, date: '20261211', time: '13:22:05' } };
const mk = (code, name, prev, move, extra = {}) => { const price = r(prev * (1 + move)); const open = r(prev * (1 + move * 0.3)); Q[code] = { code, name, market: 'TWSE', price, traded: true, open, high: Math.max(open, price, r(prev * (1 + Math.max(move, 0) + 0.01))), low: Math.min(open, price), prev, vol: 1000, date: '20261211', time: '13:22:05', ...extra }; };
for (const w of plan.watch) mk(w.code, w.name, w.prevClose, (rnd() - 0.6) * 0.05);
// 讓幾檔符合「超跌跳空」：開高後守在昨天高點之上，但仍低於動能門檻
let nb = 0; for (const w of plan.watch) { if (nb >= 2 || w.todayB || w.pMom <= w.prevHigh * 1.02 || w.prevHigh > w.prevClose * 1.04) continue; const low = r(w.prevHigh * 1.005), price = r(Math.min(w.pMom * 0.995, low * 1.01)); if (price <= low) continue; Q[w.code] = { ...Q[w.code], open: r(low * 1.003), low, high: r(price * 1.01), price }; nb++; }
// 讓一檔符合「強勢股急殺」
for (const w of plan.watch) { const need = w.base20 * (1 + plan.r20cut); if (w.todayA || need >= w.pMom * 0.99) continue; const price = r(w.pMom * 0.985); Q[w.code] = { ...Q[w.code], price, low: Math.min(Q[w.code].low, price) }; break; }
// 今天要買的、示範持股
for (const b of plan.buys) mk(b.code, b.name, b.close, 0.012, { open: r(b.close * 1.004) });
mk('2305', '全友', 33.7, 0.025, { high: 34.2 });
mk('7711', '永擎', 387, -0.01);
mk('2454', '聯發科', P.C['2454'][last], 0.008);
fs.writeFileSync('web/demo/quotes.json', JSON.stringify({ at: '2026-12-11T05:22:05Z', failed: 0, quotes: Q }));
console.log('quotes', Object.keys(Q).length, 'B-made', nb);
