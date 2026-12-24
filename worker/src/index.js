// 股脈 Telegram 提醒（Cloudflare Worker）
// - 排程：盤中每 2 分鐘檢查持股與大盤；每天 17:40 傳盤後報告
// - /tg：Telegram webhook（處理 /start 綁定代碼）
// - /setup：設定 webhook（設定好密鑰後開一次）
// 需要的設定：SUPABASE_URL（變數）、SUPABASE_SERVICE_KEY 與 TELEGRAM_BOT_TOKEN（密鑰，由使用者自己在 Cloudflare 填）
// 規則與網頁一致：A 強勢股急殺、B 超跌跳空、P 恐慌反轉日（停利、20 個交易日到期），自訂停損／目標／提醒價。

import { checkup } from '../../shared/gather.js';
import { decide, RULES as PRULES, heldDays as pHeld } from '../../shared/paper.js';
import stats from '../../web/data/stats.json';
import { vdb, processPending as vtPending, snapshot as vtSnap, taipei as vtNow } from '../../shared/vtrade.js';
import * as VY from '../../shared/yahoo.js';
import { lot as mlot } from '../../shared/mentor.js';
import { tgText } from '../../shared/order.js';
import { loadPlanHist } from '../../shared/advice.js';

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', Accept: 'application/json' };
const SITE = 'https://stock-lines.pages.dev';

// ---------- 小工具 ----------
const tpe = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), ymd: t.slice(0, 10).replace(/-/g, '') }; };
const fmt = v => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
const roundUp = p => { const t = tick(p); return +(Math.ceil(p / t - 1e-9) * t).toFixed(2); };
const sma = (a, n) => { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; };
const RULES = { A: { name: '強勢股急殺', tp: 0.05, maxDays: 20 }, B: { name: '超跌跳空', tp: 0.03, maxDays: 20 }, P: { name: '恐慌反轉日', tp: 0.05, maxDays: 20 }, X: { name: '自己買的' } };

