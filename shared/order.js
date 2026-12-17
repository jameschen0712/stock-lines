// 「明天開盤的單」：收盤後看一張單、前一晚掛預約單、隔天開盤成交。網站（/api/pulse → 今日操作頁）和 Telegram（worker 的 mentorPlan）共用。
// 這裡只是把現有的結果整理成一張單，**沒有任何買賣點規則**：
//   賣：網站用 shared/doctor.js advise 的結果（已收盤確認的賣點；盤中預告 pending 不算），Telegram 用 shared/mentor.js advise 的 sells
//   買：回測用的名單（shared/mentor.js candidates：今天收盤符合突破新高條件的全部，strat.brk；brkNew／brkHeld 只拿來補標籤），
//       大盤濾網（strat.mkt.above60／stop120）和補名額（shared/mentor.js fillBuys：最多補到 10 檔、每檔總資產 1/10）都沿用原本那一份
import { candidates, fillBuys, lot, SLOTS, FEE, TAX } from './mentor.js';

const WD = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
const fmt = v => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const SITE = 'https://stock-lines.pages.dev';
const MAXLIST = 30;

// 卡片底部小字（網站）／Telegram 的精簡版；收盤漲停買點的提醒
export const FOOT = '照規則，這些單是隔天開盤成交（可以前一晚掛預約單）。回測測過訊號當天就買賣：年化少 2～7 個百分點以上，不建議。開盤沒辦法下單的話，隔天中午到收盤前再買賣是可接受的替代做法，但要守三條：先賣後買、賣出的錢當天就拿去買；「大盤全賣」和「急跌買進」的進出場還是要在開盤做；中午已經漲停買不到就放棄、不要隔天追（這種情況越多，成績越會低於回測）。這是照規則算出來的提示，不是針對你個人的投資建議。';
export const FOOT_TG = '照規則是隔天開盤成交（可以前一晚掛預約單）；訊號當天就買賣，回測年化少 2～7 個百分點以上，不建議。開盤沒辦法下單，隔天中午到收盤前再做也可以（先賣後買；大盤全賣和急跌買進還是要開盤做；中午已漲停就放棄）。照規則算的提示，不是投資建議。';
export const LU_NOTE = '收盤漲停的買點，隔天開盤平均再跳空約 2.5%～2.9%，約 7% 開盤就漲停買不到（2016–2026 回測）。';
const INEXACT = '這份計畫資料還沒有週三線、新股和「買點是不是今天才出現」的資料，下一次收盤更新後會補上；收盤漲停是用漲幅 9.5% 以上估的。';

// 計畫日的下一個平日（國定假日這裡判斷不出來）
export function nextOpen(d) { let t = Date.parse(d + 'T00:00:00Z'); do { t += 864e5; } while ([0, 6].includes(new Date(t).getUTCDay()));
  const n = new Date(t).toISOString().slice(0, 10); return { d: n, md: md(n), wd: WD[dow(n)], tomorrow: Date.parse(n) - Date.parse(d) === 864e5 }; }

// 標題依時間變化。d 計畫日（最新收盤）、next 是 nextOpen(d)、now { date, hm }（台北）、closed 今天是平日但休市（查得到才給）
//   回傳 { title, sub, note, day }：day 是內文要用的「明天／今天／下一個交易日」。
//   **web/ordui.js 的 ordTitle 是同一份（網頁讀不到 shared/），改的時候兩邊一起改。**
export function titleOf(d, next, now, closed) {
  const m = md(d), isWk = x => dow(x) > 0 && dow(x) < 6, nx = `（${next.md} ${next.wd}）`, by = `照 ${m} 收盤算的`;
  if (now.date <= d) return next.tomorrow ? { title: `明天${nx}開盤的單`, sub: by, day: '明天' } : { title: `下一個交易日${nx}開盤的單`, sub: by, day: '下一個交易日' };
  let gap = 0; for (let t = Date.parse(d + 'T00:00:00Z') + 864e5; t < Date.parse(now.date + 'T00:00:00Z'); t += 864e5) if (isWk(new Date(t).toISOString().slice(0, 10))) gap++;
  if (gap > 0) return { title: `收盤更新落後了，下面還是照 ${m} 收盤算的`, note: '中間如果不是連假，代表收盤資料沒有更新，這張單可能已經過期。', day: '下一個交易日' };
  if (!isWk(now.date)) return { title: `下一個交易日${nx}開盤的單`, sub: by, day: '下一個交易日' };
  if (closed) return { title: '下一個交易日開盤的單', sub: by, day: '下一個交易日' };
  if (now.hm < '09:00') return { title: `今天（${md(now.date)} ${WD[dow(now.date)]}）開盤的單`, sub: by, day: '今天' };
  if (now.hm < '14:30') return { title: `今天開盤的單（${by}）`, note: '盤中出現的新買點、賣點要等收盤確認，確認後這裡會更新成明天的單。', day: '今天' };
  return { title: `今天的收盤更新還沒完成，下面還是照 ${m} 收盤算的`, note: '收盤更新完成後（約 17:00～19:30），這裡會換成明天開盤的單。', day: '今天' };
}

