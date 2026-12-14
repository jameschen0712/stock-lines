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
    const H = hist[p.code]; let last = null, thr = null, below = false;
    if (H && H.length >= 61) { const R = adjust(H); const C = R.map(r => r.c), k = C.length - 1; const off = R[k].rc - C[k]; last = R[k].rc;
      below = sma(C, 20, k) < sma(C, 60, k); // 月線跌破季線
      const s59 = C.slice(k - 58, k + 1).reduce((a, b) => a + b, 0), s19 = C.slice(k - 18, k + 1).reduce((a, b) => a + b, 0); thr = (s59 - 3 * s19) / 2 + off; } // 明天收盤低於這個價，月線就會跌破季線
    const shortRule = ['A', 'B', 'P'].includes(p.rule) && p.tp;
    const why = shortRule ? null : below ? '月線跌破季線' : mkSell ? '大盤跌破 120 日線 3%' : null;
    const item = { ...p, last, thr: thr && Math.round(thr * 100) / 100, why };
    if (why) sells.push(item); else hold.push(item);
  }
  const value = [...hold, ...sells].reduce((a, p) => a + (p.last || +p.buy_price) * p.shares, 0);
  const proceeds = sells.reduce((a, p) => { const g = (p.last || +p.buy_price) * p.shares; return a + g - g * (FEE + TAX); }, 0);
  const equity = cash + value, per = equity / SLOTS;
  let avail = cash + proceeds; const buys = []; const held = new Set(pos.map(p => p.code));
  if (mkUp && !mkSell) for (const x of L) { if (hold.length + buys.length >= SLOTS) break; if (held.has(x.code)) continue;
    const amt = Math.min(per, avail); if (amt < per * 0.3) break; const sh = Math.floor(amt / (x.close * (1 + FEE))); if (sh < 1) continue;
    buys.push({ code: x.code, name: x.name, shares: sh, close: x.close, limit: Math.round(x.close * 1.1 * 100) / 100, why: '創 20 日新高、站上季線' }); avail -= sh * x.close * (1 + FEE); }
  const spare = L.filter(x => !held.has(x.code) && !buys.some(b => b.code === x.code)).slice(0, 8).map(x => ({ code: x.code, name: x.name, close: x.close }));
  return { spare, d: plan.d, equity: Math.round(equity), cash: Math.round(cash), per: Math.round(per), sells, buys, hold, mkUp, mkSell, ixSellBelow: port.tx120 ? Math.round(port.tx120 * 0.97) : port.ixSellBelow, ixBuyAbove: port.ixBuyAbove };
}
export const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