function db(env) {
  const H = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' };
  const base = `${env.SUPABASE_URL}/rest/v1/`;
  return {
    get: async path => { const r = await fetch(base + path, { headers: H }); if (!r.ok) throw new Error(`select ${path} ${r.status} ${await r.text()}`); return r.json(); },
    patch: async (path, body) => { const r = await fetch(base + path, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`patch ${r.status} ${await r.text()}`); },
    upsert: async (table, rows) => { const r = await fetch(base + table, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) }); if (!r.ok) throw new Error(`upsert ${r.status} ${await r.text()}`); },
    insert: async (table, rows) => { const r = await fetch(base + table, { method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify(rows) }); if (!r.ok) throw new Error(`insert ${r.status} ${await r.text()}`); return r.json(); },
  };
}
async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}
const send = (env, chat, text) => tg(env, 'sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true });

// Yahoo 奇摩股市批次報價（和網站的 /api/quotes 相同來源）
async function quotes(codes) {
  const SPECIAL = { t00: '^TWII', o00: '^TWOII' }, BACK = { '^TWII': 't00', '^TWOII': 'o00' }; const out = {};
  const raw = x => { if (x == null) return null; const v = parseFloat(typeof x === 'object' ? x.raw : x); return Number.isFinite(v) && v > 0 ? v : null; };
  for (let i = 0; i < codes.length; i += 50) {
    const part = codes.slice(i, i + 50); const RAW = c => /[\^&=]/.test(c) || /^[A-Z]{2,5}$/.test(c); // 國外指數、ADR、期貨、匯率用原代號
    const syms = part.map(c => SPECIAL[c] || (RAW(c) ? c : `${c}.TW`)); const BYSYM = Object.fromEntries(part.filter(RAW).map(c => [c, c]));
    try {
      const r = await fetch(`https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;fields=avgPrice;symbols=${encodeURIComponent(syms.join(','))}`, { headers: UA });
      const j = await r.json(); if (!Array.isArray(j)) continue;
      for (const m of j) { const code = BACK[m.symbol] || BYSYM[m.symbol] || m.systexId || String(m.symbol).split('.')[0]; const ms = Date.parse(m.regularMarketTime); const t = Number.isFinite(ms) ? new Date(ms + 8 * 3600e3).toISOString() : ''; // 盤前 Yahoo 的時間可能是空的或不是日期，不能直接轉（會丟 Invalid time value，整批報價就沒了）
        out[code] = { code, name: m.symbolName, price: raw(m.price), open: raw(m.regularMarketOpen), high: raw(m.regularMarketDayHigh), low: raw(m.regularMarketDayLow), prev: raw(m.regularMarketPreviousClose), ymd: t.slice(0, 10).replace(/-/g, ''), hm: t.slice(11, 16) }; }
    } catch (e) { /* 這一批失敗就略過 */ }
  }
  return out;
}

// ---------- 共用資料 ----------
async function loadUsers(D) {
  const users = await D.get('settings?select=user_id,tg_chat_id,cash,notify&tg_chat_id=not.is.null&notify=eq.true');
  const pos = users.length ? await D.get(`positions?select=*&sell_date=is.null&user_id=in.(${users.map(u => u.user_id).join(',')})`) : [];
  return users.map(u => ({ ...u, pos: pos.filter(p => p.user_id === u.user_id) }));
}
async function latestPlan(D) { const r = await D.get('daily_plan?select=d,data&order=d.desc&limit=1'); return r[0] ? r[0].data : null; }
async function calendar(D) { return (await D.get('index_daily?select=d&order=d.desc&limit=60')).map(r => r.d).reverse(); }
async function closes(D, code, n = 80) { return (await D.get(`prices?select=d,c,h,l,o,v,ref&code=eq.${encodeURIComponent(code)}&order=d.desc&limit=${n}`)).reverse().map(r => ({ d: r.d, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, ref: r.ref == null ? null : +r.ref })); }
const heldDays = (cal, buy, today, trading) => cal.filter(d => d > buy && d <= today).length + (trading && !cal.includes(today) && today > buy ? 1 : 0);

// 盤中檢查預備名單（和網頁 evalWatch 相同邏輯）
function evalWatch(plan, Q) {
  return { hits: [], panic: [], panicCount: 0, deep: false }; // 買點已全部拿掉（重新回測：選股本身的好處很小），不再盤中檢查、不再自動買
  const idx = Q.t00 && Q.t00.price; const hits = []; const panic = [];
  const M = plan.market || {}; const gap = idx && M.thrNext ? idx / ((M.thrNext * 59 + idx) / 60) - 1 : (M.close && M.ma60 ? M.close / M.ma60 - 1 : null); const deep = gap != null && gap < -0.10; // 大跌市況：波段暫停
  for (const w of plan.watch) {
    const q = Q[w.code]; if (!q || !q.price) continue; const p = q.price;
    if (!(p < w.pMom)) continue;
    const S25 = w.pMom * 25.1 / 0.9, mom = p / ((S25 + p) / 26) - 1, r20 = p / w.base20 - 1;
    if (!deep && r20 >= plan.r20cut && !w.todayA) hits.push({ w, rule: 'A', p, mom });
    if (idx && idx < plan.market.thrNext && q.low > w.prevHigh && !w.todayB) hits.push({ w, rule: 'B', p, mom });
    if (!deep && q.open && p / q.open - 1 > 0.04 && p > w.prevClose && !w.todayP) panic.push({ w, rule: 'P', p, mom });
  }
  return { hits, panic, panicCount: panic.length, deep };
}

// ---------- 把脈資料 ----------
const LIGHT = { green: '🟢', yellow: '🟡', red: '🔴' };
// 把脈＋導師建議（shared/advice.js，和網站同一份）。D 有給才讀歷史計畫（急跌期間買的持股分類用）
async function pulseFor(u, plan, opts = {}, D) {
  const planHist = D ? await loadPlanHist(D.get, u.pos.map(p => p.buy_date), tpe().date).catch(() => null) : null; // 空手也讀：急跌買進要知道觸發日
  const funds = u.cash != null ? { cash: +u.cash } : null; // 帳戶現金（settings.cash）；沒填就不算股數（不再用 capital 推算）
  return checkup(u.pos, [], { stats, plan, planHist, funds, ...opts }); }
// 導師對這一檔的結論（每檔只有一個；燈號也用這個，不用病歷卡的走勢燈）
const rowOf = (P, c) => (P && P.mentor && P.mentor.rows.find(r => r.code === c.code)) || null;
const lightOf = (P, c) => { const r = rowOf(P, c); return LIGHT[r ? r.level : c.light]; };
const nm = c => `<b>${esc(c.name)}</b> ${c.code}`;
const pxLine = c => `${fmt(c.price)}（${pct(c.chg, 2)}）`;
const keyLv = c => c.levels.filter(l => ['lo20', 'm20', 'm60', 'cost', 'stop'].includes(l.key)).map(l => `${l.label} ${fmt(l.price)}`).join('｜');
function mktLine(P) { const t = P.market.t00, o = P.market.o00; return [t && t.text, o && o.text].filter(Boolean).join('\n'); }
async function sendLong(env, chat, text) {
  const parts = []; let cur = '';
  for (const block of text.split('\n\n')) { if ((cur + '\n\n' + block).length > 3800 && cur) { parts.push(cur); cur = block; } else cur = cur ? cur + '\n\n' + block : block; }
  if (cur) parts.push(cur); for (const p of parts) await send(env, chat, p);
}

// ---------- 準時觸發 GitHub 的每日更新（GitHub 自己的排程常常晚好幾個小時） ----------
// 需要使用者在 Cloudflare 設定密鑰 GH_TOKEN（只給 stock-lines 這個 repo 的 Actions 讀寫權限）
async function kickUpdate(env) {
  if (!env.GH_TOKEN) return 'no GH_TOKEN';
  const r = await fetch('https://api.github.com/repos/jameschen0712/stock-lines/actions/workflows/daily.yml/dispatches', { method: 'POST',
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'stock-lines-alerts', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main' }) });
  return r.status === 204 ? 'update triggered' : `trigger failed ${r.status} ${(await r.text()).slice(0, 120)}`;
}

// ---------- 盤前（08:30–09:00）：快報＋持股功課、試撮跳空提醒 ----------
// 研究（2024/11–2026/12，488 天）：台指期夜盤漲跌超過 0.5% 時，加權開盤 98% 同方向，開盤點位≈昨收×(1＋夜盤漲跌×1.02)，誤差中位 0.2%；
// 但「開盤之後」會漲還是跌，跟夜盤無關（同向只有 46%）。費半漲跌超過 1% 時開盤同向 86%，比夜盤差（夜盤已經反映美股）。
const PRE_SYMS = ['WTX&', '^SOX', '^IXIC', '^DJI', 'TSM', 'USDTWD=X'];
async function preMarket(env) {
  const D = db(env); const now = tpe(); if (now.hm < '08:30' || now.hm >= '09:00') return 'not pre-market';
  const users = await loadUsers(D); if (!users.length) return 'no linked users';
  const plan = await latestPlan(D);
  const wl = await D.get(`watchlist?select=user_id,code,name&user_id=in.(${users.map(u => u.user_id).join(',')})`).catch(() => []);
  const codes = [...new Set([...users.flatMap(u => u.pos.map(p => p.code)), ...wl.map(w => w.code)])];
  const Q = await quotes(['t00', ...PRE_SYMS, ...codes]);
  const fut = Q['WTX&']; const ago3 = new Date(Date.now() + 8 * 3600e3 - 3 * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  if (!fut || !fut.price || fut.ymd < ago3) return 'no night session data'; // 週一早上：夜盤是週五晚上到週六清晨
  const ch = q => q && q.price && q.prev ? q.price / q.prev - 1 : NaN;
  const night = ch(fut), ix = Q.t00 && (Q.t00.ymd === now.ymd ? Q.t00.prev : Q.t00.price);
  const estOpen = ix && Number.isFinite(night) ? ix * (1 + night * 1.02) : null;
  const dir = !Number.isFinite(night) ? '' : Math.abs(night) < 0.005 ? '夜盤變動不大，開盤大概平盤附近' : night > 0 ? '開盤大概會開高' : '開盤大概會開低';
  const us = [['費半', '^SOX'], ['那斯達克', '^IXIC'], ['道瓊', '^DJI'], ['台積電 ADR', 'TSM']].map(([n, k]) => `${n} ${pct(ch(Q[k]), 2)}`).join('、');
  const fx = Q['USDTWD=X'] && Q['USDTWD=X'].price;
  let sent = 0;
  for (const u of users) {
    const items = [];
    // 1) 快報＋持股功課（每天一次）
    let hold = '';
    if (u.pos.length) { let P = null; try { P = await pulseFor(u, plan, { chips: false, peers: false }, D); } catch (e) { P = null; }
      hold = (P ? P.cards : []).filter(c => !c.error).map(c => { const q = Q[c.code]; const pre = q && q.ymd === now.ymd && q.hm < '09:00' && q.price ? `，試撮 ${fmt(q.price)}（${pct(ch(q), 2)}）` : '';
        return `• ${nm(c)} 昨收 ${fmt(c.price)}${pre}\n  ${keyLv(c) || '—'}`; }).join('\n'); }
    items.push(['pre-brief', `🌅 <b>盤前快報 ${now.date.slice(5).replace('-', '/')}</b>\n\n台指期夜盤 ${fmt(fut.price, 0)}（${pct(night, 2)}）→ ${dir}${estOpen ? `，加權約 ${fmt(estOpen, 0)}` : ''}。\n昨晚美股：${us}${fx ? `；美元兌台幣 ${fx.toFixed(3)}` : ''}。\n\n<i>過去兩年：夜盤漲跌超過 0.5% 時，開盤 98% 同方向，開盤點位誤差約 0.2%。但開盤之後會漲還是跌，跟夜盤無關（約一半一半）——開高不代表會收高，不要因為開高就追。</i>` +
      (hold ? `\n\n<b>今天的持股功課（要注意的價位）</b>\n${hold}\n<i>季線、20 日線是參考；突破新高的賣點以收盤為準：月線跌破季線，或賺過 30% 後 K 棒連 2 天多頭整理、賺過 50% 後連 2 天收在 20 日線下。</i>` : '')]);
    // 2) 試撮跳空：持股和自選股預估開盤漲跌超過 6%
    if (now.hm >= '08:32') for (const code of new Set([...u.pos.map(p => p.code), ...wl.filter(w => w.user_id === u.user_id).map(w => w.code)])) {
      const q = Q[code]; if (!q || q.ymd !== now.ymd || !(q.hm < '09:00') || !q.price || !q.prev) continue; const g = ch(q);
      if (Math.abs(g) >= 0.06) { const held = u.pos.some(p => p.code === code);
        items.push([`pre-gap-${code}`, `⚡ <b>試撮跳空</b>：${esc(q.name || code)} ${code} 預估開盤 ${fmt(q.price)}（${pct(g, 2)}）${Math.abs(g) >= 0.095 ? '，接近漲跌停' : ''}。\n${g > 0 ? (held ? '持股開高：照計畫的停利／防守價處理就好。' : '開盤大漲超過 6%：開盤價會比昨收貴很多，要買的話心裡有數。') : (held ? '持股開低超過 6%：開盤前先想好跌破防守價要不要賣，不要一開盤就慌。' : '自選股開低超過 6%，先觀察，不急著撿。')}\n<i>試撮價 09:00 前會一直變，以實際開盤為準。</i>`]); }
    }
    if (!items.length) continue;
    const fresh = await D.insert('alerts_sent', items.map(([key, msg]) => ({ user_id: u.user_id, key, d: now.date, msg })));
    const newKeys = new Set(fresh.map(r => r.key)); const msgs = items.filter(([k]) => newKeys.has(k)).map(([, m]) => m);
    if (msgs.length) { await sendLong(env, u.tg_chat_id, msgs.join('\n\n') + `\n\n<a href="${SITE}">打開今日操作</a>`); sent++; }
  }
  return `pre-market sent ${sent}`;
}

// ---------- 盤中檢查（每 2 分鐘）：只在有事時通知 ----------
async function intraday(env) {
  const D = db(env); const now = tpe(); if (now.hm < '09:00' || now.hm > '13:35') return 'not market hours';
  const users = await loadUsers(D); if (!users.length) return 'no linked users';
  const plan = await latestPlan(D); const cal = await calendar(D);
  const codes = ['t00', 'o00', ...(plan && plan.d < now.date ? plan.watch.map(w => w.code) : [])];
  // 使用者自己畫的線（開了 🔔 的）
  const LN = await D.get(`chart_lines?select=id,user_id,code,kind,d1,p1,d2,p2,note&alert=eq.true&user_id=in.(${users.map(u => u.user_id).join(',')})`).catch(() => []);
  const Q = await quotes([...codes, ...new Set(users.flatMap(u => u.pos.map(p => p.code))), ...new Set(LN.map(l => l.code))]);
  const t = Q.t00; if (!t || t.ymd !== now.ymd) return 'market closed today';
  // 趨勢線用「交易日」算斜率：要知道從起點到今天經過幾個交易日
  const tl = LN.filter(l => l.kind === 't' && l.d1 && l.d2); let TD = [];
  if (tl.length) { const from = tl.map(l => l.d1).sort()[0]; for (let f = 0; f < 4000; f += 1000) { const r = await D.get(`index_daily?select=d&d=gte.${from}&order=d&offset=${f}&limit=1000`).catch(() => []); TD.push(...r.map(x => x.d)); if (r.length < 1000) break; } }
  const tIdx = d => { let k = 0; while (k < TD.length && TD[k] < d) k++; return k; };
  const lineNow = l => { if (l.kind === 'h') return +l.p1; const i1 = tIdx(l.d1), i2 = tIdx(l.d2), it = tIdx(now.date); if (i2 <= i1) return null; return +l.p1 + (+l.p2 - +l.p1) / (i2 - i1) * (it - i1); };
  const live = plan && plan.d < now.date ? evalWatch(plan, Q) : null;
  let sent = 0;
  for (const u of users) {
    const items = []; // [key, text]
    const ixCh = t.prev ? t.price / t.prev - 1 : NaN;
    if (ixCh <= -0.03) items.push(['mkt-3', `📉 加權重挫 ${pct(ixCh, 2)}（${fmt(t.price)}）。`]);
    if (live && live.panicCount >= plan.panicN) items.push(['panic', `🚨 恐慌計數 ${live.panicCount} 檔，已達 ${plan.panicN} 檔門檻。收盤仍成立的話，明天開盤買成交值最大的 10 檔（回測 18 次全賺）。`]);
    if (live && now.hm >= '13:00') for (const h of live.hits) items.push([`watch-${h.rule}-${h.w.code}`, h.rule === 'B' ? `👀 短線預備（${RULES[h.rule].name}）：${esc(h.w.name)} ${h.w.code} 現價 ${fmt(h.p)}，比 26 日線低 ${(-h.mom * 100).toFixed(1)}%。若 13:25 前仍成立可尾盤買，停利 +${RULES[h.rule].tp * 100}%。` : `🔺 <b>波段買點</b>（${RULES[h.rule].name}）：${esc(h.w.name)} ${h.w.code} 現價 ${fmt(h.p)}，比 26 日線低 ${(-h.mom * 100).toFixed(1)}%。13:25 前仍成立就尾盤買，抱 40 個交易日收盤賣（回測 581 次、85% 賺錢、平均 +23%，最差一筆 −37%）。`]);
    // 自己畫的線：今天的價格區間碰到線就通知（每條線一天一次）
    for (const l of LN.filter(x => x.user_id === u.user_id)) { const q = Q[l.code]; if (!q || !q.price || q.ymd !== now.ymd) continue; const v = lineNow(l); if (!(v > 0)) continue;
      const lo = Math.min(q.low || q.price, q.price), hi = Math.max(q.high || q.price, q.price);
      if (lo <= v * 1.002 && hi >= v * 0.998) items.push([`line-${l.id}`, `📏 ${esc(q.name || l.code)} ${l.code} 碰到你畫的${l.kind === 'h' ? '水平線' : '趨勢線'} ${fmt(v)}${l.note ? `（${esc(l.note)}）` : ''}：現價 ${fmt(q.price)}，今天 ${fmt(lo)}～${fmt(hi)}。`]); }
    // 回測規則持股：停利、到期
    for (const p of u.pos) {
      const q = Q[p.code]; if (!q || !q.price || q.ymd !== now.ymd) continue; const R = RULES[p.rule] || RULES.X; const name = `${esc(p.name || q.name)} ${p.code}`;
      const tp = p.tp ?? R.tp; if (tp) { const target = roundUp(+p.buy_price * (1 + +tp)); if (q.high >= target) items.push([`tp-${p.id}`, `✅ ${name} 碰到停利價 ${fmt(target)}（${R.name}，+${tp * 100}%）：有掛單應已成交，沒掛的話現在賣。`]); }
      const maxD = p.max_days ?? R.maxDays; if (tp && maxD && now.hm >= '12:30') { const n = heldDays(cal, p.buy_date, now.date, true); if (n >= maxD) items.push([`due-${p.id}`, `⏰ ${name} 已持有 ${n} 個交易日，今天 13:25 前要賣（${R.name} 最多 ${maxD} 天）。`]); }
    }
    // 把脈：關鍵價位、賣點
    if (u.pos.length) {
      let P; try { P = await pulseFor(u, plan, { chips: false, peers: now.hm >= '09:20' }, D); } catch (e) { P = null; }
      for (const c of (P ? P.cards : [])) {
        if (c.error || !c.now) continue; const n = c.now;
        for (const a of c.alerts) items.push(/^出現賣點/.test(a) ? [`sl-${c.code}-${a}`, `📉 ${nm(c)} ${esc(a)}。現價 ${pxLine(c)}\n回測：出現這種賣點後，20 天內大跌 15% 以上的機率明顯變高（不是一定會跌）。\n→ 建議先賣一半鎖住獲利，剩下的設防守價。`] : [`lv-${c.code}-${a}`, `🛑 ${nm(c)} ${a}（提醒，不是賣點）。現價 ${pxLine(c)}\n${esc(n.text)}\n→ 導師：${esc((rowOf(P, c) || {}).short || c.head)}`]);
        // 「比大盤和同業弱」「爆量下跌」提醒已拿掉：回測之後 5／20 天的表現和平常差不多（平均反而略好），沒有參考價值
      }
    }
    if (!items.length) continue;
    const fresh = await D.insert('alerts_sent', items.map(([key, msg]) => ({ user_id: u.user_id, key, d: now.date, msg })));
    const newKeys = new Set(fresh.map(r => r.key)); const msgs = items.filter(([k]) => newKeys.has(k)).map(([, m]) => m);
    if (msgs.length) { await sendLong(env, u.tg_chat_id, `<b>股脈盤中提醒 ${now.hm}</b>\n\n${msgs.join('\n\n')}\n\n<a href="${SITE}">打開今日操作</a>`); sent++; }
  }
  return `sent ${sent}`;
}

// ---------- 導師模式（突破新高＋大盤濾網）----------
async function loadMentors(D, onlyUser) {
  const users = await D.get(`settings?select=user_id,tg_chat_id,cash,notify,mentor&mentor=eq.true&tg_chat_id=not.is.null${onlyUser ? `&user_id=eq.${onlyUser}` : ''}`);
  const pos = users.length ? await D.get(`positions?select=*&sell_date=is.null&user_id=in.(${users.map(u => u.user_id).join(',')})`) : [];
  return users.map(u => ({ ...u, cash: u.cash == null ? null : +u.cash, pos: pos.filter(p => p.user_id === u.user_id) })); // 帳戶現金沒填＝null（開盤的單不寫股數、提醒去填）
}
const btn = a => [[{ text: a.kind === 'buy' ? '✅ 買到了（開盤價）' : '✅ 賣掉了（開盤價）', callback_data: `m:${a.id}:y` }], [{ text: '✏️ 成交在別的價格', callback_data: `m:${a.id}:p` }, { text: a.kind === 'buy' ? '❌ 沒買到' : '❌ 沒賣', callback_data: `m:${a.id}:n` }]];
// 收盤後：「明天開盤的單」（shared/order.js，和網站今日操作頁最上面那張同一份）：開盤賣什麼、開盤買什麼；每份計畫只送一次（alerts_sent 的 mentor-計畫日）
// 排程：17:40 那次只有在今天的收盤更新已經完成（計畫日＝今天）才送；還沒完成就等 21:45 那次補送。已經送過的那一次會被 mentor-計畫日 擋掉，不會重複。
// onlyUser（使用者自己下 /mentor）不看日期、不擋重複，標題會照時間寫清楚是照哪一天收盤算的。
async function mentorPlan(env, onlyUser) {
  const D = db(env); const plan = await latestPlan(D); if (!plan || !plan.strat || !plan.strat.brk) return 'no plan'; const now = tpe();
  if (!onlyUser && plan.d !== now.date) return `plan ${plan.d} is not today's, wait for the update`;
  const users = await loadMentors(D, onlyUser); let n = 0;
  for (const u of users) {
    if (!onlyUser && (await D.get(`alerts_sent?select=key&user_id=eq.${u.user_id}&key=eq.mentor-${plan.d}`)).length) continue;
    // 導師建議：和網站同一份（checkup → shared/advice.js）；持股、現金換成這位學員的
    const P = await pulseFor(u, plan, { chips: false, peers: false }, D); const M = P.mentor; if (!M || !M.order || M.order.noPlan) continue;
    const errs = P.cards.filter(c => c.error && !/歷史資料不足/.test(c.error) && u.pos.some(p => p.code === c.code)); // 有持股抓不到日線：寧可這次不送，也不要送一張缺了賣點的單
    if (errs.length) { await send(env, u.tg_chat_id, `🧭 導師：${errs.map(c => esc(c.name || c.code)).join('、')} 的行情暫時抓不到，明天開盤的單晚一點再送（或下 /mentor 重試）。`); continue; }
    // 「月線跌破季線」的臨界價只給突破持股（急跌持股、自己判斷的盤中不提醒賣點價）
    for (const p of u.pos) { const r = M.rows.find(x => x.code === p.code); await D.patch(`positions?id=eq.${p.id}`, { m60_thr: r && r.thr && r.action !== 'toDip' ? r.thr : null }).catch(() => {}); }
    await D.upsert('mentor_equity', [{ user_id: u.user_id, d: plan.d, equity: M.order.equity }]).catch(() => {});
    // 舊的還沒處理的建議作廢，換成這份
    await D.patch(`mentor_actions?user_id=eq.${u.user_id}&status=eq.pending`, { status: 'expired' }).catch(() => {});
    const SELL = new Map(M.order.sells.map(x => [x.code, x])); const DIPW = '急跌買進（大盤比季線低 10% 以上，空手的錢平均買成交值前 10 大，大盤站回季線再全部賣；整批跌 15% 以上也全賣）';
    const rows = [...u.pos.filter(p => SELL.has(p.code)).map(p => ({ user_id: u.user_id, plan_d: plan.d, kind: 'sell', code: p.code, name: p.name, shares: p.shares, pos_id: p.id, why: SELL.get(p.code).why })),
      ...M.order.stars.filter(b => b.shares > 0).map(b => ({ user_id: u.user_id, plan_d: plan.d, kind: 'buy', code: b.code, name: b.name, shares: b.shares, why: '創 20 日新高、站上季線、上方套牢少', price: b.close, limit_price: b.limit })),
      ...(M.order.dip ? M.order.dip.items.filter(b => b.shares > 0) : []).map(b => ({ user_id: u.user_id, plan_d: plan.d, kind: 'buy', code: b.code, name: b.name, shares: b.shares, why: DIPW, price: b.close, limit_price: b.limit }))];
    const saved = rows.length ? await D.insert('mentor_actions', rows) : [];
    // 一則訊息講完整張單；下面每個動作各一則短訊息，只是為了附「買到了／沒買到」的按鈕
    let text = tgText(M);
    const T = M.rows.filter(r => r.action === 'hold' && r.thr); if (T.length) text += `\n\n突破持股續抱；收盤低於下面的價就是賣點（月線跌破季線）：\n` + T.map(r => `· ${esc(r.name)} ${r.code}：${fmt(r.thr)}`).join('\n');
    if (saved.length) text += '\n\n成交後請在下面每一檔按「買到了／賣掉了」，持股和現金會自動登記。';
    await sendLong(env, u.tg_chat_id, text);
    for (const a of saved) await tg(env, 'sendMessage', { chat_id: u.tg_chat_id, parse_mode: 'HTML', text: a.kind === 'sell' ? `🔻 開盤<b>賣</b> ${esc(a.name)} ${a.code} ${mlot(a.shares)}` : `🔺 開盤<b>買</b> ${esc(a.name)} ${a.code} ${mlot(a.shares)}（約 ${fmt(a.shares * a.price)} 元）\n預約單可以掛<b>限價 ${fmt(a.limit_price)}</b>（約漲停價，等於開盤價成交）。`, reply_markup: { inline_keyboard: btn(a) } });
    // 每週報告（週五）
    if (new Date(plan.d + 'T00:00:00Z').getUTCDay() === 5) { const E = await D.get(`mentor_equity?select=d,equity&user_id=eq.${u.user_id}&order=d.desc&limit=6`); const I = await D.get(`index_daily?select=d,c&order=d.desc&limit=6`);
      if (E.length >= 2) { const e0 = +E[E.length - 1].equity, e1 = +E[0].equity, i0 = +I[Math.min(I.length, E.length) - 1].c, i1 = +I[0].c; await send(env, u.tg_chat_id, `<b>📅 這週成績</b>\n總資產 ${fmt(e0)} → ${fmt(e1)}（${pct(e1 / e0 - 1, 2)}）\n同期大盤 ${pct(i1 / i0 - 1, 2)}`); } }
    await D.insert('alerts_sent', [{ user_id: u.user_id, key: `mentor-${plan.d}`, d: plan.d, msg: `${saved.length} actions` }]).catch(() => {}); n++;
  }
  return `mentor ${n}`;
}
// 08:50：開盤前再提醒一次還沒回覆的
async function mentorMorning(env) {
  const D = db(env); const now = tpe(); const users = await loadMentors(D); let n = 0;
  for (const u of users) { const A = await D.get(`mentor_actions?select=*&user_id=eq.${u.user_id}&status=eq.pending&plan_d=lt.${now.date}&order=kind.desc`); if (!A.length) continue;
    await send(env, u.tg_chat_id, `<b>🧭 導師提醒 ${now.hm}</b>\n今天開盤要做 ${A.length} 件事：`);
    for (const a of A) await tg(env, 'sendMessage', { chat_id: u.tg_chat_id, parse_mode: 'HTML', text: `${a.kind === 'sell' ? '🔻 賣' : '🔺 買'} ${esc(a.name)} ${a.code} ${mlot(a.shares)}`, reply_markup: { inline_keyboard: btn(a) } }); n++; }
  return `mentor morning ${n}`;
}
// 已照做的建議：用今天開盤價登記到持股、更新現金
async function mentorApply(env, onlyId) {
  const D = db(env); const now = tpe(); if (now.hm < '09:01') return 'before open';
  const A = await D.get(`mentor_actions?select=*&status=eq.done&applied=eq.false&or=(opened.eq.true,fill_price.not.is.null)&plan_d=lt.${now.date}${onlyId ? `&id=eq.${onlyId}` : ''}`); if (!A.length) return 'nothing';
  if (A.every(a => a.fill_price)) { /* 學員自己填了成交價，不用等行情 */ }
  const Q = await quotes(['t00', ...new Set(A.map(a => a.code))]); if (!A.every(a => a.fill_price) && (!Q.t00 || Q.t00.ymd !== now.ymd)) return 'market closed';
  for (const a of A) { const q = Q[a.code]; const px = a.fill_price ? +a.fill_price : q && q.open; if (!px) continue; const st = (await D.get(`settings?select=cash&user_id=eq.${a.user_id}`))[0] || {}; const noCash = st.cash == null; let cash = noCash ? 0 : +st.cash; // 帳戶現金沒填：只登記持股，不替他算現金
    if (a.kind === 'buy') { const cost = px * a.shares; cash -= cost + Math.max(1, Math.round(cost * 0.001425));
      await D.insert('positions', [{ user_id: a.user_id, code: a.code, name: a.name, rule: 'X', buy_date: now.date, buy_price: px, shares: a.shares, note: /^急跌/.test(a.why || '') ? '導師（急跌買進）' : '導師（突破新高）' }]); }
    else { const amt = px * a.shares; cash += amt - Math.max(1, Math.round(amt * 0.001425)) - Math.round(amt * 0.003); if (a.pos_id) await D.patch(`positions?id=eq.${a.pos_id}`, { sell_date: now.date, sell_price: px }); }
    if (!noCash) await D.patch(`settings?user_id=eq.${a.user_id}`, { cash: Math.round(cash) }); await D.patch(`mentor_actions?id=eq.${a.id}`, { applied: true, price: px }); }
  return `applied ${A.length}`;
}
// 開盤後（09:01～09:30 跑一次）：買的看開盤價有沒有超過上限；超過就不追、換下一檔
async function mentorOpen(env) {
  const D = db(env); const now = tpe(); if (now.hm < '09:01' || now.hm > '09:30') return 'not open window';
  const users = await loadMentors(D); if (!users.length) return 'no mentors'; const plan = await latestPlan(D); let n = 0;
  for (const u of users) {
    const A = await D.get(`mentor_actions?select=*&user_id=eq.${u.user_id}&plan_d=lt.${now.date}&status=in.(pending,done)&applied=eq.false&opened=eq.false`); if (!A.length) continue;
    const Q = await quotes(['t00', ...new Set([...A.map(a => a.code), ...((plan && plan.strat && plan.strat.brk) || []).slice(0, 40).map(x => x.code)])]); if (!Q.t00 || Q.t00.ymd !== now.ymd) return 'closed';
    if ((await D.insert('alerts_sent', [{ user_id: u.user_id, key: `mopen-${now.date}`, d: now.date, msg: 'open' }])).length === 0) continue;
    const lines = [], extra = []; const held = new Set([...u.pos.map(p => p.code), ...A.map(a => a.code)]);
    for (const a of A) { const q = Q[a.code]; const o = q && q.open; await D.patch(`mentor_actions?id=eq.${a.id}`, { opened: true });
      if (!o) { lines.push(`· ${esc(a.name)} ${a.code}：還沒開出價格`); continue; }
      if (a.kind === 'buy' && a.limit_price && o > +a.limit_price) {
        await D.patch(`mentor_actions?id=eq.${a.id}`, { status: 'nochase' }); lines.push(`⏭ ${esc(a.name)} ${a.code} 開盤 ${fmt(o)}，比昨收高 ${pct(o / a.price - 1)}，<b>超過漲停價附近，不追</b>。`);
        // 換下一檔：名單裡還沒持有、開盤沒跳太多的
        const nx = ((plan && plan.strat && plan.strat.brk) || []).find(x => !held.has(x.code) && Q[x.code] && Q[x.code].open && Q[x.code].open <= x.close * 1.095);
        if (nx) { held.add(nx.code); const sh = Math.floor((a.shares * a.price) / (Q[nx.code].open * 1.001425)); if (sh > 0) { const r = await D.insert('mentor_actions', [{ user_id: u.user_id, plan_d: a.plan_d, kind: 'buy', code: nx.code, name: nx.name, shares: sh, why: `遞補（${esc(a.name)} 跳空不追）`, price: nx.close, limit_price: Math.round(nx.close * 106) / 100, opened: true }]); if (r[0]) extra.push(r[0]); } }
        continue; }
      lines.push(`${a.kind === 'buy' ? '🔺 買' : '🔻 賣'} ${esc(a.name)} ${a.code}：開盤 ${fmt(o)}${a.kind === 'buy' ? `（上限 ${fmt(a.limit_price)} 以內，可以買）` : ''}${a.status === 'done' ? '，你已經回覆照做' : ''}`); }
    if (lines.length) { await send(env, u.tg_chat_id, `<b>🧭 導師開盤確認 ${now.hm}</b>\n${lines.join('\n')}`); n++; }
    for (const a of extra) await tg(env, 'sendMessage', { chat_id: u.tg_chat_id, parse_mode: 'HTML', text: `🔺 遞補<b>買</b> ${esc(a.name)} ${a.code} ${mlot(a.shares)}（現在開盤 ${fmt(Q[a.code].open)}）\n上限 ${fmt(a.limit_price)}，超過就別追。`, reply_markup: { inline_keyboard: btn(a) } });
    for (const a of A.filter(x => x.status === 'pending' && !(x.kind === 'buy' && x.limit_price && Q[x.code] && Q[x.code].open > +x.limit_price))) await tg(env, 'sendMessage', { chat_id: u.tg_chat_id, parse_mode: 'HTML', text: `請回報：${a.kind === 'buy' ? '買' : '賣'} ${esc(a.name)} ${a.code} ${mlot(a.shares)}`, reply_markup: { inline_keyboard: btn(a) } });
  }
  return `mentor open ${n}`;
}
// 盤中：持股快要「月線跌破季線」的價
async function mentorIntraday(env) {
  const D = db(env); const now = tpe(); const users = await loadMentors(D); if (!users.length) return 'no mentors';
  const Q = await quotes(['t00', ...new Set(users.flatMap(u => u.pos.map(p => p.code)))]); if (!Q.t00 || Q.t00.ymd !== now.ymd) return 'closed'; let n = 0;
  for (const u of users) { const items = [];
    for (const p of u.pos) { const q = Q[p.code]; if (!q || !q.price || !p.m60_thr || ['A', 'B', 'P'].includes(p.rule)) continue;
      if (q.price < +p.m60_thr) items.push([`m60-${p.id}`, `⚠️ ${esc(p.name || q.name)} ${p.code} 現價 ${fmt(q.price)}，已低於賣點價 ${fmt(p.m60_thr)}（收盤還在這以下就是賣點）。<b>先不要盤中賣</b>：回測顯示盤中一碰到就賣，成績會差很多。收盤如果還在下面，明天開盤賣（收盤後導師會通知）。`]); }
    if (!items.length) continue; const fresh = await D.insert('alerts_sent', items.map(([key, msg]) => ({ user_id: u.user_id, key, d: now.date, msg }))); const keys = new Set(fresh.map(r => r.key));
    const msgs = items.filter(([k]) => keys.has(k)).map(([, m]) => m); if (msgs.length) { await sendLong(env, u.tg_chat_id, `<b>🧭 導師盤中提醒 ${now.hm}</b>\n\n${msgs.join('\n\n')}`); n++; } }
  return `mentor intraday ${n}`;
}
async function onCallback(env, cq) {
  const D = db(env); const m = String(cq.data || '').match(/^m:(\d+):([ynp])$/); if (!m) return;
  const rows = await D.get(`mentor_actions?select=*&id=eq.${m[1]}`); const a = rows[0]; const me = await D.get(`settings?select=user_id&tg_chat_id=eq.${cq.message.chat.id}`);
  if (!a || !me.length || me[0].user_id !== a.user_id) { await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: '找不到這筆建議' }); return; }
  if (m[2] === 'p') { await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: '請回覆成交價' }); await tg(env, 'sendMessage', { chat_id: cq.message.chat.id, text: `請直接「回覆」這則訊息，輸入成交價（例如 123.5）\n${a.kind === 'buy' ? '買' : '賣'} ${a.name} ${a.code} 〔單號 A${a.id}〕`, reply_markup: { force_reply: true, input_field_placeholder: '成交價' } }); return; }
  if (a.status === 'expired') { await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: '這筆建議已經過期，請看最新一份' }); return; }
  await D.patch(`mentor_actions?id=eq.${a.id}`, { status: m[2] === 'y' ? 'done' : 'skip' });
  await tg(env, 'editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
  const now = tpe(); let note = m[2] === 'y' ? '已記下。' : '好，這筆不做。';
  if (m[2] === 'y') { const r = await mentorApply(env, a.id).catch(e => e.message); note += r.startsWith('applied') ? '已用今天開盤價登記到持股。' : '開盤後會用開盤價自動登記到持股。'; }
  await tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text: note }); await send(env, cq.message.chat.id, `${m[2] === 'y' ? '✅' : '❌'} ${a.kind === 'buy' ? '買' : '賣'} ${esc(a.name)} ${a.code}：${note}`); void now;
}

