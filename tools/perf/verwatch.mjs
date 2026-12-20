// 網站改版提醒（web/verwatch.js、functions/api/ver.js）檢查：本機假網站，/api/ver 用攔截換版本
//   node tools/perf/verwatch.mjs <網站根目錄> [輸出資料夾=/tmp/verwatch]
//   1. /api/ver：版本＝所有頁面 HTML 的雜湊（假 ASSETS），同樣的 HTML 版本相同、改了 ?v= 版本就變；拿不到 HTML 回 null
//   2. 每一頁都有載入 verwatch.js；版本沒變不顯示；版本變了（分頁回到前景）頂端出現「網站有新版本，點這裡更新」，不自動重新整理；點了才重新整理
//   3. 版本已經不同時，新出現的錯誤訊息後面加「（網站已更新，重新整理就會好）」；JS 例外會立刻再問一次版本
//   4. K 線圖視窗（?embed=1 的 iframe）裡不顯示；375／1280 截圖；沒有 JS 錯誤
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startMock, SESSION_INIT } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/verwatch';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

console.log('/api/ver');
const VER = await import(pathToFileURL(path.join(root, 'functions/api/ver.js')).href);
const PAGES = fs.readdirSync(path.join(root, 'web')).filter(f => f.endsWith('.html'));
let edit = '';
const ASSETS = { fetch: async u => { u = new URL(u); let p = u.pathname; if (p === '/') p = '/index';
  if (p.endsWith('.html')) return new Response('', { status: 308, headers: { location: p.slice(0, -5) } });
  const f = path.join(root, 'web', p.slice(1) + '.html'); if (!fs.existsSync(f)) return new Response('', { status: 404 });
  return new Response(fs.readFileSync(f, 'utf8') + (p === '/paper' ? edit : '')); } };
