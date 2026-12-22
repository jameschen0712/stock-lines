// 自動更新的離線測試：node tools/auto/test_auto.mjs（約 1 分鐘，不連網）
//   1. 用假日期算每個排程日會抓哪一期（plan.mjs）；2. 假網站走完整流程（run.mjs：抓 → 檢查 → 覆蓋或保留舊檔）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { plan, financialCps } from './plan.mjs';
import * as F from '../fund/lib.mjs';
import { fromCSV } from '../revenue_lib.mjs';
let n = 0; const t = (nm, fn) => { fn(); n++; console.log('ok', nm); };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

// ---------- 1. 排程日 → 抓哪一期 ----------
const RUN_DAYS = (() => { const y = fs.readFileSync(path.join(ROOT, '.github/workflows/auto-data.yml'), 'utf8'), m = /cron: '(\d+) (\d+) ([\d,]+) \* \*'/.exec(y); assert.ok(m, '讀得到 cron'); assert.ok(+m[1] % 30 !== 0, '離開整點和半點'); assert.ok(+m[2] < 16, 'UTC 日期＝台北日期'); return m[3].split(',').map(Number); })();
// 從 2026-12-22 的狀態開始模擬：每個排程日照計畫抓（都成功），記下做了什麼；skip＝這幾天 GitHub 沒觸發
function simulate(from, to, skip = []) {
  const Y = { L: 1, O: 1 }, f = { rev: { '2026-10': Y, '2026-11': Y, '2026-09': Y }, revAt: { '2026-09': '2026-12-16', '2026-10': '2026-12-16', '2026-11': '2026-12-16' }, val: { '2026-09': Y, '2026-10': Y, '2026-11': Y },
    fin: Object.fromEntries(['2025Q2', '2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3'].map(k => [k, Y])), finAt: Object.fromEntries(['2025Q2', '2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3'].map(k => [k, '2026-12-17'])), divAt: { 2025: '2026-12-17', 2026: '2026-12-17' }, groupsAt: '2026-12-21' };
  const log = {};
  for (let d = from; d <= to; d = F.addDays(d, 1)) { if (!RUN_DAYS.includes(+d.slice(8)) || skip.includes(d)) continue;
    for (const x of plan(d, f)) { (log[d] ||= []).push(`${x.part} ${x.period}${x.since ? '@' + x.since : ''}`);
      if (x.part === 'revenue') { f.rev[x.period] = Y; f.revAt[x.period] = d; } if (x.part === 'valuation') f.val[x.period] = Y; if (x.part === 'financials') { f.fin[x.period] = Y; f.finAt[x.period] = d; } if (x.part === 'dividends') f.divAt[x.period] = d; if (x.part === 'groups') f.groupsAt = d; } }
  return log;
}
t('2026-12-22～2027-12-31 每個排程日抓的期別', () => {
  const g = simulate('2026-12-22', '2027-12-31');
  if (process.argv.includes('--show')) for (const [d, a] of Object.entries(g)) console.log('   ', d, a.join('、'));
  assert.deepEqual(g['2026-12-25'], ['revenue 2026-11']);
  assert.deepEqual(g['2027-01-01'], ['valuation 2026-12']);
  assert.deepEqual(g['2027-01-02'], ['dividends 2026@2026-12']);
  assert.deepEqual(g['2027-01-08'], ['groups 2027-01']);
  assert.deepEqual(g['2027-01-11'], ['revenue 2026-12']); assert.deepEqual(g['2027-01-17'], ['revenue 2026-12']); assert.equal(g['2027-01-25'], undefined);
  assert.deepEqual(g['2027-02-02'], ['dividends 2027@2027-01']); assert.deepEqual(g['2027-03-02'], ['dividends 2027@2027-02']);
  assert.deepEqual(g['2027-04-01'], ['valuation 2027-03', 'financials 2026Q4']); assert.ok(g['2027-04-08'].includes('financials 2026Q4'));
  assert.deepEqual(['05-16', '05-20', '06-02'].map(d => g['2027-' + d].filter(x => /fin/.test(x)).join()), Array(3).fill('financials 2027Q1'));
  assert.deepEqual(['08-16', '08-20', '09-02'].map(d => g['2027-' + d].filter(x => /fin/.test(x)).join()), Array(3).fill('financials 2027Q2'));
  assert.deepEqual(['11-16', '11-20', '12-02'].map(d => g['2027-' + d].filter(x => /fin/.test(x)).join()), Array(3).fill('financials 2027Q3'));
  const all = Object.values(g).flat(), c = p => all.filter(x => x.startsWith(p)).length;
  assert.deepEqual([c('revenue'), c('valuation'), c('dividends'), c('groups'), c('financials')], [25, 12, 12, 12, 11]);
});
t('排程整次跳過 → 下一個排程日補上', () => {
  const g = simulate('2026-12-22', '2027-02-28', ['2027-01-01', '2027-01-02', '2027-01-11', '2027-01-17']);
  assert.deepEqual(g['2027-01-05'], ['valuation 2026-12', 'dividends 2026@2026-12']); assert.deepEqual([g['2027-01-16'], g['2027-01-20']], [['revenue 2026-12'], ['revenue 2026-12']]);
});
t('公告期限還沒過不抓', () => { const g = plan('2027-01-10', { rev: {}, revAt: {}, val: {}, fin: {}, finAt: {}, divAt: {}, groupsAt: null }, ['revenue']); assert.ok(!g.some(x => x.period === '2026-12')); });
t('季報檢查日', () => assert.deepEqual(financialCps(2027, 2), ['2027-08-15', '2027-08-20', '2027-09-02']));

