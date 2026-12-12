// 股價讀取：比較舊的行情放在網站靜態檔（hist/），資料庫只留近一年多。這裡把兩邊合起來。
// HistPx.rows(sb, codes, from, to) → [{code,d,o,h,l,c,v,ref}]（依代號、日期排序）
window.HistPx = (() => {
  const ymd = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
  let META = null; const FILE = {}, MON = {};
  const meta = () => META || (META = fetch('hist/_meta.json').then(r => r.ok ? r.json() : { until: '0000-00-00' }).catch(() => ({ until: '0000-00-00' })));
  const file = code => FILE[code] || (FILE[code] = fetch(`hist/${code}.json`).then(r => r.ok ? r.json() : null).then(j => j ? j.d.map((d, i) => ({ code, d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] })) : []).catch(() => []));
  const month = ym => MON[ym] || (MON[ym] = fetch(`hist/m/${ym}.json`).then(r => r.ok ? r.json() : null).catch(() => null));
  const months = (a, b) => { const out = []; let [y, m] = a.slice(0, 7).split('-').map(Number); const [y2, m2] = b.slice(0, 7).split('-').map(Number); while (y < y2 || (y === y2 && m <= m2)) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } } return out; };
  async function rows(sb, codes, from, to) {
    const { until } = await meta(); const out = []; const want = new Set(codes);
    if (from <= until) { const end = to < until ? to : until;
      if (codes.length <= 12) { for (const a of await Promise.all(codes.map(file))) for (const r of a) if (r.d >= from && r.d <= end) out.push(r); }
      else for (const ym of months(from, end)) { const M = await month(ym); if (!M) continue; for (const [code, arr] of Object.entries(M.s)) { if (!want.has(code)) continue; arr.forEach((v, k) => { if (!v) return; const d = `${ym}-${String(M.d[k]).padStart(2, '0')}`; if (d >= from && d <= end) out.push({ code, d, o: v[0], h: v[1], l: v[2], c: v[3], v: v[4], ref: null }); }); } } }
    if (to > until) { const f2 = from > until ? from : new Date(Date.parse(until) + 864e5).toISOString().slice(0, 10);
      for (let i = 0; i < codes.length; i += 40) { const part = codes.slice(i, i + 40); for (let off = 0; ; off += 1000) { const { data, error } = await sb.from('prices').select('code,d,o,h,l,c,v,ref').in('code', part).gte('d', f2).lte('d', to).order('code').order('d').range(off, off + 999); if (error) throw error; out.push(...(data || []).map(r => ({ ...r, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v }))); if (!data || data.length < 1000) break; } } }
    out.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : a.d < b.d ? -1 : 1); return out;
  }
  return { rows, meta };
})();
