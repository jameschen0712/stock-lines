// 導師模式（突破新高＋大盤濾網；2026-12 用官方補齊的 2016–2026 資料、比例還原重測：含股息、扣成本，400 次小變動年化約 32～39%、中位數約 36%，同期大盤含息約 19%；最大回檔約 −33%～−39%；實際下單有滑價，成績會再低一些）：依學員的持股與現金，排出下一個交易日開盤要賣、要買的股票
// 規則（全部看 K 線圖的客觀條件，跟買價無關）：
//   賣：持股的 20 日線跌破 60 日線；買進後最高賺過 30% 的，K 棒連 2 天多頭整理；最高賺過 50% 的，連 2 天「收盤低於 20 日線、K 棒不是多頭強」；或大盤跌破 120 日線 3%（全部賣）。
//   買：大盤在 60 日線上、而且沒跌破 120 日線 3% 時，突破新高名單（收盤創 20 日新高、站上季線、月線在季線上，成交值大的先）補滿 10 檔，每檔「總資產的 1/10」，可買零股。
//   風控：每檔最多 1/10，不集中。
import { adjust, compute } from './calc.js';
export const SLOTS = 10, FEE = 0.001425, TAX = 0.003;
const sma = (a, n, k) => { let t = 0; for (let j = k - n + 1; j <= k; j++) t += a[j]; return t / n; };

// 買的候選名單：最新一個收盤才出現的新買點（每日更新照 K 線圖同一套買賣點狀態機算好的 strat.near.brkNew，和 K 線圖、雷達一致；成交值大的在前）。
//   名單本身只看個股的 K 線，不含大盤濾網；大盤濾網由 advise／shared/order.js 另外判斷。
//   lu 今天收漲停、wk 週三線（1 翻多／0 沒有／−1 上市太短）、nw 新股；exact＝是不是新買點名單。
//   舊的計畫資料沒有 brkNew：退回 strat.brk（今天收盤創 20 日新高的全部，含更早就出現買點、今天再創新高的；沒有漲停價，用「收盤漲幅 ≥ 9.5%」近似漲停）
// 買的候選名單＝回測用的那一份：今天收盤創 20 日新高、站上季線、月線在季線上、K 棒不是空頭反彈的全部（strat.brk，成交值大的先），
//   不管 K 線圖上這檔是不是更早就出現過買點（回測就是這樣買：手上沒有、今天符合條件就可以買）。
//   brkNew（今天收盤才出現的新買點）只用來補標籤：週三線、新股、收盤漲停；不在 brkNew 裡的，從 brkHeld 找出 K 線圖上的買點日（since），標「買點在 M/D，今天又創新高」。
//   大盤濾網沒過時 strat.brk 是空的，這時用 brkNew 當「只供參考」的名單（order.js 不會拿它補名額）。
export function candidates(plan) { const S = (plan && plan.strat) || {}, near = S.near || {}, N = near.brkNew, H = near.brkHeld;
  const okN = N && Array.isArray(N.list) && (!N.d || N.d === plan.d), NM = new Map(okN ? N.list.map(z => [z[0], z]) : []);
  const HM = new Map(H && Array.isArray(H.list) ? H.list.map(z => [z[0], z[2]]) : []);
  const fromN = z => ({ code: z[0], name: z[1], close: z[2], val20: z[3], nw: z[4] ? 1 : 0, lu: z[5] ? 1 : 0, wk: z[6] == null ? null : z[6], since: null });
  const B = S.brk || [];
  if (B.length) return { exact: okN, list: B.map(x => { const z = NM.get(x.code); if (z) return { ...fromN(z), close: x.close, val20: x.val20 };
    return { code: x.code, name: x.name, close: x.close, val20: x.val20, nw: null, lu: x.chg >= 0.095 ? 1 : 0, wk: null, since: okN ? (HM.get(x.code) || 'earlier') : null }; }) };
  return { exact: okN, list: okN ? N.list.map(fromN) : [] }; }
