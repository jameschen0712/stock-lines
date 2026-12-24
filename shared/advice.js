// 導師建議：唯一的判斷引擎（網站今日頁、模擬投資頁、一鍵照做、加到自選股、Telegram 全部只讀這份輸出）。
// 這裡沒有新規則：賣點條件、大盤濾網、急跌買進都照原本回測的那一套（research／rs agent13 lib13 的 sim）；只負責把它們用「固定順序」算一次：
//   1 分類（每檔持股是 突破持股 brk／急跌持股 dip／自己判斷 own）
//   2 大盤層級：大盤站回季線 → 賣急跌持股；大盤跌破 120 日線 3%（stop120）→ 賣突破持股（急跌持股不受影響）
//      急跌持股整體（市值 ÷ 成本）收盤跌 15% 以上 → 全部賣（2026-12-25 起；DIP_STOP）
//      要賣的突破持股如果在今天急跌買進的成交值前 10 大裡（今天會急跌買進）→ 回測是賣掉又買回 → 改成「轉成急跌持股」（toDip，不賣不重買）
//   3 個股賣點（只用在突破持股，收盤確認）：甲 月線跌破季線、乙 賺過 30% 後連 2 天多頭整理、丙 賺過 50% 後連 2 天收在月線下且不是多頭強
//      自己判斷的持股照規則要賣時只當參考（refSell）
//   4 盤中暫時碰到賣點：黃燈，不進單子
// 每一檔只有一個 action（sell｜hold｜toDip｜refSell）、一個燈；偏集中、高檔爆量長黑只放 notes 副標。
import './sellsig.js';
import './highbuy.js';
import { fmt, rnd, pct } from './doctor.js';
import { candidates, fillBuys, SLOTS, FEE, TAX } from './mentor.js';
import { titleOf, nextOpen, FOOT, LU_NOTE, INEXACT } from './order.js';
const SellSig = globalThis.SellSig;

const HB = globalThis.HighBuy; // 高檔買點提醒（shared/highbuy.js）
export const MENTOR_CAP = 0.3; // 一檔占持股超過這個比例（再加 2 個百分點）就提醒「偏集中」；只提醒，不叫人賣
export const DIP_STOP = 0.15; // 和 updater/portfolio.js 相同
export const BT_TXT = '2016–2026 回測（含股息、扣成本，400 次小變動）年化約 35～45%、中位數約 39%，同期大盤含息約 19%；最大回檔約 −33%～−43%。2005–2014（只有上市股票）年化約 16%、同期大盤約 8%，最大回檔約 −46%。實際下單有滑價，成績會再低一些';
// 2026-12-24 以前的買點不看上方套牢；那時候買的持股照舊規則分類（不然會突然變成「自己判斷」、不再提醒賣點）
const OLD_SIG = '2026-12-24', OLD_BUY = '2026-12-28';
const DIP_HIST = '2015 年以來急跌買進觸發過 8 次：前 7 次都賺（+0.4%～+25.1%），第 8 次（2026-11-05 起）還在進行中。2008 年那次賠了約 36%，所以 2026-12-25 起加上「整體跌 15% 就全賣」：2008 年的虧損會少一大半，2015 年以來都沒有觸發過。次數很少，不能保證下次也賺。';
const NOTE = '以上是照規則算出來的提示，不是針對你個人的投資建議。';
export const CLS = { brk: '突破持股', dip: '急跌持股', own: '自己判斷' };
export const REF_TXT = '照規則屬於要出場的情況，但這檔不是照規則買的，只當參考';
const TAGN = { 急跌: 'dip', 突破: 'brk', 自己判斷: 'own' }, TAGW = { dip: '急跌', brk: '突破', own: '自己判斷' };
// 手動分類標籤（真實持股寫在 positions.note、模擬持股寫在該檔每一筆買單的 vt_orders.note）
export const tagOf = note => { const m = String(note || '').match(/〔分類:(急跌|突破|自己判斷)〕/); return m ? TAGN[m[1]] : null; };
export const withTag = (note, cls) => { const s = String(note || '').replace(/\s*〔分類:[^〕]*〕/g, '').trim(); return cls && TAGW[cls] ? `${s ? s + ' ' : ''}〔分類:${TAGW[cls]}〕` : (s || null); };
const md = d => `${+String(d).slice(5, 7)}/${+String(d).slice(8, 10)}`;
const lotsTxt = sh => sh >= 1000 ? `約 ${Math.floor(sh / 1000)} 張${sh % 1000 >= 100 ? ` ${Math.round((sh % 1000) / 100) * 100} 股` : ''}` : `約 ${sh} 股（零股）`;
const codeOf = x => typeof x === 'string' ? x : x && x.code;

// ---------- 急跌期間（照回測的 dipOn：第一次 dipBuy 開始，到 dipExit 結束） ----------
// planHist：[{ d, dipBuy, dipExit, stop120, dipList:[{code}] }]（舊到新，伺服器金鑰讀 daily_plan 本表）；最新計畫也併進來
function dipEpisodes(planHist, plan) {
  const P = [...(planHist || [])]; const mk = plan && plan.strat && plan.strat.mkt;
  if (plan && plan.d && mk && !P.some(p => p.d === plan.d)) P.push({ d: plan.d, dipBuy: mk.dipBuy, dipExit: mk.dipExit, stop120: mk.stop120, above60: mk.above60 == null ? null : !!mk.above60, dipList: mk.dipList });
  P.sort((a, b) => a.d < b.d ? -1 : 1); let on = null; const day = new Map(); // d → { on: 這一天是不是急跌期間, S: 這段的開始那天計畫 }
  for (const p of P) { if (!on && p.dipBuy) on = p; else if (on && p.dipExit) on = null; day.set(p.d, { p, S: on }); }
  return { P, day, cur: on };
}

