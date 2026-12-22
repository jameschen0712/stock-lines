// 自動更新月營收、估值、季報、除權息、產業鏈：只抓新的一期（或補晚報），檢查過了才覆蓋。排程：.github/workflows/auto-data.yml
//   node tools/auto/run.mjs [revenue,valuation,financials,dividends,groups] [--today 2027-01-11] [--dry] [--work auto-work]
//     --dry 只印要抓什麼，不連網、不寫檔；--today 模擬日期，只能和 --dry 一起用
//   抓資料用既有的 tools/revenue_fetch.mjs、tools/fund/fetch.mjs、tools/groups/fetch.mjs，先寫到 --work（data/ 的複本），
//   檢查（tools/auto/verify.mjs＋各自的 check）過了才複製回 data/；沒過就保留舊資料。結果寫 data/check/auto/<類別>.txt，
//   <類別>.json 記每一期上次抓到的日子。有錯誤 → 結束碼 1（還沒報齊只給警告，下個排程日再試）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { plan, prevYM } from './plan.mjs';
import * as V from './verify.mjs';
import { fromCSV as revCSV } from '../revenue_lib.mjs';
import * as F from '../fund/lib.mjs';

const av = process.argv.slice(2), opt = k => { const i = av.indexOf(k); return i >= 0 ? av[i + 1] : null; };
const DRY = av.includes('--dry'), WORK = path.resolve(opt('--work') || 'auto-work');
const ALL = ['revenue', 'valuation', 'financials', 'dividends', 'groups'];
const first = av[0] && !av[0].startsWith('--') ? av[0] : 'all', PARTS = first === 'all' ? ALL : first.split(',').filter(p => ALL.includes(p));
if (!PARTS.length) { console.error('不認得的類別：' + first); process.exit(2); }
if (opt('--today') && !DRY) { console.error('--today 只能和 --dry 一起用（避免用假日期抓資料）'); process.exit(2); }
const tpe = t => new Date(t + 8 * 3600e3).toISOString().slice(0, 10), TODAY = opt('--today') || tpe(Date.now());
if (!/^\d{4}-\d\d-\d\d$/.test(TODAY)) { console.error('日期格式要像 2027-01-11'); process.exit(2); }
const HERE = path.dirname(new URL(import.meta.url).pathname), T = path.resolve(HERE, '..'), CHK = 'data/check/auto';
const J = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const rev = (dir, y) => { try { return revCSV(fs.readFileSync(path.join(dir, `${y}.csv`), 'utf8')); } catch { return []; } };
const fund = (dir, part, y) => { try { return F.fromCSV(F.gunz(fs.readFileSync(path.join(dir, part, `${y}.csv.gz`)))); } catch { return []; } };
const gen = f => { const g = J(f, {}).generated; return g ? tpe(Date.parse(g)) : null; };
const state = p => J(`${CHK}/${p}.json`, { at: {} });

function facts() {
  const y = +TODAY.slice(0, 4), ys = [y - 1, y], f = { rev: {}, revAt: {}, val: {}, fin: {}, finAt: {}, divAt: {}, groupsAt: null };
  const add = (o, k, mkt) => { (o[k] ||= { L: 0, O: 0 })[mkt]++; };
  for (const a of ys) {
    const rg = gen(`data/revenue/${a}.status.json`); for (const r of rev('data/revenue', a)) { add(f.rev, r.ym, r.mkt); f.revAt[r.ym] ||= state('revenue').at[r.ym] || rg; }
    for (const r of fund('data/fund', 'valuation', a)) add(f.val, r.d.slice(0, 7), r.mkt);
    const fg = gen(`data/fund/financials/${a}.status.json`); for (const r of fund('data/fund', 'financials', a)) { const k = `${r.y}Q${r.q}`; add(f.fin, k, r.mkt); f.finAt[k] ||= state('financials').at[k] || fg; }
    f.divAt[a] = state('dividends').at[a] || gen(`data/fund/dividends/${a}.status.json`);
  }
  f.groupsAt = state('groups').at.all || J('data/groups/status.json', {}).fetched || null;
  return f;
}
const node = (...a) => { console.log('$ node ' + a.map(x => path.isAbsolute(x) ? path.relative('.', x) : x).join(' ')); const r = spawnSync(process.execPath, a, { stdio: 'inherit' }); return r.status === 0; };
const fresh = src => { const d = path.join(WORK, path.basename(src)); fs.rmSync(d, { recursive: true, force: true }); fs.cpSync(src, d, { recursive: true }); return d; };
const cp = (a, b, ...fs_) => { fs.mkdirSync(b, { recursive: true }); for (const f of fs_) if (fs.existsSync(path.join(a, f))) fs.copyFileSync(path.join(a, f), path.join(b, f)); };
const capture = (out, ...a) => { const r = spawnSync(process.execPath, a, { encoding: 'utf8', maxBuffer: 1 << 28 }); fs.writeFileSync(out, (r.stdout || '') + (r.stderr || '')); return r.status === 0; };
const CRASH = { bad: ['抓取程式中途停掉（看上面的 log）'], info: [] };

