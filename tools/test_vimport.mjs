// 模擬投資「帶入真實持股」的成本換算測試（shared/vimport.js）：不連外，用假資料重現 2026-12-18 的問題
//   node tools/test_vimport.mjs
//   情境：第 2 期 12/11 11:00 帶入 5 檔真實持股（真實成本比帶入那天的價格高很多）＋模擬現金 10 萬，之後賣掉 4 檔全部、1 檔賣一部分，
//   另外買一檔新的、再加碼一檔帶入的後賣出。交易用 shared/vtrade.js 的 fill() 真的跑一次（存進去的 pnl 是用真實成本算的，和線上一樣）。
import { fill, fee, tax } from '../shared/vtrade.js';
import { detect, apply, loadImports, closeOn, importDay, cashFlow } from '../shared/vimport.js';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

// ---- 假資料庫（只支援 fill()／loadImports 用到的查詢）----
function fakeD(T) { let ID = 1000;
  const filt = (rows, qs) => { const P = new URLSearchParams(qs); let R = rows;
    for (const [k, v] of P) { if (['select', 'order', 'limit'].includes(k)) continue;
      if (v.startsWith('eq.')) R = R.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
      else if (v.startsWith('in.(')) { const S = v.slice(4, -1).split(','); R = R.filter(r => S.includes(String(r[k]))); }
      else if (v.startsWith('lte.')) R = R.filter(r => r[k] <= v.slice(4)); }
    const o = P.get('order'); if (o === 'd.desc') R = R.slice().sort((a, b) => a.d < b.d ? 1 : -1);
    const lim = P.get('limit'); return lim ? R.slice(0, +lim) : R; };
  const sp = p => { const [t, qs] = p.split('?'); return [t, qs || '']; };
  return { T,
    get: async p => { const [t, qs] = sp(p); return filt(T[t] || [], qs).map(r => ({ ...r })); },
    insert: async (t, rows) => rows.map(r => { const n = { id: ++ID, created_at: new Date().toISOString(), ...r }; (T[t] || (T[t] = [])).push(n); return n; }),
    upsert: async () => {},
    patch: async (p, b) => { const [t, qs] = sp(p); for (const r of filt(T[t], qs)) Object.assign(r, b); },
    del: async p => { const [t, qs] = sp(p); const d = new Set(filt(T[t], qs)); T[t] = T[t].filter(r => !d.has(r)); } };
}

// 帶入那天（12/11）收盤價、真實成本（均價）：真實成本都比帶入價高
const IMP = [ // code, name, shares, 真實均價, 12/11 收盤, 之後賣出價, 賣出股數
  ['2454', '聯發科', 200, 1600, 1100, 1090, 200],
  ['2327', '國巨', 500, 800, 610, 615, 500],
  ['3008', '大立光', 20, 2700, 2480, 2460, 20],
  ['6488', '環球晶', 300, 750, 400, 395, 300],
  ['2330', '台積電', 100, 1000, 1500, 1480, 40], // 這檔真實成本比帶入價低（賺的），只賣一部分
];
const CASH0 = 100000, REAL = IMP.reduce((a, x) => a + x[2] * x[3], 0), V0 = IMP.reduce((a, x) => a + x[2] * x[4], 0);
const T = { vt_accounts: [{ id: 7, user_id: 'u', season: 2, start_cash: CASH0 + REAL, cash: CASH0, start_ix: 15000, started_at: '2026-12-11T03:00:00Z', active: true }],
  vt_positions: IMP.map(x => ({ account_id: 7, user_id: 'u', code: x[0], name: x[1], shares: x[2], cost: x[2] * x[3], first_buy: '2024-03-01', signal: 'real' })),
  vt_orders: [], index_daily: [{ d: '2026-12-10', c: 27800 }, { d: '2026-12-11', c: 28000 }, { d: '2026-12-12', c: 27900 }] };
const D = fakeD(T); const acct = T.vt_accounts[0];
let clock = Date.parse('2026-12-12T02:00:00Z');
const trade = async (code, name, side, shares, price) => { const o = { account_id: 7, user_id: 'u', code, name, side, shares, signal: side === 'buy' ? 'none' : null };
  const r = await fill(D, acct, o, price, { date: '2026-12-12' }); if (r.cancel) throw new Error(r.cancel); clock += 60e3; const [x] = await D.insert('vt_orders', [{ ...o, ...r, filled_at: new Date(clock).toISOString() }]); return x; };
for (const x of IMP) await trade(x[0], x[1], 'sell', x[6], x[5]);
await trade('2603', '長榮', 'buy', 1000, 200); // 新買的（不是帶入的）
await trade('2330', '台積電', 'buy', 10, 1490); // 帶入的那檔再加碼
await trade('2330', '台積電', 'sell', 30, 1510);
await trade('2603', '長榮', 'sell', 400, 210);

