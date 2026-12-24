// 導師模式（突破新高＋大盤濾網；2026-12 用官方補齊的 2016–2026 資料、比例還原重測：含股息、扣成本，400 次小變動年化約 35～45%、中位數約 39%，同期大盤含息約 19%；最大回檔約 −33%～−43%；實際下單有滑價，成績會再低一些）：依學員的持股與現金，排出下一個交易日開盤要賣、要買的股票
// 規則（全部看 K 線圖的客觀條件，跟買價無關）：
//   賣：持股的 20 日線跌破 60 日線；買進後最高賺過 30% 的，K 棒連 2 天多頭整理；最高賺過 50% 的，連 2 天「收盤低於 20 日線、K 棒不是多頭強」；或大盤跌破 120 日線 3%（全部賣）。
//   買：大盤在 60 日線上、而且沒跌破 120 日線 3% 時，突破新高名單（收盤創 20 日新高、站上季線、月線在季線上、上方套牢 5% 以下，成交值大的先）補滿 10 檔，每檔「總資產的 1/10」，可買零股。
//   風控：每檔最多 1/10，不集中。
export const SLOTS = 10, FEE = 0.001425, TAX = 0.003;
// 每檔持股要賣／續抱、要買哪幾檔：shared/advice.js 的 mentor()（網站和 Telegram 同一份）。這裡只留候選名單和補名額。

// 買的候選名單：最新一個收盤才出現的新買點（每日更新照 K 線圖同一套買賣點狀態機算好的 strat.near.brkNew，和 K 線圖、雷達一致；成交值大的在前）。
//   名單本身只看個股的 K 線，不含大盤濾網；大盤濾網由 advise／shared/order.js 另外判斷。
//   lu 今天收漲停、wk 週三線（1 翻多／0 沒有／−1 上市太短）、nw 新股；exact＝是不是新買點名單。
//   舊的計畫資料沒有 brkNew：退回 strat.brk（今天收盤創 20 日新高的全部，含更早就出現買點、今天再創新高的；沒有漲停價，用「收盤漲幅 ≥ 9.5%」近似漲停）
// 買的候選名單＝回測用的那一份：今天收盤創 20 日新高、站上季線、月線在季線上、K 棒不是空頭反彈、上方套牢 5% 以下的全部（strat.brk，成交值大的先），
//   不管 K 線圖上這檔是不是更早就出現過買點（回測就是這樣買：手上沒有、今天符合條件就可以買）。
//   brkNew（今天收盤才出現的新買點）只用來補標籤：週三線、新股、收盤漲停；不在 brkNew 裡的，從 brkHeld 找出 K 線圖上的買點日（since），標「買點在 M/D，今天又創新高」。
//   大盤濾網沒過時 strat.brk 是空的，這時用 brkNew 當「只供參考」的名單（order.js 不會拿它補名額）。
export function candidates(plan) { const S = (plan && plan.strat) || {}, near = S.near || {}, N = near.brkNew, H = near.brkHeld;
  const okN = N && Array.isArray(N.list) && (!N.d || N.d === plan.d), NM = new Map(okN ? N.list.map(z => [z[0], z]) : []);
  const HM = new Map(H && Array.isArray(H.list) ? H.list.map(z => [z[0], z[2]]) : []);
  const fromN = z => ({ code: z[0], name: z[1], close: z[2], val20: z[3], nw: z[4] ? 1 : 0, lu: z[5] ? 1 : 0, wk: z[6] == null ? null : z[6], since: null, hi: z[7] ?? null }); // hi：收盤離季線多少（高檔買點提醒，見 shared/highbuy.js；只提醒，不影響買不買）
  const B = S.brk || [];
  if (B.length) return { exact: okN, list: B.map(x => { const z = NM.get(x.code); if (z) return { ...fromN(z), close: x.close, val20: x.val20 };
    return { code: x.code, name: x.name, close: x.close, val20: x.val20, nw: null, lu: x.chg >= 0.095 ? 1 : 0, wk: null, since: okN ? (HM.get(x.code) || 'earlier') : null, hi: x.hi ?? null }; }) };
  return { exact: okN, list: okN ? N.list.map(fromN) : [] }; }
// 照名單補滿名額（買的邏輯只有這一份，網站「明天開盤的單」和 Telegram 共用）：
//   keep 留下來的持股檔數、held 已持有的代號、per 每檔金額、avail 可以用的現金。
//   per 是 null（沒設定資金）就只排名額、不算股數；avail 是 null（只知道總資金、不知道現金）就不受現金限制。
export function fillBuys(L, { held, keep, per, avail }) { const buys = [];
  for (const x of L) { if (keep + buys.length >= SLOTS) break; if (held.has(x.code)) continue;
    const base = { code: x.code, name: x.name, close: x.close, limit: Math.round(x.close * 1.1 * 100) / 100, why: '創 20 日新高、站上季線、上方套牢少', lu: x.lu, wk: x.wk, nw: x.nw, since: x.since, hi: x.hi ?? null };
    if (per == null) { buys.push({ ...base, shares: null }); continue; }
    const amt = avail == null ? per : Math.min(per, avail); if (amt < per * 0.3) break; const sh = Math.floor(amt / (x.close * (1 + FEE))); if (sh < 1) continue;
    buys.push({ ...base, shares: sh }); if (avail != null) avail -= sh * x.close * (1 + FEE); }
  return { buys, avail }; }

export const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