// 買進那天照哪一份計畫：開盤買進照「前一個交易日收盤」的計畫（ep.P 裡比買進日早的最後一份；隔太久＝中間的計畫沒讀到，不判斷）。
//   回傳 { p, bad: 濾網沒過的原因 }；讀不到、或那份計畫沒有濾網資料就回傳 null（照舊分類，不猜）
function buyFilter(bd, ep) {
  if (!bd || !ep || !ep.P.length) return null; const p = ep.P.filter(x => x.d < bd).pop(); if (!p || Date.parse(bd) - Date.parse(p.d) > 6 * 864e5) return null;
  if (p.stop120) return { p, bad: '加權跌破 120 日線 3%' }; if (p.above60 === false) return { p, bad: '加權在季線下' }; return p.above60 === true ? { p, bad: null } : null;
}
export const FILTER_OWN = '買進時大盤濾網沒過（照規則不買），歸為自己判斷';

// ---------- 分類 ----------
// c：shared/doctor.js diagnose 的結果（c.hold 有 buy_date、note、byRule；c.ind.brkEp 是日線跑突破狀態機的持有區間）
export function classify(c, { plan, ep } = {}) {
  const H = c.hold || {}, bd = H.buy_date || null, note = String(H.note || '');
  const man = tagOf(note); if (man) return { cls: man, src: 'manual', why: `你手動設定成「${CLS[man]}」` };
  if (c.code === '0050') return { cls: 'dip', src: 'auto', why: '0050（舊版的急跌買進），大盤站回季線才賣' };
  if (/急跌/.test(note.replace(/〔分類:[^〕]*〕/g, ''))) return { cls: 'dip', src: 'auto', why: `${bd ? md(bd) + ' ' : ''}照急跌買進買的（買進紀錄寫「急跌」）` };
  if (bd && ep) { // 買進日在急跌期間、而且在那天（或前一個交易日計畫）的急跌名單裡
    const ds = ep.P.map(p => p.d), same = ds.includes(bd) ? bd : null, prev = ds.filter(d => d < bd).pop();
    for (const d of [same, prev].filter(Boolean)) { const x = ep.day.get(d); if (x && x.S && (x.p.dipList || []).some(z => codeOf(z) === c.code)) return { cls: 'dip', src: 'auto', why: `${md(bd)} 急跌期間買進、在急跌名單內` }; }
    // 急跌開始那天（大盤同時跌破 120 日線 3%）就持有、在名單內：照回測是「賣掉又買回」→ 從那天起算急跌持股（不然隔天又會被大盤全賣叫賣）
    const S = ep.cur; if (S && S.d < (plan && plan.d || '9') && S.stop120 && bd <= S.d && (S.dipList || []).some(z => codeOf(z) === c.code))
      return { cls: 'dip', src: 'auto', why: `${md(S.d)} 急跌買進開始時已持有、在名單內（照回測是賣掉又買回），已轉成急跌持股` };
  }
  // 大盤濾網沒過時買的：照規則那天不買突破買點 → 就算在買點持有期間也不算突破持股（賣點只當參考）
  const F = buyFilter(bd, ep);
  if (F && F.bad) return { cls: 'own', src: 'auto', filt: true, why: `${FILTER_OWN}（${md(bd)} 買進，照 ${md(F.p.d)} 收盤的計畫：${F.bad}）` };
  if (bd) {
    const HL = plan && plan.strat && plan.strat.near && plan.strat.near.brkHeld && Array.isArray(plan.strat.near.brkHeld.list) ? plan.strat.near.brkHeld.list : [];
    const z = HL.find(z => z[0] === c.code); if (z && z[2] && z[2] <= bd) return { cls: 'brk', src: 'auto', why: `${md(z[2])} 出現買點後買進（${md(bd)}），照突破新高的賣法`, hi: z[12] ?? null, hiD: z[2] };
    const E = (c.ind && c.ind.brkEp) || []; const e = E.find(e => e.b <= bd && (!e.s || bd <= e.s));
    if (e) return { cls: 'brk', src: 'auto', why: `${md(e.b)} 出現買點後買進（${md(bd)}），照突破新高的賣法`, hi: e.hi ?? null, hiD: e.b };
    const e0 = bd <= OLD_BUY ? ((c.ind && c.ind.brkEp0) || []).find(e => e.b <= OLD_SIG && e.b <= bd && (!e.s || bd <= e.s)) : null;
    if (e0) return { cls: 'brk', src: 'auto', why: `${md(e0.b)} 出現買點後買進（${md(bd)}，那時的規則還沒看上方套牢），照突破新高的賣法`, hi: e0.hi ?? null, hiD: e0.b };
  }
  if (H.byRule) return { cls: 'brk', src: 'auto', why: '照導師／開盤的單買進（突破新高），照突破新高的賣法' };
  return { cls: 'own', src: 'auto', why: bd ? `買進時（${md(bd)}）不在買點持有期間，也不在急跌名單` : '沒有買進日期，分不出是不是照規則買的' };
}

