// 雷達「選股篩選」全市場名單的買賣點標籤與篩選（本機假網站＋假資料）
//   node tools/perf/radarbs.mjs <網站根目錄> [輸出資料夾=/tmp/radarbs]
//   1. 名單每一列的標籤和「今日買點」那一區同一套：盤中買點的代號集合要和今日買點「今天的新買點」一樣；持有中的買進價、比買進價一致
//   2. 篩選「買賣點」三種（有新買點／買點已過離買進價 5% 以內／還在持有期間）可以和其他條件一起勾，摘要「目前：…」寫出來
//   3. 大盤濾網沒過時標「大盤濾網沒過」；375／1280 截圖；沒有 JS 錯誤
//   全程用假時間：週一 12/21 10:30 盤中（tools/perf/fakeclock.mjs，伺服器和瀏覽器同一個時鐘；最後一個收盤計畫＝週五 12/18），不管哪天幾點跑都一樣
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { clock } from './fakeclock.mjs';
clock.set('2026-12-21T10:30'); // 先撥好時間再載入假資料（交易日照載入那一刻算）
const { startMock, SESSION_INIT, SITE } = await import('./mock.mjs');
const root = path.resolve(process.argv[2] || process.cwd()), OUT = process.argv[3] || '/tmp/radarbs';
fs.mkdirSync(OUT, { recursive: true });
const m = await startMock({ root, net: { rtt: 2, bw: 1e9, lines: { cold: 5, hot: 2 }, sb: 2, sbBig: 2, stat: 1, api: 2 } });
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };
const b = await chromium.launch({ args: ['--ignore-certificate-errors'] });
for (const [WD, badMk] of [[375, false], [1280, false], [375, true]]) {
  console.log(`${WD}px${badMk ? '（大盤濾網沒過）' : ''}`);
  const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: WD, height: 800 }, isMobile: WD < 600, hasTouch: WD < 600 });
  await ctx.addInitScript(SESSION_INIT); await clock.page(ctx); await ctx.addInitScript(() => { try { localStorage.removeItem('radarF'); localStorage.setItem('radarTab', JSON.stringify('buy')); } catch (e) { } });
  const BNC = m.plan.scan.map(r => r[0]).find(c => !m.plan.strat.near.brkAll.some(z => z[0] === c) && !m.plan.strat.near.brkHeld.list.some(z => z[0] === c));
  const BNZ = [BNC, '測試' + BNC, 100, 3e8, 0, 0, 1];
  if (badMk) { const P = m.plan, mk = { ...P.strat.mkt, ma60: P.strat.mkt.close * 1.05, above60: false }; // 加權在季線下
    await ctx.route(/127\.0\.0\.1:\d+\/rest\/v1\/daily_plan_public/, r => { const u = decodeURIComponent(r.request().url()); if (r.request().method() !== 'GET' || !/scan:data->scan|near:data->strat->near/.test(u)) return r.continue();
      return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': SITE, 'content-type': 'application/json' }, body: JSON.stringify([{ d: P.d, scan: P.scan, breadth: P.breadth, mkt: mk, near: { ...P.strat.near, brkNew: { d: P.d, list: [BNZ] } } }]) }); }); }
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror ' + e.message)); p.on('console', c => { if (c.type() === 'error' && !/favicon|Failed to load resource/.test(c.text())) errs.push(c.text()); });
  await p.goto(`${SITE}/radar.html`); await p.waitForSelector('#brkNote .bwrap'); await p.waitForTimeout(3500);
  // 今日買點那一區：今天的新買點、持有中（買點早就過了、今天又創新高）
  const buy = await p.evaluate(() => { const secs = [...document.querySelectorAll('#brkNote h3')]; const out = {}; for (const h of secs) { const k = h.textContent.split(' ')[0]; out[k] = []; let n = h.nextElementSibling;
      while (n && n.tagName !== 'H3') { if (n.matches('.bwrap')) out[k].push(n.dataset.bw); n.querySelectorAll && n.querySelectorAll('.bwrap').forEach(x => out[k].push(x.dataset.bw)); n = n.nextElementSibling; } } return out; });
  const newBuy = buy['今天的新買點'] || [];
  const bnTxt = badMk ? await p.$eval(`#brkNote .bwrap[data-bw="${BNC}"] .sub`, e => e.textContent).catch(() => '') : '';
  await p.click('#rtabs [data-tab=list]'); await p.waitForSelector('#rlist .rrow.tap'); await p.waitForTimeout(2500);
  ok(/盤中暫時|即時價|收盤價/.test(await p.textContent('#sbar')), '名單用即時價（livescan）');
  // 篩選：有新買點
  await p.click('#fbox summary'); await p.selectOption('#cbs', 'new'); await p.waitForTimeout(600);
  const L1 = await p.$$eval('#rlist .rrow.tap', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.rbs') || {}).textContent || '' })));
  const live = L1.filter(x => /盤中買點/.test(x.t)).map(x => x.c).sort(), want = [...newBuy].sort();
  ok(L1.length > 0 && L1.every(x => /開盤買|盤中買點|收盤買點/.test(x.t)), `有新買點：${L1.length} 檔，每一列都有買點標籤（例：${(L1[0] || {}).t}）`);
  ok(JSON.stringify(live) === JSON.stringify(want), `盤中買點 ${live.length} 檔 ＝ 今日買點「今天的新買點」${want.length} 檔`);
  ok(/目前：有新買點/.test(await p.textContent('#fsum')), `摘要：${await p.textContent('#fsum')}`);
  if (badMk) { const x = L1.find(x => x.c === BNC); const buyOk = /照規則今天開盤買|照規則下個交易日開盤買/.test(bnTxt);
    ok(buyOk ? !!x && /開盤買/.test(x.t) && /大盤濾網沒過/.test(x.t) : !x, `上一個收盤的新買點 ${BNC}：今日買點寫「${bnTxt.split('｜')[0]}」，名單${x ? '寫「' + x.t + '」' : '不列為新買點'}`); }
  ok(badMk ? L1.every(x => /大盤濾網沒過/.test(x.t)) : !L1.some(x => /大盤濾網沒過/.test(x.t)), badMk ? '大盤濾網沒過：每個買點標籤旁都有小字' : '大盤濾網通過：沒有「大盤濾網沒過」');
  await p.$eval("#rlist", e => e.scrollIntoView()); await p.evaluate(() => scrollBy(0, -40)); await p.screenshot({ path: `${OUT}/list_new_${WD}${badMk ? '_mkbad' : ''}.png` });
  // 和其他條件一起勾（AND）：多頭強
  const before = L1.length; await p.evaluate(() => { for (const i of [1, 2, 3]) { const x = document.querySelector(`[data-fs="${i}"]`); if (x && x.checked) x.click(); } }); await p.waitForTimeout(400);
  const L1b = await p.$$eval('#rlist .rrow.tap', a => a.map(x => x.querySelector('.tag').textContent)); ok(L1b.length <= before && L1b.every(t => t === '多頭強'), `再勾「只看多頭強」：${before} → ${L1b.length} 檔，都是多頭強（${await p.textContent('#fsum')}）`);
  await p.evaluate(() => { for (const i of [1, 2, 3]) { const x = document.querySelector(`[data-fs="${i}"]`); if (x && !x.checked) x.click(); } }); await p.waitForTimeout(300);
  // 買點已過、離買進價 5% 以內
  await p.selectOption('#cbs', 'near'); await p.waitForTimeout(500);
  const L2 = await p.$$eval('#rlist .rrow.tap', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.rbs') || {}).textContent || '' })));
  const pc = s => { const mm = s.match(/比買進價 ([+−-]?[\d.]+)%/); return mm ? Math.abs(parseFloat(mm[1].replace('−', '-'))) : NaN; };
  ok(L2.length > 0 && L2.every(x => /買點 \d+\/\d+，還沒賣/.test(x.t) && pc(x.t) <= 5.05), `買點已過、5% 以內：${L2.length} 檔，都 ≤ 5%（例：${(L2[0] || {}).t}）`);
  await p.$eval("#rlist", e => e.scrollIntoView()); await p.evaluate(() => scrollBy(0, -40)); await p.screenshot({ path: `${OUT}/list_near_${WD}${badMk ? '_mkbad' : ''}.png` });
  // 持有期間
  const n2 = parseInt(await p.textContent('#lcnt')); await p.selectOption('#cbs', 'hold'); await p.waitForTimeout(500); const n3 = parseInt(await p.textContent('#lcnt'));
  const L3 = await p.$$eval('#rlist .rrow.tap', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.rbs') || {}).textContent || '' })));
  ok(n3 >= n2 && L3.every(x => /還沒賣/.test(x.t)), `還在持有期間：${n3} 檔（5% 以內 ${n2} 檔），每一列都寫買點日、比買進價`);
  { while (await p.$eval('#rmore', e => !e.classList.contains('hidden')).catch(() => false)) { await p.click('#rmore'); await p.waitForTimeout(150); } // 全部列出來再比
    const L3 = await p.$$eval('#rlist .rrow.tap', a => a.map(x => ({ c: x.dataset.code, t: (x.querySelector('.rbs') || {}).textContent || '' })));
    const HA = m.plan.strat.near.brkHold.list, far = HA.filter(y => !m.plan.strat.near.brkHeld.list.some(z => z[0] === y[0])), got = new Set(L3.map(x => x.c)); // 完整名單（brkHold）：離買進價超過 12% 的也要列出
    const farIn = far.filter(y => got.has(y[0])), y0 = far[0], x0 = L3.find(x => x.c === y0[0]), want = (m.plan.scan.find(r => r[0] === y0[0]) || [])[4];
    ok(far.length > 0 && farIn.length === far.length, `還在持有期間改讀完整名單：brkHeld 沒有（離買進價超過 12%）的 ${far.length} 檔全部列出（${farIn.length} 檔）`);
    ok(!!x0 && new RegExp(`買點 ${+String(y0[1]).slice(2, 4)}/${+String(y0[1]).slice(4)}，還沒賣`).test(x0.t), `完整名單的標籤照舊：${x0 && x0.t}`);
    ok(far.filter(y => y[4] >= 0.3).every(y => /高檔/.test((L3.find(x => x.c === y[0]) || {}).t || '')), '完整名單裡的高檔買點也標「高檔」'); }
  await p.selectOption('#cbs', 'near'); await p.waitForTimeout(400); { const L2b = await p.$$eval('#rlist .rrow.tap', a => a.map(x => x.dataset.code)); ok(JSON.stringify(L2b) === JSON.stringify(L2.map(x => x.c)), `「離買進價 5% 以內」行為不變（${L2b.length} 檔，和切換前相同）`); } await p.selectOption('#cbs', 'hold'); await p.waitForTimeout(400);
  ok(L2.every(x => !/出現賣點/.test(x.t)), '5% 以內的不含已出現賣點的');
  ok(/目前：還在持有期間/.test(await p.textContent('#fsum')), `摘要：${await p.textContent('#fsum')}`);
  // 不限：沒有買賣點的列不顯示標籤
  await p.selectOption('#cbs', ''); await p.waitForTimeout(500);
  const nAll = (await p.$$('#rlist .rrow.tap')).length, nTag = (await p.$$('#rlist .rrow.tap .rbs')).length; ok(nAll > nTag, `不限：${nAll} 列裡 ${nTag} 列有標籤（沒有的不顯示）`);
  await p.$eval("#rlist", e => e.scrollIntoView()); await p.evaluate(() => scrollBy(0, -40)); await p.screenshot({ path: `${OUT}/list_all_${WD}${badMk ? '_mkbad' : ''}.png` });
  ok(!errs.length, '沒有 JS 錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}
await b.close(); await m.close();
console.log(fails ? `\n${fails} 項沒通過` : '\n全部通過'); process.exit(fails ? 1 : 0);
