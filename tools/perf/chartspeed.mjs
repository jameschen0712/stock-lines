// K 線圖開圖速度（本機假網站，不是線上）：從按下去到「圖畫出來」、到「接上即時價」
//   PERF_NOW=2026-12-21T10:30 node tools/perf/chartspeed.mjs <網站根目錄> [次數=5] [cold|hot]   cold＝伺服器邊緣快取是冷的（舊版每一檔約 0.6 秒）、hot＝剛剛有人看過（約 0.1 秒）
//   情境：自選股頁點第一檔 → 看 1.5 秒按下一檔 ×3 → 連按下一檔 3 次（隔 0.25 秒）→ 上一檔 → 關掉再開第一檔 → 重新整理頁面再開同一檔；另外單獨開 K 線圖頁（沒看過、看過）
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import path from 'node:path'; import { startMock, SESSION_INIT, SITE, CODES, NET } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), RUNS = +(process.argv[3] || 5), EDGE = process.argv[4] || 'cold'; const net = { ...NET }; const m = await startMock({ root, net });
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] }); const med = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? Math.round(s[(s.length - 1) >> 1]) : NaN; };
const PROBE = `(() => { if (/chart/.test(location.pathname)) { window.__ev = []; let last = ''; const f = () => { try { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'), cv = document.querySelector('#cv'); if (t && l) { const code = (t.textContent.match(/[0-9A-Z]{4,}/) || [''])[0], on = l.classList.contains('hidden') && cv && cv.width > 0 && !(+cv.style.opacity < 1 && cv.style.opacity !== '') && document.querySelector('#title .px'), fin = !document.querySelector('#asof');
    const k = on ? code + (fin ? '|f' : '|p') : ''; if (k !== last) { last = k; if (k) window.__ev.push([k, Date.now()]); } } } catch (e) { } requestAnimationFrame(f); }; requestAnimationFrame(f); }
  addEventListener('click', () => { (window.top.__ck = window.top.__ck || []).push(Date.now()); }, true); })();`;
const OUT = {}; const put = (k, v) => (OUT[k] = OUT[k] || []).push(v);
async function wait(p, code, t0, to = 15000) { const end = Date.now() + to; for (;;) { const f = p.frames().find(f => /\/chart/.test(new URL(f.url()).pathname)); const ev = f ? await f.evaluate(() => window.__ev || []).catch(() => []) : []; const A = ev.filter(e => e[1] >= t0 - 1 && e[0].startsWith(code + '|')); const fin = A.find(e => e[0].endsWith('f')); if (fin) { return [A[0][1] - t0, fin[1] - t0]; } if (Date.now() > end) return [NaN, NaN]; await new Promise(r => setTimeout(r, 20)); } }
for (const [prof, o] of [['手機', { w: 375, h: 740, cpu: 4, rtt: 80, bw: 10e6 }], ['桌機', { w: 1280, h: 850, cpu: 1, rtt: 20, bw: 50e6 }]]) { Object.assign(net, { rtt: o.rtt, bw: o.bw });
  for (let run = 0; run < RUNS; run++) {
    const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: o.w, height: o.h }, isMobile: o.w < 600, hasTouch: o.w < 600 }); await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(PROBE);
    const mk = async () => { const p = await ctx.newPage(); p.on('pageerror', e => console.error('JS 錯誤', e.message)); const c = await ctx.newCDPSession(p); await c.send('Emulation.setCPUThrottlingRate', { rate: o.cpu }); return p; }; const tap = (p, s) => o.w < 600 ? p.tap(s) : p.click(s); const clk = p => p.evaluate(() => window.__ck.at(-1));
    { const p = await mk(); await p.goto(SITE + '/chart.html#' + CODES[7]); await p.waitForTimeout(3000); await p.close(); } // 來過一次：程式檔、股票清單在瀏覽器裡
    const warm = async L => { if (EDGE === 'hot') await Promise.all(L.map(c => m.warmLines(`code=${c}&tf=d&z=1`))); };
    { m.clearEdge(); await warm([CODES[400]]); const p = await mk(); const t = Date.now(); await p.goto(SITE + '/chart.html#' + CODES[400]); const r = await wait(p, CODES[400], t); put(`${prof}｜單獨開 K 線圖頁（沒看過的）`, r); await p.close();
      m.clearEdge(); await warm([CODES[400]]); const p2 = await mk(); const t2 = Date.now(); await p2.goto(SITE + '/chart.html#' + CODES[400]); put(`${prof}｜單獨開 K 線圖頁（看過的）`, await wait(p2, CODES[400], t2)); await p2.close(); }
    const p = await mk(); await p.goto(SITE + '/watch.html'); await p.waitForSelector('.lrow[data-code]'); await p.waitForTimeout(6000); const L = await p.$$eval('.lrow[data-code]', a => a.map(x => x.dataset.code)); m.clearEdge(); await warm(L);
    await tap(p, `.lrow[data-code="${L[0]}"] .lc1, .lrow[data-code="${L[0]}"]`); let t = await clk(p); put(`${prof}｜開第一檔`, await wait(p, L[0], t)); await p.waitForTimeout(1500);
    for (let k = 1; k <= 3; k++) { await tap(p, '[data-sv=next]'); t = await clk(p); put(`${prof}｜換下一檔（看 1.5 秒後）`, await wait(p, L[k], t)); await p.waitForTimeout(1500); }
    for (let k = 4; k <= 6; k++) { await tap(p, '[data-sv=next]'); t = await clk(p); if (k < 6) await p.waitForTimeout(250); } put(`${prof}｜連按下一檔 3 次，最後那檔`, await wait(p, L[6], t)); await p.waitForTimeout(1500);
    await tap(p, '[data-sv=prev]'); t = await clk(p); put(`${prof}｜上一檔`, await wait(p, L[5], t)); await p.waitForTimeout(800);
    m.clearEdge(); await warm(L); await tap(p, '[data-sv=x]'); await p.waitForTimeout(25000 / 25); await tap(p, `.lrow[data-code="${L[0]}"]`); t = await clk(p); put(`${prof}｜第二次開同一檔`, await wait(p, L[0], t)); await p.close();
    { m.clearEdge(); await warm(L); const q = await mk(); await q.goto(SITE + '/watch.html'); await q.waitForSelector('.lrow[data-code]'); await q.waitForTimeout(5000); await tap(q, `.lrow[data-code="${L[2]}"]`); t = await clk(q); put(`${prof}｜重新整理頁面後開看過的`, await wait(q, L[2], t)); await q.close(); }
    await ctx.close(); } }
console.log(JSON.stringify(Object.fromEntries(Object.entries(OUT).map(([k, v]) => [k, [med(v.map(x => x[0])), med(v.map(x => x[1]))]])), null, 1)); await b.close(); await m.close(); process.exit(0);
