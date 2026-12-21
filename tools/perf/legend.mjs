// K 線圖大盤線／26 日均線：圖例、線附近的說明框、「大盤線」「均線」開關（web/chart.js、web/chart.html）
//   node --import ./tools/perf/fakeclock.mjs tools/perf/legend.mjs <網站根目錄> [輸出資料夾=/tmp/legend]
//   1. 圖例兩條都寫清楚（線型小樣本）
//   2. 滑鼠移到線附近（手機點靠近線）出現一行說明；點空白處仍是看當天資料
//   3. 開關預設開、關掉後線不畫、記在 localStorage（重新整理還在）；StockViewer 彈窗內也有效、換股保留
//   375／1280 截圖（開／關）；沒有 JS 錯誤
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { startMock, SESSION_INIT, SITE } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/legend';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const C0 = m.plan.scan.find(r => !r[2])[0];

const ready = async (f, code, to = 15000) => { const end = Date.now() + to; while (Date.now() < end) {
  if (await f.evaluate(c => { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'); return !!(t && t.textContent.includes(c) && l && l.classList.contains('hidden')); }, code).catch(() => false)) return true; await new Promise(r => setTimeout(r, 30)); } return false; };
// 抓到畫圖的 Chart：包一層 draw，按兩次開關讓它重畫
const grab = async f => { await f.evaluate(() => { const d = Chart.prototype.draw; if (!d._w) { Chart.prototype.draw = function () { window.__kc = this; return d.apply(this, arguments); }; Chart.prototype.draw._w = 1; } });
  await f.click('#tfbar [data-mk="turn"]'); await f.click('#tfbar [data-mk="turn"]'); await f.waitForFunction(() => !!window.__kc); };
// 找線上一點（附近沒有標記，_hitAt 會回這條線）；k='blank' 找離兩條線都遠、也沒有標記的點
const findPt = (f, k) => f.evaluate(k => { const c = window.__kc, v = c.view, lay = c.lay, LN = c._lines || {}, ys = c._ys;
  const r = c.cv.getBoundingClientRect();
  for (let i = v.b - 8; i > v.a + 3; i--) { const x = lay.x0 + (i - v.a + 0.5) * v.bw;
    if (k !== 'blank') { const y = LN[k] && LN[k][i]; if (y == null) continue; const h = c._hitAt({ x, y }, true); if (h && h.k === k) return { x: r.left + x, y: r.top + y, i }; }
    else for (let y = ys.m0 + 10; y < ys.m1 - 10; y += 6) { const far = ['idx', 'ma'].every(q => !LN[q] || LN[q][i] == null || Math.abs(LN[q][i] - y) > 25); if (far && !c._hitAt({ x, y }, true)) return { x: r.left + x, y: r.top + y, i }; } }
  return null; }, k);
const tip = p => p.evaluate(() => { const e = document.querySelector('.ctip'); return e && e.style.display !== 'none' ? e.textContent : ''; });
const btnOn = (f, k) => f.$eval(`#tfbar [data-mk="${k}"]`, e => e.classList.contains('on'));

for (const WD of [375, 1280]) {
  console.log(`K 線圖（${WD}px）`);
  const mob = WD < 600;
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: mob ? 760 : 900 }, isMobile: mob, hasTouch: mob });
  await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(() => { try { localStorage.setItem('tf', 'd'); } catch (e) { } });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });
  await p.goto(`${SITE}/chart.html#` + C0); ok(await ready(p, C0), `打開 ${C0}`);
  await p.evaluate(() => localStorage.removeItem('chartMarks2')); await p.reload(); await ready(p, C0); await grab(p);
  const lg = await p.textContent('.legend');
  ok(lg.includes('大盤（加權指數，只看形狀，和右邊刻度無關）') && lg.includes('26 日均線（這檔股票）'), '圖例：大盤線、26 日均線兩條都寫清楚');
  ok(await btnOn(p, 'idx') && await btnOn(p, 'ma'), '「大盤線」「均線」開關預設開');
  ok(await p.evaluate(() => !!(__kc._lines.idx && __kc._lines.ma)), '兩條線都有畫');
  await p.screenshot({ path: `${OUT}/on_${WD}.png`, fullPage: true });
  // 線附近的說明
  await p.$eval('#cv', e => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
  for (const [k, want] of [['ma', '26 日均線（這檔股票）'], ['idx', '大盤線（加權指數）']]) { const pt = await findPt(p, k); if (!pt) { ok(false, `找不到 ${k} 線上的點`); continue; }
    if (mob) await p.touchscreen.tap(pt.x, pt.y); else await p.mouse.move(pt.x, pt.y); await p.waitForTimeout(250);
    const t = await tip(p); ok(t.includes(want), `${mob ? '點' : '滑到'}${k === 'ma' ? '均線' : '大盤線'}附近：${t.slice(0, 60)}`);
    await p.screenshot({ path: `${OUT}/tip_${k}_${WD}.png` }); }
  // 點空白處：看當天資料（不是說明框）
  { const pt = await findPt(p, 'blank'); if (mob) await p.touchscreen.tap(pt.x, pt.y); else { await p.mouse.move(pt.x, pt.y); await p.mouse.click(pt.x, pt.y); } await p.waitForTimeout(250);
    ok(!(await tip(p)) && await p.evaluate(i => __kc.pick === i, pt.i), `點空白處：沒有說明框、換成那天的資料（第 ${pt.i} 根）`); }
  // 關掉
  await p.click('#tfbar [data-mk="idx"]'); await p.click('#tfbar [data-mk="ma"]'); await p.waitForTimeout(200);
  ok(!(await btnOn(p, 'idx')) && !(await btnOn(p, 'ma')) && await p.evaluate(() => !__kc._lines.idx && !__kc._lines.ma), '關掉後兩條線都不畫');
  { ok(await p.evaluate(() => { const c = __kc, v = c.view, lay = c.lay; for (let i = v.a; i < v.b; i++) for (let y = c._ys.m0; y < c._ys.m1; y += 2) { const h = c._lineAt({ x: lay.x0 + (i - v.a + 0.5) * v.bw, y }, true); if (h) return false; } return true; }), '關掉後線附近不再出說明'); }
  await p.screenshot({ path: `${OUT}/off_${WD}.png`, fullPage: true });
  await p.reload(); await ready(p, C0); ok(!(await btnOn(p, 'idx')) && !(await btnOn(p, 'ma')), '重新整理後開關狀態還在（localStorage）');
  // StockViewer 彈窗：狀態共用、換股保留
  await p.goto(`${SITE}/radar.html`); await p.waitForSelector('#brkNote .bwrap'); await p.waitForTimeout(1500);
  const codes = await p.$$eval('#brkNote .bwrap', a => a.map(x => x.dataset.bw));
  await p.evaluate(L => StockViewer.open(L[0], L.map(c => ({ code: c, name: '測試' + c }))), codes.slice(0, 3));
  const fr = () => p.frames().find(f => /chart\.html/.test(f.url()));
  { const end = Date.now() + 10000; while (!fr() && Date.now() < end) await p.waitForTimeout(50); }
  ok(await ready(fr(), codes[0]), `彈窗打開 ${codes[0]}`); await grab(fr());
  ok(!(await btnOn(fr(), 'idx')) && !(await btnOn(fr(), 'ma')) && await fr().evaluate(() => !__kc._lines.idx && !__kc._lines.ma), '彈窗裡也是關的（線沒畫）');
  await fr().click('#tfbar [data-mk="ma"]'); await p.waitForTimeout(200);
  ok(await fr().evaluate(() => !__kc._lines.idx && !!__kc._lines.ma), '彈窗裡打開均線：只畫均線');
  await p.screenshot({ path: `${OUT}/viewer_ma_${WD}.png` });
  if (mob) await p.tap('.sv [data-sv=next]'); else await p.click('.sv [data-sv=next]'); ok(await ready(fr(), codes[1]), `下一檔 → ${codes[1]}`); await p.waitForTimeout(300);
  ok(!(await btnOn(fr(), 'idx')) && await btnOn(fr(), 'ma') && await fr().evaluate(() => !__kc._lines.idx && !!__kc._lines.ma), '換股後開關狀態保留');
  await fr().click('#tfbar [data-mk="idx"]'); await p.waitForTimeout(200);
  ok(await fr().evaluate(() => !!(__kc._lines.idx && __kc._lines.ma)), '彈窗裡兩條都打開');
  ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.join(' | ') : ''));
  await ctx.close();
}
await b.close(); await m.close();
console.log(fails ? `${fails} 項沒過` : `全部通過（截圖在 ${OUT}）`); process.exit(fails ? 1 : 0);
