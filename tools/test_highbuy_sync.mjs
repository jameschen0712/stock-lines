// 高檔買點提醒（shared/highbuy.js）：網頁用的 web/highbuy.js 必須和伺服器那份一模一樣（網頁讀不到 shared/），字和門檻也檢查一次
//   node tools/test_highbuy_sync.mjs
import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const a = fs.readFileSync(new URL('../shared/highbuy.js', import.meta.url), 'utf8'), b = fs.readFileSync(new URL('../web/highbuy.js', import.meta.url), 'utf8');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
ok(a === b, 'web/highbuy.js 和 shared/highbuy.js 一模一樣');
const H = require('../shared/highbuy.js');
ok(H.HIGH === 0.3 && !H.is(0.2999) && H.is(0.3) && H.is(0.35) && !H.is(null) && !H.is(NaN), '門檻：收盤 ≥ 季線 × 1.30');
ok(H.tag(0.3512) === '高檔 +35%' && H.tag(0.2) === '' && H.tag(0.3) === '高檔 +30%', `短版標籤：${H.tag(0.3512)}`);
ok(H.text(0.42) === '高檔買點：收盤已高於季線 42%（30% 以上）。2016–2026 回測，這類買點約每 4–5 筆就有 1 筆賠超過 20%（一般買點不到 1/15），但賺 50% 以上的大贏家也是一般的 2 倍多，平均報酬不輸一般買點（約 +4% 對 +3%）。提早賣回測反而更差，照規則操作；買之前先確認能承受較大的回檔。', '完整說明照研究報告的字');
// 盤中換算：前 59 天平均 b59、現價 p → 季線＝(59·b59＋p)/60；和直接用 60 天收盤算一樣
{ const C = Array.from({ length: 59 }, (_, i) => 100 + i * 0.3), p = 150, m = (C.reduce((x, y) => x + y, 0) + p) / 60, b59 = C.reduce((x, y) => x + y, 0) / 59;
  ok(H.live(p, b59) === H.ratio(p, m), `盤中換算和含今天的季線相同（${H.live(p, b59)}）`); }
ok(/data-hbtip="35"/.test(H.chip(0.351)) && H.chip(0.1) === '', '網頁小標籤：高檔才有');
console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