// 買的那一段。held 已持有的代號、keep 留下來的持股檔數、per 每檔金額（null＝沒設定資金）、avail 可用現金（null＝不知道）、hasDip 手上有沒有急跌部位
export function buyPart(plan, { held, keep, per, avail, hasDip }) {
  const mk = (plan && plan.strat && plan.strat.mkt) || null, C = candidates(plan);
  const stop120 = !!(mk && mk.stop120), below60 = !!mk && !mk.above60, ok = !!mk && !stop120 && !below60;
  const tag = x => ({ code: x.code, name: x.name, close: x.close, lu: x.lu, wk: x.wk, nw: x.nw, since: x.since, held: held.has(x.code) || undefined });
  const out = { mk: { ok, stop120, below60, known: !!mk }, exact: C.exact, nNew: C.list.length, stars: [], rest: [], nRest: 0, refOnly: [], nRef: 0, dip: null };
  if (!ok) { out.refOnly = C.list.slice(0, MAXLIST).map(tag); out.nRef = C.list.length; }
  else { const r = fillBuys(C.list, { held, keep, per, avail }); avail = r.avail; const S = new Set(r.buys.map(b => b.code));
    out.stars = r.buys.map(b => ({ code: b.code, name: b.name, close: b.close, shares: b.shares, limit: b.limit, lu: b.lu, wk: b.wk, nw: b.nw, since: b.since }));
    const rest = C.list.filter(x => !S.has(x.code)); out.rest = rest.slice(0, MAXLIST).map(tag); out.nRest = rest.length; out.full = keep + out.stars.length >= SLOTS; }
  // 急跌買進（和 shared/mentor.js advise 同一個條件）：加權比季線低 10%、手上沒有急跌部位 → 空手的錢平均買成交值前 10 大
  if (mk && mk.dipBuy && !hasDip && mk.dipList && mk.dipList.length) { const DL = mk.dipList.filter(x => !held.has(x.code)); const each = avail != null && avail > 0 ? avail / Math.max(1, DL.length) : null;
    if (DL.length && (avail == null || avail > 0)) out.dip = { items: DL.map(x => ({ code: x.code, name: x.name, close: x.close, shares: each ? Math.floor(each / (x.close * (1 + FEE))) || null : null })) }; }
  return out;
}

