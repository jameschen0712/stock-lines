// 每一頁「慢在哪裡」：首次有內容、可操作的時間，和每個請求的開始／耗時／大小／在等誰（本機假網站，不是線上）
//   node tools/perf/pageload.mjs <網站根目錄> <輸出.md> [次數=3]
//   手機：375px、CPU 降速 4 倍、4G（RTT 80ms、10Mbps，見 mock.mjs 的 NET）；桌機：1280px、不降速、RTT 20ms、50Mbps。瀏覽器已經來過（HTTP 快取熱），伺服器邊緣快取是冷的
//   假時間：PERF_NOW=2026-12-21T10:30（盤中）
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs'; import path from 'node:path';
import { startMock, SESSION_INIT, SITE, EXTRA, WATCH, NET, CODES, series } from './mock.mjs';
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/browsercalc/baseline.md', RUNS = +(process.argv[4] || 3), COLD = process.env.COLD === '1', ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; // COLD：行情靜態檔不在瀏覽器裡（第一次來）
const net = { ...NET }; const m = await startMock({ root, net });
const HOLD = WATCH.slice(0, 8);
EXTRA.positions = HOLD.map((c, i) => ({ id: i + 1, user_id: 'u1', code: c, name: '測試' + c, shares: 1000, buy_price: series(c).at(-30).c, buy_date: series(c).at(-30).d, note: '導師', rule: null, sell_date: null }));
EXTRA.settings = [{ user_id: 'u1', cash: 500000, mentor: true }];
EXTRA.vt_accounts = [{ id: 1, user_id: 'u1', email: 'u@test', season: 1, start_cash: 1000000, cash: 300000, started_at: '2026-11-01T00:00:00Z', active: true, start_ix: 9000 }];
EXTRA.vt_positions = HOLD.map(c => ({ account_id: 1, user_id: 'u1', code: c, name: '測試' + c, shares: 1000, cost: Math.round(series(c).at(-30).c * 1000), signal: 'none', first_buy: series(c).at(-30).d }));
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
// 每頁：[名稱, 網址, 首次有內容, 全部補齊]
const PAGES = [['今日', '/', () => { const e = document.querySelector('#brief'); return !!e && e.textContent.trim().length > 20 && !/把脈中/.test(e.textContent); }, () => window.__t != null && /行情 \d/.test(document.querySelector('#status').textContent)],
  ['雷達', '/radar.html', () => !!document.querySelector('#brkNote .bwrap, #brkNote .hrow'), () => { const t = document.querySelector('#brkNote').textContent; return !!document.querySelector('#brkNote .bwrap') && !/還在檢查|確認買點是不是早就過了|讀取即時價中/.test(t) && /即時價/.test(t); }],
  ['自選股', '/watch.html', () => !!document.querySelector('.lrow, .buyc'), () => { const L = [...document.querySelectorAll('.lrow')]; return L.length > 0 && !/上次看的/.test(document.querySelector('#status').textContent) && L.every(e => !/☆/.test(e.textContent)); }],
  ['模擬投資', '/paper.html', () => !!document.querySelector('.phc'), () => { const L = [...document.querySelectorAll('.phc')], P = document.querySelector('#pbuy'); return L.length > 0 && L.every(e => !/☆/.test(e.textContent)) && !!P && !!P.querySelector('[data-pbf], [data-pbc], .pbr, .brow, button') && !/還在|讀取|確認中|檢查/.test((P.querySelector('.count') || P).textContent.slice(0, 200)); }],
  ['K 線圖', '/chart.html#' + CODES[300], () => !!document.querySelector('#title .px'), () => !!document.querySelector('#title .px') && !document.querySelector('#asof')]];