// ---------- 09:10 開盤摘要 ----------
async function openBrief(env) {
  const D = db(env); const now = tpe(); const users = await loadUsers(D); const plan = await latestPlan(D);
  let n = 0;
  for (const u of users) {
    if (!u.pos.length) continue;
    const P = await pulseFor(u, plan, { chips: false, peers: false }, D); if (!P.marketOpen) return 'market closed today';
    const C = P.cards.filter(c => !c.error && c.now).sort((a, b) => a.now.rel - b.now.rel);
    const L = [`<b>股脈開盤摘要 ${now.hm}</b>`, mktLine(P)];
    L.push(C.map(c => `${lightOf(P, c)} ${nm(c)} ${pxLine(c)}，${c.now.rel <= -0.01 ? `比大盤弱 ${Math.abs(c.now.rel * 100).toFixed(1)}%` : c.now.rel >= 0.01 ? `比大盤強 ${(c.now.rel * 100).toFixed(1)}%` : '和大盤同步'}\n　防守 ${fmt((c.levels.find(l => l.key === 'lo20') || {}).price)}`).join('\n'));
    if (C[0] && C[0].now.rel <= -0.015) L.push(`今天最要盯的是 ${nm(C[0])}。`);
    L.push(`盤中碰到關鍵價才會再通知；13:00 會傳尾盤判斷。`);
    await sendLong(env, u.tg_chat_id, L.join('\n\n')); n++;
  }
  return `open brief ${n}`;
}