const DO = {
  revenue({ period: ym }) {
    const y = ym.slice(0, 4), w = fresh('data/revenue'), base = 'data/revenue';
    if (!node(`${T}/revenue_fetch.mjs`, 'fetch', y, y, w, '--months', ym, '--base', base)) return CRASH;
    const o = rev(base, y), n = rev(w, y), pm = prevYM(ym), st = J(`${w}/${y}.status.json`, {});
    const v = V.revenue(o, n, ym, rev(base, pm.slice(0, 4)), (st.failed || []).filter(x => x.startsWith(ym)));
    if (!v.bad.length) cp(w, base, `${y}.csv`, `${y}.status.json`); return v;
  },
  valuation({ period: ym }) {
    const y = ym.slice(0, 4), w = fresh('data/fund'), base = 'data/fund';
    if (!node(`${T}/fund/fetch.mjs`, 'valuation', y, y, '--freq', 'month', '--out', w, '--budget', '60')) return CRASH;
    const o = fund(base, 'valuation', y), st = J(`${w}/valuation/${y}.status.json`, {}), pm = prevYM(ym);
    const n = fund(w, 'valuation', y), oth = r => r.d.slice(0, 7) === ym || o.some(x => x.d === r.d); // 同時補了別的月份時，只看這個月＋原有的
    const v = V.valuation(o, n.filter(oth), ym, [...fund(base, 'valuation', pm.slice(0, 4))], [...(st.failed || []), ...(st.todo || [])].filter(x => x.startsWith(ym)));
    if (v.bad.length) return v;
    // 只把這個月併進舊檔（別的月份由它自己的檢查決定）
    const m = new Map([...o, ...n.filter(r => r.d.slice(0, 7) === ym)].map(r => [r.d + r.code, r]));
    fs.mkdirSync(`${base}/valuation`, { recursive: true });
    fs.writeFileSync(`${base}/valuation/${y}.csv.gz`, F.gz(F.toCSV([...m.values()].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.code < b.code ? -1 : 1)), F.VAL_COLS)));
    cp(`${w}/valuation`, `${base}/valuation`, `${y}.status.json`); return v;
  },
  financials({ period: k }) {
    const [y, q] = k.split('Q'), w = fresh('data/fund'), base = 'data/fund';
    if (!node(`${T}/fund/fetch.mjs`, 'financials', y, y, '--q', q, '--out', w, '--budget', '60')) return CRASH;
    const py = q === '1' ? +y - 1 : +y, pq = q === '1' ? '4' : String(+q - 1), st = J(`${w}/financials/${y}.status.json`, {});
    const v = V.financials(fund(base, 'financials', y), fund(w, 'financials', y), k, fund(base, 'financials', py).filter(r => r.q === pq), [...(st.failed || []), ...(st.todo || [])]);
    if (!v.bad.length) cp(`${w}/financials`, `${base}/financials`, `${y}.csv.gz`, `${y}.status.json`); return v;
  },
  dividends({ period: y, since }) {
    const w = fresh('data/fund'), base = 'data/fund';
    if (!node(`${T}/fund/fetch.mjs`, 'dividends', y, y, '--since', since, '--out', w, '--budget', '60')) return CRASH;
    const st = J(`${w}/dividends/${y}.status.json`, {});
    const v = V.dividends(fund(base, 'dividends', y), fund(w, 'dividends', y), y, since, TODAY, [...(st.failed || []), ...(st.todo || [])]);
    if (!v.bad.length) cp(`${w}/dividends`, `${base}/dividends`, `${y}.csv.gz`, `${y}.status.json`); return v;
  },
  groups() {
    const w = fresh('data/groups'), web = path.join(WORK, 'web-groups'), rep = path.join(WORK, 'groups-check.txt'); fs.rmSync(web, { recursive: true, force: true });
    if (!node(`${T}/groups/fetch.mjs`, 'fetch', '--out', w, '--force', '--budget', '45')) return CRASH;
    if (!node(`${T}/groups/fetch.mjs`, 'build', '--out', w, '--web', web)) return CRASH;
    const ok = capture(rep, `${T}/groups/check.mjs`, w, web); console.log(fs.readFileSync(rep, 'utf8'));
    const v = V.groups(J('data/groups/bycode.json'), J(`${w}/bycode.json`), J('data/groups/chains.json'), J(`${w}/chains.json`), J(`${w}/status.json`, {}).fail || []);
    if (!ok) v.bad.push(...fs.readFileSync(rep, 'utf8').split('\n').filter(l => l.includes('✗')).map(l => l.trim()));
    if (!v.bad.length) { fs.cpSync(w, 'data/groups', { recursive: true }); fs.cpSync(web, 'web/data/groups', { recursive: true }); fs.copyFileSync(rep, 'data/groups/check.txt'); } return v;
  },
};

