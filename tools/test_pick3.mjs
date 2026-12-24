// 「先看這 3 檔」的挑選（web/pick3.js＋web/brkpts.js）：node tools/test_pick3.mjs
import fs from 'node:fs'; const rd = f => fs.readFileSync(new URL('../web/' + f, import.meta.url), 'utf8'); const W = {}; new Function('window', rd('brkpts.js'))(W); const m = { exports: {} }; new Function('module', rd('pick3.js'))(m); const { pick, winRate } = m.exports, BP = W.BrkPts;
let bad = 0; const ok = (c, t) => { console.log((c ? '  ✓ ' : '  ✗ ') + t); if (!c) bad++; }; const D = '2026-12-23';
const H = (c, close, val, o = {}) => [c, c, o.b || '2026-12-15', 100, close, val, 0, o.thr ?? 90, o.k ?? 6, o.ma ?? 1, o.st ?? 0, o.mx ?? 0.05, 0.1];
const near = { brkNew: { d: D, list: [['N1', 'N1', 50, 9e8, 0, 0, 1, 0.1], ['N2', 'N2', 50, 1e8, 0, 0, 1, 0.1]] }, brkHeld: { list: [H('A', 103, 5e8), H('LOW', 98, 99e8), H('FAR', 106, 99e8), H('OLD', 102, 99e8, { k: 21 }), H('MA', 102, 99e8, { ma: 0 }), H('ST', 102, 99e8, { st: 1 }), H('PULL', 102, 99e8, { mx: 0.12 }), H('B', 100, 2e8), H('THR', 101, 99e8, { thr: 102 })] } };
const P = {}, B = {}, L = {}; const run = () => pick(BP, near, D, c => P[c] ?? null, B, c => !!L[c]).map(x => x.c).join();
ok(run() === 'N1,A,B,N2', '照成交值排；比買進價低、漲超過 5%、過期、不在①類、跌破賣點價的都不列：' + run());
P.A = 99; ok(run() === 'N1,B,N2', '盤中跌到買進價以下就拿掉'); delete P.A; P.N1 = 53; ok(run() === 'A,B,N2', '新買點漲超過 5% 拿掉'); P.N1 = 51; L.N1 = 1; ok(run() === 'A,B,N2', '漲停買不到就拿掉'); delete L.N1;
B.A = { b: '2026-12-15', s: '2026-12-24', bp: 100 }; ok(run() === 'N1,B,N2', 'K 線圖今天出現賣點就拿掉'); B.A = null; B.N1 = { b: D, s: null, bp: 52 }; P.N1 = 51; ok(run().startsWith('N1,A') && pick(BP, near, D, c => P[c] ?? null, B, () => false)[0].bp === 52, '新買點用今天開盤價當買進價');
{ const g = { ok: true, up: true, stop: false }; ok(winRate(2e9, g) === 42 && winRate(5e8, g) === 36 && winRate(1e8, g) === 36 && winRate(5e8, { up: false, stop: false }) === 33 && winRate(2e9, { up: false, stop: true }) === 32 && winRate(5e8, { up: false, stop: true }) === 25, '歷史勝率：一檔一個數字，照大盤狀態和成交值'); }
ok(pick(BP, {}, D, () => null, {}, () => false).length === 0, '沒有資料不會壞'); console.log(bad ? `有 ${bad} 項沒過` : '全部通過'); process.exit(bad ? 1 : 0);
