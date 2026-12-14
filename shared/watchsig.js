// 盤中檢查前一天的觀察名單（短線三條規則 A/B/P），伺服器端；網頁只拿結果
const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
const pct = (v, d = 1) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
// 大盤比 60 日線低 10% 以上＝大跌市況，波段（強勢股急殺、恐慌反轉日）暫停
export function deepGap(PLAN, idx) { const m = PLAN.market || {}; if (idx && m.thrNext) { const ma = (m.thrNext * 59 + idx) / 60; return idx / ma - 1; } return m.close && m.ma60 ? m.close / m.ma60 - 1 : null; }
export function evalWatch(PLAN, Q) {
  return { hits: [], panicCount: 0, isPanic: false, watchN: 0, deep: false, gap: null }; // 買點已全部拿掉
  const idx = Q.t00 && Q.t00.price; const hits = []; const panic = []; const gap = deepGap(PLAN, idx); const deep = gap != null && gap < -0.10;
  for (const w of PLAN.watch || []) {
    const q = Q[w.code]; if (!q || !q.traded || !q.price) continue;
    const p = q.price, S25 = w.pMom * 25.1 / 0.9, mom = p / ((S25 + p) / 26) - 1, r20 = p / w.base20 - 1;
    if (!(p < w.pMom)) continue;
    const base = { w: { code: w.code, name: w.name, val20: w.val20, prevClose: w.prevClose }, q: { open: q.open, low: q.low, price: q.price }, p, mom, r20 };
    if (r20 >= PLAN.r20cut) hits.push({ ...base, rule: 'A', paused: deep, repeat: !!w.todayA, why: `現價 ${fmt(p)}，比 26 日均線低 ${(-mom * 100).toFixed(1)}%；近 20 個交易日仍漲 ${(r20 * 100).toFixed(1)}%（前 20% 門檻約 ${(PLAN.r20cut * 100).toFixed(1)}%）。` });
    if (idx && idx < PLAN.market.thrNext && q.low > w.prevHigh && !w.todayB) hits.push({ ...base, rule: 'B', why: `現價 ${fmt(p)}，比 26 日均線低 ${(-mom * 100).toFixed(1)}%；加權 ${fmt(idx, 0)} 在 60 日線（約 ${fmt(PLAN.market.thrNext, 0)}）下；今天最低 ${fmt(q.low)} 仍高於昨天最高 ${fmt(w.prevHigh)}。` });
    if (q.open && p / q.open - 1 > 0.04 && p > w.prevClose && !w.todayP) panic.push({ ...base, rule: 'P', why: `現價 ${fmt(p)}，比 26 日均線低 ${(-mom * 100).toFixed(1)}%；從開盤 ${fmt(q.open)} 拉上 ${pct(p / q.open - 1)}。` });
  }
  const isPanic = panic.length >= PLAN.panicN;
  if (isPanic) panic.sort((a, b) => b.w.val20 - a.w.val20).slice(0, 10).forEach(x => hits.push({ ...x, paused: deep, why: `全市場已有 ${panic.length} 檔同時超跌又拉長紅（門檻 ${PLAN.panicN}）。` + x.why }));
  return { hits, panicCount: panic.length, isPanic, watchN: (PLAN.watch || []).length, deep, gap };
}