// ---------- 個股賣點（收盤確認；盤中那根只是預告） ----------
const prevDay = d => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
const SELL_LAB = { m2060: '月線跌破季線', weak2: '賺過 30% 後 K 棒連 2 天多頭整理', weakma: '賺過 50% 後連 2 天收在 20 日線下' };
const SELL_WHY = {
  m2060: `月線跌破季線代表這一段漲勢結束。這套規則不設買價停損，只看這個條件出場。${BT_TXT}。`,
  weak2: '賺過 30% 後，多頭轉弱（K 棒從多頭強變多頭整理、連 2 天）就收手，不等月線跌破季線。回測的報酬不輸原本的賣法，最大回檔略小，大賺的交易吐回比較少；但差距不大，還不算驗證有效。',
  weakma: '賺過 50% 後，連 2 天收盤都在 20 日線（月線）下面、K 棒也不是多頭強（紅色），就收手，不等月線跌破季線。回測的報酬不輸原本的賣法，大賺的交易吐回少約 3～4 個百分點；但差距不大，還不算驗證有效。',
};
function stockSell(c) {
  const H = c.hold, I = c.ind || {}, sp = I.sp || null; let key = null, o = null, pend = null;
  if (sp) {
    if (sp.on.m2060) { key = 'm2060'; o = sp.on.m2060; } else if (H.peakPct >= 0.3 && sp.on.weak2) { key = 'weak2'; o = sp.on.weak2; } else if (H.peakPct >= 0.5 && sp.on.weakma) { key = 'weakma'; o = sp.on.weakma; }
    else if (sp.live) pend = sp.live.m2060 ? 'm2060' : H.peakPct >= 0.3 && sp.live.weak2 ? 'weak2' : H.peakPct >= 0.5 && sp.live.weakma ? 'weakma' : null;
  } else { const s3 = I.st3; // 舊資料（沒有 sp）：說不出日期
    if (Number.isFinite(I.m20) && Number.isFinite(I.m60) && I.m20 < I.m60) key = 'm2060';
    else if (H.peakPct >= 0.3 && s3 && s3[1] === 1 && s3[2] === 1) key = 'weak2';
    else if (H.peakPct >= 0.5 && s3 && s3[1] !== 0 && s3[2] !== 0 && I.c0 < I.m20 && I.c1 < I.m20p) key = 'weakma'; }
  // when：new 最近一次收盤才出現、old 更早就出現還沒賣、unknown 資料不夠長、plain 舊資料
  const when = !key ? null : !sp || !o ? 'plain' : !o.known ? 'unknown' : !o.fresh ? 'old' : 'new';
  return { key, o, pend, sp, when };
}

