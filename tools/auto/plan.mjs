// 自動更新要抓哪一期（純函式：日期＋已有資料 → 要做的事），測試 tools/auto/test_auto.mjs
//   不靠「哪個排程觸發」決定，而是看今天過了哪些檢查日、資料有沒有、上次抓是不是在檢查日之前：
//   GitHub 排程常常延遲或整次跳過，下一個排程日會自己補上；已經抓過的就略過。
import { pubDate, pad } from '../revenue_lib.mjs';
import { addDays, monthEnd, availOf } from '../fund/lib.mjs';

export const prevYM = (ym, k = 1) => { const [y, m] = ym.split('-').map(Number), t = y * 12 + m - 1 - k; return `${Math.floor(t / 12)}-${pad(t % 12 + 1)}`; };

// 月營收：法定次月 10 日前公布 → 11 日抓，17 日再抓一次（10 日遇假日順延、晚報的）
export const revenueCps = ym => [addDays(pubDate(ym), 1), addDays(pubDate(ym), 7)];
// 季報：一般公司 5/15、8/14、11/14、隔年 3/31；金控 5/30、11/29，半年報金融保險業與 KY（第一上市）8/31；遇假日都會順延
//   → 截止日隔天先抓，幾天後補順延的，金控／KY 截止後再補一次（最後一次）
export function financialCps(y, q) {
  const a = availOf(y, q);
  return q === 4 ? [a, `${y + 1}-04-08`] : [a, `${a.slice(0, 8)}20`, `${y}-${pad(q * 3 + 3)}-02`];
}
const due = (cps, today, at) => { const c = cps.filter(x => x <= today); return c.length ? (!at || at < c.at(-1)) : false; };

// facts：{ rev:{年月:{L,O}}, revAt:{年月:日期}, val:{年月:{L,O}}, fin:{'2026Q3':{L,O}}, finAt, divAt:{年:日期}, groupsAt }
//   筆數是已有的檔數，At 是上次抓到的日子（台北時間）
export function plan(today, facts, parts = ['revenue', 'valuation', 'financials', 'dividends', 'groups']) {
  const out = [], cur = today.slice(0, 7), full = x => !!(x && x.L && x.O);
  const back = [3, 2, 1].map(k => prevYM(cur, k)); // 往回看三個月，漏掉的會補
  if (parts.includes('revenue')) for (const ym of back) {
    const cps = revenueCps(ym); if (cps[0] > today) continue;
    if (!full(facts.rev[ym])) out.push({ part: 'revenue', period: ym, why: '還沒有這個月' });
    else if (due(cps, today, facts.revAt[ym])) out.push({ part: 'revenue', period: ym, why: '補晚報的公司' });
  }
  if (parts.includes('valuation')) for (const ym of back) if (monthEnd(ym) < today && !full(facts.val[ym])) out.push({ part: 'valuation', period: ym, why: '還沒有這個月底' });
  if (parts.includes('financials')) {
    const y = +today.slice(0, 4);
    for (const [a, q] of [[y - 1, 2], [y - 1, 3], [y - 1, 4], [y, 1], [y, 2], [y, 3]]) {
      const k = `${a}Q${q}`, cps = financialCps(a, q); if (cps[0] > today || cps[0] < addDays(today, -200)) continue; // 只看最近兩三季
      if (!full(facts.fin[k])) out.push({ part: 'financials', period: k, why: '還沒有這一季' });
      else if (due(cps, today, facts.finAt[k])) out.push({ part: 'financials', period: k, why: '補晚報的公司（順延、金控、KY）' });
    }
  }
  if (parts.includes('dividends') && today >= `${cur}-02`) { // 每月 2 日起，補到上個月底（今年的部分抓到昨天）
    const y = prevYM(cur).slice(0, 4), at = facts.divAt[y];
    if (!at || at < `${cur}-02`) out.push({ part: 'dividends', period: y, since: at && at.slice(0, 4) === y ? at.slice(0, 7) : at ? `${y}-12` : `${y}-01`, why: '每月更新' });
  }
  if (parts.includes('groups') && today >= `${cur}-08` && (!facts.groupsAt || facts.groupsAt < `${cur}-08`)) out.push({ part: 'groups', period: cur, why: '每月更新' });
  return out;
}
