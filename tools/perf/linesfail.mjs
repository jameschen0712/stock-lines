// K 線讀取失敗（Cloudflare 回 503、沒有 X-Fn）：不能留著上一檔的圖；要顯示「讀取失敗」＋「重試」；預讀失敗不污染；背景輪詢暫停
//   node --import ./tools/perf/fakeclock.mjs tools/perf/linesfail.mjs <網站根目錄> [輸出資料夾=/tmp/linesfail]
//   1. 自選股打開 K 線彈窗（StockViewer），第一檔正常 → 下一檔：伺服器一直回 503 → 圖清空、標題「讀取失敗：伺服器暫時忙碌（503，Cloudflare 擋下）」＋重試按鈕，沒有上一檔的價格
//   2. 伺服器恢復 → 按「重試」→ 畫出這一檔
//   3. 預讀（下一檔）碰到 503 → 之後真的按到那一檔時重新讀、畫出正確的那一檔
//   4. 收到 Cloudflare 式錯誤後，背景輪詢（wlive）先停（10 秒內不再送）
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startMock, SESSION_INIT, SITE, WATCH, STATIC } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/linesfail';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
STATIC.on = false; // 測「退回伺服器算」那條路（還沒有靜態行情檔）又碰到伺服器 503；瀏覽器自己算的各種失敗在 browsercalc.mjs
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.setItem('tf', 'd'); } catch (e) { } });
const p = await ctx.newPage(); const errs = [];
p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource|status of 503/.test(c.text())) errs.push(c.text()); });
const frame = () => p.frames().find(f => /chart\.html/.test(f.url()));
const state = () => frame().evaluate(() => ({ title: document.querySelector('#title').textContent, loading: !document.querySelector('#loading').classList.contains('hidden'), retry: !!document.querySelector('#retryLoad'), px: (document.querySelector('#title .px') || {}).textContent || '', cv: document.querySelector('#cv').style.opacity }));
const until = async (f, to = 20000) => { const end = Date.now() + to; while (Date.now() < end) { try { if (await f()) return true; } catch (e) { } await p.waitForTimeout(50); } return false; };
await p.goto(`${SITE}/watch.html`); await p.waitForSelector('.lrow[data-code]', { timeout: 30000 }); await p.waitForTimeout(1500);
const L = await p.evaluate(() => [...document.querySelectorAll('.lrow[data-code]')].map(a => a.dataset.code).filter((c, i, A) => A.indexOf(c) === i));
const [c0, c1, c2] = L; ok(L.length >= 3, `自選股名單 ${L.length} 檔（${c0}、${c1}、${c2}）`);
// 1. 第一檔正常；之後 c1 一直 503（包含預讀）
m.setFail(u => u.pathname === '/api/lines' && u.searchParams.get('code') === c1 ? 503 : null);
await p.evaluate(([c, L]) => StockViewer.open(c, L.map(code => ({ code }))), [c0, L]);
ok(await until(async () => frame() && (await state()).title.includes(c0) && !(await state()).loading), `打開 ${c0}：畫出來`);
const px0 = (await state()).px;
await p.tap('.sv [data-sv=next]');
ok(await until(async () => (await state()).retry), '下一檔讀不到：出現「重試」按鈕');
const s1 = await state(); await p.screenshot({ path: `${OUT}/fail.png` });
ok(s1.title.includes(c1) && s1.title.includes('讀取失敗') && /Cloudflare/.test(s1.title), `標題：${s1.title.replace(/\s+/g, ' ').slice(0, 80)}`);
ok(!s1.px && !s1.title.includes(c0), `沒有留著上一檔（${c0}）的價格 ${px0}`);
ok(await frame().evaluate(() => { const c = document.querySelector('#cv'), g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; const s = new Set(); for (let i = 0; i < d.length; i += 4 * 97) s.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return s.size <= 2; }), '圖已清空（畫布只剩底色）');
ok(m.fails.filter(u => u.includes('code=' + c1)).length >= 3, `自動重試後才放棄（${m.fails.filter(u => u.includes('code=' + c1)).length} 次請求）`);
// 2. 恢復後按重試
m.setFail(null); await frame().click('#retryLoad');
ok(await until(async () => { const s = await state(); return s.title.includes(c1) && !s.loading && !!s.px && !s.retry; }), `伺服器恢復、按重試：畫出 ${c1}`);
// 3. 預讀 c2 失敗（503），之後恢復；按下一檔要畫出 c2（不能用到失敗的預讀，也不能是 c1 的圖）
m.setFail(u => u.pathname === '/api/lines' && u.searchParams.get('code') === c2 ? 503 : null);
await p.evaluate(c => LinesAPI.prefetch(window.__sb, c, { tf: 'd' }), c2); await p.waitForTimeout(300); m.setFail(null);
await p.tap('.sv [data-sv=next]');
ok(await until(async () => { const s = await state(); return s.title.includes(c2) && !s.loading && !!s.px; }), `預讀失敗過的 ${c2}：按下一檔時重新讀、畫出正確的一檔`);
await p.screenshot({ path: `${OUT}/ok.png` });
// 4. Cloudflare 式錯誤後背景輪詢暫停
await p.tap('.sv [data-sv=x]');
const n0 = m.log.filter(x => /\/api\/wlive/.test(x.url || '')).length;
m.setFail(u => u.pathname === '/api/wlive' ? 503 : null);
await p.evaluate(() => window.__liveForce && 0); // 等輪詢自己打到
const hit = await until(async () => m.fails.some(u => u.includes('/api/wlive')), 15000);
if (hit) { const t = Date.now(); const k0 = m.fails.filter(u => u.includes('/api/wlive')).length; await p.waitForTimeout(8000);
  const k1 = m.fails.filter(u => u.includes('/api/wlive')).length; ok(k1 === k0, `wlive 收到 Cloudflare 503 後 8 秒內沒有再送（${k0}→${k1}）；apiBusy ${JSON.stringify(await p.evaluate(() => ({ n: apiBusy.n, wait: Math.round((apiBusy.until - Date.now()) / 1000) })))}`); }
else ok(true, '（現在不是盤中，wlive 不輪詢，略過）');
ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''}`);
await b.close(); await m.close();
console.log(fails ? `\n${fails} 項失敗` : '\n全部通過'); process.exit(fails ? 1 : 0);