// ---------- 主程式 ----------
// cards：checkup 的病歷卡（含沒持有的）；plan：最新 daily_plan.data（含 d、strat）；planHist：見 dipEpisodes；funds：{ cash }（帳戶現金＝settings.cash；null＝沒設定）
//   股數一律用「現金＋持股市值」的 1/10，而且不超過可用現金；settings.capital 已不再用於計算（2026-12-21 合併成單一「帳戶現金」）
// now：{ date, hm, dow }（台北）；closed：今天是平日但休市；market：checkup 的 market（t00 大盤）；planErr：計畫讀不到的原因
export function mentor({ cards, plan, planHist, funds, now, closed, market, planErr, cap = MENTOR_CAP }) {
  now = now || { date: '', hm: '' };
  const C = (cards || []).filter(c => !c.error && c.hold && c.hold.shares > 0);
  const hasPlan = !!(plan && plan.d), mk = hasPlan && plan.strat && plan.strat.mkt || null;
  const ep = dipEpisodes(planHist, hasPlan ? plan : null);
  const next = hasPlan ? nextOpen(plan.d) : null;
  const wk = d => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  const T = hasPlan ? titleOf(plan.d, next, now, closed) : { title: '開盤的單（最新收盤計畫讀不到，只列個股賣點）', day: now.date && wk(now.date) && now.hm < '13:30' && !closed ? '今天' : (now.dow === 5 || now.dow === 6 ? '下一個交易日' : '明天'), note: planErr || '找不到最新的收盤計畫（daily_plan 沒有資料）' };
  const day = T.day, nextTxt = sp => sp && (sp.dow === 5 || sp.dow === 6) ? '下一個交易日' : '明天';
  const total = C.reduce((a, c) => a + (c.hold.value || 0), 0);
  const dipList = mk && Array.isArray(mk.dipList) ? mk.dipList : [], inDip = code => dipList.some(z => codeOf(z) === code);
  const rows = [];
  // 1 分類
  for (const c of C) { const k = classify(c, { plan: hasPlan ? plan : null, ep }); rows.push({ c, code: c.code, name: c.name, sh: c.hold.shares, price: c.price, value: c.hold.value || 0, cls: k.cls, classWhy: k.why, classSrc: k.src, notes: [] });
    // 高檔買點買進的突破持股：只加副標提醒（hiTxt），不改燈號、不改動作（照研究，提早賣回測反而更差）
    if (k.cls === 'brk' && HB && HB.is(k.hi)) Object.assign(rows[rows.length - 1], { hi: k.hi, hiD: k.hiD, hiTxt: HB.held(k.hi), hiTip: HB.text(k.hi) }); }
  const hasDip = rows.some(r => r.cls === 'dip');
  // 急跌期間從哪一天觸發（歷史計畫裡 dipBuy 第一次為真、之後還沒站回季線）。只有讀到觸發日之前的計畫，才確定那天就是觸發日
  const dipStart = ep.cur && ep.P.some(p => p.d < ep.cur.d) ? ep.cur.d : null;
  const dipHeldIn = rows.filter(r => r.cls === 'dip' && inDip(r.code));
  // 觸發後第一個交易日（回測的開盤買進日＝照觸發日那份計畫下單）：已經有急跌持股但還沒滿名單 → 把名單裡還沒持有的補上
  const dipFill = !!(mk && mk.dipBuy && hasDip && hasPlan && dipStart && dipStart === plan.d && dipList.length && dipHeldIn.length < dipList.length);
  // 回測只在「觸發後第一個交易日」開盤買一次（照觸發日那份計畫下單）：最新計畫就是觸發日才列成要買的單；之後的日子（或確認不了觸發日）名單只供參考
  const dipFirst = !!(hasPlan && dipStart && dipStart === plan.d);
  const dipBuyD = dipStart ? ((ep.P.find(p => p.d > dipStart) || {}).d || nextOpen(dipStart).d) : null; // 觸發後第一個交易日（有下一份計畫就用它的日子，不然用下一個平日）
  const dipToday = !!(mk && mk.dipBuy && dipList.length && ((!hasDip && dipFirst) || dipFill)); // 今天會照「急跌買進」買（空手且是觸發後第一天，或觸發後第一天補滿）
  const dipLate = !!(mk && mk.dipBuy && dipList.length && !hasDip && !dipFirst); // 急跌期間、空手，但已經不是第一天：只供參考
  const DIPREF_TXT = dipStart ? `急跌買進只在 ${md(dipBuyD)}（觸發後第一天）開盤買；之後照回測不追買，名單只供參考` : '急跌買進只在觸發後第一天開盤買；這次讀不到之前的計畫，確認不了今天是不是第一天，照回測不追買，名單只供參考';
  // 急跌部位的停損：全部急跌持股合起來，「最後一個收盤」的市值比成本低 15% 以上 → 全賣。觸發那天就持有、轉成急跌持股的，成本從觸發日收盤算（回測是賣掉又買回）
  const DIPG = (() => { let v = 0, k = 0, now = 0; for (const r of rows) { if (r.cls !== 'dip') continue; const c = r.c, S = ep.cur, bd = c.hold.buy_date || null; let cost = c.hold.cost; if (S && bd && bd <= S.d) { const z = (S.dipList || []).find(z => codeOf(z) === r.code); if (z && z.close > 0) cost = z.close; }
      const lc = c.ind && c.ind.lc > 0 ? c.ind.lc : r.price; if (!(cost > 0) || !(lc > 0)) continue; v += lc * r.sh; now += (r.price || lc) * r.sh; k += cost * r.sh; } return k > 0 ? { g: v / k - 1, now: now / k - 1 } : null; })();
  const dipCut = !!(DIPG && DIPG.g <= -DIP_STOP + 1e-9), gp = x => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;
  const stop120 = !!(mk && mk.stop120), dipExit = !!(mk && mk.dipExit);
  const ma120 = mk && mk.ma120 ? fmt(Math.round(mk.ma120)) : '', ma60 = mk && mk.ma60 ? fmt(Math.round(mk.ma60)) : '';
  for (const r of rows) {
    const c = r.c, H = c.hold, w = total ? r.value / total : 0, lots = lotsTxt(r.sh);
    if (w > cap + 0.02) r.notes.push(`這檔占你持股 ${Math.round(w * 100)}%，偏集中（提醒，不是賣點）`);
    const gs = SellSig ? SellSig.good(c.sells || []) : []; if (gs.length) r.notes.push(`風險提醒（不是賣點）：${gs.map(t => SellSig.TYPES[t].name).join('、')}`);
    const set = (action, level, o) => Object.assign(r, { action, level, history: '', ifWrong: '', caveat: '', ...o });
    // 2 大盤層級
    if (r.cls === 'dip') {
      if (dipExit) { set('sell', 'red', { key: 'dipExit', sellDay: day, reason: '大盤站回季線（急跌買進的出場）', short: `大盤站回季線：急跌持股${day}開盤賣`, title: `${r.name}：大盤已站回季線`, how: `照「急跌買進」的出場：${day}開盤賣出${lots}，資金回到突破新高。`, why: '急跌買進只抓大跌後的反彈那段，站回季線就收手。', history: DIP_HIST }); continue; }
      if (dipCut) { set('sell', 'red', { key: 'dipStop', sellDay: day, reason: `急跌持股整體跌 ${Math.abs(DIPG.g * 100).toFixed(1)}%，超過 15%`, short: `急跌持股整體跌超過 15%：${day}開盤全賣`, title: `急跌持股整體跌了 ${Math.abs(DIPG.g * 100).toFixed(1)}%，超過 15%`, how: `照「急跌買進」的停損：${day}開盤賣出${lots}。這一段急跌期間不再買回，等大盤先站回季線。`, why: '急跌買進賺的是很快的反彈；跌超過 15% 代表這次可能跟 2008 年一樣跌不停，先全部賣掉。看的是全部急跌持股合起來，不是單一檔。', history: DIP_HIST }); continue; }
      if (DIPG && DIPG.now <= -DIP_STOP && c.ind && c.ind.sp && c.ind.sp.unclosed) { set('hold', 'yellow', { pending: true, key: 'dipStop', reason: '盤中急跌持股整體跌超過 15%', short: `盤中急跌持股整體 ${gp(DIPG.now)}，收盤還是跌超過 15% 就全賣`, title: `${r.name}：急跌持股整體暫時跌超過 15%`, how: '今天先不用賣。收盤後再看一次，還是跌超過 15% 就下個交易日開盤全部賣。', why: '停損以收盤為準。', history: DIP_HIST }); continue; }
      set('hold', 'green', { reason: '急跌持股：抱到大盤站回季線', short: `急跌持股，續抱到大盤站回季線${ma60 ? `（約 ${ma60}）` : ''}`, title: `${r.name}：急跌持股，續抱`, how: `照「急跌買進」：不看個股賣點，也不受大盤全賣影響，大盤站回季線${ma60 ? `（約 ${ma60}）` : ''}才全部賣；另外，全部急跌持股合起來收盤跌 15% 以上就全賣${DIPG ? `（目前 ${gp(DIPG.now)}）` : ''}。`, why: '急跌買進只抓大跌後的反彈那段；中途個股轉弱、大盤跌破 120 日線都不賣（回測就是這樣做）。', history: DIP_HIST, ifWrong: '如果跌不回頭（像 2008 年），整體跌 15% 就全部賣，不繼續等。' }); continue;
    }
    const S = stockSell(c); r.key = S.key; r.when = S.when; r.since = S.o ? S.o.d : null;
    const afterPlan = !!(S.key && S.o && hasPlan && S.o.d > plan.d); // 比這份計畫還新的收盤才出現（收盤更新還沒跑完）
    let ruleWhy = null, ruleKey = null;
    if (stop120) { ruleKey = 'stop120'; ruleWhy = '大盤跌破 120 日線 3%'; }
    else if (S.key) { ruleKey = S.key; ruleWhy = SELL_LAB[S.key]; }
    if (r.cls === 'brk' && ruleKey && dipToday && inDip(r.code)) { // 要賣、但今天急跌買進會買回來：轉成急跌持股
      set('toDip', 'yellow', { key: ruleKey, reason: `轉成急跌持股（${ruleWhy}，但在今天急跌買進的名單裡）`, short: `轉成急跌持股，不賣：抱到大盤站回季線${ma60 ? `（約 ${ma60}）` : ''}`,
        title: `${r.name}：${ruleWhy}，但在今天急跌買進的成交值前 10 大裡`, how: `${day}開盤不用賣、也不用再買。照回測，這檔是「賣掉又買回」，等於續抱；之後改照急跌買進的賣法，大盤站回季線${ma60 ? `（約 ${ma60}）` : ''}才賣，大盤全賣、個股賣點都不再適用。`,
        why: '回測的順序是先照規則賣，再照急跌買進買成交值前 10 大；同一檔賣了又買回，只是多付手續費和稅，所以直接留著、改算急跌持股。', history: DIP_HIST }); continue;
    }
    if (ruleKey) {
      const caveat = r.cls === 'own' ? '這套賣法只驗證過照買點買進的情況；這檔不是照買點買的，只能當參考。' : '';
      let reason, short, title, how, why, history = '', late = false, extra = '';
      const sDay = afterPlan ? nextTxt(S.sp) : day;
      if (ruleKey === 'stop120') { reason = '大盤跌破 120 日線 3%，全部出場'; short = `大盤跌破 120 日線 3%：${sDay}開盤賣`; title = `${r.name}：大盤跌破 120 日線${ma120 ? `（約 ${ma120}）` : ''} 3%`;
        how = `照「突破新高」的大盤濾網：持股全部出場、先不買，${sDay}開盤賣出${lots}；等大盤站回 120 日線再開始。`; why = '大盤濾網是這套規則裡唯一能明顯降低回檔的部分（回測裡加了它，最大回檔明顯變小，報酬還變高；加了之後最大回檔仍約 −33%～−39%）。'; }
      else { const o = S.o, lab = SELL_LAB[ruleKey], pk = Math.round((H.peakPct || 0) * 100), I = c.ind || {};
        const what = ruleKey === 'm2060' ? '月線跌破季線' : ruleKey === 'weak2' ? `買進後最高賺過 ${pk}%，K 棒連 2 天多頭整理（多頭轉弱）` : `買進後最高賺過 ${pk}%，連 2 天收盤低於 20 日線、K 棒不是多頭強`;
        const maq = ruleKey === 'm2060' ? `（目前月線 ${fmt(rnd(I.m20))}、季線 ${fmt(rnd(I.m60))}）` : '';
        if (S.when === 'new') { const dd = S.sp && S.sp.hasToday && !S.sp.unclosed ? '今天' : S.sp && S.sp.today && o.d === prevDay(S.sp.today) ? '昨天' : md(o.d) + ' ';
          reason = lab; short = `${dd}收盤出現賣點（${lab}）：${sDay}開盤賣`; title = `${r.name} ${dd}收盤出現賣點：${what}${maq}`; }
        else if (S.when === 'old') { late = true; reason = `${lab}（${md(o.d)} 就出現，還沒賣）`;
          if (o.beforeBuy) { short = `賣點在 ${md(o.d)} 就出現（比你買進還早）：${sDay}開盤賣`; title = `${r.name} ${what}在 ${md(o.d)} 就出現，比你買進的日子還早${maq}`; }
          else { short = `${md(o.d)} 收盤就出現賣點（${lab}），還沒賣：${sDay}開盤補賣`; title = `${r.name} 在 ${md(o.d)} 收盤就出現賣點：${what}${maq}`; }
          if (o.since != null && o.nextD) { const a = Math.abs(o.since * 100).toFixed(1); extra = `如果照規則在 ${md(o.nextD)} 開盤（${fmt(o.nextOpen)}）賣掉：到現在股價${Math.abs(o.since) < 0.005 ? '和那時差不多' : o.since < 0 ? `又跌了 ${a}%，沒賣多賠了這一段` : `反而漲了 ${a}%，這次沒賣比較好，但不代表下次也是`}。`; } }
        else if (S.when === 'unknown') { late = true; reason = `${lab}（已經持續一段時間）`; short = `賣點已經出現一段時間（${lab}），還沒賣：${sDay}開盤補賣`; title = `${r.name}：${what}，已經持續一段時間（手上的歷史資料不夠長，查不到是哪一天開始的）${maq}`; }
        else { reason = lab; short = `${lab}：${sDay}開盤賣`; title = `${r.name}：${what}${maq}`; }
        how = `照「突破新高」的賣法：${sDay}開盤賣出${lots}。${ruleKey === 'm2060' ? '如果賣了又漲，等它重新創 20 日新高、站上季線再買回來。' : '如果賣了又漲，等它重新創 20 日新高、站上季線、K 棒是多頭強時再買回來。'}`;
        why = SELL_WHY[ruleKey] + extra; history = ruleKey === 'm2060' ? '單看一次出場不一定賣在好位置（月線跌破季線比較慢，常已從高點回落一段），但整套規則長期比抱大盤好。' : ''; }
      if (r.cls === 'own') { set('refSell', 'yellow', { key: ruleKey, reason: `參考：${reason}`, short: `${REF_TXT}（${ruleKey === 'stop120' ? '大盤跌破 120 日線 3%' : SELL_LAB[ruleKey]}）`, title, how: `要不要賣你自己決定。如果想照規則做，就是${sDay}開盤賣出${lots}。`, why, history, caveat, late }); continue; }
      set('sell', 'red', { key: ruleKey, reason, short, title, how, why, history, late, afterPlan, sellDay: sDay }); continue;
    }
    if (S.pend) { const lab = SELL_LAB[S.pend], nx = nextTxt(S.sp);
      set('hold', 'yellow', { pending: true, key: S.pend, reason: `盤中暫時碰到賣點（${lab}）`, short: `盤中暫時碰到賣點（${lab}），收盤還成立才算，${nx}開盤賣${r.cls === 'own' ? '（只當參考）' : ''}`,
        title: `${r.name} 盤中暫時碰到賣點（${lab}），還沒收盤`, how: `今天先不用賣。收盤後再看一次：條件還成立才算賣點，${nx}開盤賣出${lots}；收盤時不成立就不算。`,
        why: '賣點以收盤為準。現在是用盤中的價格先算的，收盤前還會變；回測顯示盤中一碰到就賣，成績會差很多，所以這裡只是先提醒你。', caveat: r.cls === 'own' ? '這檔不是照規則買的，只當參考。' : '' }); continue; }
    const lo = (c.levels || []).find(l => l.key === 'lo20');
    set('hold', 'green', { reason: '沒有照規則的賣點', short: r.cls === 'own' ? '照規則沒有要出場的情況，續抱（不是照規則買的，賣點只當參考）' : '今天不用動，續抱',
      title: `${r.name}：今天不用動`, how: `續抱。${r.cls === 'brk' ? '照突破新高的賣法：月線跌破季線、賺過 30%／50% 後轉弱、大盤跌破 120 日線 3%，這幾種出現才賣。' : ''}${lo ? `防守價 ${fmt(lo.price)}（近 20 個交易日低點）只當參考。` : ''}`,
      why: `沒有出現照規則的賣點${c.ind && c.ind.stateName ? `；K 棒目前是「${c.ind.stateName}」` : ''}。` });
  }
  for (const r of rows) if (r.level === 'green' && r.notes.length) r.level = 'yellow'; // 有提醒的綠燈改黃燈（動作不變）
  for (const r of rows) { r.refTxt = r.c.hold.refTxt || '';
    // 病歷卡的「月線跌破季線（照規則要賣）」只適用突破持股；急跌持股、轉成急跌、自己判斷的拿掉這一段，免得同一行又說要賣
    if (r.refTxt && (r.cls !== 'brk' || r.action === 'toDip')) r.refTxt = r.refTxt.replace(/。$/, '').split('；').filter(x => !/月線|照規則/.test(x)).join('；') + '。'; r.thr = r.cls === 'brk' && r.c.hold.thr ? Math.round(r.c.hold.thr * 100) / 100 : null; delete r.c; }

  // ---------- 單子 ----------
  const sells = rows.filter(r => r.action === 'sell'), toDip = rows.filter(r => r.action === 'toDip'), refs = rows.filter(r => r.action === 'refSell');
  const sold = new Set(sells.map(r => r.code)), heldAfter = new Set(rows.filter(r => !sold.has(r.code)).map(r => r.code)), heldAll = new Set(rows.map(r => r.code));
  const cash = funds && funds.cash != null && Number.isFinite(+funds.cash) ? +funds.cash : null;
  const equity = cash != null ? cash + total : null, per = equity != null && equity > 0 ? equity / SLOTS : null;
  const net = r => { const g = (r.price || 0) * r.sh; return g - g * (FEE + TAX); };
  let avail = cash != null ? cash + sells.reduce((a, r) => a + net(r), 0) : null;
  const srow = r => ({ code: r.code, name: r.name, shares: r.sh, ref: r.price, why: r.reason, late: r.late || undefined, afterPlan: r.afterPlan || undefined, day: r.sellDay || day });
  const order = { d: hasPlan ? plan.d : null, next, noPlan: !hasPlan, sells: sells.map(srow), ref: refs.map(srow), toDip: toDip.map(r => ({ code: r.code, name: r.name, shares: r.sh, ref: r.price, why: r.reason })),
    pend: rows.filter(r => r.pending).map(r => ({ code: r.code, name: r.name, why: r.reason })), nHold: rows.length, cash: cash != null ? Math.round(cash) : null, per: per && Math.round(per), equity: equity && Math.round(equity),
    mk: { ok: false, stop120, below60: !!mk && !mk.above60, known: !!mk }, exact: true, nNew: 0, stars: [], rest: [], nRest: 0, refOnly: [], nRef: 0, full: false, dip: null, txt: { foot: FOOT, lu: LU_NOTE, inexact: INEXACT } };
  // 現金狀態（畫面用來說明股數為什麼算不出來）：unset＝導師模式沒設定現金；avail0＝先算賣出後的可用現金（買進前）
  order.cashSet = cash != null; order.avail0 = avail != null ? Math.round(avail) : null;
  if (hasPlan) {
    const CA = candidates(plan), ok = !!mk && !stop120 && !!mk.above60; order.mk.ok = ok; order.exact = CA.exact; order.nNew = CA.list.length;
    const hiN = x => HB && HB.is(x.hi) ? { hi: x.hi, notes: [HB.text(x.hi)] } : {}; // 高檔買點：只加提醒（notes），買不買、股數都不變
    const tag = x => ({ code: x.code, name: x.name, close: x.close, lu: x.lu, wk: x.wk, nw: x.nw, since: x.since, ...hiN(x) });
    const notHeld = CA.list.filter(x => !heldAll.has(x.code)); // 已持有（不管要不要賣）的不再列進「買」那一段，免得同一檔又買又賣
    if (!ok) { order.refOnly = notHeld.slice(0, 30).map(tag); order.nRef = notHeld.length; }
    else { const R = fillBuys(CA.list, { held: heldAll, keep: heldAfter.size, per, avail }); avail = R.avail; const SS = new Set(R.buys.map(b => b.code));
      order.stars = R.buys.map(b => ({ code: b.code, name: b.name, close: b.close, shares: b.shares, limit: b.limit, lu: b.lu, wk: b.wk, nw: b.nw, since: b.since, ...hiN(b) }));
      const rest = notHeld.filter(x => !SS.has(x.code)); order.rest = rest.slice(0, 30).map(tag); order.nRest = rest.length; order.full = heldAfter.size + order.stars.length >= SLOTS; }
    // 急跌買進（回測：先賣，再買成交值前 10 大、只排除仍持有的；轉成急跌持股的那幾檔算在名單裡、不重買）
    if (dipToday) { const TD = new Set([...toDip.map(r => r.code), ...dipHeldIn.map(r => r.code)]), slots = dipList.filter(z => !heldAfter.has(codeOf(z)) || TD.has(codeOf(z))), buyL = slots.filter(z => !TD.has(codeOf(z)));
      const pool = avail != null ? avail + [...toDip, ...dipHeldIn].reduce((a, r) => a + (r.price || 0) * r.sh, 0) : null, each = pool != null && pool > 0 ? Math.min(pool / Math.max(1, slots.length), avail / Math.max(1, buyL.length)) : null; let left = avail; // 每份照回測（現金＋已持有那幾份的市值）÷ 名單檔數；現金不夠分時改成現金平均分給要買的，不讓最後幾檔只剩零頭
      let items = []; for (const z of buyL) { let sh = null; if (each != null) { const amt = Math.min(each, Math.max(0, left)); sh = Math.floor(amt / (z.close * (1 + FEE))) || null; if (sh) left -= sh * z.close * (1 + FEE); }
        if (each != null && !sh) continue; items.push({ dip: true, code: z.code, name: z.name, close: z.close, shares: sh, limit: Math.round(z.close * 1.1 * 100) / 100 }); }
      // 股數算不出來（現金沒設定，或設定了但賣完之後可用現金連一股都買不到）：名單照列、不寫股數，並說清楚原因（不默默不給股數，也不默默整段不見）
      let noCash = null; if (each == null || !items.length) { noCash = cash == null ? 'unset' : 'low'; left = avail; items = buyL.map(z => ({ dip: true, code: z.code, name: z.name, close: z.close, shares: null, limit: Math.round(z.close * 1.1 * 100) / 100 })); }
      if (items.length) order.dip = { items, each: noCash ? null : each && Math.round(each), nSlots: slots.length, nToDip: toDip.length, fill: dipFill || undefined, nHeld: dipHeldIn.length, start: dipStart, noCash: noCash || undefined }; }
    // 急跌期間第 2 天之後（空手）：名單只供參考，不寫股數、不進一鍵照做／Telegram 的買單
    if (dipLate) { const L = dipList.filter(z => !heldAll.has(codeOf(z))); order.dipRef = { items: L.map(z => ({ code: z.code, name: z.name, close: z.close })), start: dipStart, buyD: dipBuyD, txt: DIPREF_TXT }; }
  }
  const nB = order.stars.length + (order.dip ? order.dip.items.length : 0);
  // ---------- 頂端一句話（檔數＝單子檔數） ----------
  const names = L => L.length > 4 ? `${L.slice(0, 4).join('、')}…等 ${L.length} 檔` : L.join('、');
  const S0 = order.sells.filter(x => !x.afterPlan), S1 = order.sells.filter(x => x.afterPlan);
  const parts = [];
  if (S0.length || nB) parts.push(`${day}開盤：${[S0.length ? `賣 ${S0.length} 檔（${names(S0.map(x => x.name))}）` : '', nB ? `買 ${nB} 檔` : ''].filter(Boolean).join('、')}，單子在下面。`);
  if (S1.length) parts.push(`${names(S1.map(x => x.name))} 今天收盤剛出現賣點，${S1[0].day}開盤賣 ${S1.length} 檔。`);
  if (toDip.length) parts.push(`${names(toDip.map(x => x.name))} 轉成急跌持股，不賣（${toDip.length} 檔）。`);
  if (refs.length) parts.push(`${names(refs.map(x => x.name))} 不是照規則買的，規則屬於要出場，只當參考（${refs.length} 檔）。`);
  if (order.pend.length) parts.push(`${names(order.pend.map(x => x.name))} 盤中暫時碰到賣點，收盤還成立才算數。`);
  const m = market && market.t00, mood = m ? `加權${m.mood}（${pct(m.chg, 2)}）` : '';
  if (!parts.length) parts.push(`${day}開盤不用動：${rows.length ? '持股沒有照規則的賣點' : '沒有持股'}，也沒有要買的。${mood ? mood + '。' : ''}`);
  if (order.dipRef) parts.push(`${DIPREF_TXT}。`);
  if (!hasPlan) parts.push('最新收盤計畫讀不到，大盤濾網和買進名單先不列。');
  const headline = { level: S0.length || S1.length || nB ? 'red' : toDip.length || refs.length || order.pend.length || rows.some(r => r.level === 'yellow') ? 'yellow' : 'green', text: parts.join(''), nSell: order.sells.length, nBuy: nB };
  // ---------- 大盤層級的說明（沒有個股、不帶燈號） ----------
  const mkt = [];
  if (stop120 && rows.some(r => r.cls !== 'dip')) mkt.push({ kind: 'mkstop', short: '大盤跌破 120 日線 3%：突破持股全部出場、先不買', title: `大盤跌破 120 日線${ma120 ? `（約 ${ma120}）` : ''} 3%`, how: '照「突破新高」的大盤濾網：突破持股全部出場、先不買，等大盤站回 120 日線再開始。急跌持股不受影響。', why: '大盤濾網是這套規則裡唯一能明顯降低回檔的部分。' });
  if (dipCut && !dipExit) mkt.push({ kind: 'dipstop', short: '急跌持股整體跌超過 15%：全部賣', title: `急跌持股整體 ${gp(DIPG.g)}`, how: `照「急跌買進」的停損：急跌持股${day}開盤全部賣出，這一段急跌期間不再買回。`, why: '急跌買進賺的是很快的反彈；跌超過 15% 就先離開，避免像 2008 年那樣一路抱到賠三成以上。', history: DIP_HIST });
  if (dipExit && rows.some(r => r.cls === 'dip')) mkt.push({ kind: 'dipsell', short: '大盤站回季線：急跌持股全部賣', title: '大盤已站回季線', how: `照「急跌買進」：急跌持股${day}開盤全部賣出，資金回到突破新高。`, why: '急跌買進只抓大跌後的反彈那段，站回季線就收手。' });
  if (dipFill) mkt.push({ kind: 'dipfill', short: `急跌買進第一天：補滿名單，已持有 ${dipHeldIn.length} 檔${toDip.length ? `（另有 ${toDip.length} 檔轉成急跌持股）` : ''}`, title: `急跌買進在 ${md(dipStart)} 收盤觸發，${day}開盤是照規則買進的那一天`, how: `照「急跌買進」：名單成交值前 10 大裡還沒持有的，${day}開盤補上（每份照回測算：可用現金加上已持有的急跌持股市值，平均分給名單）。第一天之後就不再加買。`, why: '回測裡急跌觸發後只在第一個交易日買一次、買滿名單；你已經先買了幾檔，剩下的份額在這一天補上，之後不再加買。', history: DIP_HIST });
  else if (dipToday) mkt.push({ kind: 'dipbuy', short: `大盤急跌：空手的錢平均買成交值前 10 大${toDip.length ? `（其中 ${toDip.length} 檔已持有，轉成急跌持股）` : ''}`, title: `大盤比季線低 10% 以上（約 ${fmt(mk.dipLine)} 以下）${dipStart ? `，${md(dipStart)} 收盤觸發` : ''}`, how: `照「急跌買進」：空手的錢平均分給成交值前 10 大，${day}開盤買（只有觸發後第一天這一次）；等大盤站回季線再全部賣；全部合起來跌 15% 以上也全賣。`, why: '大跌後的反彈常常很快，成交值最大的股票反彈通常比大盤多。回測裡一段急跌期間只在觸發後第一個交易日買一次。', history: DIP_HIST });
  else if (dipLate) mkt.push({ kind: 'dipref', short: `急跌期間${dipStart ? `（${md(dipStart)} 觸發）` : ''}：${DIPREF_TXT}`, title: '大盤還在季線下 10% 以上', how: `${day}開盤不用照急跌買進買。名單只供參考；等下一次急跌觸發（大盤先站回季線、之後再跌到季線下 10%）才會再列成要買的單。`, why: '回測裡一段急跌期間只在觸發後第一個交易日開盤買一次；之後每天追買沒有回測過，不照做。', history: DIP_HIST });
  else if (mk && mk.dipBuy && hasDip && !dipCut) mkt.push({ kind: 'dipon', short: `急跌期間${dipStart ? `（${md(dipStart)} 觸發）` : ''}：已經有急跌持股，不再加買`, title: '大盤還在季線下 10% 以上', how: `急跌持股抱到大盤站回季線；全部合起來收盤跌 15% 以上就全賣${DIPG ? `（目前 ${gp(DIPG.now)}）` : ''}。這段期間不再另外買急跌名單。`, why: '回測裡一段急跌期間只買一次。' });
  return { v: 2, d: order.d, T, day, rows, order, headline, market: mkt, bull: market && market.t00 ? market.t00.above60 : null, note: NOTE };
}

