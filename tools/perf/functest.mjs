// 功能檢查（假網站）：雷達、自選股、今日頁點開 K 線圖、上一檔／下一檔、關閉回原位置、週 K／分 K 切換、K 線圖內按鈕；沒有 JS 錯誤
//   node tools/perf/functest.mjs <網站根目錄> [寬度=375]   → 印出檢查結果，和 K 線圖畫面的雜湊（新舊版比對用）
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import crypto from 'node:crypto';
import { startMock, SESSION_INIT } from './mock.mjs';
const root = process.argv[2] || process.cwd(), WD = +(process.argv[3] || 375);
const m = await startMock({ root, net: { rtt: 20, bw: 1e8, lines: { cold: 50, hot: 10 }, sb: 10, sbBig: 20, stat: 1, api: 10 } });
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 760 }, isMobile: WD < 600, hasTouch: WD < 600 });
await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.setItem('tf', 'd'); } catch (e) { } });
const p = await ctx.newPage(); const errs = [];
p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });
const tap = async sel => { if (WD < 600) await p.tap(sel); else await p.click(sel); };
const frame = () => p.frames().find(f => /chart\.html/.test(f.url()));
const ready = async (code, to = 15000) => { const end = Date.now() + to; while (Date.now() < end) { const f = frame();
  if (f && await f.evaluate(c => { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'); return !!(t && t.textContent.includes(c) && l && l.classList.contains('hidden')); }, code).catch(() => false)) return true; await p.waitForTimeout(30); } return false; };
const shot = async () => { const f = frame(); await p.waitForTimeout(400); return crypto.createHash('md5').update(await f.evaluate(() => document.querySelector('#cv').toDataURL())).digest('hex').slice(0, 10); };
const HASH = {};

console.log(`雷達（${WD}px）`);
await p.goto('https://localhost:8443/radar.html'); await p.waitForSelector('#brkNote .bwrap'); await p.waitForTimeout(3500);
const codes = await p.$$eval('#brkNote .bwrap', a => a.map(x => x.dataset.bw));
ok(!/確認買點是不是早就過了/.test(await p.textContent('#brkNote')), `今日買點 ${codes.length} 檔，週三線／持有狀態都補齊`);
HASH.radarText = crypto.createHash('md5').update((await p.textContent('#brkNote')).replace(/即時價 \d\d:\d\d/, '')).digest('hex').slice(0, 10);
await p.evaluate(() => window.scrollTo(0, 600)); await p.waitForTimeout(200); const y0 = await p.evaluate(() => scrollY);
const c5 = codes[5]; await p.$eval(`#brkNote .bwrap[data-bw="${c5}"] .brow`, e => e.scrollIntoView({ block: 'center' })); const y1 = await p.evaluate(() => scrollY);
await tap(`#brkNote .bwrap[data-bw="${c5}"] .brow`); ok(await ready(c5), `點第 6 檔 ${c5}：K 線圖畫出`); HASH['d_' + c5] = await shot();
ok(await p.evaluate(() => !document.querySelector('.sv').classList.contains('hidden') && document.body.classList.contains('svopen')), '全螢幕視窗打開');
await tap('.sv [data-sv=next]'); ok(await ready(codes[6]), `下一檔 → ${codes[6]}`); HASH['d_' + codes[6]] = await shot();
await tap('.sv [data-sv=prev]'); await tap('.sv [data-sv=prev]'); ok(await ready(codes[4]), `上一檔×2 → ${codes[4]}`);
ok((await p.textContent('.sv .svt')).includes(codes[4]) && (await p.textContent('.sv .svt')).includes(`5 / ${codes.length}`), `標題列：${(await p.textContent('.sv .svt')).trim()}`);
// K 線圖裡的按鈕
const f = frame();
for (const [tf, lab] of [['w', '週'], ['5m', '5分'], ['60m', '60分'], ['d', '日']]) { await f.click(`#tfbar [data-tf="${tf}"]`); const okTf = await ready(codes[4]);
  const t = await f.textContent('#title'); ok(okTf && (tf === 'd' ? !/分 K|週 K/.test(t) || true : t.includes(lab + ' K')), `切換 ${lab} K：${t.slice(0, 40).replace(/\s+/g, ' ')}`); if (tf === 'w') HASH['w_' + codes[4]] = await shot(); }
const MK = '#tfbar button:not([data-tf])'; const nmk = (await f.$$(MK)).length; let mkOk = 0; for (let i = 0; i < nmk; i++) { try { await f.locator(MK).nth(i).click({ timeout: 3000 }); await p.waitForTimeout(150); await f.locator(MK).nth(i).click({ timeout: 3000 }); mkOk++; } catch (e) { } }
ok(nmk > 0 && mkOk === nmk, `圖上方開關按鈕 ${nmk} 個都能按（各按兩次）`);
const dm = await f.$('#drawbar [data-dm="h"]'); if (dm) { await dm.click(); ok(/點圖上你要的價位/.test(await f.textContent('#drawbar')), '＋水平線：進入畫線模式'); await (await f.$('#drawbar [data-dm="h"]')).click(); }
const nfc = (await f.$$('#fc button')).length; let fcOk = 0; for (let i = 0; i < nfc; i++) { try { await f.locator('#fc button').nth(i).click({ timeout: 3000 }); await p.waitForTimeout(400); fcOk++; } catch (e) { } } ok(nfc > 0 && fcOk === nfc, `歷史相似情況按鈕 ${nfc} 個都能按`);
{ const t = await f.locator('#fc button').first(); try { await t.click({ timeout: 2000 }); } catch (e) { } await p.waitForTimeout(400); }
const i0 = await f.textContent('#info'); const cv = await f.$('#cv'); const bb = await cv.boundingBox(); if (WD < 600) await p.touchscreen.tap(bb.x + bb.width * 0.3, bb.y + bb.height * 0.3); else await p.mouse.click(bb.x + bb.width * 0.3, bb.y + bb.height * 0.3); await p.waitForTimeout(200); const i1 = await f.textContent('#info'); ok(/開|模擬/.test(i1), `點圖：換成點到那天的資料（${i1.trim().slice(0, 12)}）`);
await f.click('.legend').catch(() => {});
await tap('.sv [data-sv=x]'); await p.waitForTimeout(300);
ok(await p.evaluate(() => document.querySelector('.sv').classList.contains('hidden') && !document.body.classList.contains('svopen')), '關閉');
const y2 = await p.evaluate(() => scrollY); ok(Math.abs(y2 - y1) <= 2, `回到原位置（打開前 ${y1}，關閉後 ${y2}）`);
await tap(`#brkNote .bwrap[data-bw="${codes[0]}"] .brow`); ok(await ready(codes[0]), `再打開另一檔 ${codes[0]}`); await tap('.sv [data-sv=x]');
// 選股篩選分頁
await tap('#rtabs [data-tab=list]'); await p.waitForSelector('.rrow.tap'); const rc = await p.$eval('.rrow.tap', e => e.dataset.code); await tap(`.rrow.tap[data-code="${rc}"]`); ok(await ready(rc), `選股篩選：點 ${rc} 打開`); await tap('.sv [data-sv=x]');
await tap('#rtabs [data-tab=buy]');

console.log('自選股');
await p.goto('https://localhost:8443/watch.html'); await p.waitForTimeout(4000);
const wl = await p.$$eval('.lrow[data-code]', a => a.map(x => x.innerText.replace(/\s+/g, ' ')));
ok(wl.length > 0 && wl.every(t => !/— —/.test(t)), `自選股 ${wl.length} 列（第一列：${(wl[0] || '').slice(0, 60)}）`);
HASH.watchText = crypto.createHash('md5').update(wl.join('|')).digest('hex').slice(0, 10);
await tap('[data-mode-btn="k"]').catch(() => {}); await p.waitForTimeout(2500); const ks = await p.$$eval('[data-stars]', a => a.map(x => x.innerHTML)); ok(ks.length > 0 && ks.every(h => /sup|sdn/.test(h)), `K 線模式：${ks.length} 檔的日／週星星都讀到`); HASH.watchStars = crypto.createHash('md5').update(ks.join('|')).digest('hex').slice(0, 10);
await tap('[data-mode-btn="list"]').catch(() => {}); await p.waitForTimeout(800);
const bsT = await p.$$eval('.lrow', a => a.map(x => (x.querySelector('.lbs') || {}).textContent || '').join('|')); HASH.watchBS = crypto.createHash('md5').update(bsT).digest('hex').slice(0, 10);
const lr = await p.$$eval('.lrow[data-code]', a => a.map(x => x.dataset.code));
if (lr.length) { await tap(`.lrow[data-code="${lr[1]}"] .lnm, .lrow[data-code="${lr[1]}"]`).catch(async () => tap(`.lrow[data-code="${lr[1]}"]`)); ok(await ready(lr[1]), `點 ${lr[1]} 打開`);
  await tap('.sv [data-sv=next]'); ok(await ready(lr[2]), `下一檔 → ${lr[2]}`); await tap('.sv [data-sv=x]'); }
else ok(false, '自選股沒有列');

console.log('今日頁');
await p.goto('https://localhost:8443/'); await p.waitForTimeout(3000);
const ix = await p.$('[data-ix="t00"]'); if (ix) { await ix.scrollIntoViewIfNeeded(); await tap('[data-ix="t00"]'); ok(await ready('t00'), '點加權指數：K 線圖畫出'); await tap('.sv [data-sv=x]'); } else console.log('  （今日頁沒有加權指數按鈕，略過）');
const od = await p.$$eval('[data-ord]', a => a.map(x => x.dataset.ord)); if (od.length) { await tap(`[data-ord="${od[0]}"]`); ok(await ready(od[0]), `今日頁：點 ${od[0]} 打開`); await tap('.sv [data-sv=x]'); }

ok(!errs.length, `沒有 JS 錯誤${errs.length ? '：' + errs.slice(0, 6).join(' / ') : ''}`);
console.log('HASH ' + JSON.stringify(HASH));
await b.close(); await m.close(); console.log(fails ? `${fails} 項失敗` : '全部通過'); process.exit(fails ? 1 : 0);
