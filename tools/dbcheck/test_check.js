// 資料庫檢查的離線測試（假資料＋假資料庫，不連網）：node tools/dbcheck/test_check.js
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process'); const { compare, text } = require('./check2026');
const D = ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'], mkt = { 1101: 'TWSE', 2330: 'TWSE', 5347: 'TPEx', 6488: 'TPEx' }, A = Object.keys(mkt), S = (...x) => new Set(x.map(String)), ch = (...x) => new Map(x.map(c => [String(c), [1, 1]]));
const cal = { TWSE: D, TPEx: D }, off = Object.fromEntries(D.map(d => [d, { TWSE: S(1101, 2330), TPEx: S(5347, 6488) }]));
const R = compare({ cal, mkt, idx: new Set(D.slice(0, 3)), official: off, db: { [D[0]]: S(...A), [D[1]]: S(1101, 2330), [D[2]]: S(2330, 5347, 6488), [D[3]]: S(...A), '2026-01-09': S(2330) }, chips: { [D[0]]: ch(...A), [D[1]]: ch(...A), [D[2]]: ch(5347, 6488), [D[3]]: new Map([...ch(1101, 2330), ['5347', [1, 0]], ['6488', [1, 0]]]) } });
assert.deepEqual(R.missDays, { TWSE: [], TPEx: [D[1]] }); assert.deepEqual(R.extraDays, ['2026-01-09']); assert.deepEqual(R.missIndex, [D[3]]); assert.deepEqual(R.missStocks['1101'], [D[2]]); assert.deepEqual(R.gaps['1101'], [D[2]]); assert.equal(R.gaps['5347'], undefined);
assert.deepEqual(R.chipsMissDays, { TWSE: [D[2]], TPEx: [] }); assert.ok(R.chipsLow.some(x => x[0] === D[3] && x[2] === '融資融券' && x[1] === 'TPEx'));
const t = text(R, cal, { year: '2026', at: 'x', official: true }); assert.match(t, /上櫃日線缺整天：1 天：2026-01-06/); assert.match(t, /1101（1 天）2026-01-07/); assert.doesNotMatch(t, /5347（1 天）/); console.log('ok 比對與報告');
// 原始碼只准 GET，而且不碰寫入工具
const src = fs.readFileSync(path.join(__dirname, 'check2026.js'), 'utf8'); assert.doesNotMatch(src, /method: '(POST|PATCH|PUT|DELETE)'|updater\/db/); console.log('ok 只有 GET');
// 假資料庫走完整流程：1000 筆分頁、輸出沒有金鑰和網址
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-')), fake = path.join(tmp, 'fake.js');
fs.writeFileSync(fake, `const n0=Date.now;const sh=Date.parse('2026-01-20T04:00:00Z')-n0();Date.now=()=>n0()+sh;
const codes=Array.from({length:1500},(_,i)=>String(1101+i));
globalThis.fetch=async(u,o={})=>{if((o.method||'GET')!=='GET')throw new Error('寫入');const x=new URL(u),t=x.pathname.split('/').pop(),q=x.searchParams;if(x.host!=='secret-host.example')throw new Error('連到別的網站 '+x.host);if(!['prices','chips','stocks','index_daily'].includes(t))throw new Error(t);
let r=t==='stocks'?codes.map((c,i)=>({code:c,market:i%2?'TPEx':'TWSE'})):t==='index_daily'?[]:q.get('d')==='eq.2026-01-07'?[]:codes.map(c=>({code:c,fi:1,mb:1}));const a=+q.get('offset');return new Response(JSON.stringify(r.slice(a,a+1000)))};`);
const r = spawnSync(process.execPath, ['-r', fake, path.join(__dirname, 'check2026.js'), '--official', '0', '--out', tmp], { encoding: 'utf8', env: { ...process.env, SUPABASE_URL: 'https://secret-host.example', SUPABASE_SERVICE_KEY: 'SECRETKEY123' } });
assert.equal(r.status, 0, r.stdout + r.stderr); const out = r.stdout + r.stderr + fs.readFileSync(path.join(tmp, 'db2026.txt'), 'utf8') + fs.readFileSync(path.join(tmp, 'db2026.json'), 'utf8');
assert.doesNotMatch(out, /SECRETKEY|secret-host/); assert.match(out, /上市日線缺整天：1 天：2026-01-07/); assert.match(out, /2026-01-05 750 750｜750 750 750 750/); fs.rmSync(tmp, { recursive: true, force: true }); console.log('ok 假資料庫完整流程（分頁、沒有金鑰）');
