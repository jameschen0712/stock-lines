// 模擬帳戶「開盤預約單」測試（shared/vtrade.js，不連外：假資料庫＋假報價）
//   node tools/test_vpending.mjs
//   收盤後下單 → 下個交易日開盤價成交（先賣後買、記「開盤預約成交」）、開盤漲停取消、開盤跌停取消、
//   開盤價比參考價高現金不夠 → 改買買得起的整張、還沒到開盤不動、兩個請求同時處理只成交一次、預約單保留現金與股數（reserveOf）
import { processPending, reserveOf, openDecide, targetDay, isDue, fee, tax, afterHours } from '../shared/vtrade.js';
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

// ---------- 假資料庫（PostgREST 的 eq／in 篩選、claim＝有條件 PATCH 回傳改到的列）----------
function fakeD(T) { let ID = 1000;
  const filt = (rows, qs) => { let R = rows; for (const [k, v] of new URLSearchParams(qs)) { if (['select', 'order', 'limit'].includes(k)) continue;
      if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3))); else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); } }
    const o = new URLSearchParams(qs).get('order'); if (o === 'created_at') R = R.slice().sort((a, b) => a.created_at < b.created_at ? -1 : 1); return R; };
  const split = p => { const i = p.indexOf('?'); return [p.slice(0, i < 0 ? p.length : i), i < 0 ? '' : p.slice(i + 1)]; };
  const tick = () => new Promise(r => setTimeout(r, 1)); // 讓兩個同時處理的請求真的交錯
  return { T,
    get: async p => { await tick(); const [t, q] = split(p); return JSON.parse(JSON.stringify(filt(T[t] || [], q))); },
    insert: async (t, rows) => { await tick(); const out = rows.map(r => ({ id: ++ID, created_at: new Date().toISOString(), ...r })); T[t].push(...out); return out; },
    patch: async (p, b) => { await tick(); const [t, q] = split(p); for (const r of filt(T[t], q)) Object.assign(r, b); },
    claim: async (p, b) => { await tick(); const [t, q] = split(p); const R = filt(T[t], q); for (const r of R) Object.assign(r, b); return JSON.parse(JSON.stringify(R)); },
    del: async p => { await tick(); const [t, q] = split(p); const S = new Set(filt(T[t], q)); T[t] = T[t].filter(r => !S.has(r)); },
    upsert: async () => {} };
}
// 台北時間 → ISO
const tpe = (d, hm) => new Date(Date.parse(`${d}T${hm}:00Z`) - 8 * 3600e3).toISOString();
const NOW = (date, hm) => ({ date, hm, dow: new Date(date + 'T00:00:00Z').getUTCDay() });
// 假報價：今天（週一 12/21）開盤的資料在 quotes；之前的在日線
function src(Q, B = {}) { return { quotes: async codes => Object.fromEntries(codes.filter(c => Q[c]).map(c => [c, { symbol: c + '.TW', ...Q[c] }])), charts: async () => B }; }

console.log('時段');
ok(targetDay(tpe('2026-12-18', '14:05')) === '2026-12-21' && targetDay(tpe('2026-12-19', '10:00')) === '2026-12-21' && targetDay(tpe('2026-12-21', '08:30')) === '2026-12-21' && targetDay(tpe('2026-12-21', '13:31')) === '2026-12-22',
  '週五收盤後、週六、週一開盤前下的 → 週一開盤；週一收盤後 → 週二開盤');
ok(afterHours({ traded: true, date: '2026-12-21' }, NOW('2026-12-21', '13:31')) && !afterHours({ traded: true, date: '2026-12-21' }, NOW('2026-12-21', '10:00')) && afterHours({ traded: false, date: '2026-12-18' }, NOW('2026-12-21', '10:00')),
  '13:30 後算收盤後；平日盤中不是；休市（加權今天沒成交）算收盤後');
ok(!isDue({ created_at: tpe('2026-12-18', '14:00') }, NOW('2026-12-21', '08:59')) && isDue({ created_at: tpe('2026-12-18', '14:00') }, NOW('2026-12-21', '09:00')), '09:00 前還沒到期、09:00 起到期');