// ---------- 13:00 尾盤判斷 ----------
async function closeJudge(env, onlyUser) {
  const D = db(env); const now = tpe(); let users = await loadUsers(D); if (onlyUser) users = users.filter(u => u.user_id === onlyUser); const plan = await latestPlan(D);
  let n = 0;
  for (const u of users) {
    if (!u.pos.length) continue;
    const P = await pulseFor(u, plan, { chips: false }, D); if (!P.marketOpen && !onlyUser) return 'market closed today';
    const C = P.cards.filter(c => !c.error);
    const L = [`<b>${onlyUser ? '股脈持股現況' : '股脈尾盤判斷'} ${now.hm}</b>`, mktLine(P)];
    for (const c of C) {
      const r = rowOf(P, c), act = (c.alerts.length ? `⚠️ ${c.alerts.join('、')}（提醒，不是賣點）→ ` : '') + (r ? `導師：${r.short}` : c.alerts.length ? '照規則以收盤為準' : '不用動作');
      L.push(`${lightOf(P, c)} ${nm(c)} ${pxLine(c)}\n${c.now ? esc(c.now.text) + '\n' : ''}→ <b>${esc(act)}</b>\n　${esc(keyLv(c))}`);
    }
    L.push(`<i>${esc(P.mentor.headline.text)}</i>`);
    await sendLong(env, u.tg_chat_id, L.join('\n\n')); n++;
  }
  return `close judge ${n}`;
}

