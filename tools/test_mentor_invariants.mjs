// 導師單一引擎（shared/advice.js）的不變式測試：各種情境用假資料跑一次，網頁（web/ordui.js、web/paperhold.js 在 Node 裡畫成字串）和 Telegram（shared/order.js tgText）都檢查。不連外。
//   node tools/test_mentor_invariants.mjs        OUT=資料夾 可以把 Telegram 文字和假 pulse 存下來（預設 /tmp/mentor2）
import fs from 'node:fs';
import vm from 'node:vm';
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(`
  import { readFile } from 'node:fs/promises';
  export async function load(url, ctx, next) { if (url.endsWith('.json')) return { format: 'module', shortCircuit: true, source: 'export default ' + await readFile(new URL(url), 'utf8') }; return next(url, ctx); }`));
const { mentor, check, classify, tagOf, withTag } = await import('../shared/advice.js');
const { tgText } = await import('../shared/order.js');
const OUT = process.env.OUT || '/tmp/mentor2'; fs.mkdirSync(OUT, { recursive: true });
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };

// ---- 網頁（瀏覽器的 IIFE 在 Node 裡跑，只拿產生 HTML 的函式） ----
const WIN = { addEventListener() {}, setInterval() {} }; WIN.window = WIN; WIN.document = { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, hidden: false };
const ctx = vm.createContext({ ...WIN, window: WIN, document: WIN.document, setInterval() {}, console, Date, Math, JSON, Intl, Promise, Set, Map, Number, String, Array, Object, RegExp, encodeURIComponent });
ctx.window = ctx; vm.runInContext(fs.readFileSync(new URL('../web/highbuy.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../web/ordui.js', import.meta.url), 'utf8'), ctx); vm.runInContext(fs.readFileSync(new URL('../web/paperhold.js', import.meta.url), 'utf8'), ctx);
const OrdUI = ctx.OrdUI, PaperHold = ctx.PaperHold;

// ---- 假資料 ----
const D = '2026-12-16'; // 週三
const EVE = { date: D, hm: '17:40', dow: 3 }, NOON = { date: D, hm: '10:30', dow: 3 };
const pack = (d, o = {}) => ({ i: 0, d, known: true, fresh: true, nextD: null, nextOpen: null, since: null, beforeBuy: false, ...o });
const SP = (on = {}, o = {}) => ({ unclosed: false, hasToday: true, lastD: D, today: D, dow: 3, hm: '17:40', on: { m2060: null, weak2: null, weakma: null, ...on }, live: null, ...o });
const card = (code, name, price, shares, o = {}) => ({ code, name, price, chg: 0, sells: o.sells || [], levels: [{ key: 'lo20', price: +(price * 0.9).toFixed(2) }],
  ind: { sp: o.sp || SP(), brkEp: o.ep || [], m20: price, m60: price * 1.01, stateName: '多頭整理' }, head: '走勢偏強，續抱', plan: ['加碼：…'],
  hold: { shares, value: price * shares, cost: price * 0.9, buy_date: o.bd || '2026-11-20', note: o.note || '', byRule: !!o.byRule, peakPct: o.peak ?? 0.1, refTxt: '獲利參考：目前 +5.0%；月線已在季線下（照規則該賣）。', thr: price * 0.95, ids: [1] } });
const DIPL = [['2330', '台積電', 1500], ['2317', '鴻海', 200], ['2454', '聯發科', 1300], ['2308', '台達電', 900], ['2382', '廣達', 280], ['3711', '日月光', 160], ['2891', '中信金', 40], ['2881', '富邦金', 90], ['2412', '中華電', 125], ['6505', '台塑化', 45]].map(([code, name, close]) => ({ code, name, close }));
const BRK = [['3661', '世芯', 3100], ['3481', '群創', 17], ['3006', '晶豪科', 118], ['6116', '彩晶', 9], ['3455', '由田', 96]].map(([code, name, close], i) => ({ code, name, close, val20: 1e10 - i, chg: 0.03 }));
const plan = (m = {}, o = {}) => ({ d: o.d || D, strat: { brk: m.stop120 || m.above60 === false ? [] : BRK, mkt: { above60: true, stop120: false, close: 26000, ma60: 27000, ma120: 25000, dipBuy: false, dipExit: false, dipLine: 24300, dipList: DIPL, ...m },
  near: { brkNew: { d: o.d || D, list: BRK.map(x => [x.code, x.name, x.close, x.val20, 0, 0, 1]) }, brkHeld: { list: o.held || [] } } } });
const funds = { cash: 500000 };
// 急跌觸發日：前一天（12/15）還沒觸發 → 照 12/16 計畫下單的那天就是觸發後第一天（回測唯一會買的那天）
const TRIG = [{ d: '2026-12-15', dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: DIPL }];
const run = (name, a) => { const M = mentor({ funds, now: EVE, market: { t00: { mood: '偏弱', chg: -0.01, above60: false } }, ...a }); return { name, M }; };