const f0 = facts(), tasks = plan(TODAY, f0, PARTS);
console.log(`今天（台北）${TODAY}；檢查 ${PARTS.join('、')}`); if (!tasks.length) console.log('沒有新的一期要抓');
for (const t of tasks) console.log(`要抓：${t.part} ${t.period}${t.since ? `（${t.since} 起）` : ''}——${t.why}`);
if (DRY) process.exit(0);

let err = 0; const done = new Set(), rep = {}, gh = process.env.GITHUB_ACTIONS === 'true';
for (const t of tasks) {
  let v; try { v = DO[t.part](t); } catch (e) { v = { bad: ['程式錯誤：' + e.message], info: [] }; }
  const nm = `${t.part} ${t.period}`, good = !v.bad.length, soft = !good && v.early;
  const line = `${good ? '✓ 更新' : soft ? '… 還沒報齊，下個排程日再試（保留舊資料）' : '✗ 檢查沒過，保留舊資料'} ${nm}（${t.why}）\n${[...v.bad.map(x => '    原因：' + x), ...v.info.map(x => '    ' + x)].join('\n')}`;
  console.log(line); (rep[t.part] ||= []).push(line);
  if (good) { done.add(t.part); const s = state(t.part); s.at[t.part === 'groups' ? 'all' : t.period] = TODAY; fs.mkdirSync(CHK, { recursive: true }); fs.writeFileSync(`${CHK}/${t.part}.json`, JSON.stringify(s, null, 1) + '\n'); }
  else { if (!soft) err++; if (gh) console.log(`::${soft ? 'warning' : 'error'}::${nm}：${v.bad.join('；')}`); }
}
// 衍生指標與整體檢查報告（沿用各資料夾原本的 check.txt）
if (done.has('revenue')) capture('data/revenue/check.txt', `${T}/revenue_check.mjs`, 'data/revenue', '--hist', 'web/hist');
if (['valuation', 'financials', 'dividends'].some(p => done.has(p))) {
  if ((done.has('financials') || done.has('dividends')) && !node(`${T}/fund/build.mjs`, 'data/fund')) { err++; console.log('::error::衍生指標計算失敗（tools/fund/build.mjs）'); }
  capture('data/fund/check.txt', `${T}/fund/check.mjs`, 'data/fund');
}
for (const [p, ls] of Object.entries(rep)) { fs.mkdirSync(CHK, { recursive: true }); fs.writeFileSync(`${CHK}/${p}.txt`, `${TODAY} 自動更新（${p}）\n${ls.join('\n')}\n`); }
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${TODAY} ${PARTS.join('、')}\n\n\`\`\`\n${Object.values(rep).flat().join('\n') || '沒有新的一期要抓'}\n\`\`\`\n`);
process.exit(err ? 1 : 0);
