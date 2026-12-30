// 效能修改的比對測試：新程式和舊程式（預設 aebea8ad：2026-12-25 買賣規則改版（買點加上方套牢）那一版；計算結果刻意改變時要跟著更新；更早的版本遇到剛上市櫃的股票結果本來就不同）對同一批請求的回應要逐字相同
//   node tools/test_samecalc.mjs [舊的 git ref]
//   50 檔（長歷史、除權息多、新股、上櫃、只有資料庫沒有靜態檔的新股，其中 4 檔今天除權息），每檔 /api/lines 日K（n=61、全部、n=5）、週K、一般模式，
//   情境：盤中（有即時那一根）、收盤後、Yahoo 讀不到（降級）、盤前、歷史練習（until）；另外 5 分 K、brkbatch（完整／摘要）、wlive 連續 3 次
//   真實靜態檔（web/hist、web/hist/ev），資料庫 2026 的部分是固定亂數接上的（見 tools/perf/cpuenv.mjs）
import { execSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REF = process.argv[2] || process.env.SAME_BASE || 'aebea8ad';
const OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'samecalc-'));
execSync(`git -C "${ROOT}" archive ${REF} functions shared | tar -x -C "${OLD}"`);
fs.symlinkSync(path.join(ROOT, 'web'), path.join(OLD, 'web'));
let fails = 0, n = 0;
const run = (root, mode) => execFileSync(process.execPath, ['--import', path.join(ROOT, 'tools/perf/fakeclock.mjs'), path.join(ROOT, 'tools/perf/samedump.mjs'), root, ROOT, mode], { maxBuffer: 1 << 30, encoding: 'utf8' }).trim().split('\n').map(l => JSON.parse(l));
for (const mode of ['session', 'after', 'yfail', 'pre', 'until']) {
  const A = run(OLD, mode), B = run(ROOT, mode); let same = 0; const bad = [];
  if (A.length !== B.length) bad.push(`筆數不同 ${A.length} vs ${B.length}`);
  for (let i = 0; i < Math.min(A.length, B.length); i++) { n++; if (A[i][0] === B[i][0] && A[i][1] === B[i][1] && A[i][2] === B[i][2]) same++; else bad.push(A[i][0]); }
  const st = {}; for (const x of B) st[x[1]] = (st[x[1]] || 0) + 1;
  const ok = !bad.length; if (!ok) fails++;
  console.log(`${ok ? '  ✓' : '  ✗'} ${mode}：${same}／${A.length} 個回應逐字相同（狀態 ${JSON.stringify(st)}）${bad.length ? ' 不同：' + bad.slice(0, 8).join('、') : ''}`);
}
fs.rmSync(OLD, { recursive: true, force: true });
// 瀏覽器自己算的（web/linesapi.js＋web/calc/*.js）對伺服器 /api/lines：同樣 50 檔 × 盤中／特殊情況／收盤後／Yahoo 讀不到／盤前／晚上／週末，日 K、週 K 逐位相同
console.log('瀏覽器 對 伺服器'); try { process.stdout.write(execFileSync(process.execPath, ['--import', path.join(ROOT, 'tools/perf/fakeclock.mjs'), path.join(ROOT, 'tools/test_browsercalc.mjs')], { encoding: 'utf8', maxBuffer: 1 << 28 })); } catch (e) { fails++; process.stdout.write(e.stdout || String(e)); }
console.log(fails ? `\n${fails} 個情境不同` : `\n全部通過（共 ${n} 個回應）`); process.exit(fails ? 1 : 0);