// 每個情境都要成立的不變式（引擎＋網頁＋Telegram）
const S = [];
function common({ name, M }) {
  const bad = check(M); ok(!bad.length, `[${name}] 引擎不變式${bad.length ? '：' + bad.join('；') : ''}`);
  const R = M.rows, O = M.order;
  ok(R.every(r => ['sell', 'hold', 'toDip', 'refSell'].includes(r.action)) && new Set(R.map(r => r.code)).size === R.length, `[${name}] 每檔恰好一個 action`);
  ok(!R.some(r => r.action === 'sell' && /不用動|續抱/.test(r.short + r.how)), `[${name}] 沒有同一檔又賣又「不用動」`);
  ok(!R.some(r => r.action !== 'sell' && r.cls !== 'brk' && /照規則(該|要)賣/.test(r.refTxt + r.short)), `[${name}] 急跌持股／自己判斷的那一行不會出現「照規則該賣」`);
  // 網頁
  const P = { at: '2026-12-16T09:40:00Z', marketOpen: true, now: M === null ? null : { date: D, hm: '17:40' }, mentor: M, cards: [] };
  const ord = OrdUI.ordHtml(P, { fill: true }), men = OrdUI.mentorHtml(P, { cls: true }), hl = OrdUI.headline(P).text;
  const acts = {}; for (const m of ord.matchAll(/data-ord="([^"]+)" data-act="([^"]+)"/g)) (acts[m[1]] = acts[m[1]] || new Set()).add(m[2]);
  for (const m of men.matchAll(/data-madv="([^"]+)" data-mact="([^"]+)"/g)) (acts[m[1]] = acts[m[1]] || new Set()).add(m[2] === 'sell' ? 'sell' : 'hold');
  // 持股卡片（模擬頁）的標籤：以引擎的 action 為準
  PaperHold.init({ positions: () => R.map(r => ({ code: r.code, name: r.name, shares: r.sh, cost: r.sh * r.price, first_buy: '2026-11-20' })), quotes: () => ({}), sig: { none: ['—', '#999'] }, advice: c => R.find(r => r.code === c) || null, sell() {} });
  const ph = PaperHold.html(); for (const r of R) { const m = ph.match(new RegExp(`data-code="${r.code}"[\\s\\S]*?class="bsp [^"]*">([^<]*)<`)); const t = m ? m[1] : '';
    if (/開盤買|買點/.test(t)) (acts[r.code] = acts[r.code] || new Set()).add('buy'); if (/開盤賣/.test(t)) (acts[r.code] = acts[r.code] || new Set()).add('sell');
    if (r.action === 'sell') ok(/開盤賣/.test(t), `[${name}] 持股卡 ${r.name} 顯示「${t}」（引擎：賣）`); }
  const both = Object.entries(acts).filter(([, s]) => s.has('sell') && (s.has('buy') || s.has('hold')));
  ok(!both.length, `[${name}] 頁面上沒有同一檔同時「買」和「賣」（或賣和續抱）${both.length ? '：' + both.map(([c, s]) => c + ' ' + [...s]).join('、') : ''}`);
  const red = [...men.matchAll(/class="adv a-red" data-madv="([^"]+)"/g)].map(m => m[1]).sort(), sellRows = [...ord.matchAll(/data-ord="([^"]+)" data-act="sell"/g)].map(m => m[1]).sort();
  ok(red.join() === sellRows.join() && red.join() === O.sells.map(x => x.code).sort().join(), `[${name}] 網頁單子的賣（${sellRows.length}）＝導師紅燈（${red.length}）`);
  // 頂端一句話的檔數＝單子檔數
  const nB = O.stars.length + (O.dip ? O.dip.items.length : 0), mS = [...hl.matchAll(/賣 (\d+) 檔/g)].reduce((a, m) => a + +m[1], 0), mB = (hl.match(/買 (\d+) 檔/) || [0, 0])[1];
  ok(mS === O.sells.length && +mB === nB, `[${name}] 頂端一句話：賣 ${mS}／買 ${mB}，單子：賣 ${O.sells.length}／買 ${nB}`);
  const hb = ord.match(/<h4>開盤買(?: <span class="count">(\d+) 檔<\/span>)?<\/h4>/); ok(hb && +(hb[1] || 0) === nB, `[${name}] 「開盤買」標題檔數＝實際要買的 ${nB}`);
  // 一鍵照做：參考預設不勾；轉成急跌持股不在裡面
  const L0 = OrdUI.todo(P, new Set()), L1 = OrdUI.todo(P, new Set(O.ref.map(x => x.code)));
  ok(!L0.some(x => O.ref.some(y => y.code === x.code)) && L1.length === L0.length + O.ref.filter(x => x.shares > 0).length && !L1.some(x => O.toDip.some(y => y.code === x.code)), `[${name}] 一鍵照做：參考預設不勾（勾了才加 ${O.ref.length} 筆）、轉成急跌持股不在裡面`);
  // Telegram 和網頁同一段字
  const tg = tgText(M); fs.writeFileSync(`${OUT}/telegram_${name}.txt`, tg.replace(/<a href="[^"]*">([^<]*)<\/a>/g, '[$1]').replace(/<\/?[biu]>/g, ''));
  const e = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  ok(tg.includes(e(M.headline.text)) && ord.includes(e(M.T.title)) && tg.includes(e(M.T.title)), `[${name}] Telegram 和網頁：頂端一句話、標題同一段字`);
  ok([...O.sells, ...O.toDip, ...O.ref].every(x => tg.includes(e(x.why)) && ord.includes(e(x.why).replace(/"/g, '&quot;'))), `[${name}] 每一筆賣／轉成急跌／參考的原因，網頁和 Telegram 同一段字`);
  ok(R.every(r => men.includes(e(r.short).replace(/"/g, '&quot;').replace(/'/g, '&#39;'))), `[${name}] 導師建議每一行用引擎的同一句`);
  S.push({ name, M }); return { M, ord, men, tg, hl, P };
}

console.log('一、平常（大盤在季線上、沒有賣點）');
{ const { M } = common(run('平常', { plan: plan(), cards: [card('2303', '聯電', 50, 3000, { byRule: true }), card('3661', '世芯', 3100, 50, { byRule: true })] }));
  ok(M.rows.every(r => r.action === 'hold' && r.level !== 'red') && M.order.stars.length > 0 && !M.order.stars.some(b => b.code === '3661') && !M.order.rest.some(b => b.code === '3661'), '持股續抱（偏集中只把燈改黃、動作不變）；已持有的世芯不在買、也不在「其他符合條件」名單'); }

console.log('二、個股賣點（新、舊、自己判斷的）');
{ const { M, men } = common(run('個股賣點', { plan: plan(), cards: [card('2303', '聯電', 50, 3000, { byRule: true, sp: SP({ m2060: pack(D) }) }), card('2337', '旺宏', 30, 800, { byRule: true, sp: SP({ m2060: pack('2026-12-09', { fresh: false }) }) }), card('1101', '台泥', 30, 2000, { sp: SP({ m2060: pack(D) }) })] }));
  const r = c => M.rows.find(x => x.code === c);
  ok(r('2303').action === 'sell' && /今天收盤出現賣點/.test(r('2303').short) && r('2337').action === 'sell' && r('2337').late && /12\/9/.test(r('2337').short), '聯電今天收盤出現賣點、旺宏 12/9 就該賣（都列進開盤賣）');
  ok(r('1101').action === 'refSell' && r('1101').level === 'yellow' && r('1101').cls === 'own' && !M.order.sells.some(x => x.code === '1101') && M.order.ref.some(x => x.code === '1101') && /只當參考/.test(r('1101').short), '台泥（自己判斷）：黃燈、只當參考、不在賣單'); }

console.log('三、大盤跌破 120 日線 3%（stop120）');
{ const { M, ord } = common(run('stop120', { plan: plan({ stop120: true, above60: false }), cards: [card('2303', '聯電', 50, 3000, { byRule: true }), card('3661', '世芯', 3100, 50, { byRule: true }), card('0050', '元大台灣50', 150, 1000)] }));
  ok(M.rows.filter(r => r.cls === 'brk').every(r => r.action === 'sell') && M.rows.find(r => r.code === '0050').action === 'hold', '突破持股全賣、急跌持股（0050）不受影響');
  ok(/突破買點[\s\S]*大盤濾網沒過（加權跌破 120 日線 3%）/.test(ord) && M.order.stars.length === 0, '突破買點那一區寫「大盤濾網沒過」'); }

console.log('四、stop120＋急跌買進同時（持股在急跌前 10 大 → 轉成急跌持股）');
{ const cards = [card('2330', '台積電', 1500, 100, { byRule: true }), card('3661', '世芯', 3100, 50, { byRule: true }), card('2412', '中華電', 125, 2000)];
  const { M, ord, tg } = common(run('stop120_dip', { plan: plan({ stop120: true, above60: false, dipBuy: true }), planHist: TRIG, cards })); const r = c => M.rows.find(x => x.code === c);
  ok(r('2330').action === 'toDip' && r('2330').level === 'yellow' && /轉成急跌持股/.test(r('2330').short), '台積電（突破持股、在急跌名單）→ 轉成急跌持股，黃燈');
  ok(r('3661').action === 'sell' && r('2412').action === 'refSell', '世芯（突破、不在名單）賣；中華電（自己判斷、在名單）只當參考');
  const D0 = M.order.dip; const proceeds = 3100 * 50 * (1 - 0.001425 - 0.003), pool = 500000 + proceeds + 1500 * 100;
  ok(D0 && D0.nSlots === 9 && D0.items.length === 8 && !D0.items.some(x => ['2330', '2412', '3661'].includes(x.code)) && Math.abs(D0.each - Math.min(pool / 9, (500000 + proceeds) / 8)) < 2, `急跌買進：名單 10 檔扣掉仍持有的中華電＝9 份（含轉成急跌的台積電），買 8 檔，每份 ${D0 && D0.each}（照回測：賣後現金＋轉成急跌持股市值 ÷ 9；現金不夠分時現金平均分）`);
  ok(/<h5 class="ordsub2">突破買點<\/h5><p class="ordwarn">大盤濾網沒過/.test(ord) && /<h5 class="ordsub2">急跌買進 <span class="count">8 檔<\/span>/.test(ord) && /<h4>開盤買 <span class="count">8 檔/.test(ord), '開盤買分兩區：突破買點（濾網沒過、不買）、急跌買進 8 檔；標題 8 檔');
  ok(/轉成急跌持股（不賣、不重買）/.test(tg) && /參考（不是照規則買的持股）/.test(tg) && /<u>急跌買進<\/u>（8 檔）/.test(tg), 'Telegram 也分「轉成急跌持股」「參考」「急跌買進」'); }

console.log('五、急跌出場（大盤站回季線）');
{ const { M } = common(run('dipexit', { plan: plan({ dipExit: true, above60: true }), cards: [card('2330', '台積電', 1500, 100, { note: '導師（急跌買進）' }), card('3661', '世芯', 3100, 50, { byRule: true })] }));
  ok(M.rows.find(r => r.code === '2330').action === 'sell' && M.rows.find(r => r.code === '3661').action === 'hold', '急跌持股賣、突破持股照個股規則續抱'); }

console.log('六、盤中暫時碰到賣點');
{ const { M, hl } = common(run('intraday', { plan: plan({}, { d: '2026-12-15' }), now: NOON, cards: [card('2303', '聯電', 50, 3000, { byRule: true, sp: SP({}, { unclosed: true, hm: '10:30', live: { m2060: true, weak2: false, weakma: false } }) })] }));
  const r = M.rows[0]; ok(r.action === 'hold' && r.level === 'yellow' && r.pending && !M.order.sells.length && /盤中暫時碰到賣點/.test(hl), '盤中暫時：黃燈、不進單子、頂端提醒「收盤還成立才算數」');
  ok(M.day === '今天' && /今天開盤的單/.test(M.T.title), '盤中用詞「今天開盤」'); }

console.log('七、今天收盤剛出現賣點、收盤更新還沒跑完（計畫是昨天的）');
{ const { M, hl } = common(run('afterplan', { plan: plan({}, { d: '2026-12-15' }), now: { date: D, hm: '15:00', dow: 3 }, cards: [card('2303', '聯電', 50, 3000, { byRule: true, sp: SP({ m2060: pack(D) }) })] }));
  ok(M.order.sells.length === 1 && M.order.sells[0].afterPlan && M.order.sells[0].day === '明天' && /今天收盤剛出現賣點，明天開盤賣 1 檔/.test(hl), '算進單子（紅燈），寫「明天開盤賣」'); }

console.log('八、三類持股混合（分類與原因）');
{ const ph = [{ d: '2026-12-10', dipBuy: true, dipExit: false, stop120: false, dipList: DIPL }];
  const cards = [card('2330', '台積電', 1500, 100, { bd: '2026-12-11' }), card('3661', '世芯', 3100, 50, { bd: '2026-12-12' }), card('2303', '聯電', 50, 3000, { bd: '2026-12-01', ep: [{ b: '2026-11-25', s: null }] }),
    card('1101', '台泥', 30, 2000, { bd: '2026-12-01', ep: [{ b: '2026-10-01', s: '2026-11-15' }] }), card('2454', '聯發科', 1300, 100, { bd: '2026-12-11', note: '〔分類:自己判斷〕' })];
  const { M, men } = common(run('mixed', { plan: plan({ dipBuy: true, above60: false }, { held: [['3661', '世芯', '2026-12-05']] }), planHist: ph, cards })); const r = c => M.rows.find(x => x.code === c);
  ok(r('2330').cls === 'dip' && /12\/11 急跌期間買進、在急跌名單內/.test(r('2330').classWhy), `台積電：${r('2330').classWhy}`);
  ok(r('3661').cls === 'brk' && /12\/5 出現買點後買進/.test(r('3661').classWhy), `世芯（brkHeld）：${r('3661').classWhy}`);
  ok(r('2303').cls === 'brk' && /11\/25 出現買點後買進/.test(r('2303').classWhy), `聯電（日線持有區間）：${r('2303').classWhy}`);
  ok(r('1101').cls === 'own' && /不在買點持有期間，也不在急跌名單/.test(r('1101').classWhy), `台泥（賣點出現後才買）：${r('1101').classWhy}`);
  ok(r('2454').cls === 'own' && r('2454').classSrc === 'manual', '聯發科：手動改成自己判斷（優先於急跌名單）');
  ok(/data-cls="2330"/.test(men) && /急跌持股/.test(men), '網頁每檔有類別和「改」');
  ok(!M.order.dip, '已經有急跌持股：不再加買急跌名單');
  ok(tagOf(withTag('導師（突破新高）', 'dip')) === 'dip' && withTag('x 〔分類:急跌〕', null) === 'x' && withTag(withTag('a', 'own'), 'brk') === 'a 〔分類:突破〕', '分類標籤寫入／改寫／清除'); }

console.log('九、沒有持股');
{ const { M, hl } = common(run('empty', { plan: plan(), cards: [] })); ok(!M.rows.length && M.order.stars.length === 5 && /買 5 檔/.test(hl), '沒有持股：照樣列出要買的'); }
{ const { M, hl } = common(run('empty_below60', { plan: plan({ above60: false }), cards: [] })); ok(/不用動/.test(hl) && M.headline.level === 'green', '沒有持股也沒有要買：頂端「不用動」'); }

console.log('十、計畫讀不到');
{ const { M, ord } = common(run('noplan', { plan: null, planErr: '讀取最新計畫失敗：401', cards: [card('2303', '聯電', 50, 3000, { byRule: true, sp: SP({ m2060: pack(D) }) }), card('3661', '世芯', 3100, 50, { byRule: true })] }));
  ok(M.order.noPlan && M.order.sells.length === 1 && /讀取最新計畫失敗/.test(ord) && /最新收盤計畫讀不到/.test(M.headline.text), '個股賣點照常列，寫出原因、買的先不列'); }

console.log('十一、急跌期間照名單買進後，隔天 stop120 仍成立（不得叫賣）');
{ const ph = [{ d: '2026-12-15', dipBuy: true, dipExit: false, stop120: true, dipList: DIPL }];
  const cards = [...DIPL.slice(0, 8).map(z => card(z.code, z.name, z.close, 100, { bd: D })), card('2412', '中華電', 125, 2000, { bd: '2026-11-01', byRule: true })];
  const { M } = common(run('dip_next_day', { plan: plan({ stop120: true, above60: false, dipBuy: true }), planHist: ph, cards }));
  ok(M.rows.every(r => r.cls === 'dip' && r.action === 'hold') && !M.order.sells.length && !M.order.dip, '照名單買的 8 檔＋前一天轉成急跌的中華電：都是急跌持股、續抱，不賣、不再加買');
  ok(/12\/15 急跌買進開始時已持有/.test(M.rows.find(r => r.code === '2412').classWhy), '前一天「轉成急跌持股」的那檔，隔天還是急跌持股（不會翻回去叫賣）'); }

console.log('十二、急跌時個股賣點和名單重疊（不是 stop120）');
{ const { M } = common(run('dip_stock_sell', { plan: plan({ above60: false, dipBuy: true }), planHist: TRIG, cards: [card('2317', '鴻海', 200, 1000, { byRule: true, sp: SP({ m2060: pack(D) }) })] }));
  ok(M.rows[0].action === 'toDip' && !M.order.dip.items.some(x => x.code === '2317'), '鴻海要賣但在急跌名單：轉成急跌持股，不賣也不重買'); }

console.log('十三、急跌觸發後第一個交易日：已經先買了 1 檔 → 補滿名單；第二天 → 不補');
{ const ph = [{ d: '2026-12-15', dipBuy: false, dipExit: false, stop120: false, dipList: DIPL }, { d: D, dipBuy: true, dipExit: false, stop120: false, dipList: DIPL }];
  const cards = [card('3661', '世芯', 3100, 50, { bd: D }), card('2330', '台積電', 1500, 100, { bd: D })]; // 台積電 12/16 盤中自己買、在名單 → 急跌持股；世芯不在名單
  const { M, ord, tg } = common(run('dipfill_day1', { plan: plan({ above60: false, dipBuy: true }), planHist: ph, cards })); const O = M.order;
  ok(M.rows.find(r => r.code === '2330').cls === 'dip' && O.dip && O.dip.fill && O.dip.items.length === 9 && O.dip.nHeld === 1 && O.dip.start === D && !O.dip.items.some(x => x.code === '2330'), `12/16 觸發、今天照 12/16 計畫下單＝第一天：已持有 1 檔，補 ${O.dip && O.dip.items.length} 檔`);
  const pool = 500000 + 1500 * 100; ok(Math.abs(O.dip.each - Math.min(pool / 10, 500000 / 9)) < 2 && O.dip.items.every(x => x.shares * x.close > O.dip.each * 0.9), `每份＝min（（可用現金＋已持有急跌持股市值）÷ 10，現金 ÷ 9）＝${O.dip.each}，每檔都買足、沒有零頭`);
  ok(/急跌買進第一天：補滿名單，已持有 1 檔/.test(ord) && /急跌買進第一天：補滿名單，已持有 1 檔/.test(tg) && M.market.some(x => x.kind === 'dipfill'), '網頁、Telegram、導師建議都寫「急跌買進第一天：補滿名單，已持有 1 檔」'); }
{ const ph = [{ d: '2026-12-15', dipBuy: false, dipExit: false, stop120: false, dipList: DIPL }, { d: D, dipBuy: true, dipExit: false, stop120: false, dipList: DIPL }];
  const { M } = common(run('dipfill_day2', { plan: plan({ above60: false, dipBuy: true }, { d: '2026-12-17' }), now: { date: '2026-12-17', hm: '17:40', dow: 4 }, planHist: ph, cards: [card('2330', '台積電', 1500, 100, { bd: D })] }));
  ok(!M.order.dip && M.market.some(x => x.kind === 'dipon' && /12\/16 觸發/.test(x.short)), '第二天（照 12/17 計畫）：不補，寫「急跌期間（12/16 觸發）：已經有急跌持股，不再加買」'); }
{ const { M } = common(run('dipfill_nohist', { plan: plan({ above60: false, dipBuy: true }), cards: [card('2330', '台積電', 1500, 100, { bd: D, note: '急跌' })] }));
  ok(!M.order.dip, '讀不到歷史計畫（不確定觸發日）：不補'); }

if (process.env.DUMP) for (const { name, M } of S) fs.writeFileSync(`${process.env.DUMP}/${name}.json`, JSON.stringify(M));
console.log('十四、急跌買進：現金沒設定／現金 0／有設定（股數算不出來要說清楚，不默默不給股數）');
{ const cards = [card('2303', '聯電', 50, 3000, { byRule: true })], pl = plan({ dipBuy: true, above60: false });
  const A = common(run('dip_cash_unset', { plan: pl, planHist: TRIG, cards, funds: { capital: 10000000, cash: null } })); // 舊的 capital 有值也不用
  ok(A.M.order.dip && A.M.order.dip.noCash === 'unset' && A.M.order.dip.items.length === 10 && A.M.order.dip.items.every(x => !x.shares), '現金沒設定：名單 10 檔照列、不寫股數、noCash=unset');
  ok(/你還沒填帳戶現金，股數算不出來：到<a href="#capBtn" class="gomentor">最上面的「總資產」<\/a>填帳戶現金/.test(A.ord), '網頁急跌區塊寫「還沒填帳戶現金」＋頁首總資產連結');
  ok(/你還沒填帳戶現金/.test(A.tg) && /「總資產」填帳戶現金/.test(A.tg), 'Telegram 也寫還沒填帳戶現金');
  const B = common(run('dip_cash_zero', { plan: pl, planHist: TRIG, cards, funds: { cash: 0 } }));
  ok(B.M.order.dip && B.M.order.dip.noCash === 'low' && B.M.order.dip.items.length === 10 && /帳戶現金（先賣出後可用約 0 元）不夠買，股數算不出來/.test(B.ord), '現金 0：名單照列、寫「現金不夠買」＋連結');
  const C = common(run('dip_cash_ok', { plan: pl, planHist: TRIG, cards, funds: { cash: 2000000 } }));
  ok(C.M.order.dip && !C.M.order.dip.noCash && C.M.order.dip.items.every(x => x.shares > 0) && !/股數算不出來/.test(C.ord) && /約 \d/.test(C.ord), '有設定現金：每檔都有「約 N 股」，沒有「算不出來」');
  const pm = OrdUI.ordHtml({ ...B.P }, { noCash: () => '模擬帳戶的現金不夠買' }); ok(/模擬帳戶的現金不夠買/.test(pm) && !/gomentor/.test(pm), '模擬頁用自己的說明（不連到導師模式設定）'); }

console.log('十五、高檔買點提醒（買點那天收盤高於季線 30% 以上）：只加提醒，不改 action、燈號、買哪幾檔、股數');
{ const hiPlan = (hi, m = {}) => { const P = plan(m, { held: [['2408', '南亞科', '2026-11-18', 60, 66, 9e9, 0, 50, 20, 1, 0, 0.2, hi ? 0.47 : 0.12]] });
    P.strat.near.brkNew.list = P.strat.near.brkNew.list.map((z, i) => [...z, hi && i < 2 ? [0.42, 0.31][i] : 0.12]); return P; };
  const cards = () => [card('2303', '聯電', 50, 3000, { byRule: true }), card('2408', '南亞科', 66, 2000, { bd: '2026-11-19' }), card('2337', '旺宏', 30, 800, { byRule: true, sp: SP({ m2060: pack(D) }) })];
  for (const [lab, m] of [['平常', {}], ['濾網沒過', { above60: false }]]) {
    const A = common(run(`hi_off_${lab}`, { plan: hiPlan(false, m), cards: cards() })), B = common(run(`hi_on_${lab}`, { plan: hiPlan(true, m), cards: cards() }));
    const key = M => JSON.stringify({ rows: M.rows.map(r => [r.code, r.action, r.level, r.key || null, r.short]), sells: M.order.sells.map(x => [x.code, x.shares]), stars: M.order.stars.map(x => [x.code, x.shares, x.limit]), rest: M.order.rest.map(x => x.code), ref: M.order.refOnly.map(x => x.code), head: M.headline });
    ok(key(A.M) === key(B.M), `[${lab}] 有沒有高檔資料：每檔 action、燈號、賣單、買哪幾檔、股數、頂端一句話完全一樣`);
    const L = [...B.M.order.stars, ...B.M.order.rest, ...B.M.order.refOnly], h1 = L.find(x => x.code === '3661'), h2 = L.find(x => x.code === '3481');
    ok(h1 && h1.hi === 0.42 && h1.notes && /收盤已高於季線 42%（30% 以上）/.test(h1.notes[0]) && h2 && h2.hi === 0.31 && !L.some(x => x.code !== '3661' && x.code !== '3481' && x.notes), `[${lab}] 只有高檔的兩檔多了 notes（世芯 +42%、群創 +31%）`);
    ok(/高檔 \+42%/.test(B.ord) && /data-hbtip="42"/.test(B.ord) && !/高檔 \+/.test(A.ord), `[${lab}] 網頁開盤的單：標「高檔 +42%」（沒有高檔資料時沒有）`);
    if (lab === '平常') ok(/世芯 3661<\/a>[^\n]*高檔 \+42%/.test(B.tg) && /「高檔 \+X%」＝高檔買點：收盤已高於季線 30% 以上。2016–2026 回測/.test(B.tg) && !/高檔/.test(A.tg), `[${lab}] Telegram：要買的那一列標「高檔 +42%」＋一次說明`);
    else ok(!/高檔/.test(B.tg), `[${lab}] Telegram：濾網沒過只列名字（和收盤漲停、週三線一樣不標），也不寫高檔說明`);
    const r = B.M.rows.find(x => x.code === '2408'), r0 = A.M.rows.find(x => x.code === '2408');
    ok(r.cls === 'brk' && r.hi === 0.47 && /高檔買點買進（買點那天收盤高於季線 47%）/.test(r.hiTxt) && r.action === r0.action && r.level === r0.level && !r0.hiTxt && /高檔買點買進/.test(B.men) && !/高檔買點買進/.test(A.men), `[${lab}] 導師建議：高檔買點買進的南亞科多一行副標（${r.action}／${r.level} 不變）`); } }

console.log('十六、大盤濾網沒過時買進（就算在買點持有期間）→ 自己判斷，賣點只當參考；手動「改」優先');
{ const H = [['2408', '南亞科', '2026-11-18', 60, 66, 9e9, 0, 50, 20, 1, 0, 0.2, 0.1]], pl = plan({}, { held: H });
  const PH = (o = {}) => [{ d: '2026-11-18', dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: [], ...o }, { d: '2026-11-19', dipBuy: false, dipExit: false, stop120: false, above60: true, dipList: [] }];
  const sell = SP({ m2060: pack(D) }), mk = o => [card('2408', '南亞科', 66, 2000, { bd: '2026-11-19', sp: sell, ...o })];
  const A = common(run('filt_below60', { plan: pl, planHist: PH(), cards: mk() })), ra = A.M.rows[0];
  ok(ra.cls === 'own' && ra.classSrc === 'auto' && /^買進時大盤濾網沒過（照規則不買），歸為自己判斷/.test(ra.classWhy) && /11\/19 買進，照 11\/18 收盤的計畫：加權在季線下/.test(ra.classWhy), `11/18 收盤加權在季線下、11/19 買進（買點 11/18 持有期間）→ 自己判斷：「${ra.classWhy}」`);
  ok(ra.action === 'refSell' && !A.M.order.sells.length && A.M.order.ref.some(x => x.code === '2408') && !OrdUI.todo(A.P, new Set()).some(x => x.code === '2408'), '月線跌破季線：只放參考區（refSell），不進開盤賣、一鍵照做預設不做');
  const B = common(run('filt_stop120', { plan: pl, planHist: PH({ above60: true, stop120: true }), cards: mk() })), rb = B.M.rows[0];
  ok(rb.cls === 'own' && /加權跌破 120 日線 3%/.test(rb.classWhy), 'stop120 那天的計畫買進 → 自己判斷（寫出「加權跌破 120 日線 3%」）');
  const C = common(run('filt_ok', { plan: pl, planHist: PH({ above60: true }), cards: mk() })), rc = C.M.rows[0];
  ok(rc.cls === 'brk' && rc.action === 'sell', '對照：買進前一天濾網有過 → 照舊是突破持股、照規則賣');
  const E = common(run('filt_manual', { plan: pl, planHist: PH(), cards: mk({ note: '〔分類:突破〕' }) })), re = E.M.rows[0];
  ok(re.cls === 'brk' && re.classSrc === 'manual' && re.action === 'sell', '手動「改」成突破持股：手動優先，照突破賣法');
  const F = common(run('filt_byrule', { plan: pl, planHist: PH(), cards: [card('2408', '南亞科', 66, 2000, { bd: '2026-11-19', byRule: true })] }));
  ok(F.M.rows[0].cls === 'own', '照導師單登記的（byRule），買進那天濾網沒過也歸自己判斷');
  const G = common(run('filt_nohist', { plan: pl, cards: mk() }));
  ok(G.M.rows[0].cls === 'brk', '讀不到買進前一天的計畫：不猜，照舊分類（突破持股）');
  const J = common(run('filt_gap', { plan: pl, planHist: [{ d: '2026-11-05', dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: [] }], cards: mk() }));
  ok(J.M.rows[0].cls === 'brk', '買進前最後一份計畫隔太久（中間的計畫沒讀到）：不判斷'); }

console.log('十七、急跌期間第 2 天之後、空手：名單只供參考（不在一鍵照做、Telegram 不列成買單）');
{ const ph = [{ d: '2026-12-15', dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: DIPL }, { d: D, dipBuy: true, dipExit: false, stop120: false, above60: false, dipList: DIPL }];
  const NOW17 = { date: '2026-12-17', hm: '17:40', dow: 4 }, pl17 = plan({ above60: false, dipBuy: true }, { d: '2026-12-17' });
  const A = common(run('dipref_day2', { plan: pl17, now: NOW17, planHist: ph, cards: [] })), O = A.M.order;
  ok(!O.dip && O.dipRef && O.dipRef.items.length === 10 && O.dipRef.start === D && O.dipRef.buyD === '2026-12-17', `12/16 觸發、現在照 12/17 計畫：沒有急跌買單，名單 ${O.dipRef && O.dipRef.items.length} 檔只供參考`);
  const TXT = '急跌買進只在 12/17（觸發後第一天）開盤買；之後照回測不追買，名單只供參考';
  ok(O.dipRef.txt === TXT && A.ord.includes(TXT) && A.tg.includes(TXT) && A.M.headline.text.includes(TXT) && A.M.market.some(x => x.kind === 'dipref' && x.short.includes(TXT)), '今日頁／模擬頁（同一份 ordui）、Telegram、頂端一句話、導師建議都寫同一句');
  ok(!OrdUI.todo(A.P, new Set()).length && !OrdUI.picks(A.P).length && A.M.headline.nBuy === 0 && !/<u>急跌買進<\/u>（/.test(A.tg) && /急跌買進（只供參考，不買）/.test(A.tg), '一鍵照做、加到自選股都沒有；頂端「買 0 檔」；Telegram 只列「只供參考，不買」');
  ok(!/data-fill=/.test(A.ord.split('急跌買進 <span class="muted small">只供參考')[1] || 'data-fill='), '網頁參考名單沒有「帶入下單」按鈕');
  const B = common(run('dipref_day3', { plan: plan({ above60: false, dipBuy: true }, { d: '2026-12-18' }), now: { date: '2026-12-18', hm: '17:40', dow: 5 }, planHist: [...ph, { d: '2026-12-17', dipBuy: true, dipExit: false, stop120: false, above60: false, dipList: DIPL }], cards: [card('3661', '世芯', 3100, 50, { bd: '2026-11-20' })] }));
  ok(!B.M.order.dip && B.M.order.dipRef && B.M.order.dipRef.items.length === 10 && B.M.order.dipRef.txt === TXT, '第 3 天、手上只有突破持股（沒有急跌持股）：一樣只供參考，日子還是 12/17');
  const C = common(run('dipref_day1', { plan: plan({ above60: false, dipBuy: true }), planHist: ph, cards: [] }));
  ok(C.M.order.dip && C.M.order.dip.items.length === 10 && !C.M.order.dipRef && C.M.market.some(x => x.kind === 'dipbuy'), '對照：照 12/16（觸發日）計畫＝第一天：空手照舊列成要買的單');
  const N = common(run('dipref_nohist', { plan: plan({ above60: false, dipBuy: true }), cards: [] }));
  ok(!N.M.order.dip && N.M.order.dipRef && /確認不了今天是不是第一天/.test(N.M.order.dipRef.txt), '讀不到歷史計畫（確認不了觸發日）：不列買單，寫清楚只供參考'); }

console.log('十九、急跌持股整體跌 15% 就全賣；改規則以前買的持股照舊分類');
{ const ph = [{ d: '2026-12-10', dipBuy: false, dipExit: false, stop120: false, above60: false, dipList: DIPL }, { d: '2026-12-11', dipBuy: true, dipExit: false, stop120: false, above60: false, dipList: DIPL }];
  const mk = (r1, r2, o = {}) => [['2330', '台積電', 1000, r1], ['2317', '鴻海', 200, r2]].map(([c, n, b, r]) => { const x = card(c, n, b * r, 100000 / b, { bd: '2026-12-14', note: '急跌買進', sp: o.sp }); x.hold.cost = b; x.ind.lc = b * (o.lc ?? r); return x; });
  const go = (name, cards, extra = {}) => common(run(name, { plan: plan({ above60: false, dipBuy: true, ...extra }), planHist: ph, cards }));
  const A = go('dipstop', mk(.8, .88)), R = A.M.rows; ok(R.every(r => r.cls === 'dip' && r.action === 'sell' && r.key === 'dipStop') && A.M.order.sells.length === 2 && !A.M.order.dip && A.M.market.some(x => x.kind === 'dipstop'), '整體 −16%：兩檔都賣（包含只跌 12% 的），不再列急跌買單');
  const B = go('dipstop_not', mk(.8, .92)); ok(B.M.rows.every(r => r.action === 'hold' && /−14\.0%/.test(r.how)), '整體 −14%：都續抱，寫出目前 −14.0%（單一檔 −20% 也不賣）');
  const C = go('dipstop_live', mk(.8, .88, { lc: .95, sp: SP({}, { unclosed: true, hm: '10:30' }) })); ok(C.M.rows.every(r => r.action === 'hold' && r.pending), '盤中暫時 −16%、昨天收盤 −5%：只提醒，不列成要賣');
  const E = go('dipstop_exit', mk(1.1, 1.05), { above60: true, dipBuy: false, dipExit: true }); ok(E.M.rows.every(r => r.action === 'sell' && r.key !== 'dipStop'), '大盤站回季線：照舊全賣');
  const ep = [{ b: '2026-11-19', s: null }], cl = (bd, a, b) => classify({ hold: { buy_date: bd, note: '' }, ind: { brkEp: a, brkEp0: b } }).cls; ok(cl('2026-11-20', [], ep) === 'brk', '改規則以前照舊買點買的：仍是突破持股（賣點照樣提醒）');
  ok(cl('2027-01-05', [], [{ b: '2027-01-04', s: null }]) === 'own', '改規則以後、上方套牢太多的突破：自己判斷'); }

console.log('十八、資金只用帳戶現金（settings.cash）：capital 不再用於計算');
{ const cards = [card('2303', '聯電', 50, 3000, { byRule: true })], hv = 50 * 3000;
  const A = common(run('cash_only', { plan: plan(), cards, funds: { capital: 10000000, cash: 300000 } }));
  ok(A.M.order.equity === 300000 + hv && A.M.order.per === Math.round((300000 + hv) / 10) && /現金＋持股 450,000 的 1\/10/.test(A.ord), `總資產＝現金 30 萬＋持股 15 萬＝${A.M.order.equity}，每檔 ${A.M.order.per}（capital 1000 萬不影響）`);
  ok(A.M.order.stars.reduce((a, x) => a + x.shares * x.close, 0) <= 300000, '買的總額不超過可用現金');
  const B = common(run('capital_only', { plan: plan(), cards, funds: { capital: 10000000 } }));
  ok(B.M.order.per == null && B.M.order.equity == null && B.M.order.stars.every(x => x.shares == null) && !B.M.order.cashSet && /還沒填帳戶現金/.test(B.ord), '只有 capital、沒填帳戶現金：不算股數，提示填帳戶現金');
  const rd = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const nc = t => t.replace(/\/\/.*$/gm, ''); // 註解不算
  const wk = rd('../worker/src/index.js').replace(/async function paperRun[\s\S]*?(?=\n\/\/ ---------- )/, ''); // 舊的自動模擬帳號 paperRun（已停用）用的是模擬帳號自己的起始資金，不算
  const src = { '/api/pulse': rd('../functions/api/pulse.js'), 'worker（Telegram）': wk, '今日頁 today.js': rd('../web/today.js'), '導師模式設定 mentorui.js': rd('../web/mentorui.js'), 'shared/advice.js': rd('../shared/advice.js').replace(/\/\/.*$/gm, '') };
  const bad = Object.entries(src).filter(([, t]) => /capital/.test(nc(t))).map(([k]) => k); ok(!bad.length, `計算不再讀 capital：${bad.length ? '還有 ' + bad.join('、') : 'pulse、Telegram、今日頁、導師設定、advice 都沒有'}`); }

console.log(fails ? `\n有 ${fails} 項沒過` : '\n全部通過'); process.exit(fails ? 1 : 0);