// ---------- 2. 假網站走完整流程 ----------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-'));
const setup = () => { fs.rmSync(TMP, { recursive: true, force: true }); for (const d of ['revenue', 'fund', 'groups']) fs.cpSync(path.join(ROOT, 'data', d), path.join(TMP, 'data', d), { recursive: true }); fs.cpSync(path.join(ROOT, 'web/data/groups'), path.join(TMP, 'web/data/groups'), { recursive: true }); trim(); };
// 真實資料之後會一直長：切回 2026-11／2026Q3／2026-12-16 的狀態，測試才不會過期
function trim() {
  const R = path.join(TMP, 'data/revenue'), D = path.join(TMP, 'data/fund');
  fs.writeFileSync(`${R}/2026.csv`, fs.readFileSync(`${R}/2026.csv`, 'utf8').split('\n').filter(l => !/^\w+,2026-12,/.test(l)).join('\n')); const st = JSON.parse(fs.readFileSync(`${R}/2026.status.json`)); st.generated = '2026-12-16T03:56:26Z'; delete st.months['2026-12']; fs.mkdirSync(`${TMP}/data/check/auto`, { recursive: true }); fs.writeFileSync(`${TMP}/data/check/auto/revenue.json`, '{"at":{"2026-11":"2026-12-25"}}'); fs.writeFileSync(`${R}/2026.status.json`, JSON.stringify(st));
  const cut = (p, cols, keep) => { const f = `${D}/${p}/2026.csv.gz`; fs.writeFileSync(f, F.gz(F.toCSV(F.fromCSV(F.gunz(fs.readFileSync(f))).filter(keep), cols))); const s = `${D}/${p}/2026.status.json`, j = JSON.parse(fs.readFileSync(s)); j.generated = '2026-12-17T05:00:00Z'; fs.writeFileSync(s, JSON.stringify(j)); };
  cut('valuation', F.VAL_COLS, r => r.d < '2026-12'); cut('financials', F.FIN_COLS, r => +r.q < 4); cut('dividends', F.DIV_COLS, r => r.exd < '2026-12-17');
  for (const p of ['valuation', 'financials', 'dividends']) for (const x of ['csv.gz', 'status.json']) fs.rmSync(`${D}/${p}/2027.${x}`, { force: true }); fs.rmSync(`${R}/2027.csv`, { force: true }); fs.rmSync(`${R}/2027.status.json`, { force: true });
  const g = `${TMP}/data/groups/status.json`, j = JSON.parse(fs.readFileSync(g)); j.fetched = '2026-12-21'; fs.writeFileSync(g, JSON.stringify(j));
}
const run = (parts, day, mode = 'ok') => { const r = spawnSync(process.execPath, ['--import', path.join(ROOT, 'tools/auto/fake_net.mjs'), path.join(ROOT, 'tools/auto/run.mjs'), parts], { cwd: TMP, encoding: 'utf8', maxBuffer: 1 << 28,
  env: { ...process.env, GITHUB_STEP_SUMMARY: '', GITHUB_ACTIONS: '', NODE_OPTIONS: `--import=${path.join(ROOT, 'tools/auto/fake_net.mjs')}`, FAKE_TODAY: day, FAKE_MODE: mode, REV_GAP_MS: '1', REV_BACKOFF_MS: '1', FUND_GAP_MS: '1', FUND_BACKOFF_MS: '1', GROUPS_GAP_MS: '1', GROUPS_BACKOFF_MS: '1' } }); return { rc: r.status, out: r.stdout + r.stderr }; };