// 不變式（測試和 /api 都可以呼叫）：回傳違反的項目（空陣列＝都成立）
export function check(M) {
  const bad = [], R = M.rows, O = M.order;
  for (const r of R) if (!['sell', 'hold', 'toDip', 'refSell'].includes(r.action)) bad.push(`${r.name} 的 action 不對：${r.action}`);
  const codes = R.map(r => r.code); if (new Set(codes).size !== codes.length) bad.push('同一檔出現兩次');
  const red = new Set(R.filter(r => r.level === 'red').map(r => r.code)), sel = new Set(O.sells.map(x => x.code));
  if (red.size !== sel.size || [...red].some(c => !sel.has(c))) bad.push('單子的賣和紅燈不一致');
  for (const r of R) if (r.action === 'sell' && /不用動|續抱/.test(r.short)) bad.push(`${r.name} 同時有賣和「不用動」`);
  const buys = new Set([...O.stars, ...(O.dip ? O.dip.items : [])].map(x => x.code));
  for (const c of sel) if (buys.has(c)) bad.push(`${c} 同時要買又要賣`);
  for (const x of O.toDip) if (sel.has(x.code) || buys.has(x.code)) bad.push(`${x.name} 轉成急跌持股卻在賣單或買單`);
  for (const c of codes) if (buys.has(c)) bad.push(`${c} 已持有卻在買單`);
  for (const x of [...O.rest, ...O.refOnly]) if (codes.includes(x.code)) bad.push(`${x.name} 已持有卻列在買的名單`);
  const nB = O.stars.length + (O.dip ? O.dip.items.length : 0); if (M.headline.nSell !== O.sells.length || M.headline.nBuy !== nB) bad.push('頂端一句話的檔數和單子不一致');
  return bad;
}

