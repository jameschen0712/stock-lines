// 把 K 線計算（shared/calcworker.js 和它用到的 shared/*）打包、壓縮成瀏覽器用的一個檔 web/calc/<內容雜湊>.js，並把檔名寫進 web/linesapi.js
//   node tools/build_calc.mjs           改了 shared/ 的計算程式後、commit 前要跑（需要 esbuild：npm i -g esbuild，或設 ESBUILD=路徑）
//   node tools/build_calc.mjs --check   只檢查是不是最新（tools/test_calc_bundle.mjs 用；不需要 esbuild）
// 檔名帶雜湊：內容一變檔名就變，瀏覽器可以放心長期快取。舊檔直接刪（還開著舊分頁的人讀不到舊檔時，會自動退回 /api/lines）
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.join(ROOT, 'web/calc'), API = path.join(ROOT, 'web/linesapi.js');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// 從 calcworker.js 開始找出所有用到的檔案（只有 import … from './x' 和 import './x'）
export function sources(entry = path.join(ROOT, 'shared/calcworker.js')) { const S = new Set(), go = f => { if (S.has(f)) return; S.add(f); if (!f.endsWith('.js')) return; for (const m of fs.readFileSync(f, 'utf8').matchAll(/^import\s+(?:[^'"]*?from\s+)?['"](\.[^'"]+)['"]/gm)) go(path.resolve(path.dirname(f), m[1])); }; go(entry); return [...S].sort(); }
export const srcHash = () => sha(sources().map(f => path.relative(ROOT, f) + '\n' + fs.readFileSync(f, 'utf8')).join('\n\0')).slice(0, 16);
export function check() { const cur = (fs.readFileSync(API, 'utf8').match(/const CALC_FILE = '([^']+)'/) || [])[1], f = path.join(ROOT, 'web', cur || 'x'); if (!cur || !fs.existsSync(f)) return { ok: false, why: `web/linesapi.js 指到的 ${cur} 不存在` };
  const t = fs.readFileSync(f, 'utf8'), src = (t.match(/^\/\*src:([0-9a-f]+)\*\//) || [])[1]; if (path.basename(f, '.js') !== sha(t).slice(0, 12)) return { ok: false, why: '打包檔內容和檔名的雜湊不合（被手動改過？）' };
  if (src !== srcHash()) return { ok: false, why: 'shared/ 的計算程式改了，還沒重新打包' }; const all = fs.readdirSync(OUT); if (all.length !== 1) return { ok: false, why: 'web/calc/ 有多餘的舊檔：' + all.join('、') }; return { ok: true, file: cur, bytes: t.length }; }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) { const c = check(); console.log(c.ok ? `OK：${c.file}（${c.bytes} bytes）是最新的` : '不是最新：' + c.why + '\n請跑 node tools/build_calc.mjs'); process.exit(c.ok ? 0 : 1); }
  const req = createRequire(import.meta.url); let es = null; for (const p of [process.env.ESBUILD, 'esbuild', '/opt/npm-tools/node_modules/esbuild'].filter(Boolean)) { try { es = req(p); break; } catch (e) { } } if (!es) { console.error('找不到 esbuild：npm i -g esbuild 後用 ESBUILD=$(npm root -g)/esbuild 指定'); process.exit(1); }
  const r = await es.build({ entryPoints: [path.join(ROOT, 'shared/calcworker.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', charset: 'utf8', legalComments: 'none', write: false });
  const t = `/*src:${srcHash()}*/` + r.outputFiles[0].text, name = sha(t).slice(0, 12) + '.js'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name), t);
  fs.writeFileSync(API, fs.readFileSync(API, 'utf8').replace(/const CALC_FILE = '[^']+'/, `const CALC_FILE = 'calc/${name}'`)); console.log(`web/calc/${name} ${t.length} bytes`);
}
