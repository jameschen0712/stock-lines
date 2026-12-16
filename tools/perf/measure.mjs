// 量測：雷達「今日買點」名單出現／週三線全部補齊、點開 K 線圖到畫出、下一檔、關掉再開另一檔
//   node tools/perf/measure.mjs <網站根目錄（含 web/、functions/）> [次數=3]
// 手機 375px、CPU 降速 4 倍、4G（見 mock.mjs）。每一輪都是新的瀏覽器資料夾，先逛一次（暖 HTTP 快取、股票清單），再量。
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { startMock, SESSION_INIT } from './mock.mjs';
const root = process.argv[2] || process.cwd(), RUNS = +(process.argv[3] || 3);
const m = await startMock({ root });
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const med = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };
const R = {};
const put = (k, v) => (R[k] = R[k] || []).push(v);
async function newPage() {
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(SESSION_INIT); const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|ERR_|net::/.test(c.text())) errs.push(c.text()); });
  const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let inflight = 0, lastDone = 0; const isApi = u => /\/api\/(lines|brkbatch)/.test(u);
  p.on('request', r => { if (isApi(r.url())) inflight++; });
  const done = r => { if (isApi(r.url())) { inflight--; lastDone = Date.now(); } };
  p.on('requestfinished', done); p.on('requestfailed', done);
  return { ctx, p, errs, net: () => ({ inflight, lastDone }), reset: () => { inflight = 0; lastDone = 0; } };
}
const chartReady = async (p, code, t0, to = 30000) => { const end = Date.now() + to;
  while (Date.now() < end) { const f = p.frames().find(f => /chart\.html/.test(f.url()));
    if (f) { const ok = await f.evaluate(c => { const t = document.querySelector('#title .cd'), l = document.querySelector('#loading'); return !!(t && t.textContent.includes(c) && l && l.classList.contains('hidden') && document.querySelector('#cv').width > 0); }, code).catch(() => false); if (ok) return Date.now() - t0; }
    await new Promise(r => setTimeout(r, 15)); } return NaN; };
for (let run = 0; run < RUNS; run++) {
  for (const edge of ['cold', 'hot']) {
    const { ctx, p, errs, net, reset } = await newPage();
    // 暖身：逛一次雷達和個股走勢（瀏覽器快取、股票清單），之後才量
    await p.goto('https://localhost:8443/radar.html'); await p.waitForSelector('#brkNote .bwrap', { timeout: 30000 }); await p.waitForTimeout(500);
    await p.goto('https://localhost:8443/chart.html#2169'); await p.waitForSelector('#title .cd', { timeout: 30000 }); await p.waitForTimeout(300);
    await p.goto('about:blank'); if (edge === 'cold') m.resetEdge(); else { /* hot：剛剛別人讀過（邊緣快取熱） */ }
    if (edge === 'hot') { const q = await newPage(); await q.p.goto('https://localhost:8443/radar.html'); await q.p.waitForSelector('#brkNote .bwrap'); await q.p.waitForTimeout(12000); await q.ctx.close(); }
    reset(); const t0 = Date.now(); await p.goto('https://localhost:8443/radar.html');
    await p.waitForSelector('#brkNote .bwrap, #brkNote .hrow', { timeout: 30000 }); put(`radar_list_${edge}`, Date.now() - t0);
    let tFull = NaN; for (let k = 0; k < 1200; k++) { const txt = await p.textContent('#brkNote'); const n = net();
      if (!/確認買點是不是早就過了|還在檢查/.test(txt) && n.inflight === 0 && n.lastDone > 0 && !/讀取即時價中/.test(txt)) { tFull = Math.max(n.lastDone, Date.now() - 0) - t0; break; } await p.waitForTimeout(25); }
    if (!Number.isFinite(tFull)) console.error('full?', net(), (await p.textContent('#brkNote')).slice(0, 200));
    put(`radar_full_${edge}`, tFull);
    put(`radar_rows_${edge}`, await p.locator('#brkNote .bwrap').count());
    await p.waitForTimeout(edge === 'cold' ? 2500 : 2500); // 使用者看名單的時間（新版會在這時候暖好 K 線圖）
    // 點開第一檔
    const codes = await p.$$eval('#brkNote .bwrap', a => a.map(x => x.dataset.bw));
    if (edge === 'cold') m.resetEdge(); else await Promise.all([codes[0], codes[1], codes[Math.min(5, codes.length - 1)]].map(c => m.warmLines(`code=${c}&tf=d&z=1`)));
    let t1 = Date.now(); await p.tap(`#brkNote .bwrap[data-bw="${codes[0]}"] .brow`); put(`open1_${edge}`, await chartReady(p, codes[0], t1));
    await p.waitForTimeout(1500);
    t1 = Date.now(); await p.tap('.sv [data-sv=next]'); put(`next_${edge}`, await chartReady(p, codes[1], t1));
    await p.waitForTimeout(300); await p.tap('.sv [data-sv=x]'); await p.waitForTimeout(800);
    const c3 = codes[Math.min(5, codes.length - 1)]; t1 = Date.now(); await p.tap(`#brkNote .bwrap[data-bw="${c3}"] .brow`); put(`open2_${edge}`, await chartReady(p, c3, t1));
    put(`errs_${edge}`, errs.length); if (errs.length) console.error(errs.slice(0, 5));
    await ctx.close();
  }
}
const reqs = m.log.filter(x => !x.internal);
console.log(JSON.stringify(Object.fromEntries(Object.entries(R).map(([k, v]) => [k, { med: med(v), all: v }]))));
await b.close(); await m.close(); process.exit(0);
