// 瀏覽器自己算 vs 伺服器 /api/lines：逐位相同（JSON 字串完全一樣）
//   node --import ./tools/perf/fakeclock.mjs tools/test_browsercalc.mjs   （tools/test_samecalc.mjs 也會跑這一支）
//   52 檔（tools/perf/samecodes.json）× 盤中／收盤後／Yahoo 讀不到／盤前／假日，日 K（全部、n=61、n=5）、週 K；
//   盤中另外把幾檔改成漲停、跌停、零成交量（零股）、剛開盤還沒成交、Yahoo 沒有這檔、除權息當日、停牌；剛上櫃而且 Yahoo 有上櫃前興櫃價（官方日線滿 30 根、不到 30 根各一檔）
import { setup } from './perf/cpuenv.mjs'; import { clock } from './perf/fakeclock.mjs'; import { staticFiles, makePage } from './perf/browsercalc_env.mjs';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); const S = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/perf/samecodes.json'), 'utf8')); const ALL = [...new Set(Object.values(S).flat())];
const MODES = { session: ['盤中', '2026-12-22T10:30'], special: ['盤中特殊情況', '2026-12-22T09:01'], after: ['收盤後（今天還沒入庫）', '2026-12-22T15:00'], yfail: ['Yahoo 讀不到', '2026-12-22T10:30'], pre: ['盤前', '2026-12-22T08:30'], night: ['晚上（今天已入庫）', '2026-12-21T20:00'], holiday: ['週末', '2026-12-20T15:00'] };
const only = process.argv[2]; let fails = 0, total = 0;
if (!only) { const { execFileSync } = await import('node:child_process'); for (const k of Object.keys(MODES)) { try { process.stdout.write(execFileSync(process.execPath, ['--import', path.join(ROOT, 'tools/perf/fakeclock.mjs'), fileURLToPath(import.meta.url), k], { encoding: 'utf8', maxBuffer: 1 << 28 })); } catch (e) { fails++; process.stdout.write(e.stdout || String(e)); } }
  console.log(fails ? `\n${fails} 個情境不同` : '\n全部通過：瀏覽器和伺服器逐位相同'); process.exit(fails ? 1 : 0); }
const [label, T] = MODES[only]; clock.set(T);
const E = await setup(ROOT, { syn: S.syn, pre: S.pre, evToday: ['pre', 'night', 'holiday'].includes(only) ? [] : S.evToday, ...(only === 'night' ? { today: '2026-12-22' } : {}) });
if (only === 'yfail') E.YFAIL.on = true; if (['pre', 'night', 'holiday'].includes(only)) E.PRE_OPEN.on = true;
if (only === 'special') { const lim = u => L => { const p = String(Math.round(L.c * u * 100) / 100); return { price: p, regularMarketOpen: p, regularMarketDayHigh: p, regularMarketDayLow: p }; };
  const none = () => ({ price: null, regularMarketOpen: null, regularMarketDayHigh: null, regularMarketDayLow: null, volumeK: 0 }), odd = () => ({ volumeK: 0, volume: '321' });
  const K = Object.values(S).flat().filter(c => !S.evToday.includes(c) && !S.syn.includes(c) && !S.pre.includes(c)); K.forEach((c, i) => { const f = [lim(1.1), lim(0.9), none, odd][i % 4]; E.QMOD.set(c, f); });
  const halt = E.series(S.otc[2]); halt.splice(-6); const halt2 = E.series(S.new[1]); halt2.splice(-1); } // 停牌 6 天、昨天沒成交
const F = staticFiles(E, ALL, path.join(ROOT, 'web')); const pg = makePage(ROOT, E, F); const sb = {}; const bad = []; let part = 0;
const diff = (a, b) => { if (a === b) return null; let i = 0; while (a[i] === b[i]) i++; return `…${a.slice(Math.max(0, i - 60), i + 40)}… ≠ …${b.slice(Math.max(0, i - 60), i + 40)}…`; };
for (const c of ALL) for (const [tf, n] of [['d', 3000], ['d', 61], ['d', 5], ['w', 3000]]) {
  total++; E.clearCache(); const srv = await E.call('lines', `code=${c}&tf=${tf}&n=${n}`); let J, info; const n0 = pg.log.length;
  try { [J, info] = await pg.api.open(sb, c, { tf, n }, () => { part++; }); } catch (e) { J = { error: e.message }; info = {}; }
  const viaApi = pg.log.slice(n0).some(u => u.startsWith('/api/lines')); const a = JSON.parse(srv.body).error ? JSON.stringify({ error: JSON.parse(srv.body).error }) : srv.body, b = JSON.stringify(J); const d = diff(a, b);
  if (d || viaApi) { bad.push(`${c} ${tf} n=${n}${viaApi ? '（退回了伺服器）' : ''} ${d || ''}`); fails++; }
}
// 剛上櫃、Yahoo 有更早興櫃價的（7777 那種）：官方日線滿 30 根就不能出現上櫃前的日子；不到 30 根才借來畫圖（Yahoo 讀不到時沒得借）
if (only !== 'yfail') for (const [c, d0, borrow] of [[S.pre[0], '2025-12-22', false], [S.pre[1], '2026-12-01', true]]) { total++; const [J] = await pg.api.open(sb, c, { tf: 'd' }); const early = J.rows[0].d < d0; if (early !== borrow) { bad.push(`${c} 第一天 ${J.rows[0].d}`); fails++; } }
const nLive = pg.log.filter(u => /livebar/.test(u)).length;
console.log(`${fails ? '  ✗' : '  ✓'} ${label}：${total - fails}／${total} 逐位相同（${ALL.length} 檔；/api/livebar ${nLive} 次、/api/lines ${pg.log.filter(u => u.startsWith('/api/lines')).length} 次）${bad.length ? '\n     ' + bad.slice(0, 6).join('\n     ') : ''}`);
process.exit(fails ? 1 : 0);