const v1 = await VER.version({ ASSETS }, 'https://x.test/api/ver'), v1b = await VER.version({ ASSETS }, 'https://x.test/api/ver');
edit = '<script src="paper.js?v=新的"></script>'; const v2 = await VER.version({ ASSETS }, 'https://x.test/api/ver');
ok(/^[0-9a-f]{16}$/.test(v1) && v1 === v1b && v2 !== v1, `同樣的 HTML 版本相同（${v1}），改了 ?v= 就變（${v2}）`);
ok(await VER.version({}, 'https://x.test/') === null && await VER.version({ ASSETS: { fetch: async () => new Response('', { status: 404 }) } }, 'https://x.test/') === null, '拿不到 HTML 回 null（前端就不提醒）');
const R = await (await VER.onRequestGet({ request: new Request('https://x.test/api/ver'), env: { ASSETS } })).json(); ok(R.v && 'sha' in R, `GET /api/ver → ${JSON.stringify(R)}`);
const REDIR = PAGES.filter(f => /location\.replace\(/.test(fs.readFileSync(path.join(root, 'web', f), 'utf8'))); // 只負責轉址的舊網址（buy.html → 雷達今日買點）不用載入
ok(PAGES.filter(f => !REDIR.includes(f)).every(f => /<script src="verwatch\.js\?v=[^"]+"><\/script>/.test(fs.readFileSync(path.join(root, 'web', f), 'utf8'))), `每一頁都有載入 verwatch.js（${PAGES.length - REDIR.length} 頁${REDIR.length ? `；${REDIR.join('、')} 只負責轉址，不用` : ''}）`);

const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] }); const errs = [];
for (const WD of [375, 1280]) {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 800 }, isMobile: WD < 600, hasTouch: WD < 600 });
  await ctx.addInitScript(SESSION_INIT);
  const S = { v: 'aaa', n: 0 }; await ctx.route('**/api/ver', r => { S.n++; r.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ v: S.v }) }); });
  const p = await ctx.newPage(); p.on('pageerror', e => { if (!/測試用的例外/.test(e.message)) errs.push(`[${WD}] pageerror ${e.message}`); }); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource|測試用的例外/.test(c.text())) errs.push(`[${WD}] ${c.text()}`); });
  await p.goto('https://localhost:8443/watch.html'); await p.waitForFunction(() => window.VerWatch && VerWatch._test.state().base === 'aaa', null, { timeout: 20000 });
  ok(!(await p.$('.vwbar')), `[${WD}] 版本沒變：沒有提醒`);
  // 錯誤訊息（版本還沒變）：不加註
  await p.evaluate(() => { const e = document.createElement('p'); e.className = 'err'; e.id = 'e1'; e.textContent = '讀取失敗：x is undefined'; document.body.appendChild(e); });
  // 網站更新了 → 分頁回到前景時問一次
  S.v = 'bbb'; const n0 = S.n;
  await p.evaluate(() => { VerWatch._test.setBase('aaa'); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForSelector('.vwbar', { timeout: 5000 }).catch(() => {});
  const t = await p.$eval('.vwbar', e => e.innerText).catch(() => '');
  ok(S.n > n0 && /網站有新版本/.test(t) && /點這裡更新/.test(t), `[${WD}] 版本變了：頂端出現「${t.replace(/\s+/g, ' ')}」`);
  ok(/網站已更新，重新整理就會好/.test(await p.$eval('#e1', e => e.textContent)), `[${WD}] 版本變了：畫面上原本的錯誤訊息加註`);
  await p.evaluate(() => { const e = document.createElement('p'); e.className = 'err'; e.id = 'e2'; e.textContent = '讀取失敗：Cannot read properties of undefined'; document.body.appendChild(e);
    const f = document.createElement('p'); f.className = 'err'; f.id = 'e3'; f.textContent = ''; document.body.appendChild(f); setTimeout(() => { f.textContent = '下單失敗：錯誤 500'; }, 50); });
  await p.waitForTimeout(300);
  ok(/重新整理就會好/.test(await p.$eval('#e2', e => e.textContent)) && /重新整理就會好/.test(await p.$eval('#e3', e => e.textContent)), `[${WD}] 新出現的錯誤訊息、之後才填字的錯誤訊息也加註`);
  ok(await p.evaluate(() => VerWatch.note('讀取失敗：x')) === '讀取失敗：x（網站已更新，重新整理就會好）', `[${WD}] VerWatch.note()`);
  // JS 例外：立刻再問、提醒改成「剛剛出錯是因為網站已經更新」
  await p.evaluate(() => setTimeout(() => { throw new Error('測試用的例外'); }, 0)); await p.waitForTimeout(400);
  const t2 = await p.$eval('.vwbar', e => e.innerText).catch(() => ''); ok(/剛剛出錯是因為網站已經更新/.test(t2), `[${WD}] JS 例外之後：「${t2.replace(/\s+/g, ' ')}」`);
  await p.screenshot({ path: `${OUT}/verwatch_${WD}.png` });
  // 不自動重新整理；按 × 關掉；點提醒才重新整理
  const nav0 = await p.evaluate(() => performance.getEntriesByType('navigation')[0].startTime + ':' + performance.timeOrigin);
  await p.waitForTimeout(500); ok(await p.evaluate(() => performance.getEntriesByType('navigation')[0].startTime + ':' + performance.timeOrigin) === nav0, `[${WD}] 不自動重新整理`);
  await p.click('.vwbar .vwx'); ok(!(await p.isVisible('.vwbar')), `[${WD}] 按 × 先關掉`);
  await p.evaluate(() => { document.querySelector('.vwbar').style.display = ''; });
  await Promise.all([p.waitForNavigation({ timeout: 15000 }), p.click('.vwbar span')]); ok(true, `[${WD}] 點提醒 → 重新整理`);
  // K 線圖視窗裡不顯示
  await p.goto('https://localhost:8443/chart.html?embed=1#2330'); await p.waitForTimeout(800); S.v = 'ccc';
  await p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); }); await p.waitForTimeout(500);
  ok(!(await p.$('.vwbar')), `[${WD}] K 線圖視窗（?embed=1）裡不顯示`);
  // 外層頁面＋K 線圖 iframe：外層顯示、iframe 裡不顯示
  await p.goto('https://localhost:8443/watch.html'); await p.waitForFunction(() => window.VerWatch && VerWatch._test.state().base, null, { timeout: 20000 });
  await p.evaluate(() => { const f = document.createElement('iframe'); f.id = 'vf'; f.src = 'chart.html?embed=1#2330'; f.style.cssText = 'width:300px;height:200px'; document.body.appendChild(f); });
  await p.waitForTimeout(1500); S.v = 'ddd'; await p.evaluate(() => { VerWatch._test.setBase('ccc'); return VerWatch.check(true); }); await p.waitForTimeout(300);
  const fr = p.frame({ url: /chart\.html\?embed=1/ });
  ok(await p.isVisible('.vwbar') && fr && !(await fr.$('.vwbar')) && await fr.evaluate(() => VerWatch.stale()), `[${WD}] 外層顯示提醒、K 線圖 iframe 裡不顯示（但知道版本已不同）`);
  await ctx.close();
}
ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
await b.close(); await m.close(); console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
