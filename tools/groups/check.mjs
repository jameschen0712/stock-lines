// 產業鏈族群資料檢查：node tools/groups/check.mjs [data/groups] [web/data/groups] [--min-chains 20] [--min-cos 800]
//   硬性（不過就結束碼 1）：產業鏈數、公司數夠多；代號都是 4 碼；bycode 和 chains 一致；網站檔和 chains 一致、每個代號都有名稱、檔案夠小
//   提醒（只印出來）：有沒有細項（例 ASIC、矽晶圓）、幾個常見名稱找不找得到、2330 在不在半導體、和上一版比少很多
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const argv = process.argv.slice(2), pos = argv.filter(a => !a.startsWith('--') && !/^\d+$/.test(a));
const flag = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : +argv[i + 1]; };
const OUT = pos[0] || 'data/groups', WEB = pos[1] || 'web/data/groups';
const MINC = flag('min-chains', 20), MINCO = flag('min-cos', 800);
let bad = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) bad++; }, note = m => console.log('  ・' + m);
const J = f => JSON.parse(fs.readFileSync(f, 'utf8'));
let C, B, W;
try { C = J(path.join(OUT, 'chains.json')); B = J(path.join(OUT, 'bycode.json')); W = J(path.join(WEB, 'chain.json')); }
catch (e) { console.log('讀不到資料檔：' + e.message); process.exit(1); }
console.log(`產業鏈族群資料（${C.d}，來源 ${C.src}）`);
const chains = C.chains, subs = chains.flatMap(c => c.subs.map(s => ({ ...s, chain: c.name }))), codes = Object.keys(B.by);
ok(chains.length >= MINC, `產業鏈 ${chains.length} 條（至少 ${MINC}）`);
ok(codes.length >= MINCO, `公司 ${codes.length} 家（至少 ${MINCO}）`);
ok(chains.every(c => c.subs.length), `每條產業鏈都有子產業${chains.filter(c => !c.subs.length).map(c => '：' + c.name).join('')}`);
ok(codes.every(c => /^\d{4}$/.test(c)), '代號都是 4 碼');
{ const pairs = new Set(); for (const s of subs) for (const c of s.codes) pairs.add(c + '|' + s.chain + '|' + s.name);
  const pb = new Set(); for (const c of codes) for (const g of B.by[c].g) pb.add(c + '|' + g.chain + '|' + g.sub);
  ok(pairs.size === pb.size && [...pairs].every(x => pb.has(x)), `bycode 和 chains 一致（${pb.size} 筆對應）`); }
{ const nm = new Map(W.nm.split('|').map(x => [x.slice(0, 4), x.slice(4)]));
  ok(W.s.length === subs.length && W.s.every((x, i) => x[1] === subs[i].name && x[5] === [...subs[i].codes].sort().join(',')), `網站檔子產業 ${W.s.length} 個，和 chains 一致`);
  ok(W.s.every(x => x[3] === -1 || (x[3] >= 0 && x[3] < W.s.length && W.s[x[3]][0] === x[0])), '細項的上層都在同一條產業鏈');
  ok(codes.every(c => nm.has(c)), '網站檔每個代號都有名稱');
  const raw = fs.statSync(path.join(WEB, 'chain.json')).size, g = zlib.gzipSync(fs.readFileSync(path.join(WEB, 'chain.json'))).length;
  ok(g < 150 * 1024, `網站檔 ${(raw / 1024).toFixed(0)} KB、gzip 後 ${(g / 1024).toFixed(0)} KB（上限 150 KB）`);
  const per = codes.map(c => B.by[c].g.length).sort((a, b) => a - b);
  note(`每家公司的標籤數：中位數 ${per[per.length >> 1]}、最多 ${per.at(-1)}（${codes.find(c => B.by[c].g.length === per.at(-1))}）`); }
const leaves = subs.filter(s => s.parent);
note(leaves.length ? `細項（節點底下再分）${leaves.length} 個，例：${leaves.slice(0, 12).map(s => `${s.parent}›${s.name}`).join('、')}` : '沒有細項：標籤只到節點層（例「IC設計」，沒有「ASIC」）——平台版面可能和預期不同，請看 data/groups/probe/');
for (const w of ['矽晶圓', '被動元件', 'ASIC', 'IC設計', '散熱', '伺服器']) { const f = subs.filter(s => s.name.includes(w)); note(`名稱含「${w}」：${f.length ? f.slice(0, 4).map(s => `${s.chain}›${s.name}(${s.codes.length})`).join('、') : '沒有'}`); }
for (const c of ['2330', '2454', '6488', '2327']) note(`${c} ${B.by[c] ? B.by[c].name + '：' + B.by[c].g.map(g => g.sub).join('、') : '不在資料裡'}`);
note(`2330 在半導體產業鏈：${B.by['2330'] && B.by['2330'].g.some(g => g.chain.includes('半導體')) ? '是' : '否'}`);
console.log(bad ? `\n${bad} 項沒通過` : '\n全部通過'); process.exit(bad ? 1 : 0);