console.log('開盤成交判斷 openDecide');
ok(/開盤漲停（55）/.test(openDecide({ side: 'buy', shares: 1000 }, 55, 50, 1e6).cancel || ''), '開盤漲停（昨收 50 → 55）：買單取消');
ok(/開盤跌停（45）/.test(openDecide({ side: 'sell', shares: 1000 }, 45, 50, 0).cancel || ''), '開盤跌停（昨收 50 → 45）：賣單取消');
ok(openDecide({ side: 'buy', shares: 1000 }, 54.9, 50, 1e6).shares === 1000 && openDecide({ side: 'sell', shares: 1000 }, 45.05, 50, 0).shares === 1000, '差一檔沒漲停／跌停：照常成交');
const cut = openDecide({ side: 'buy', shares: 3000 }, 52, 50, 120000); ok(cut.shares === 2000 && /2,000 股/.test(cut.cut), `開盤價高、現金只夠 2 張：改買 2 張（${cut.cut}）`);
const odd = openDecide({ side: 'buy', shares: 300 }, 52, 50, 10000); ok(odd.shares === 191 && 52 * 191 + fee(52 * 191) <= 10000, `零股的單：改買買得起的股數（${odd.shares} 股）`);
ok(/現金不夠/.test(openDecide({ side: 'buy', shares: 1000 }, 52, 50, 30000).cancel || ''), '一張都買不起：取消');

console.log('保留現金與股數 reserveOf');
const RV = reserveOf([{ status: 'pending', side: 'buy', code: 'A', shares: 1000, price: 50 }, { status: 'filling', side: 'buy', code: 'B', shares: 2000, price: 10 }, { status: 'pending', side: 'sell', code: 'C', shares: 1000, price: 100 }, { status: 'filled', side: 'buy', code: 'D', shares: 1000, price: 99 }, { status: 'cancelled', side: 'buy', code: 'E', shares: 1000, price: 99 }]);
ok(RV.out === 50000 + fee(50000) + 20000 + fee(20000) && RV.in === 100000 - fee(100000) - tax(100000) && RV.sell.C === 1000 && RV.n === 3, `買單保留 ${RV.out}（參考價×股數＋手續費，處理中的也算）、賣單預估收回 ${RV.in}、C 保留 1000 股；已成交／取消的不算`);

console.log('收盤後下單 → 下個交易日開盤成交');
const mk = () => fakeD({ vt_accounts: [{ id: 1, user_id: 'u', cash: 100000 }], vt_positions: [{ account_id: 1, user_id: 'u', code: '2002', name: '中鋼', shares: 2000, cost: 50000, first_buy: '2026-12-01' }],
  vt_orders: [
    { id: 1, account_id: 1, user_id: 'u', code: '2330', name: '台積電', side: 'buy', shares: 100, price: 1000, status: 'pending', created_at: tpe('2026-12-18', '14:00') },
    { id: 2, account_id: 1, user_id: 'u', code: '2002', name: '中鋼', side: 'sell', shares: 2000, price: 25, status: 'pending', created_at: tpe('2026-12-19', '10:00') }, // 比買單晚下，但要先賣
    { id: 3, account_id: 1, user_id: 'u', code: '3008', name: '大立光', side: 'buy', shares: 10, price: 2000, status: 'pending', created_at: tpe('2026-12-20', '20:00') },
    { id: 4, account_id: 1, user_id: 'u', code: '2603', name: '長榮', side: 'buy', shares: 1000, price: 200, status: 'pending', created_at: tpe('2026-12-21', '14:00') } ] }); // 週一收盤後 → 週二
