// 導師模式（突破新高＋大盤濾網；2026-12 用 2016–2026 資料重測，含股息年化 31.4%、大盤 19.1%）：依學員的持股與現金，排出下一個交易日開盤要賣、要買的股票
// 規則（全部看 K 線圖的客觀條件，跟買價無關）：
//   賣：持股的 20 日線跌破 60 日線；或大盤跌破 120 日線 3%（全部賣）。
//   買：大盤在 60 日線上、而且沒跌破 120 日線 3% 時，突破新高名單（收盤創 20 日新高、站上季線、月線在季線上，成交值大的先）補滿 10 檔，每檔「總資產的 1/10」，可買零股。
//   風控：每檔最多 1/10，不集中。
import { adjust } from './calc.js';
const SLOTS = 10, FEE = 0.001425, TAX = 0.003;
const sma = (a, n, k) => { let t = 0; for (let j = k - n + 1; j <= k; j++) t += a[j]; return t / n; };

// pos：未賣出的持股 [{id,code,name,shares,buy_price,rule}]；cash：現金；plan：最新 daily_plan.data；hist：{code:[{d,o,h,l,c,v,ref}]}（近 80 天，舊到新）
export function advise({ pos, cash, plan }, hist) {
  const L = (plan.strat && plan.strat.brk) || []; const mk = plan.strat && plan.strat.mkt; const port = plan.port || {};
  const mkSell = !!(mk && mk.stop120), mkUp = !!(mk && mk.above60);
  const hold = [], sells = [];
  for (const p of pos) {
    const H = hist[p.code]; let last = null, thr = null, below = false, big = false, peak = null, thrBig = null;
    if (H && H.length >= 61) { const R = adjust(H); const C = R.map(r => r.c), k = C.length - 1; const off = R[k].rc - C[k]; last = R[k].rc;
      below = sma(C, 20, k) < sma(C, 60, k); // 月線跌破季線
      // 賺過 50% 後改用比較緊的賣法：10 日線跌破月線（只看近 80 天內的最高價；買價用 buy_price）
      const bp = +p.buy_price; if (bp > 0) { const i0 = p.buy_date ? Math.max(0, R.findIndex(r => r.d >= p.buy_date)) : 0; let pk = -Infinity; for (let q = i0; q <= k; q++) pk = Math.max(pk, R[q].rc); peak = pk / bp - 1;
        if (peak >= 0.5) { big = sma(C, 10, k) < sma(C, 20, k); const s9 = C.slice(k - 8, k + 1).reduce((a, b) => a + b, 0), s19b = C.slice(k - 18, k + 1).reduce((a, b) => a + b, 0); thrBig = s19b - 2 * s9 + off; } }
      const s59 = C.slice(k - 58, k + 1).reduce((a, b) => a + b, 0), s19 = C.slice(k - 18, k + 1).reduce((a, b) => a + b, 0); thr = (s59 - 3 * s19) / 2 + off; } // 明天收盤低於這個價，月線就會跌破季線
    const shortRule = ['A', 'B', 'P'].includes(p.rule) && p.tp;
    const isDip = p.code === '0050' || /急跌/.test(p.note || ''); // 急跌時買的（成交值前 10 大，舊版是 0050）：大盤站回季線才賣，不照個股規則
    const why = shortRule ? null : isDip ? (mk && mk.dipExit ? '大盤站回季線（急跌買進的出場）' : null) : below ? '月線跌破季線' : big ? `賺過 50%（最高 +${Math.round(peak * 100)}%）後 10 日線跌破月線` : mkSell ? '大盤跌破 120 日線 3%' : null;
    const item = { ...p, last, thr: thr && Math.round((thrBig && thrBig > thr ? thrBig : thr) * 100) / 100, thrWhy: thrBig && thrBig > thr ? '10 日線跌破月線（賺過 50% 後的賣法）' : '月線跌破季線', peak, why };
    if (why) sells.push(item); else hold.push(item);
  }
  const value = [...hold, ...sells].reduce((a, p) => a + (p.last || +p.buy_price) * p.shares, 0);
  const proceeds = sells.reduce((a, p) => { const g = (p.last || +p.buy_price) * p.shares; return a + g - g * (FEE + TAX); }, 0);
  const equity = cash + value, per = equity / SLOTS;
  let avail = cash + proceeds; const buys = []; const held = new Set(pos.map(p => p.code));
  if (mkUp && !mkSell) for (const x of L) { if (hold.length + buys.length >= SLOTS) break; if (held.has(x.code)) continue;
    const amt = Math.min(per, avail); if (amt < per * 0.3) break; const sh = Math.floor(amt / (x.close * (1 + FEE))); if (sh < 1) continue;
    buys.push({ code: x.code, name: x.name, shares: sh, close: x.close, limit: Math.round(x.close * 1.1 * 100) / 100, why: '創 20 日新高、站上季線' }); avail -= sh * x.close * (1 + FEE); }
  // 急跌買進：加權比季線低 10%、手上沒有急跌部位 → 空手的錢平均買成交值前 10 大（大盤站回季線全部賣）
  const hasDip = pos.some(p => p.code === '0050' || /急跌/.test(p.note || ''));
  if (mk && mk.dipBuy && !hasDip && avail > 0 && mk.dipList && mk.dipList.length) { const DL = mk.dipList.filter(x => !held.has(x.code)); const each = avail / Math.max(1, DL.length);
    for (const x of DL) { const sh = Math.floor(each / (x.close * (1 + FEE))); if (sh < 1) continue; buys.push({ code: x.code, name: x.name, shares: sh, close: x.close, limit: Math.round(x.close * 1.1 * 100) / 100, why: `急跌買進：大盤比季線低 10% 以上，空手的錢平均買成交值前 10 大，大盤站回季線再全部賣（2015 起 6 次，4 次比買 0050 好；樣本少，跌不回頭會虧更多）` }); avail -= sh * x.close * (1 + FEE); } }
  const spare = L.filter(x => !held.has(x.code) && !buys.some(b => b.code === x.code)).slice(0, 8).map(x => ({ code: x.code, name: x.name, close: x.close }));
  return { spare, d: plan.d, equity: Math.round(equity), cash: Math.round(cash), per: Math.round(per), sells, buys, hold, mkUp, mkSell, ixSellBelow: port.tx120 ? Math.round(port.tx120 * 0.97) : port.ixSellBelow, ixBuyAbove: port.ixBuyAbove };
}
export const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