// 照名單補滿名額（買的邏輯只有這一份，網站「明天開盤的單」和 Telegram 共用）：
//   keep 留下來的持股檔數、held 已持有的代號、per 每檔金額、avail 可以用的現金。
//   per 是 null（沒設定資金）就只排名額、不算股數；avail 是 null（只知道總資金、不知道現金）就不受現金限制。
export function fillBuys(L, { held, keep, per, avail }) { const buys = [];
  for (const x of L) { if (keep + buys.length >= SLOTS) break; if (held.has(x.code)) continue;
    const base = { code: x.code, name: x.name, close: x.close, limit: Math.round(x.close * 1.1 * 100) / 100, why: '創 20 日新高、站上季線', lu: x.lu, wk: x.wk, nw: x.nw, since: x.since };
    if (per == null) { buys.push({ ...base, shares: null }); continue; }
    const amt = avail == null ? per : Math.min(per, avail); if (amt < per * 0.3) break; const sh = Math.floor(amt / (x.close * (1 + FEE))); if (sh < 1) continue;
    buys.push({ ...base, shares: sh }); if (avail != null) avail -= sh * x.close * (1 + FEE); }
  return { buys, avail }; }

// pos：未賣出的持股 [{id,code,name,shares,buy_price,rule}]；cash：現金；plan：最新 daily_plan.data；hist：{code:[{d,o,h,l,c,v,ref}]}（近 80 天，舊到新）
export function advise({ pos, cash, plan }, hist) {
  const CAND = candidates(plan), L = CAND.list; const mk = plan.strat && plan.strat.mkt; const port = plan.port || {};
  const mkSell = !!(mk && mk.stop120), mkUp = !!(mk && mk.above60);
  const hold = [], sells = [];
  for (const p of pos) {
    const H = hist[p.code]; let last = null, thr = null, below = false, big = false, wk = false, peak = null, thrBig = null, belowP = false, bigP = false, wkP = false;
    if (H && H.length >= 61) { const R = adjust(H); const C = R.map(r => r.c), k = C.length - 1; const toRaw = R[k].rc / C[k]; last = R[k].rc; // 比例還原：還原價 × toRaw＝原始價（最後一根 toRaw＝1）；只有近 200 天、沒給日曆和外部事件表，用資料庫的參考價還原
      below = sma(C, 20, k) < sma(C, 60, k); // 月線跌破季線
      belowP = sma(C, 20, k - 1) < sma(C, 60, k - 1); // 前一天就已經是這樣（只用來分「這次收盤才出現」和「更早就出現、還沒賣」，不影響賣不賣）
      // 買進後最高曾賺（歷史資料範圍內的最高收盤 ÷ buy_price − 1），給下面 (乙)(丙) 兩種賣法用
      const bp = +p.buy_price; if (bp > 0) { const i0 = p.buy_date ? Math.max(0, R.findIndex(r => r.d >= p.buy_date)) : 0; let pk = -Infinity; for (let q = i0; q <= k; q++) pk = Math.max(pk, R[q].rc); peak = pk / bp - 1;
        if (peak >= 0.3 && R.length >= 150) { const S = compute(R).state; big = S[k] === 1 && S[k - 1] === 1; // (乙) 賺過 30% 後：K 棒連 2 天多頭整理（多頭轉弱）就賣
          wk = peak >= 0.5 && C[k] < sma(C, 20, k) && S[k] !== 0 && C[k - 1] < sma(C, 20, k - 1) && S[k - 1] !== 0;
          bigP = S[k - 1] === 1 && S[k - 2] === 1; wkP = C[k - 1] < sma(C, 20, k - 1) && S[k - 1] !== 0 && C[k - 2] < sma(C, 20, k - 2) && S[k - 2] !== 0; } } // (丙) 賺過 50% 後：連 2 天「收盤低於 20 日線、K 棒不是多頭強」就賣
      const s59 = C.slice(k - 58, k + 1).reduce((a, b) => a + b, 0), s19 = C.slice(k - 18, k + 1).reduce((a, b) => a + b, 0); thr = (s59 - 3 * s19) / 2 * toRaw; } // 明天收盤低於這個價，月線就會跌破季線
    const shortRule = ['A', 'B', 'P'].includes(p.rule) && p.tp;
    const isDip = p.code === '0050' || /急跌/.test(p.note || ''); // 急跌時買的（成交值前 10 大，舊版是 0050）：大盤站回季線才賣，不照個股規則
    const why = shortRule ? null : isDip ? (mk && mk.dipExit ? '大盤站回季線（急跌買進的出場）' : null) : below ? '月線跌破季線' : big ? `賺過 30%（最高 +${Math.round(peak * 100)}%）後 K 棒連 2 天多頭整理（多頭轉弱）` : wk ? `賺過 50%（最高 +${Math.round(peak * 100)}%）後連 2 天收盤低於 20 日線、K 棒不是多頭強` : mkSell ? '大盤跌破 120 日線 3%' : null;
    // fresh：這個賣點是最新這次收盤才出現的（false＝更早就出現、到現在還沒賣）。大盤濾網、急跌出場是整體的，一律算這次的。
    const fresh = shortRule || isDip ? true : below ? !belowP : big ? !bigP : wk ? !wkP : true;
    const short = isDip ? '大盤站回季線（急跌買進的出場）' : below ? '月線跌破季線' : big ? '賺過 30% 後 K 棒連 2 天多頭整理' : wk ? '賺過 50% 後連 2 天收在 20 日線下' : mkSell ? '大盤跌破 120 日線 3%' : null;
    const item = { ...p, last, thr: thr && Math.round((thrBig && thrBig > thr ? thrBig : thr) * 100) / 100, thrWhy: '月線跌破季線', peak, why, fresh, short };
    if (why) sells.push(item); else hold.push(item);
  }
  const value = [...hold, ...sells].reduce((a, p) => a + (p.last || +p.buy_price) * p.shares, 0);
  const proceeds = sells.reduce((a, p) => { const g = (p.last || +p.buy_price) * p.shares; return a + g - g * (FEE + TAX); }, 0);
  const equity = cash + value, per = equity / SLOTS;
  let avail = cash + proceeds; const buys = []; const held = new Set(pos.map(p => p.code));
  const avail0 = avail; // 賣完之後、還沒買之前可以用的現金
  if (mkUp && !mkSell) { const r = fillBuys(L, { held, keep: hold.length, per, avail }); buys.push(...r.buys); avail = r.avail; }
  // 急跌買進：加權比季線低 10%、手上沒有急跌部位 → 空手的錢平均買成交值前 10 大（大盤站回季線全部賣）
  const hasDip = pos.some(p => p.code === '0050' || /急跌/.test(p.note || ''));
  if (mk && mk.dipBuy && !hasDip && avail > 0 && mk.dipList && mk.dipList.length) { const DL = mk.dipList.filter(x => !held.has(x.code)); const each = avail / Math.max(1, DL.length);
    for (const x of DL) { const sh = Math.floor(each / (x.close * (1 + FEE))); if (sh < 1) continue; buys.push({ dip: true, code: x.code, name: x.name, shares: sh, close: x.close, limit: Math.round(x.close * 1.1 * 100) / 100, why: `急跌買進：大盤比季線低 10% 以上，空手的錢平均買成交值前 10 大，大盤站回季線再全部賣（2015 年以來只觸發過 8 次：前 7 次都賺，第 8 次還在進行中、目前帳面虧損；次數很少，跌不回頭會虧更多）` }); avail -= sh * x.close * (1 + FEE); } }
  const spare = L.filter(x => !held.has(x.code) && !buys.some(b => b.code === x.code)).slice(0, 8).map(x => ({ code: x.code, name: x.name, close: x.close }));
  return { spare, cands: L, exact: CAND.exact, mk: mk || null, avail0, d: plan.d, equity: Math.round(equity), cash: Math.round(cash), per: Math.round(per), sells, buys, hold, mkUp, mkSell, ixSellBelow: port.tx120 ? Math.round(port.tx120 * 0.97) : port.ixSellBelow, ixBuyAbove: port.ixBuyAbove };
}
export const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