const Q = { '2330': { traded: true, date: '2026-12-21', open: 1010, prev: 1000, price: 1020 }, '2002': { traded: true, date: '2026-12-21', open: 25.5, prev: 25, price: 25.6 }, '3008': { traded: true, date: '2026-12-21', open: 2200, prev: 2000, price: 2200 }, '2603': { traded: true, date: '2026-12-21', open: 199, prev: 200, price: 199 } };
{ const D = mk(); const a = { id: 1, user_id: 'u', cash: 100000 };
  ok(await processPending(D, a, NOW('2026-12-21', '08:55'), src(Q)) === 0 && D.T.vt_orders.every(o => o.status === 'pending'), '週一 08:55：還沒開盤，不動');
  const n = await processPending(D, a, NOW('2026-12-21', '09:05'), src(Q)); const O = id => D.T.vt_orders.find(o => o.id === id);
  ok(n === 3, `週一 09:05：處理 3 筆（${n}）`);
  const sell = 25.5 * 2000, buy = 1010 * 100;
  ok(O(2).status === 'filled' && O(2).price === 25.5 && O(2).filled_d === '2026-12-21' && /^開盤預約成交：2026-12-21 開盤價 25.5/.test(O(2).reason), `中鋼賣單：開盤價 25.5 成交，記「${O(2).reason}」`);
  ok(O(1).status === 'filled' && O(1).price === 1010 && /^開盤預約成交/.test(O(1).reason) && Date.parse(O(2).filled_at) <= Date.parse(O(1).filled_at), '台積電買單：開盤價 1010 成交（先賣後買，用了賣出的錢）');
  ok(O(3).status === 'cancelled' && /開盤漲停（2200）/.test(O(3).reason), `大立光：開盤漲停取消（${O(3).reason}）`);
  ok(O(4).status === 'pending', '長榮（週一收盤後下的）：週二才成交，不動');
  const cash = 100000 + sell - fee(sell) - tax(sell) - buy - fee(buy);
  ok(Math.abs(D.T.vt_accounts[0].cash - cash) < 1e-6 && D.T.vt_positions.find(p => p.code === '2330').shares === 100 && !D.T.vt_positions.some(p => p.code === '2002'), `現金 ${Math.round(D.T.vt_accounts[0].cash)}（＝100000＋賣出淨得−買進含手續費）、持股更新`); }

console.log('日線補成交（沒打開網站的人，傍晚 Worker 補）');
{ const D = mk(); const a = { id: 1, user_id: 'u', cash: 100000 };
  const B = { '2330': [{ d: '2026-12-18', o: 990, c: 1000 }, { d: '2026-12-21', o: 1008, c: 1015 }], '2002': [{ d: '2026-12-18', o: 25, c: 25 }, { d: '2026-12-21', o: 25.4, c: 25.6 }], '3008': [{ d: '2026-12-18', o: 2000, c: 2000 }, { d: '2026-12-21', o: 2200, c: 2200 }], '2603': [{ d: '2026-12-21', o: 199, c: 199 }] };
  await processPending(D, a, NOW('2026-12-22', '17:40'), src(Object.fromEntries(Object.keys(B).map(c => [c, { traded: false, date: '2026-12-22' }])), B)); const O = id => D.T.vt_orders.find(o => o.id === id);
  ok(O(1).price === 1008 && O(1).filled_d === '2026-12-21' && O(2).price === 25.4 && /漲停/.test(O(3).reason) && O(4).status === 'pending', '隔天才處理：用 12/21 日線的開盤價、前一天收盤判斷漲停；週二的單週二還沒有開盤資料就先不動'); }

console.log('兩個請求同時處理：只成交一次');
{ const D = mk(); const a1 = { id: 1, user_id: 'u', cash: 100000 }, a2 = { id: 1, user_id: 'u', cash: 100000 };
  const [n1, n2] = await Promise.all([processPending(D, a1, NOW('2026-12-21', '09:05'), src(Q)), processPending(D, a2, NOW('2026-12-21', '09:05'), src(Q))]);
  const sell = 25.5 * 2000, buy = 1010 * 100;
  ok(n1 + n2 === 3 && D.T.vt_positions.find(p => p.code === '2330').shares === 100 && Math.abs(D.T.vt_accounts[0].cash - (100000 + sell - fee(sell) - tax(sell) - buy - fee(buy))) < 1e-6, `兩邊加起來處理 3 筆（${n1}＋${n2}），台積電只買一次、現金只扣一次`); }

console.log('取消預約（狀態搶過）');
{ const D = mk(); const got = await D.claim('vt_orders?id=eq.1&status=eq.pending', { status: 'cancelled', reason: '自己取消開盤預約單' });
  const n = await processPending(D, { id: 1, user_id: 'u', cash: 100000 }, NOW('2026-12-21', '09:05'), src(Q));
  ok(got.length === 1 && D.T.vt_orders.find(o => o.id === 1).status === 'cancelled' && !D.T.vt_positions.some(p => p.code === '2330') && n === 2, '取消的預約單開盤不會成交');
  const again = await D.claim('vt_orders?id=eq.2&status=eq.pending', { status: 'cancelled' }); ok(again.length === 0, '已經成交的不能再取消'); }

console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