// ---------- 13:00 模擬帳號（紙上交易）：照導師建議＋今日操作自動下單 ----------
// 規則寫在 shared/paper.js 開頭。模擬帳號由使用者在 Supabase 建立，並在 paper_accounts 填 sim_user_id／src_user_id。
// 已停用：使用者決定不接這套（2026-12-11），改用網站的「模擬投資」「歷史練習」。保留程式碼以備日後參考。
async function paperRun(env, opts = {}) {
  const D = db(env); const now = tpe();
  let accts = await D.get('paper_accounts?select=*&active=eq.true'); if (opts.src) accts = accts.filter(a => a.src_user_id === opts.src); if (!accts.length) return 'paper: no accounts';
  const T = await quotes(['t00']); if (!T.t00 || T.t00.ymd !== now.ymd || now.hm < '09:05' || now.hm > '13:30') return 'paper: market closed';
  const plan = await latestPlan(D); const cal = await calendar(D);
  const out = [];
  for (const A of accts) {
    const sim = A.sim_user_id;
    if ((await D.get(`paper_equity?select=d&sim_user_id=eq.${sim}&d=eq.${now.date}`)).length) { out.push('already ran'); continue; }
    // 第一次：複製來源帳號的持股與資金
    if (!A.started) {
      const src = await D.get(`positions?select=*&sell_date=is.null&user_id=eq.${A.src_user_id}`);
      const st = (await D.get(`settings?select=capital&user_id=eq.${A.src_user_id}`))[0];
      const capital = st ? +st.capital : 1000000;
      await D.get(`positions?select=id&user_id=eq.${sim}&limit=1`).then(async r => { if (r.length) await fetch(`${env.SUPABASE_URL}/rest/v1/positions?user_id=eq.${sim}`, { method: 'DELETE', headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` } }); });
      if (src.length) await D.insert('positions', src.map(p => ({ user_id: sim, code: p.code, name: p.name, rule: p.rule, buy_date: p.buy_date, buy_price: p.buy_price, shares: p.shares, tp: p.tp, max_days: p.max_days, stop_price: p.stop_price, target_price: p.target_price, alert_price: p.alert_price, note: '從原帳號複製' })));
      await D.upsert('settings', [{ user_id: sim, capital, notify: false }]);
      const cost = src.reduce((a, p) => a + p.shares * p.buy_price, 0);
      A.cash = Math.max(0, capital - cost); A.started = now.date; A.fresh = true;
    }
    const pos = await D.get(`positions?select=*&sell_date=is.null&user_id=eq.${sim}`);
    const orders = await D.get(`paper_orders?select=*&done=is.null&sim_user_id=eq.${sim}`);
    const capital = +((await D.get(`settings?select=capital&user_id=eq.${sim}`))[0] || { capital: 1000000 }).capital;
    const live = plan && plan.d < now.date;
    const codes = ['t00', ...new Set([...pos.map(p => p.code), ...orders.map(o => o.code), ...(plan ? (plan.strong || []).map(s => s.code) : []), ...(live ? [...plan.buys.map(b => b.code), ...plan.watch.map(w => w.code)] : [])])];
    const Q = await quotes(codes);
    let P = { cards: [], advice: null }; if (pos.length) { try { P = await checkup(pos, [], { stats, plan, peers: false }); } catch (e) { out.push('checkup failed ' + e.message); } }
    const hits = live && now.hm >= '13:00' ? evalWatch(plan, Q).hits : [];
    const since = cal.slice(-5)[0] || now.date;
    const recentGuard = (await D.get(`paper_trades?select=code&sim_user_id=eq.${sim}&kind=eq.guard20&d=gte.${since}`)).map(r => r.code);
    const R = decide({ today: now.date, cal, cash: +A.cash, capital, pos, orders, Q, cards: P.cards, advice: P.advice, plan, hits, recentGuard });
    // 賣：指定那筆（回測規則）或先進先出
    const trades = [];
    for (const s of R.sells) {
      let need = s.shares; const rows = s.posId ? pos.filter(p => p.id === s.posId) : pos.filter(p => p.code === s.code && !p._done).sort((a, b) => a.buy_date < b.buy_date ? -1 : 1);
      for (const p of rows) { if (need <= 0) break; const n = Math.min(need, +p.shares - (p._used || 0)); if (n <= 0) continue; need -= n; p._used = (p._used || 0) + n;
        if (p._used >= +p.shares) { await D.patch(`positions?id=eq.${p.id}`, { shares: +p.shares, sell_date: now.date, sell_price: s.price }); p._done = true; }
        else { await D.patch(`positions?id=eq.${p.id}`, { shares: +p.shares - n }); p.shares = +p.shares - n; p._used -= n;
          await D.insert('positions', [{ user_id: sim, code: p.code, name: p.name, rule: p.rule, buy_date: p.buy_date, buy_price: p.buy_price, shares: n, tp: p.tp, max_days: p.max_days, sell_date: now.date, sell_price: s.price, note: '模擬帳號部分賣出' }]); } }
      trades.push({ sim_user_id: sim, d: now.date, hm: now.hm, side: 'sell', code: s.code, name: s.name, shares: s.shares, price: s.price, fee: s.fee, tax: s.tax, kind: s.kind, reason: s.why });
    }
    for (const id of R.cancel) await D.patch(`paper_orders?id=eq.${id}`, { done: now.date });
    if (R.newOrders.length) await D.insert('paper_orders', R.newOrders.map(o => ({ ...o, sim_user_id: sim, created: now.date })));
    if (R.buys.length) await D.insert('positions', R.buys.map(b => ({ user_id: sim, code: b.code, name: b.name, rule: b.rule, buy_date: now.date, buy_price: b.price, shares: b.shares, tp: PRULES[b.rule] && PRULES[b.rule].tp || null, max_days: 20, note: b.why })));
    for (const b of R.buys) trades.push({ sim_user_id: sim, d: now.date, hm: now.hm, side: 'buy', code: b.code, name: b.name, shares: b.shares, price: b.price, fee: b.fee, tax: 0, kind: b.rule, reason: b.why });
    if (trades.length) await D.insert('paper_trades', trades);
    // 結算
    const after = await D.get(`positions?select=code,shares,buy_price&sell_date=is.null&user_id=eq.${sim}`);
    const value = after.reduce((a, p) => a + p.shares * ((Q[p.code] && Q[p.code].price) || +p.buy_price), 0), total = R.cash + value, ix = Q.t00 && Q.t00.price;
    const patch = { cash: Math.round(R.cash) };
    if (A.fresh) Object.assign(patch, { started: now.date, start_value: Math.round(total + trades.reduce((a, t) => a + (+t.fee || 0) + (+t.tax || 0), 0)), start_ix: ix });
    await D.patch(`paper_accounts?sim_user_id=eq.${sim}`, patch);
    await D.upsert('paper_equity', [{ sim_user_id: sim, d: now.date, cash: Math.round(R.cash), value: Math.round(value), total: Math.round(total), ix }]);
    // 報告給來源帳號
    const sv = A.fresh ? patch.start_value : +A.start_value, six = A.fresh ? ix : +A.start_ix;
    const days = pHeld(cal, A.started, now.date) + (A.fresh ? 0 : 0);
    const L = [`<b>模擬帳號 ${now.date.slice(5).replace('-', '/')} ${now.hm}</b>${A.fresh ? '（第一天：已複製你的持股）' : `（第 ${days + 1} 個交易日）`}`];
    L.push(`總資產 ${fmt(total)}（現金 ${fmt(R.cash)}、股票 ${fmt(value)}）\n開始以來 ${pct(total / sv - 1, 2)}，同期加權 ${six && ix ? pct(ix / six - 1, 2) : '—'}`);
    L.push(trades.length ? '<b>今天照建議做了</b>\n' + trades.map(t => `${t.side === 'buy' ? '🟥 買' : '🟩 賣'} ${esc(t.name)} ${t.code} ${t.shares.toLocaleString()} 股 @ ${fmt(t.price)}\n　${esc(t.reason)}`).join('\n') : '今天沒有要動作的建議。');
    if (R.newOrders.length) L.push('<b>新掛單（等反彈）</b>\n' + R.newOrders.map(o => `⏳ ${esc(o.name)} ${o.code} ${o.shares.toLocaleString()} 股掛 ${fmt(o.limit_price)}，最多等 20 個交易日\n　${esc(o.reason)}`).join('\n'));
    const src = A.src_user_id && (await D.get(`settings?select=tg_chat_id&user_id=eq.${A.src_user_id}`))[0];
    if (src && src.tg_chat_id && !opts.quiet) await sendLong(env, src.tg_chat_id, L.join('\n\n') + '\n\n<i>模擬交易，不是真的下單。</i>');
    out.push(`${trades.length} trades, total ${Math.round(total)}`);
  }
  return 'paper: ' + out.join('; ');
}

// ---------- 模擬投資：每天收盤後補成交預約單、記錄每個帳戶的總資產 ----------
async function vtDaily(env) {
  const D = vdb(env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY); const now = vtNow();
  const accts = await D.get('vt_accounts?select=*&active=eq.true'); if (!accts.length) return 'vt: none';
  for (const a of accts) await vtPending(D, a, now).catch(() => 0);
  const pos = await D.get(`vt_positions?select=account_id,code&account_id=in.(${accts.map(a => a.id).join(',')})`);
  const Q = await VY.quotes(['t00', ...new Set(pos.map(p => p.code))]);
  for (const a of accts) await vtSnap(D, a, Q, now).catch(() => null);
  return `vt: ${accts.length} accounts`;
}

// ---------- 盤後報告（17:40，或 /report 隨時要） ----------
async function daily(env, onlyUser) {
  const D = db(env); const now = tpe();
  let users = await loadUsers(D); if (onlyUser) users = users.filter(u => u.user_id === onlyUser);
  const plan = await latestPlan(D); const cal = await calendar(D);
  if (!onlyUser) { const Q = await quotes(['t00']); if (!Q.t00 || Q.t00.ymd !== now.ymd) return 'no trading today'; }
  for (const u of users) {
    const P = await pulseFor(u, plan, {}, D);
    const title = onlyUser && P.marketOpen && now.hm < '13:30' ? `股脈即時報告 ${now.hm}` : `股脈盤後報告 ${now.date.slice(5).replace('-', '/')}`;
    const L = [`<b>${title}</b>`, mktLine(P)];
    const pf = P.portfolio;
    if (pf.n) {
      L.push(`<b>整體持股</b>：市值 ${fmt(pf.value)}，總損益 ${fmt(pf.pnl)}（${pct(pf.pnlPct)}），${P.marketOpen ? '今天' : '最近一天'} ${fmt(pf.today)}（${pct(pf.todayPct, 2)}）` + (pf.notes.length ? '\n' + pf.notes.map(x => '・' + esc(x)).join('\n') : ''));
      for (const c of P.cards) {
        if (c.error) { L.push(`${esc(c.name || c.code)}：${esc(c.error)}`); continue; }
        const H = c.hold;
        L.push([`${lightOf(P, c)} ${nm(c)} ${pxLine(c)}　損益 ${pct(H.pnlPct)}${H.peakPct != null && H.peakPct > H.pnlPct + 0.005 ? `（買進後最高 ${pct(H.peakPct)}）` : ''}`,
          `→ <b>${esc(c.head)}</b>`,
          c.chips && c.chips.read.length ? '籌碼：' + esc(c.chips.read.join('；')) : '',
          `關鍵價：${esc(keyLv(c))}`,
          H.need > 0 && H.reach120 != null ? `回本要漲 ${pct(H.need)}，歷史上 120 天內做到的機率約 ${Math.round(H.reach120 * 100)}%` : ''].filter(Boolean).join('\n'));
      }
    }
    { const M = P.mentor; if (M && (M.rows.some(r => r.level !== 'green') || M.market.length)) L.push('<b>導師建議</b>（和網站、明天開盤的單同一份）\n' + `📌 ${esc(M.headline.text)}\n` + [...M.market.map(x => `📌 ${esc(x.short)}`), ...M.rows.filter(r => r.level !== 'green').map(r => `${LIGHT[r.level]} ${esc(r.name)}：${esc(r.short)}`)].join('\n')); }
    // 回測規則持股的期限
    for (const p of u.pos) { const R = RULES[p.rule] || RULES.X; const tp = p.tp ?? R.tp; const maxD = p.max_days ?? R.maxDays; if (!tp || !maxD) continue;
      const k = heldDays(cal, p.buy_date, now.date, false); L.push(`⏱ ${esc(p.name)} ${p.code}（${R.name}）已持有 ${k} 天，停利單 ${fmt(roundUp(+p.buy_price * (1 + +tp)))}${k >= maxD - 1 ? '，明天收盤前要賣' : ''}`); }
    if (plan && plan.d === now.date) {
      const seen = new Set(); const B = [];
      for (const b of plan.buys) { if (seen.has(b.code)) continue; seen.add(b.code); B.push(`・${esc(b.name)} ${b.code}（${RULES[b.rule].name}）昨收 ${fmt(b.close)}，停利 +${RULES[b.rule].tp * 100}%`); if (B.length >= 10) break; }
      // 「明天開盤要買」已拿掉（買點全部拿掉）
    }
    L.push(`<a href="${SITE}">打開今日操作</a>｜價位與解讀是參考，不是投資建議。`);
    await sendLong(env, u.tg_chat_id, L.join('\n\n'));
  }
  return `report sent to ${users.length}`;
}

// ---------- Telegram 綁定 ----------
async function webhook(env, request) {
  const secret = await hash(env.TELEGRAM_BOT_TOKEN);
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('forbidden', { status: 403 });
  const u = await request.json(); if (u.callback_query) { await onCallback(env, u.callback_query).catch(e => console.error('callback', e)); return new Response('ok'); }
  const m = u.message; if (!m || !m.text) return new Response('ok');
  const rp = m.reply_to_message && String(m.reply_to_message.text || '').match(/單號 A(\d+)/);
  if (rp) { const D0 = db(env); const price = parseFloat(String(m.text).replace(/[^\d.]/g, '')); const rows = await D0.get(`mentor_actions?select=*&id=eq.${rp[1]}`); const me = await D0.get(`settings?select=user_id&tg_chat_id=eq.${m.chat.id}`);
    if (!rows[0] || !me.length || me[0].user_id !== rows[0].user_id || !(price > 0)) { await send(env, m.chat.id, '看不懂這個價格，請再回覆一次數字（例如 123.5）。'); return new Response('ok'); }
    await D0.patch(`mentor_actions?id=eq.${rows[0].id}`, { status: 'done', fill_price: price }); const r = await mentorApply(env, rows[0].id).catch(e => e.message);
    await send(env, m.chat.id, `✅ 記下了：${rows[0].kind === 'buy' ? '買' : '賣'} ${esc(rows[0].name)} ${rows[0].code} 成交 ${fmt(price)}。${String(r).startsWith('applied') ? '已登記到持股。' : '開盤後會自動登記。'}`); return new Response('ok'); }
  const chat = String(m.chat.id); const D = db(env);
  const mt = m.text.trim().match(/^\/start\s+([A-Za-z0-9]{6,32})$/);
  if (mt) {
    const rows = await D.get(`settings?select=user_id&tg_link_code=eq.${mt[1]}`);
    if (rows.length) { await D.patch(`settings?user_id=eq.${rows[0].user_id}`, { tg_chat_id: chat, tg_link_code: null, notify: true }); await send(env, chat, '✅ 綁定成功！之後盤中有狀況、每天收盤後的報告都會傳到這裡。\n\n指令：/now 看持股現況與該不該動作，/report 完整報告，/stop 暫停通知，/go 恢復。'); }
    else await send(env, chat, '綁定代碼不對或已經用過了。請回到股脈網站「今日操作」→「Telegram 提醒」重新產生。');
  } else if (/^\/stop/.test(m.text)) { await D.patch(`settings?tg_chat_id=eq.${chat}`, { notify: false }); await send(env, chat, '已暫停通知。輸入 /go 恢復。'); }
  else if (/^\/go/.test(m.text)) { await D.patch(`settings?tg_chat_id=eq.${chat}`, { notify: true }); await send(env, chat, '已恢復通知。'); }
  else if (/^\/now/.test(m.text)) { const rows = await D.get(`settings?select=user_id&tg_chat_id=eq.${chat}`); if (rows.length) await closeJudge(env, rows[0].user_id); else await send(env, chat, '還沒綁定。'); }
  else if (/^\/paper/.test(m.text) && env.PAPER_ON) { /* 舊的自動模擬帳號：已停用 */ const rows = await D.get(`settings?select=user_id&tg_chat_id=eq.${chat}`); const r = rows.length ? await paperRun(env, { src: rows[0].user_id }) : 'not linked'; if (/closed|no accounts|already/.test(r)) await send(env, chat, r.includes('closed') ? '現在不是盤中（09:05～13:30），模擬帳號只在盤中執行。' : r.includes('already') ? '模擬帳號今天已經執行過了。' : '還沒有模擬帳號（paper_accounts 沒有你的資料）。'); }
  else if (/^\/mentor/.test(m.text)) { const rows = await D.get(`settings?select=user_id&tg_chat_id=eq.${chat}`); if (rows.length) await mentorPlan(env, rows[0].user_id); else await send(env, chat, '還沒綁定。'); }
  else if (/^\/report/.test(m.text)) { const rows = await D.get(`settings?select=user_id&tg_chat_id=eq.${chat}`); if (rows.length) await daily(env, rows[0].user_id); else await send(env, chat, '還沒綁定。請到股脈網站產生綁定代碼。'); }
  else await send(env, chat, '請到股脈網站「今日操作」→「Telegram 提醒」產生綁定代碼，再傳 /start 代碼 給我。');
  return new Response('ok');
}
async function hash(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s || '')); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 48); }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/tg' && request.method === 'POST') return webhook(env, request);
    if (url.pathname === '/setup') {
      if (!env.TELEGRAM_BOT_TOKEN || !env.SUPABASE_SERVICE_KEY) return new Response('還沒設定 TELEGRAM_BOT_TOKEN 或 SUPABASE_SERVICE_KEY', { status: 500 });
      const me = await tg(env, 'getMe', {});
      const r = await tg(env, 'setWebhook', { url: `${url.origin}/tg`, secret_token: await hash(env.TELEGRAM_BOT_TOKEN), allowed_updates: ['message', 'callback_query'] });
      return new Response(JSON.stringify({ bot: me.result && me.result.username, webhook: r }), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }
    if (url.pathname === '/bot') { const me = await tg(env, 'getMe', {}); return new Response(JSON.stringify({ bot: me.result && me.result.username }), { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } }); }
    return new Response('股脈提醒服務運作中', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  },
  async scheduled(event, env, ctx) {
    // （排程只有 5 個：09:10 開盤摘要、13:00 尾盤判斷併進每 2 分鐘的排程；空出來的排程用來 16:45、18:15 準時觸發 GitHub 每日更新）
    const now = tpe();
    const all = arr => Promise.allSettled(arr).then(r => r.map(x => x.status === 'fulfilled' ? x.value : 'ERR ' + (x.reason && x.reason.message)).join(' | '));
    const job = event.cron.startsWith('*/2 ') && now.hm < '09:00' ? preMarket(env)
      : event.cron.startsWith('*/2 ') && now.hm === '09:10' ? all([intraday(env), mentorOpen(env).then(r => mentorApply(env).then(r2 => r + ' / ' + r2)), mentorIntraday(env), openBrief(env)])
      : event.cron.startsWith('*/2 ') && now.hm === '13:00' ? all([intraday(env), mentorOpen(env).then(r => mentorApply(env).then(r2 => r + ' / ' + r2)), mentorIntraday(env), closeJudge(env)])
      : event.cron.startsWith('45 8,10 ') ? kickUpdate(env) : event.cron.startsWith('45 0,13 ') ? all([now.hm < '12:00' ? mentorMorning(env) : mentorPlan(env)]) : event.cron.startsWith('40 9 ') ? Promise.allSettled([daily(env), vtDaily(env), mentorPlan(env)]).then(r => r.map(x => x.status === 'fulfilled' ? x.value : 'ERR ' + (x.reason && x.reason.message)).join(' | ')) : event.cron.startsWith('10 1 ') ? openBrief(env) : event.cron.startsWith('0 5 ') ? Promise.allSettled([closeJudge(env)]).then(r => r.map(x => x.status === 'fulfilled' ? x.value : 'ERR ' + (x.reason && x.reason.message)).join(' | ')) : all([intraday(env), mentorOpen(env).then(r => mentorApply(env).then(r2 => r + ' / ' + r2)), mentorIntraday(env)]);
    ctx.waitUntil(job.then(r => console.log(event.cron, r)).catch(e => console.error(event.cron, e)));
    void now;
  },
};