// 分類要用的歷史計畫（急跌期間、急跌名單、買進那天的大盤濾網、急跌觸發日）：一次用日期範圍讀 daily_plan 本表（需要伺服器金鑰；一般使用者權杖只能讀 view，table 傳 'daily_plan_public'）。
//   get(path) → JSON；buyDates 持股的買進日（空手也要讀：急跌買進要知道觸發日）；today 台北今天。
//   從「最早買進日再往前 60 天」和「今天往前 200 天」比較早的那天開始（找得到急跌期間從哪天開始），最多 400 天。
export const PLANHIST_SEL = 'd,dipBuy:data->strat->mkt->dipBuy,dipExit:data->strat->mkt->dipExit,stop120:data->strat->mkt->stop120,above60:data->strat->mkt->above60,dipList:data->strat->mkt->dipList';
export async function loadPlanHist(get, buyDates, today, table = 'daily_plan') {
  const ds = (buyDates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '').slice(0, 10))).map(d => String(d).slice(0, 10)).sort();
  const day = 864e5, t1 = Date.parse((today || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)) + 'T00:00:00Z');
  const t0 = Math.max(Math.min(ds.length ? Date.parse(ds[0] + 'T00:00:00Z') - 60 * day : t1, t1 - 200 * day), t1 - 400 * day);
  const from = new Date(t0).toISOString().slice(0, 10);
  const R = await get(`${table}?select=${PLANHIST_SEL}&d=gte.${from}&order=d&limit=1000`);
  return (R || []).map(r => ({ d: r.d, dipBuy: !!r.dipBuy, dipExit: !!r.dipExit, stop120: !!r.stop120, above60: r.above60 == null ? null : !!r.above60, dipList: Array.isArray(r.dipList) ? r.dipList.map(z => ({ code: z.code, name: z.name, close: z.close })) : [] }));
}