const oldPnl = T.vt_orders.filter(o => o.side === 'sell').reduce((a, o) => a + +o.pnl, 0);
const PX = { '2454': 1080, '2327': 620, '3008': 2500, '6488': 390, '2330': 1520, '2603': 205 }; // 「現在」的價格
const mv = P => P.filter(p => +p.shares > 0).reduce((a, p) => a + PX[p.code] * +p.shares, 0);
const total = acct.cash + mv(T.vt_positions);
console.log(`舊算法：起始 ${acct.start_cash}、總資產 ${Math.round(total)}、報酬 ${((total / acct.start_cash - 1) * 100).toFixed(2)}%、已實現 ${oldPnl}`);

console.log('一、找出帶入的持股（detect）');
const det = detect(acct, T.vt_positions, T.vt_orders);
ok(det && det.items.length === 5 && det.items.every(x => x.shares === IMP.find(y => y[0] === x.code)[2]) && !det.items.some(x => x.code === '2603'), `5 檔、股數正確，新買的長榮不算（${det.items.map(x => x.code + '×' + x.shares).join('、')}）`);
ok(det.day.d === '2026-12-11' && !det.day.early, '帶入日 12/11（11:00，不是開盤前）');

console.log('二、換算（apply）');
const px0 = Object.fromEntries(IMP.map(x => [x[0], x[4]]));
const R = apply(acct, T.vt_positions, T.vt_orders, det, px0, 28000);
const A = R.account, I = R.info;
ok(A.start_cash === CASH0 + V0 && I.cash0 === CASH0 && I.value0 === V0, `起始資金＝帶入時現金 ${CASH0} ＋ 持股以帶入日價格算的市值 ${V0} ＝ ${A.start_cash}（舊的記 ${A.start_cash_real}）`);
ok(A.start_ix === 28000 && A.start_ix_real === 15000, '大盤起點換成帶入那天的加權收盤');
ok(I.realCost === REAL, `真實成本合計 ${I.realCost} 保留當參考（從存的 pnl 倒推，和原本一樣）`);
for (const x of IMP.slice(0, 4)) { const o = R.orders.find(o => o.code === x[0] && o.side === 'sell'); const amt = x[5] * x[6]; const want = Math.round(amt - fee(amt) - tax(amt) - x[4] * x[6]);
  ok(o.pnl === want && o.imported && o.pnl_real === T.vt_orders.find(y => y.id === o.id).pnl, `${x[1]}：模擬已實現 ${o.pnl} ＝（${x[5]} − 帶入價 ${x[4]}）× ${x[6]} − 費用；真實 ${o.pnl_real}（參考）`); }
{ const S = R.orders.filter(o => o.code === '2330' && o.side === 'sell'); const a1 = 1480 * 40; const p1 = Math.round(a1 - fee(a1) - tax(a1) - 1500 * 40);
  ok(S[0].pnl === p1, `台積電第一次賣 40 股：模擬 ${S[0].pnl}（帶入價 1500）`);
  const sh = 60 + 10, cost = 1500 * 60 + 1490 * 10 + fee(14900), a2 = 1510 * 30, p2 = Math.round(a2 - fee(a2) - tax(a2) - cost * 30 / sh);
  ok(S[1].pnl === p2, `加碼後再賣 30 股：照平均成本（帶入價和加碼混合）算 ${S[1].pnl}`);
  const pos = R.positions.find(p => p.code === '2330'); ok(Math.abs(pos.cost - Math.round(cost * 40 / sh)) <= 1 && pos.import_px === 1500 && pos.real_cost === T.vt_positions.find(p => p.code === '2330').cost && pos.first_buy === '2026-12-11' && pos.real_first_buy === '2024-03-01', `還持有的台積電：模擬成本 ${pos.cost}、真實成本 ${pos.real_cost}、買進日換成帶入日`); }
{ const o = R.orders.find(o => o.code === '2603' && o.side === 'sell'); ok(o.pnl === T.vt_orders.find(y => y.id === o.id).pnl && !o.imported, '新買的長榮損益不動'); }
const newPnl = R.orders.filter(o => o.side === 'sell').reduce((a, o) => a + +o.pnl, 0);
const un = R.positions.filter(p => +p.shares > 0).reduce((a, p) => a + PX[p.code] * +p.shares - +p.cost, 0);
ok(Math.abs(total - A.start_cash - newPnl - un) <= 2, `對帳：總資產 − 起始資金 ${Math.round(total - A.start_cash)} ＝ 已實現 ${newPnl} ＋ 未實現 ${Math.round(un)}`);
const ret = total / A.start_cash - 1, oldRet = total / A.start_cash_real - 1;
ok(oldRet < -0.2 && Math.abs(ret) < 0.03, `報酬：舊 ${(oldRet * 100).toFixed(2)}% → 新 ${(ret * 100).toFixed(2)}%（帶入後股價只小幅變動）`);
ok(I.realPnl === T.vt_orders.filter(o => o.side === 'sell' && o.code !== '2603').reduce((a, o) => a + +o.pnl, 0), `帶入的那幾筆用真實成本算 ${I.realPnl}（參考）`);
ok(!R.orders.some(o => o.status === 'info'), '帶入紀錄不混進交易紀錄');