const fund = (p, y) => F.fromCSV(F.gunz(fs.readFileSync(`${TMP}/data/fund/${p}/${y}.csv.gz`))), rev = y => fromCSV(fs.readFileSync(`${TMP}/data/revenue/${y}.csv`, 'utf8'));
const bytes = f => fs.readFileSync(path.join(TMP, f)).toString('base64');
const need = (r, re) => { if (!re.test(r.out)) { console.log(r.out.slice(-4000)); assert.fail('輸出沒有 ' + re); } };
setup();
t('月營收 2027-01-11：補進 2026-12，其他月份不變；再跑一次就略過；17 日再補', () => {
  const o = rev(2026); let r = run('revenue', '2027-01-11'); assert.equal(r.rc, 0, r.out); const a = rev(2026), m = a.filter(x => x.ym === '2026-12');
  assert.equal(m.length, o.filter(x => x.ym === '2026-11').length); assert.deepEqual(a.filter(x => x.ym !== '2026-12'), o); assert.equal(m[0].pub, '2027-01-10');
  const s = JSON.parse(fs.readFileSync(`${TMP}/data/revenue/2026.status.json`)); assert.ok(s.months['2026-01'] && s.months['2026-12'] && s.names['2330']);
  need(run('revenue', '2027-01-11'), /沒有新的一期/); need(run('revenue', '2027-01-17'), /✓ 更新 revenue 2026-12（補晚報/); need(run('revenue', '2027-01-25'), /沒有新的一期/);
});
t('月營收 只回一半公司 → 保留舊檔、算「還沒報齊」；數字對不上 → 錯誤', () => {
  setup(); const b = bytes('data/revenue/2026.csv'); let r = run('revenue', '2027-01-11', 'short'); assert.equal(r.rc, 0); need(r, /還沒報齊/); assert.equal(bytes('data/revenue/2026.csv'), b);
  assert.match(fs.readFileSync(`${TMP}/data/check/auto/revenue.txt`, 'utf8'), /不到上個月/); r = run('revenue', '2027-01-11', 'wrong'); assert.equal(r.rc, 1); need(r, /對不起來/); assert.equal(bytes('data/revenue/2026.csv'), b);
});
t('估值 2027-01-01：抓到 2026-12-31；一半 → 不覆蓋', () => {
  const b = bytes('data/fund/valuation/2026.csv.gz'); let r = run('valuation', '2027-01-01', 'short'); assert.equal(r.rc, 1); assert.equal(bytes('data/fund/valuation/2026.csv.gz'), b);
  const o = fund('valuation', 2026); r = run('valuation', '2027-01-01'); assert.equal(r.rc, 0, r.out); const a = fund('valuation', 2026); assert.deepEqual(a.filter(x => x.d < '2026-12'), o); assert.deepEqual([...new Set(a.filter(x => x.d >= '2026-12').map(x => x.d))], ['2026-12-31']);
});
t('季報 2027-04-01：補進 2026Q4，前三季不變；一半 → 不覆蓋', () => {
  const o = fund('financials', 2026), b = bytes('data/fund/financials/2026.csv.gz'); let r = run('financials', '2027-04-01', 'short'); need(r, /還沒報齊/); assert.equal(bytes('data/fund/financials/2026.csv.gz'), b);
  r = run('financials', '2027-04-01'); assert.equal(r.rc, 0, r.out); const a = fund('financials', 2026); assert.deepEqual(a.filter(x => x.q !== '4'), o); assert.equal(a.filter(x => x.q === '4').length, o.filter(x => x.q === '3').length); assert.equal(a.find(x => x.code === '2330' && x.q === '4').avail, '2027-04-01');
  // 補晚報：新表少一半 → 舊值留著
  r = run('financials', '2027-04-08', 'short'); assert.equal(r.rc, 0, r.out); assert.deepEqual(fund('financials', 2026), a);
});
t('除權息 2027-01-02：只抓 2026-12 起；變少 → 不覆蓋', () => {
  const o = fund('dividends', 2026), b = bytes('data/fund/dividends/2026.csv.gz'); let r = run('dividends', '2027-01-02', 'short'); assert.equal(r.rc, 1, r.out); assert.equal(bytes('data/fund/dividends/2026.csv.gz'), b);
  r = run('dividends', '2027-01-02'); assert.equal(r.rc, 0, r.out); const a = fund('dividends', 2026); assert.deepEqual(a.filter(x => x.exd < '2026-12'), o.filter(x => x.exd < '2026-12')); assert.ok(a.some(x => x.code === '2330' && x.exd === '2026-12-30'));
});
t('產業鏈 2027-01-08：正常更新；公司名單不見 → 不覆蓋、結束碼 1', () => {
  const b = bytes('data/groups/bycode.json'), w = bytes('web/data/groups/chain.json'); let r = run('groups', '2027-01-08', 'short'); assert.equal(r.rc, 1, r.out); assert.equal(bytes('data/groups/bycode.json'), b); assert.equal(bytes('web/data/groups/chain.json'), w);
  r = run('groups', '2027-01-08'); assert.equal(r.rc, 0, r.out); assert.equal(JSON.parse(fs.readFileSync(`${TMP}/data/groups/bycode.json`)).d, '2027-01-08');
});
fs.rmSync(TMP, { recursive: true, force: true }); console.log(`全部 ${n} 項通過`);