// 網站：/api/pulse 的把脈結果 → 這張單。cards／advice 是 checkup 的結果；funds { capital, cash }（settings；都沒有＝沒設定資金）
export function fromPulse({ plan, cards, advice, funds }) {
  if (!plan || !plan.d) return null;
  const C = (cards || []).filter(c => !c.error && c.hold), isDip = c => !!(c.hold.dip || c.code === '0050'), by = new Map(C.map(c => [c.code, c]));
  const row = (c, why) => ({ code: c.code, name: c.name, shares: c.hold.shares, ref: c.price, why });
  const items = (advice && advice.items) || [], sells = [], late = [], pend = [], seen = new Set();
  const add = (A, c, why) => { if (!c || seen.has(c.code)) return; seen.add(c.code); A.push(row(c, why)); };
  if (items.some(x => x.kind === 'mkstop')) for (const c of C) if (!isDip(c)) add(sells, c, '大盤跌破 120 日線 3%');
  if (items.some(x => x.kind === 'dipsell')) for (const c of C) if (isDip(c)) add(sells, c, '大盤站回季線（急跌買進的出場）');
  const LAB = { weak2: '賺過 30% 後 K 棒連 2 天多頭整理', weakma: '賺過 50% 後連 2 天收在 20 日線下' };
  for (const x of items) { if (x.kind !== 'brksell' || x.pending) continue; const c = by.get(x.code), why = LAB[x.sub] || '月線跌破季線';
    if (x.when === 'old' || x.when === 'unknown') add(late, c, why); // 更早就該賣、到現在還沒賣：不算這張單的，留在導師建議
    else if (x.since && x.since > plan.d) { if (c && !seen.has(c.code)) pend.push({ code: c.code, name: c.name, why }); } // 比這份計畫還新的收盤才出現（收盤更新還沒跑完）：先提醒，更新後才列進單子
    else add(sells, c, why); }
  const value = C.reduce((a, c) => a + (c.hold.value || 0), 0), gone = [...sells, ...late];
  const cash = funds && funds.cash != null ? +funds.cash : null, capital = funds && funds.capital != null && +funds.capital > 0 ? +funds.capital : null;
  // 每檔金額：有登記現金（導師模式）＝（現金＋持股市值）÷ 10，和 Telegram 相同；只有總資金＝總資金 ÷ 10；都沒有就不寫股數
  const equity = cash != null ? cash + value : capital, per = equity != null && equity > 0 ? equity / SLOTS : null;
  const avail = cash != null ? cash + gone.reduce((a, p) => { const g = (p.ref || 0) * p.shares; return a + g - g * (FEE + TAX); }, 0) : null;
  const B = buyPart(plan, { held: new Set(C.map(c => c.code)), keep: C.length - gone.length, per, avail, hasDip: C.some(isDip) });
  return { d: plan.d, next: nextOpen(plan.d), sells, late, pend, ...B, nHold: C.length, per: per && Math.round(per), equity: equity && Math.round(equity), cash: cash != null ? Math.round(cash) : null, txt: { foot: FOOT, lu: LU_NOTE, inexact: INEXACT } };
}

// 網站兩個地方共用（/api/pulse 真實持股、/api/paper?pulse=1 模擬持股）：讀最新計畫的欄位、把把脈結果算成單子。
//   這裡沒有規則，只是把「算不出來時一定附原因」這段收在一起，兩邊不用各寫一份。
export const PLAN_SEL = 'd,buys:data->buys,rules:data->rules,market:data->market,strong:data->strong,strat:data->strat';
export function orderOf({ plan, r, funds, planErr }) {
  let order = null, orderErr = null;
  try { order = fromPulse({ plan, cards: r.cards, advice: r.advice, funds }); } catch (e) { order = null; orderErr = String(e && e.stack || e).slice(0, 600); }
  if (!order && !orderErr) orderErr = planErr || '找不到最新的收盤計畫（daily_plan_public 沒有資料）'; // 算不出來一定附原因，不再整張默默消失
  return { order, orderErr };
}

// Telegram：shared/mentor.js advise 的結果 A → 同一種格式的單
export function fromMentor(A, plan) {
  const row = p => ({ code: p.code, name: p.name, shares: p.shares, ref: p.last || null, why: p.short || p.why });
  const S = A.buys.filter(b => !b.dip), D = A.buys.filter(b => b.dip), SS = new Set(S.map(b => b.code)), held = new Set([...A.hold, ...A.sells].map(p => p.code));
  const mk = A.mk, stop120 = !!A.mkSell, below60 = !!mk && !A.mkUp, ok = !!mk && !stop120 && !below60;
  const tag = x => ({ code: x.code, name: x.name, close: x.close, lu: x.lu, wk: x.wk, nw: x.nw, since: x.since, held: held.has(x.code) || undefined });
  const rest = ok ? A.cands.filter(x => !SS.has(x.code)) : [], ref = ok ? [] : A.cands;
  return { d: plan.d, next: nextOpen(plan.d), sells: A.sells.filter(p => p.fresh !== false).map(row), late: A.sells.filter(p => p.fresh === false).map(row), pend: [],
    mk: { ok, stop120, below60, known: !!mk }, exact: A.exact, nNew: A.cands.length, stars: S, rest: rest.slice(0, MAXLIST).map(tag), nRest: rest.length, refOnly: ref.slice(0, MAXLIST).map(tag), nRef: ref.length,
    full: A.hold.length + S.length >= SLOTS, dip: D.length ? { items: D } : null, nHold: A.hold.length + A.sells.length, per: A.per, equity: A.equity, cash: A.cash };
}