const med = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? Math.round(s[Math.floor((s.length - 1) / 2)]) : NaN; };
const L = []; const say = s => { L.push(s); };
say(`# 各頁讀取量測（${process.env.PERF_LABEL || path.basename(root)}）`, '');
say('**本機假網站量的，不是線上**（這個環境連不到 stock-lines.pages.dev）。瀏覽器快取熱、伺服器邊緣快取冷；/api/lines 冷 600ms、其他 /api 40ms、資料庫 60～150ms 是假網站設定的固定延遲。每格是 ' + RUNS + ' 次的中位數（毫秒，從開始載入算）。'); say('');
const SUM = [], DET = [];
const PROF = process.env.PROF; for (const [prof, o] of [['手機', { w: 375, h: 740, cpu: 4, rtt: 80, bw: 10e6 }], ['桌機', { w: 1280, h: 850, cpu: 1, rtt: 20, bw: 50e6 }]].filter(x => !PROF || x[0] === PROF)) {
  Object.assign(net, { rtt: o.rtt, bw: o.bw });
  for (const [name, url, ready, full] of PAGES) { if (ONLY && !ONLY.includes(name)) continue;
    const A = { fcp: [], content: [], full: [], tti: [], lt: [], n: [], api: [], kb: [] }; let REQ = null;
    const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: o.w, height: o.h }, isMobile: o.w < 600, hasTouch: o.w < 600 });
    await ctx.addInitScript(SESSION_INIT); await ctx.addInitScript(`window.__lt=[];try{new PerformanceObserver(l=>{for(const e of l.getEntries())window.__lt.push([e.startTime,e.duration])}).observe({type:'longtask',buffered:true})}catch(e){}
      window.__rd=${ready.toString()};window.__fl=${full.toString()};window.__t=null;window.__t2=null;window.__WL=${JSON.stringify(m.plan.strat.near.brkAll.map(z => z[0]).slice(0, 300))};const __k=()=>{try{if(window.__t==null&&document.body&&window.__rd())window.__t=performance.now();if(window.__t!=null&&window.__t2==null&&window.__fl())window.__t2=performance.now()}catch(e){}if(window.__t2==null)requestAnimationFrame(__k)};requestAnimationFrame(__k);`);
    { const p = await ctx.newPage(); await p.goto(SITE + url); await p.waitForTimeout(COLD ? 2500 : 9000); if (!COLD) await p.evaluate(async () => { const a = window.LinesAPI; if (a && a.list && a.local && window.__sb) { const L = [...new Set([...document.querySelectorAll('[data-bw],[data-held],[data-pbc]')].map(e => e.dataset.bw || e.dataset.held || e.dataset.pbc).concat(window.__WL || []))]; await a.batch(__sb, L, { tf: 'd', n: 5 }, () => { }); } }); /* 手機：名單上的歷史檔已經在背景下載好（平常要來兩三次） */ await p.close(); }
    for (let k = 0; k < RUNS; k++) {
      m.clearEdge(); const p = await ctx.newPage(); if (COLD) { const q = await ctx.newPage(); await q.goto(SITE + '/help.html'); await q.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); for (const k of ['lcVer', 'lcIx', 'wsnap']) localStorage.removeItem(k); }); await q.close(); } const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: o.cpu });
      const reqs = []; p.on('requestfinished', r => reqs.push(r)); p.on('requestfailed', r => reqs.push(r));
      await p.goto(SITE + url); await p.waitForFunction('window.__t!=null', null, { timeout: 40000 }).catch(() => { }); await p.waitForFunction('window.__t2!=null', null, { timeout: 25000 }).catch(() => { }); await p.waitForTimeout(1500);
      const E = await p.evaluate(() => ({ t: window.__t, t2: window.__t2, lt: window.__lt, fcp: (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime, o: performance.timeOrigin }));
      // 可操作：有內容之後、最後一個長工作（>50ms）結束，而且後面 1 秒沒有長工作
      let tti = E.t; for (const [s, d] of E.lt) if (s + d > tti && s < tti + 1000) tti = s + d;
      A.fcp.push(E.fcp); A.content.push(E.t); A.full.push(E.t2); A.tti.push(tti); A.lt.push(E.lt.reduce((a, x) => a + x[1], 0));
      const R = []; const shift = await p.evaluate(() => (window.__fakeShift || 0));
      for (const r of reqs) { const t = r.timing(); const u = new URL(r.url()); if (/^(data|blob)/.test(u.protocol)) continue; const s = t.startTime - (E.o); const resp = await r.response().catch(() => null); const h = resp ? resp.headers() : {}; const sz = await r.sizes().catch(() => null);
        R.push({ s, e: s + Math.max(0, t.responseEnd), u: u.pathname.replace('/rest/v1/', '資料庫 ') + (/api|rest/.test(u.pathname) ? (decodeURIComponent(u.search).slice(0, 46)) : ''), st: resp ? resp.status() : 0, kb: sz ? sz.responseBodySize / 1024 : 0, api: u.pathname.startsWith('/api/'), sb: u.pathname.startsWith('/rest') || u.pathname.startsWith('/auth') }); }
      R.sort((x, y) => x.s - y.s); A.n.push(R.length); A.api.push(R.filter(x => x.api).length); A.kb.push(R.reduce((a, x) => a + x.kb, 0)); REQ = R; await p.close();
    }
    SUM.push(`| ${prof} | ${name} | ${med(A.fcp)} | ${med(A.content)} | ${med(A.full)} | ${med(A.tti)} | ${med(A.lt)} | ${med(A.n)} | ${med(A.api)} | ${med(A.kb)} |`);
    if (prof === '手機') { DET.push('', `## ${name}（手機，最後一次）`, '', '| 開始 | 結束 | 耗時 | 狀態 | KB | 請求 | 在它開始前最後結束的（多半在等它） |', '|--:|--:|--:|--:|--:|---|---|');
      const stat = REQ.filter(x => !x.api && !x.sb), dyn = REQ.filter(x => x.api || x.sb || /hist|data\/|calc/.test(x.u) || x.e - x.s > 250);
      DET.push(`| ${Math.round(Math.min(...stat.map(x => x.s)))} | ${Math.round(Math.max(...stat.filter(x => /\.(js|css)$/.test(x.u) || x.u === '/' || /html/.test(x.u)).map(x => x.e)))} | | | | HTML＋JS＋CSS 共 ${stat.length} 個 | |`);
      for (const x of dyn) { const prev = REQ.filter(y => y !== x && y.e <= x.s + 2 && y.e > x.s - 60).sort((p, q) => q.e - p.e)[0]; DET.push(`| ${Math.round(x.s)} | ${Math.round(x.e)} | ${Math.round(x.e - x.s)} | ${x.st} | ${x.kb.toFixed(1)} | ${x.u.replace(/\|/g, '/')} | ${prev ? prev.u.replace(/\|/g, '/').slice(0, 50) : ''} |`); } }
    await ctx.close();
  }
}
say('| 裝置 | 頁面 | 首次繪製 | 首次有內容 | 全部補齊 | 可操作 | 長工作合計 | 請求數 | 其中 /api | KB |'); say('|---|---|--:|--:|--:|--:|--:|--:|--:|--:|'); L.push(...SUM, ...DET);
fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, L.join('\n') + '\n'); console.log(SUM.join('\n'));
await b.close(); await m.close(); process.exit(0);
