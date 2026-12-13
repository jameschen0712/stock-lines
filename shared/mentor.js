// 導師模式（股脈祕法）：依學員的持股與現金，排出下一個交易日開盤要賣、要買的股票
// 規則（全部看客觀條件，跟買價無關）：
//   賣：持股收盤跌破 60 日線；或大盤跌破 60 日線 3%（全部賣）。回測短線單（A/B/P 有停利）照原本規則，不在這裡賣。
//   不追高：開盤比昨收高超過 6% 就不買，換名單下一檔（回測：每個起點都更穩）
//   買：大盤在季線上時，股脈祕法名單（近三個月漲幅全市場最前面）由前往後補滿 10 檔，每檔「總資產的 1/10」，可買零股。
import { adjust } from './calc.js';
const SLOTS = 10, FEE = 0.001425, TAX = 0.003;
const sma = (a, n, k) => { let t = 0; for (let j = k - n + 1; j <= k; j++) t += a[j]; return t / n; };

// pos：未賣出的持股 [{id,code,name,shares,buy_price,rule}]；cash：現金；plan：最新 daily_plan.data；hist：{code:[{d,o,h,l,c,v,ref}]}（近 80 天，舊到新）
export function advise({ pos, cash, plan }, hist) {
  const L = (plan.strat && plan.strat.gm) || []; const mk = plan.strat && plan.strat.mkt; const port = plan.port || {};
  const mkSell = !!(mk && mk.exit), mkUp = !!(mk && mk.above60);
  const hold = [], sells = [];
  for (const p of pos) {
    const H = hist[p.code]; let last = null, thr = null, below = false;
    if (H && H.length >= 61) { const R = adjust(H); const C = R.map(r => r.c), k = C.length - 1; const off = R[k].rc - C[k]; last = R[k].rc;
      below = C[k] < sma(C, 60, k); thr = C.slice(k - 58, k + 1).reduce((a, b) => a + b, 0) / 59 + off; }
    const shortRule = ['A', 'B', 'P'].includes(p.rule) && p.tp;
    const why = shortRule ? null : below ? '收盤跌破季線' : mkSell ? '大盤跌破季線 3%' : null;
    const item = { ...p, last, thr: thr && Math.round(thr * 100) / 100, why };
    if (why) sells.push(item); else hold.push(item);
  }
  const value = [...hold, ...sells].reduce((a, p) => a + (p.last || +p.buy_price) * p.shares, 0);
  const proceeds = sells.reduce((a, p) => { const g = (p.last || +p.buy_price) * p.shares; return a + g - g * (FEE + TAX); }, 0);
  const equity = cash + value, per = equity / SLOTS;
  let avail = cash + proceeds; const buys = []; const held = new Set(pos.map(p => p.code));
  if (mkUp && !mkSell) for (const x of L) { if (hold.length + buys.length >= SLOTS) break; if (held.has(x.code)) continue;
    const amt = Math.min(per, avail); if (amt < per * 0.3) break; const sh = Math.floor(amt / (x.close * (1 + FEE))); if (sh < 1) continue;
    buys.push({ code: x.code, name: x.name, shares: sh, close: x.close, limit: Math.round(x.close * 1.06 * 100) / 100, why: `近三個月漲 ${(x.r60 * 100).toFixed(1)}%，排全市場前 ${Math.max(0.1, x.rk60 * 100).toFixed(1)}%` }); avail -= sh * x.close * (1 + FEE); }
  const spare = L.filter(x => !held.has(x.code) && !buys.some(b => b.code === x.code)).slice(0, 8).map(x => ({ code: x.code, name: x.name, close: x.close }));
  return { spare, d: plan.d, equity: Math.round(equity), cash: Math.round(cash), per: Math.round(per), sells, buys, hold, mkUp, mkSell, ixSellBelow: port.ixSellBelow, ixBuyAbove: port.ixBuyAbove };
}
export const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