// 每一列後面的小標籤（網站和 Telegram 同一套字）
export const sinceTxt = x => x.since ? (x.since === 'earlier' ? '買點更早就出現，今天又創新高' : `買點在 ${+x.since.slice(5, 7)}/${+x.since.slice(8, 10)}，今天又創新高`) : '';
export const tagsOf = x => [sinceTxt(x), x.lu ? '今天收盤漲停' : '', x.wk === 1 ? '週三線✓' : x.wk === 0 ? '週三線✗' : '', x.nw || x.wk === -1 ? '新股' : '', x.held ? '已持有' : ''].filter(Boolean);
export const mkWhy = (V, day) => V.mk.stop120 ? `大盤濾網沒過（加權跌破 120 日線 3%），照規則${day}不買。` : `大盤濾網沒過（加權在季線下），照規則${day}不買。`;

// Telegram 文字（HTML）。每檔的名稱就是 K 線圖連結。
export function tgText(V, now) {
  const T = titleOf(V.d, V.next, now), day = T.day, a = x => `<a href="${SITE}/chart.html#${encodeURIComponent(x.code)}">${esc(x.name)} ${esc(x.code)}</a>`;
  const names = (L, n) => L.slice(0, 8).map(a).join('、') + (n > 8 ? ` 等 ${n} 檔` : '');
  const L = [`🧾 <b>${esc(T.title)}</b>`, [T.sub, V.per ? `每檔約 ${fmt(V.per)} 元（總資產約 ${fmt(V.equity)} 的 1/10${V.cash != null ? `，現金 ${fmt(V.cash)}` : ''}）` : ''].filter(Boolean).join('｜')].filter(Boolean);
  if (T.note) L.push(`<i>${esc(T.note)}</i>`);
  const sl = p => `🔻 ${a(p)}　${lot(p.shares)}｜${esc(p.why)}${p.ref ? `｜收盤 ${fmt(p.ref)}` : ''}`;
  L.push('', '<b>開盤賣</b>');
  if (V.mk.stop120 && V.sells.length) L.push('大盤跌破 120 日線 3%，照規則持股全部賣出。');
  L.push(V.sells.length ? V.sells.map(sl).join('\n') : '沒有要賣的。');
  if (V.late.length) L.push('更早就該賣、到現在還沒賣的（照規則補做也是開盤賣）：', V.late.map(sl).join('\n'));
  L.push('', '<b>開盤買</b>');
  if (!V.mk.known) L.push('大盤資料還沒更新，先不列。');
  else if (!V.mk.ok) L.push(mkWhy(V, day) + (V.nRef ? `\n只供參考、符合買進條件的 ${V.nRef} 檔：${names(V.refOnly, V.nRef)}` : ''));
  else if (V.stars.length) { L.push(`★ 照成交值大的先買，補到 ${SLOTS} 檔（這次買 ${V.stars.length} 檔）：`, V.stars.map(b => `★ ${a(b)}${b.shares ? `　${lot(b.shares)}` : ''}｜收盤 ${fmt(b.close)}${tagsOf(b).length ? '｜' + tagsOf(b).join('｜') : ''}`).join('\n'));
    if (V.nRest) L.push(`其他符合買進條件的 ${V.nRest} 檔（名額滿了或已持有，不買）：${names(V.rest, V.nRest)}`); }
  else L.push(V.nNew ? `這次收盤有 ${V.nNew} 檔符合買進條件，但${V.full ? `你的 ${SLOTS} 檔名額已經滿了` : '現金不夠再買一檔'}，不買：${names(V.rest, V.nRest)}` : '這次收盤沒有符合買進條件的股票。');
  if (V.dip) L.push(`但「急跌買進」的條件成立：大盤比季線低 10% 以上，空手的錢平均買成交值前 10 大，大盤站回季線再全部賣（2015 年以來只觸發過 8 次，次數很少，跌不回頭會虧更多）：`, V.dip.items.map(b => `🔺 ${a(b)}${b.shares ? `　${lot(b.shares)}` : ''}｜收盤 ${fmt(b.close)}`).join('\n'));
  if ([...V.stars, ...V.rest, ...V.refOnly].some(x => x.lu)) L.push(`<i>${LU_NOTE}</i>`);
  if (!V.exact && V.nNew) L.push(`<i>${INEXACT}</i>`);
  L.push('', `<i>${FOOT_TG}</i>`);
  return L.join('\n');
}
