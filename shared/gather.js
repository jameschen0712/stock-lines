// 抓資料 + 把脈：網站 /api/pulse 和 Telegram Worker 共用
import * as Y from './yahoo.js';
import { diagnose, portfolio, readIndex } from './doctor.js';
import { mentor } from './advice.js';
import { official, mixed } from './listed.js';

export const taipeiNow = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), dow: new Date(Date.now() + 8 * 3600e3).getUTCDay() }; };

// positions：[{ code, shares, buy_price, stop_price, target_price, alert_price, rule, buy_date }]
// extra：另外要把脈、但沒持有的代號
// opts：{ chips: true 抓法人融資, peers: true 抓同類股, plan, stats }
export async function checkup(positions, extra = [], opts = {}) {
  const now = taipeiNow();
  const held = {};
  for (const p of positions || []) {
    const h = held[p.code] || (held[p.code] = { shares: 0, costV: 0, stop: null, target: null, alert: null, rules: [], ids: [], buy_date: p.buy_date, notes: [], dip: p.code === '0050' || /急跌/.test(p.note || ''), byRule: true });
    if (!/導師/.test(p.note || '')) h.byRule = false; // 只有導師模式登記的（note 含「導師」）才確定是照買點買的；其他一律當成分不出來
    if (p.note && !h.notes.includes(p.note)) h.notes.push(p.note);
    if (/急跌/.test(p.note || '')) h.dip = true;
    h.shares += +p.shares; h.costV += p.shares * p.buy_price;
    h.stop = p.stop_price ?? h.stop; h.target = p.target_price ?? h.target; h.alert = p.alert_price ?? h.alert;
    if (p.rule) h.rules.push(p.rule); h.ids.push(p.id); if (p.buy_date < h.buy_date) h.buy_date = p.buy_date;
  }
  const codes = [...new Set([...Object.keys(held), ...extra])];
  const errors = [];
  const Q = await Y.quotes([...codes, 't00', 'o00'], { keep: 300 }); // Yahoo 一時限流：用 5 分鐘內的上一份（回應標 stale），不要整個把脈失敗
  const syms = codes.map(c => Q[c] && Q[c].symbol).filter(Boolean);
  const D = await Y.charts([...syms, '^TWII', '^TWOII'], 'd');
  const MIX = {}; for (const c of codes) if (D[c]) MIX[c] = mixed(c, D[c]);
  for (const c of codes) if (D[c]) D[c] = official(c, D[c]); // 正式上市櫃以前的興櫃價不算（只影響剛上市櫃的；見 shared/listed.js）
  // 日線有快取（30 分鐘），今天那根用即時報價補上或更新
  for (const [c, bars] of Object.entries(D)) { const q = Q[c]; if (!q || !q.traded || q.date !== now.date || !bars || !bars.length) continue;
    const bar = { d: now.date, hm: q.hm, o: q.open || q.price, h: q.high || q.price, l: q.low || q.price, c: q.price, v: q.vol || bars.at(-1).v };
    if (bars.at(-1).d === now.date) bars[bars.length - 1] = bar; else if (bars.at(-1).d < now.date) bars.push(bar); }
  const taiex = D.t00, otc = D.o00;
  const market = { t00: readIndex('加權指數', taiex, Q.t00), o00: readIndex('櫃買指數', otc, Q.o00) };

  // 法人、融資、同類股（可並行）
  const chip = {}, peers = {};
  const jobs = [];
  if (opts.chips !== false) for (const c of codes) { const q = Q[c]; if (!q) continue;
    jobs.push(Promise.all([Y.institutions(q.symbol, 20).catch(e => { errors.push(`${c} 法人：${e.message}`); return []; }), Y.credits(q.symbol, 21).catch(e => { errors.push(`${c} 融資：${e.message}`); return []; })]).then(([i, r]) => { chip[c] = { i, r }; })); }
  if (opts.peers !== false) { const secs = {}; for (const c of codes) { const q = Q[c]; if (q && q.sectorId) secs[`${q.exchange}|${q.sectorId}`] = 1; }
    for (const k of Object.keys(secs)) { const [ex, id] = k.split('|'); jobs.push(Y.sector(ex, id).then(L => { peers[k] = L; }).catch(e => errors.push(`同類股 ${id}：${e.message}`))); } }
  await Promise.all(jobs);

  // 總市值（算比重）
  const total = Object.entries(held).reduce((a, [c, h]) => a + (Q[c] && Q[c].price ? Q[c].price * h.shares : 0), 0);
  const cards = [];
  for (const c of codes) {
    const q = Q[c]; if (!q) { cards.push({ code: c, error: '查不到報價' }); continue; }
    const h = held[c];
    const hold = h ? { shares: h.shares, cost: h.costV / h.shares, stop: h.stop, target: h.target, alert: h.alert, rules: h.rules, ids: h.ids, buy_date: h.buy_date, note: h.notes.join(' '), dip: !!h.dip, byRule: !!h.byRule } : null;
    const isOtc = q.exchange === 'TWO';
    try {
      cards.push(diagnose({ q, bars: D[c], ix: isOtc ? otc : taiex, taiex, inst: chip[c] && chip[c].i, cred: chip[c] && chip[c].r,
        peers: peers[`${q.exchange}|${q.sectorId}`], hold, plan: opts.plan, stats: opts.stats, total,
        now: { ...now, indexQuote: isOtc ? Q.o00 : Q.t00 } }));
    } catch (e) { cards.push({ code: c, name: q.name, error: '分析失敗：' + e.message }); }
  }
  for (const c of cards) if (!c.error && MIX[c.code] != null) c.mixDays = MIX[c.code]; // 上市櫃未滿 80 天：均線還含興櫃價，卡片要註明
  const okCards = cards.filter(c => !c.error);
  const marketOpen = !!(Q.t00 && Q.t00.date === now.date && Q.t00.traded);
  // 導師建議：shared/advice.js 唯一一份（網站、模擬、Telegram 都讀這個）。opts：funds { capital, cash }、planHist（急跌期間分類用）、planErr
  const wkday = now.dow > 0 && now.dow < 6, closed = wkday && !marketOpen && now.hm >= '09:05';
  const M = mentor({ cards: okCards, plan: opts.plan && opts.plan.d ? opts.plan : null, planHist: opts.planHist, funds: opts.funds || null, now, closed, market, planErr: opts.planErr });
  // 病歷卡上的一句話也照導師的結論（不能一邊說「續抱」一邊單子叫賣）；「加碼」那句只在續抱時保留
  for (const r of M.rows) { const c = okCards.find(x => x.code === r.code); if (!c) continue; c.act = r.action; if (r.action !== 'hold') c.head = r.short;
    if (r.action !== 'hold' && Array.isArray(c.plan)) c.plan = c.plan.filter(x => !/^加碼/.test(x)); }
  return { at: new Date().toISOString(), ...(Q.stale ? { stale: true } : {}), now, marketOpen, market, quotes: { t00: Q.t00, o00: Q.o00 }, cards, portfolio: portfolio(okCards), mentor: M, errors };
}