console.log('三、帶入價、加權、現金倒推');
const bars = [{ d: '2026-12-10', c: 10 }, { d: '2026-12-11', c: 11 }, { d: '2026-12-12', c: 12 }];
ok(closeOn(bars, importDay('2026-12-11T03:00:00Z')).px === 11 && closeOn(bars, importDay('2026-12-11T00:30:00Z')).px === 10 && closeOn(bars, importDay('2026-12-13T03:00:00Z')).px === 12, '盤中／收盤後帶入用當天收盤；09:00 前帶入用前一個交易日；週末用最近一個交易日');
ok(Math.abs(acct.cash - T.vt_orders.reduce((a, o) => a + cashFlow(o), CASH0)) < 1e-6, '每筆成交的現金變化和 fill() 一致（倒推帶入時現金用）');
ok(cashFlow({ side: 'short', price: 100, shares: 1000, fee: 222, tax: 300 }) === -(100000 - 222 - 300) * 0.9, '放空：付出賣出淨得九成當保證金');

console.log('四、伺服器端 loadImports（舊的帶入：日 K 取收盤、加權讀 index_daily）');
const Y = { quotes: async C => Object.fromEntries(C.map(c => [c, { code: c, symbol: c + '.TW' }])),
  charts: async S => Object.fromEntries(S.map(s => { const c = s.split('.')[0]; const x = IMP.find(y => y[0] === c); return [c, [{ d: '2026-12-10', c: x[4] + 5 }, { d: '2026-12-11', c: x[4] }, { d: '2026-12-12', c: x[4] - 3 }]]; })) };
const M = await loadImports(D, Y, [acct]); const L = M.get(7);
ok(L.account.start_cash === CASH0 + V0 && L.account.start_ix === 28000 && L.info.items.every(x => x.px === px0[x.code]), `起始資金 ${L.account.start_cash}、加權起點 ${L.account.start_ix}、帶入價都取 12/11 收盤`);
{ const M2 = await loadImports(D, { quotes: async () => { throw new Error('Yahoo 讀不到'); }, charts: async () => ({}) }, [acct]); const L2 = M2.get(7);
  ok(L2.info.error && L2.account.start_cash === acct.start_cash, `讀不到價格：照原本的數字，寫出原因（${L2.info.error}）`); }

console.log('五、新的帶入（有帶入紀錄 side=import、status=info）');
{ const T2 = { vt_accounts: [{ id: 9, user_id: 'u', season: 3, start_cash: CASH0 + V0, cash: CASH0, start_ix: 28100, started_at: '2026-12-18T02:00:00Z' }],
    vt_positions: IMP.map(x => ({ account_id: 9, user_id: 'u', code: x[0], name: x[1], shares: x[2], cost: x[2] * x[3], first_buy: '2024-03-01', signal: 'real' })),
    vt_orders: IMP.map((x, i) => ({ id: 1 + i, account_id: 9, code: x[0], name: x[1], side: 'import', status: 'info', shares: x[2], price: x[4], fee: 0, tax: 0, filled_at: '2026-12-18T02:00:00Z' })) };
  let called = 0; const M3 = await loadImports(fakeD(T2), { quotes: async () => { called++; return {}; }, charts: async () => { called++; return {}; } }, T2.vt_accounts); const L3 = M3.get(9);
  ok(!called && L3.account.start_cash === CASH0 + V0 && L3.account.start_ix === 28100 && L3.info.items.every(x => x.pxFrom === 'mark'), '帶入價用帶入紀錄，不讀 Yahoo；加權起點用開期時記的');
  ok(L3.positions.every(p => p.cost === p.shares * px0[p.code] && p.real_cost === p.shares * IMP.find(y => y[0] === p.code)[3]), '持股成本＝股數 × 帶入價，真實成本保留'); }
{ const R0 = apply({ id: 5, cash: 5e5, start_cash: 1e6, started_at: '2026-12-01T01:00:00Z' }, [{ account_id: 5, code: '2603', shares: 1000, cost: 200285, signal: 'none' }], [{ id: 1, account_id: 5, code: '2603', side: 'buy', shares: 1000, price: 200, fee: 285, status: 'filled' }], detect({ id: 5 }, [{ account_id: 5, code: '2603', shares: 1000, cost: 200285, signal: 'none' }], [{ id: 1, account_id: 5, code: '2603', side: 'buy', shares: 1000, price: 200, fee: 285, status: 'filled' }]));
  ok(R0.info === null && R0.account.start_cash === 1e6, '沒有帶入的期別：完全不動'); }

console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
