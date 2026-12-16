// shared/adjust2.js 的單元測試：node tools/test_adjust2.mjs
import assert from 'assert'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { adjust2, makeCal, liveFactor } from '../shared/adjust2.js'; import { adjustSub as adjust, compute, weekly, adjust as adjustNew, extEvents } from '../shared/calc.js'; /* adjust＝舊版減法還原（比較用）；adjustNew＝網站現在用的 */
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let ok = 0; const t = (name, fn) => { try { fn(); ok++; console.log('✓', name); } catch (e) { console.log('✗', name, '\n ', e.message); process.exitCode = 1; } };
const near = (a, b, e = 1e-9, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a} ≠ ${b}`);

// 造一段交易日（週一到週五，可指定要跳過的日子）
function days(from, n, skip = []) { const out = []; let t = Date.parse(from + 'T00:00:00Z'); while (out.length < n) { const d = new Date(t).toISOString().slice(0, 10), w = new Date(t).getUTCDay(); if (w >= 1 && w <= 5 && !skip.includes(d)) out.push(d); t += 864e5; } return out; }
// 一段平盤的 K 線：價格 p、量 v；ref＝前收
const flat = (D, p = 100, v = 1e6) => D.map(d => ({ d, o: p, h: p, l: p, c: p, v, ref: p }));
const CAL = days('2024-01-01', 60), cal = makeCal(CAL, 'TWSE'), calO = makeCal(CAL, 'TPEx');
const at = (R, d) => R.findIndex(r => r.d === d);
const after = (R, i, p) => { for (let q = i + 1; q < R.length; q++) R[q] = { ...R[q], o: p, h: p, l: p, c: p, ref: p }; return R; }; // 事件日之後都平盤在 p

t('除息：之前價格乘 參考價÷前收，最後一根不動，成交量不動', () => {
  const R = flat(CAL.slice(0, 40)); const i = 30; R[i] = { ...R[i], ref: 97, o: 97, h: 98, l: 96, c: 98 }; for (let q = i + 1; q < 40; q++) R[q] = { ...R[q], o: 98, h: 98, l: 98, c: 98, ref: 98 };
  const A = adjust2(R, { cal, market: 'TWSE' });
  near(A[i - 1].c, 97, 1e-9); near(A[0].c, 97); near(A[39].c, 98); near(A[i].fa, 1); near(A[i - 1].fa, 0.97); assert.equal(A[i - 1].rc, 100); assert.equal(A[0].v, 1e6); assert.equal(A[i].ev.src, 'ref');
  near(A[i - 1].adj, 3); // adj＝rc − c（相容舊欄位）
});
t('除權（配股 2 成）：因子 1/1.2，之前的量換算成現在的股數', () => {
  const R = flat(CAL.slice(0, 30)); const ref = 100 / 1.2; R[20] = { ...R[20], ref, o: ref, h: ref, l: ref, c: ref }; for (let q = 21; q < 30; q++) R[q] = { ...R[q], o: ref, h: ref, l: ref, c: ref, ref };
  const A = adjust2(R, { cal }); near(A[19].c, ref, 1e-9); near(A[19].v, 1.2e6, 1e-3); near(A[19].rv, 1e6); near(A[20].v, 1e6);
});
t('減資（熱門股停牌 7 天後參考價上調 1/3）', () => {
  const D = CAL.slice(0, 40), skip = D.slice(25, 32); const R = flat(D.filter(d => !skip.includes(d)), 30, 2e6); const i = at(R, D[32]);
  R[i] = { ...R[i], ref: 40, o: 41, h: 42, l: 40, c: 42 }; after(R, i, 42); const A = adjust2(R, { cal });
  near(A[i].ev.f, 40 / 30); assert.equal(A[i].ev.src, 'ref-halt'); near(A[i - 1].c, 40); near(A[0].v, 2e6 * 30 / 40, 1e-3);
});
t('減資、沒有參考價（上市停牌後恢復）：開盤超出漲跌停範圍 → 用開盤估', () => {
  const D = CAL.slice(0, 40), skip = D.slice(25, 32); const R = flat(D.filter(d => !skip.includes(d)), 30, 2e6); const i = at(R, D[32]);
  R[i] = { ...R[i], ref: null, o: 40, h: 42, l: 40, c: 42 }; after(R, i, 42); const A = adjust2(R, { cal, market: 'TWSE', code: '1234' });
  near(A[i].ev.f, 40 / 30); assert.equal(A[i].ev.src, 'null-limit');
});
t('分割 1 拆 4（0050 2025-06-18，真實資料）：之前價格 ÷4、沒有負價、當天還原漲跌在 10% 內', () => {
  const f = path.join(ROOT, 'web/hist/0050.json'); if (!fs.existsSync(f)) return console.log('  （沒有 web/hist/0050.json，略過）');
  const j = JSON.parse(fs.readFileSync(f)); const ymd = n => { const s = String(n).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
  const R = j.d.map((d, i) => ({ d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] ?? null }));
  const T = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/hist/_t00.json'))); const C = makeCal(T.d.map(ymd).concat(R.map(r => r.d)), 'TWSE');
  const A = adjust2(R, { cal: C, market: 'TWSE', code: '0050' }), O = adjust(R); const i = at(A, '2025-06-18');
  near(A[i].ev.f, 0.25, 1e-4); assert.ok(Math.abs(A[i].c / A[i - 1].c - 1) < 0.1); assert.ok(A.every(r => r.c > 0 && r.l > 0)); assert.ok(O.some(r => r.c <= 0), '舊版應該有負價');
  near(A[i - 1].v / A[i - 1].rv, 4, 1e-3);
});
t('反分割 4 合 1（ETF 停牌 5 天後參考價 ×4）', () => {
  const D = CAL.slice(0, 40), skip = D.slice(25, 30); const R = flat(D.filter(d => !skip.includes(d)), 5, 2e7); const i = at(R, D[30]);
  R[i] = { ...R[i], ref: 20, o: 20, h: 20, l: 20, c: 20 }; for (let q = i + 1; q < R.length; q++) R[q] = { ...R[q], o: 20, h: 20, l: 20, c: 20, ref: 20 };
  const A = adjust2(R, { cal, code: '00673R' }); near(A[i - 1].c, 20); near(A[i - 1].v, 2e7 / 4, 1e-3);
});
t('缺日後（週六補班日資料缺）：參考價＝週六收盤≠週五收盤，不是事件', () => {
  const D = days('2018-03-01', 30), cal2 = makeCal(D, 'TWSE'); const R = flat(D); const i = at(R, '2018-04-02'); // 2018-03-31 週六補班
  R[i] = { ...R[i], ref: 103, o: 103, h: 104, l: 103, c: 104 }; after(R, i, 104); const A = adjust2(R, { cal: cal2 }); assert.equal(A[i].ev, undefined); near(A[0].c, 100);
  const B = adjust2(R, {}); assert.ok(B[i].ev, '沒給日曆就看不出缺日（會被當事件）'); const O = adjust(R); near(O[0].c, 100, 1e-9, '舊版往上不處理');
});
t('停牌（冷門股沒成交）後參考價跟著買賣價小幅移動：不是事件；跳超過漲跌停範圍才是', () => {
  const D = CAL.slice(0, 40); const skip = [D[22], D[23]]; const R = flat(D.filter(d => !skip.includes(d)), 10, 1000); const i = at(R, D[24]);
  R[i] = { ...R[i], ref: 10.5, o: 10.5, h: 10.5, l: 10.5, c: 10.5 }; after(R, i, 10.5); let A = adjust2(R, { cal }); assert.equal(A[i].ev, undefined);
  R[i] = { ...R[i], ref: 5, o: 5, h: 5, l: 5, c: 5 }; after(R, i, 5); A = adjust2(R, { cal }); near(A[i].ev.f, 0.5); assert.equal(A[i].ev.src, 'ref-gap');
});
t('熱門股停牌後參考價小幅下調（停牌期間除息）：是事件', () => {
  const D = CAL.slice(0, 40); const skip = [D[30], D[31]]; const R = flat(D.filter(d => !skip.includes(d)), 100, 1e6); const i = at(R, D[32]);
  R[i] = { ...R[i], ref: 98, o: 98, h: 98, l: 98, c: 98 }; after(R, i, 98); const A = adjust2(R, { cal }); near(A[i].ev.f, 0.98); assert.equal(A[i].ev.src, 'ref-halt');
});
t('沒有參考價、有跳空：上櫃（除權息日標記）用開盤估；上市不當事件', () => {
  const R = flat(CAL.slice(0, 30)); R[20] = { ...R[20], ref: null, o: 95, h: 96, l: 94, c: 95 }; for (let q = 21; q < 30; q++) R[q] = { ...R[q], o: 95, h: 95, l: 95, c: 95, ref: 95 };
  let A = adjust2(R, { cal: calO, market: 'TPEx' }); near(A[20].ev.f, 0.95); assert.equal(A[20].ev.src, 'null-tpex'); near(A[19].c, 95);
  A = adjust2(R, { cal, market: 'TWSE', code: '2330' }); assert.equal(A[20].ev, undefined);
  A = adjust2(R, { cal: calO, market: 'TPEx', nullRef: 'off' }); assert.equal(A[20].ev, undefined);
});
t('沒有參考價、沒有跳空（上櫃）：不調整', () => {
  const R = flat(CAL.slice(0, 30)); R[20] = { ...R[20], ref: null, o: 100.5, c: 99 }; after(R, 20, 99); const A = adjust2(R, { cal: calO, market: 'TPEx' }); assert.equal(A[20].ev, undefined);
});
t('沒有參考價、價格掉一半（上市分割沒給參考價）：用開盤估', () => {
  const R = flat(CAL.slice(0, 30)); R[20] = { ...R[20], ref: null, o: 50, h: 51, l: 49, c: 50 }; after(R, 20, 50); const A = adjust2(R, { cal, market: 'TWSE', code: '2330' }); near(A[20].ev.f, 0.5);
});
t('錯誤參考價（2429 2024-07-02 型：收盤對參考價 +46%、對前收 +9.9%）：忽略並記錄', () => {
  const R = flat(CAL.slice(0, 30), 38.9); R[20] = { ...R[20], ref: 29.15, o: 41.5, h: 42.75, l: 41, c: 42.75 }; after(R, 20, 42.75); const log = [];
  const A = adjust2(R, { cal, market: 'TWSE', code: '2429', log }); assert.equal(A[20].ev, undefined); assert.ok(log.some(e => e.src === 'badref' && e.d === R[20].d)); near(A[0].c, 38.9);
});
t('外部事件表優先；eventsOnly 期間只認外部表', () => {
  const R = flat(CAL.slice(0, 30)); R[20] = { ...R[20], ref: 97, o: 97, h: 97, l: 97, c: 97 }; after(R, 20, 97);
  let A = adjust2(R, { cal, events: { [R[10].d]: { f: 0.9 } } }); near(A[9].fa, 0.97 * 0.9); assert.equal(A[10].ev.src, 'ext');
  A = adjust2(R, { cal, events: [{ d: R[10].d, ref: 90 }], eventsOnly: ['2000-01-01', '2099-12-31'] }); near(A[9].fa, 0.9); assert.equal(A[20].ev, undefined);
});
t('盤中即時那一根：沒參考價不當事件（呼叫端要帶 Yahoo 平盤價），帶了就照算', () => {
  const R = flat(CAL.slice(0, 30)); R[29] = { ...R[29], ref: null, o: 96, c: 96, live: 1 }; let A = adjust2(R, { cal: calO, market: 'TPEx' }); assert.equal(A[29].ev, undefined);
  R[29].ref = 97; A = adjust2(R, { cal: calO, market: 'TPEx' }); near(A[28].c, 97);
});
t('輸出欄位和舊版相同、compute／weekly 可以直接用', () => {
  const R = flat(CAL.slice(0, 60)).map((r, i) => ({ ...r, c: 100 + Math.sin(i) * 3, h: 104, l: 96 })); R[40] = { ...R[40], ref: R[39].c - 2 };
  const A = adjust2(R, { cal }), O = adjust(R); for (const k of Object.keys(O[0])) assert.ok(k in A[0], '少了欄位 ' + k);
  const L = compute(A); assert.ok(Number.isFinite(L.mom.at(-1))); assert.ok(weekly(A).length > 5);
  // 沒有事件時和舊版完全一樣
  const R2 = flat(CAL.slice(0, 60)).map((r, i) => ({ ...r, c: 100 + i, ref: i ? 100 + i - 1 : 100 })); const A2 = adjust2(R2, { cal }), O2 = adjust(R2); A2.forEach((r, i) => { near(r.c, O2[i].c); near(r.o, O2[i].o); });
});
t('外部事件表接到實際成交的那一根（calc.js extEvents）：沒成交移到下一根、同一根連乘、第一根之前和最後一根之後不用', () => {
  const R = flat(CAL.slice(0, 30)).filter((r, i) => i !== 10); // 第 10 天沒成交
  const yy = d => +d.replace(/-/g, '').slice(2);
  const M = extEvents(R, [[yy(CAL[10]), 0.9, '除息'], [yy(CAL[11]), 0.5, '減資'], [yy(CAL[0]), 0.8, 'x'], ['2099-01-01', 0.7, 'y'], [CAL[20], 0.95, '除息']]);
  assert.equal(M.size, 2); near(M.get(CAL[11]).f, 0.45); assert.equal(M.get(CAL[11]).kind, '除息+減資'); near(M.get(CAL[20]).f, 0.95);
  const A = adjustNew(R, { cal: CAL, market: 'TWSE', code: '2330', ev: [[yy(CAL[20]), 0.95, '除息']] }); near(A[0].fa, 0.95); assert.equal(A.at(-1).fa, 1); assert.equal(A[at(A, CAL[20])].ev.src, 'ext');
});
t('日曆裡已經補上的週六補班日不算整天缺（makeCal）', () => {
  const C1 = makeCal(['2016-01-29', '2016-02-01'], 'TWSE'), C2 = makeCal(['2016-01-29', '2016-01-30', '2016-02-01'], 'TWSE');
  assert.ok(C1.miss.has('2016-01-30')); assert.ok(!C2.miss.has('2016-01-30'));
  assert.ok(makeCal(['2017-02-21', '2017-02-23'], 'TPEx').miss.has('2017-02-22')); assert.ok(!makeCal(['2017-02-21', '2017-02-22', '2017-02-23'], 'TPEx').miss.has('2017-02-22'));
});
t('盤中那一根的因子 liveFactor 和 adjust2 對最後一根的判斷相同', () => {
  const cases = [[100, 97, 96, 96], [100, 100, 101, 102], [100, null, 50, 51], [100, null, 96, 96], [100, 50, 100, 101], [100, 25, 25.5, 26]];
  for (const [pc, ref, o, c] of cases) { const R = flat(CAL.slice(0, 30), pc); R[29] = { ...R[29], ref, o, h: Math.max(o, c), l: Math.min(o, c), c, live: 1 };
    const A = adjust2(R, { cal, market: 'TWSE', code: '2330' }); const f = A[29].ev ? A[29].ev.f : 1; near(liveFactor(pc, ref, o, c, R[29].d, 29), f, 1e-12, JSON.stringify([pc, ref, o, c])); }
});
console.log(`${ok} 項通過`);
