// 本機測試：/api/brkbatch 的每一檔要和逐檔呼叫 /api/lines 完全一致（假資料、不連外）
//   node tools/test_brkbatch.mjs
//   1. 摘要（雷達）：雷達用到的值（週三線、t2060、K 棒狀態、最後買賣點與買進價、持有報酬）逐檔相同；邊緣快取沒有／有的兩種情況回應相同
//   2. full=1（自選股）：每一檔和 /api/lines?tf=d&n=61&z=1 的回應逐字相同；網頁還原後給 WatchBS.prep 的結果相同
//   3. 讀不到的代號、超過 12 檔、沒登入；快取鍵和 lines.js 原本的算式相同
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startMock, CODES } from './perf/mock.mjs';
import { linesCacheKey } from '../shared/lineskey.js';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const Z = { rtt: 0, bw: 1e12, lines: { cold: 0, hot: 0 }, sb: 0, sbBig: 0, stat: 0, api: 0 };
const m = await startMock({ root: ROOT, net: Z });
// 網頁的 linesapi.js（還原精簡格式）、watchbs.js（自選股買賣點標籤）放進來用
const W = { window: null }; W.window = W; vm.createContext(W); for (const f of ['web/linesapi.js', 'web/watchbs.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), W);
// 雷達 radar.js 裡讀 brk 的同一段算式
const lastBS = B => { const lb = Object.keys(B.b || {}).sort().pop() || null, ls = Object.keys(B.s || {}).sort().pop() || null; return { b: lb, s: ls, bp: lb && B.bp && Number.isFinite(B.bp[lb]) ? B.bp[lb] : null, r: B.st && B.st.hold && B.st.hold.d === lb ? B.st.hold.r : null }; };
const radarOf = J => J ? { wk3: J.brk && J.brk.wnow ? (J.brk.wnow.na ? 'na' : J.brk.wnow.done) : null, t2060: J.brk && J.brk.t2060 != null ? J.brk.t2060 : NaN, stl: J.brk ? J.brk.stl : null, hold: J.brk ? lastBS(J.brk) : null } : 'fail';
const text = async r => ({ s: r.status, t: await r.text(), cc: r.headers.get('Cache-Control') });
const direct = async (c, n) => { const r = await text(await m.api('lines', `code=${c}&tf=d&n=${n}&z=1`)); let j = null; try { j = JSON.parse(r.t); } catch (e) { } return { ...r, j }; };

const CS = [...CODES.filter((_, i) => i % 37 === 0).slice(0, 23), 'ZZ99']; // 23 檔＋1 個沒有資料的
console.log('一、摘要（雷達，n=5）');
m.clearEdge();
const B1 = []; for (let i = 0; i < CS.length; i += 12) B1.push(await text(await m.api('brkbatch', 'n=5&codes=' + CS.slice(i, i + 12).join(','))));
ok(B1.every(r => r.s === 200), '邊緣快取沒有時：每批 200');
const R1 = Object.assign({}, ...B1.map(r => JSON.parse(r.t).r));
const B2 = []; for (let i = 0; i < CS.length; i += 12) B2.push(await text(await m.api('brkbatch', 'n=5&codes=' + CS.slice(i, i + 12).join(','))));
ok(B1.every((r, i) => r.t === B2[i].t), '邊緣快取有時（直接讀 lines 存的那一份）：回應和第一次逐字相同');
let same = 0, nb = 0, nh = 0; const bad = [];
for (const c of CS) { const d = await direct(c, 5); const exp = d.s === 200 && d.j && !d.j.error ? radarOf(d.j) : 'fail';
  const x = R1[c]; const got = !x || x._s || x.error ? 'fail' : radarOf(x);
  if (JSON.stringify(exp) === JSON.stringify(got) && (exp === 'fail' || Object.is(exp.t2060, got.t2060))) same++; else bad.push(c);
  if (exp !== 'fail' && exp.hold && exp.hold.b) nb++; if (exp !== 'fail' && exp.hold && exp.hold.r != null) nh++;
  if (exp !== 'fail') for (const k of ['wnow', 't2060', 'tday', 'stl', 'pend']) if (JSON.stringify(d.j.brk[k]) !== JSON.stringify(x.brk[k])) bad.push(c + '.' + k); }
ok(same === CS.length && !bad.length, `雷達用到的值逐檔相同：${same}／${CS.length} 檔（其中有買點 ${nb} 檔、持有中 ${nh} 檔）${bad.length ? ' 不同：' + bad.join(',') : ''}`);
ok(R1.ZZ99 && R1.ZZ99._s === 200 && R1.ZZ99.error === '資料不足', `沒有資料的代號：${JSON.stringify(R1.ZZ99)}（網頁當成讀取失敗，和逐檔時 LinesAPI 丟錯一樣）`);
ok(B1[0].t.length < 12 * 400, `一批 12 檔的摘要約 ${B1[0].t.length} 字（逐檔讀一檔約 ${(await direct(CS[0], 5)).t.length} 字）`);

console.log('二、full=1（自選股，n=61）');
m.clearEdge();
const F = JSON.parse((await text(await m.api('brkbatch', 'full=1&n=61&codes=' + CS.slice(0, 12).join(',')))).t).r;
let eq = 0, eqp = 0; for (const c of CS.slice(0, 12)) { const d = await direct(c, 61); if (JSON.stringify(F[c]) === JSON.stringify(d.j) && d.t === JSON.stringify(d.j)) eq++;
  const a = W.WatchBS.prep(W.LinesUnpack(F[c]), '10:00'), b = W.WatchBS.prep(W.LinesUnpack(JSON.parse(d.t)), '10:00'); if (JSON.stringify(a) === JSON.stringify(b)) eqp++; }
ok(eq === 12, `每一檔和 /api/lines?tf=d&n=61&z=1 逐字相同：${eq}／12`);
ok(eqp === 12, `網頁還原後 WatchBS.prep 的結果相同：${eqp}／12`);

console.log('三、其他');
ok((await m.api('brkbatch', 'n=5&codes=' + CS.slice(0, 13).join(','))).status === 400, '超過 12 檔：400');
ok((await m.api('brkbatch', 'n=5&codes=2330,../x')).status === 400, '代號格式不對：400');
ok((await m.api('brkbatch', 'n=5&codes=2330', false)).status === 401, '沒登入：401');
const OLD = P => 'https://lines-cache.stock-lines/v9?' /* v9：2026-12-24 週三線改看本週到現在；v8：2026-12-22 不再混入上市櫃前的興櫃價；v7：2026-12 換成比例還原，舊的快取不再用 */ + [...P.entries()].filter(([k]) => k !== '_').sort().map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
ok(['code=2330&tf=d&n=5&z=1', 'tf=w&code=t00&_=123', 'code=2454&tf=d&until=2025-10-01&n=300&sim=mid&simn=20&z=1'].every(q => linesCacheKey(new URLSearchParams(q)).url === OLD(new URLSearchParams(q))), '快取鍵和 lines.js 原本的算式相同');
await m.close();
console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
