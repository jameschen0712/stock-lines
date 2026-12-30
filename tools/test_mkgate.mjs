// 大盤沒過關時，自選股的買點標籤要寫「先不買」；過關時照舊：node tools/test_mkgate.mjs
import fs from 'node:fs'; const w = {}; new Function('window', fs.readFileSync(new URL('../web/watchbs.js', import.meta.url), 'utf8'))(w); const B = w.WatchBS; let bad = 0; const ok = (c, t) => { console.log((c ? '  ✓ ' : '  ✗ ') + t); if (!c) bad++; };
const weak = { d: '2026-12-30', close: 39076, ma60: 42175, ma120: 43780 }, good = { ...weak, close: 45000 };
ok(B.mkBad(weak) && !B.mkBad(good) && !B.mkBad(null) && !B.mkBad({ close: 1 }), '過關判斷；沒有資料就不亂講');
const L = '2026-12-30', info = { last: L, lc: L }; const src = fs.readFileSync(new URL('../web/watchbs.js', import.meta.url), 'utf8');
// 用真的 prep 造一檔：61 天緩漲、最後一天創新高
const D = []; for (let t = Date.UTC(2026, 11, 30); D.length < 61; t -= 864e5) { const x = new Date(t); if (x.getUTCDay() % 6) D.unshift(x.toISOString().slice(0, 10)); }
const J = { rows: D.map((d, i) => ({ d, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 1e6 })), L: null, brk: { b: { [L]: 1 }, s: {}, bp: {} } };
let P = null; try { P = B.prep(J, '22:00'); } catch (e) { } const ctx = mk => ({ today: L, hm: '22:00', dow: 3, qDate: L, price: 160, st: undefined, h20: 150, f: 1, mk });
let t = null; try { t = P && B.tag(P, ctx(good)); } catch (e) { } console.log('  過關時：', t && t.t); if (t && t.k === 'buyClose') { const z = B.tag(P, ctx(weak)); console.log('  沒過關：', z.t, z.sub); ok(/明天開盤買/.test(t.t) && !t.weak, '過關：照舊寫明天開盤買'); ok(z.weak && /先不買/.test(z.sub) && !/開盤買/.test(z.t), '沒過關：寫先不買'); ok(/到 12\/29 還沒過關/.test(B.tag(P, ctx({ ...weak, d: '2026-12-29' })).sub), '計畫還沒更新：寫到哪一天'); ok(B.tag(P, ctx(null)).t === t.t, '讀不到大盤資料：照舊'); } else ok(false, '造不出買點 ' + JSON.stringify(P).slice(0, 300));
for (const f of ['stratops.js']) ok(!/'[^'`]*\$\{X\.all\}[^'`]*'/.test(fs.readFileSync(new URL('../web/' + f, import.meta.url), 'utf8')), '測試分頁不會印出程式碼');
console.log(bad ? `有 ${bad} 項沒過` : '全部通過'); process.exit(bad ? 1 : 0);
