// 比較舊版減法還原（shared/calc.js adjust）和新版比例還原（shared/adjust2.js adjust2）：全市場統計＋沒有參考價時的估計法準確度
// 用法：node --max-old-space-size=8000 tools/adj2_compare.mjs [web/hist 目錄] [recent.jsonl.gz（2026 起的資料庫匯出，可省略）] [輸出目錄]
// 輸出：<輸出目錄>/compare.json（統計）、events.csv（adjust2 每個事件）、badref.csv、worst_old.csv
import fs from 'fs'; import path from 'path'; import zlib from 'zlib'; import { fileURLToPath } from 'url';
import { adjustSub as adjust } from '../shared/calc.js'; /* 舊版減法還原（比較用） */ import { adjust2, makeCal } from '../shared/adjust2.js';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const H = process.argv[2] || path.join(ROOT, 'web/hist'), RECENT = process.argv[3] || null, OUT = process.argv[4] || '/tmp/adj2';
const ymd = n => { const s = String(n).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`; };

export function loadAll(H, RECENT) {
  const names = JSON.parse(fs.readFileSync(path.join(H, '_names.json'))); const S = new Map();
  for (const f of fs.readdirSync(H).filter(f => /^\w+\.json$/.test(f) && !f.startsWith('_'))) {
    const j = JSON.parse(fs.readFileSync(path.join(H, f)));
    S.set(j.code, { code: j.code, name: j.name, market: j.market, rows: j.d.map((d, i) => ({ d: ymd(d), o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i], ref: j.r[i] ?? null })) }); }
  const T = JSON.parse(fs.readFileSync(path.join(H, '_t00.json'))); const cal = new Set(T.d.map(ymd));
  if (RECENT && fs.existsSync(RECENT)) for (const l of zlib.gunzipSync(fs.readFileSync(RECENT)).toString().trim().split('\n')) {
    const x = JSON.parse(l); cal.add(x.d);
    for (const q of x.p) { let s = S.get(q[0]); if (!s) { const nm = names[q[0]]; s = { code: q[0], name: nm ? nm[0] : q[0], market: nm ? nm[1] : null, rows: [] }; S.set(q[0], s); }
      if (!s.rows.length || x.d > s.rows.at(-1).d) s.rows.push({ d: x.d, o: q[1], h: q[2], l: q[3], c: q[4], v: q[5], ref: q[6] ?? null }); } }
  for (const s of S.values()) for (const r of s.rows) cal.add(r.d);
  return { S, cal: [...cal].sort() };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  fs.mkdirSync(OUT, { recursive: true });
  const { S, cal } = loadAll(H, RECENT); const CAL = { TWSE: makeCal(cal, 'TWSE'), TPEx: makeCal(cal, 'TPEx'), null: makeCal(cal, null) };
  const lim = d => d < '2015-06-01' ? 0.07 : 0.10;
  const st = { stocks: 0, old: { neg: 0, lt30: 0, jumps: 0, jumpsK0: 0, negBars: 0 }, neu: { neg: 0, lt30: 0, jumps: 0, jumpsK0: 0, negBars: 0 }, minRatio: { old: [], neu: [] }, src: {}, srcUpDown: {} };
  const EV = [], BAD = [], WORST = [], JN = [];
  for (const s of S.values()) { const R = s.rows; if (R.length < 2) continue; st.stocks++;
    const log = []; const A = adjust(R), B = adjust2(R, { cal: CAL[s.market] || CAL.null, market: s.market, code: s.code, log });
    for (const e of log) { if (e.src === 'badref') BAD.push(e); else { EV.push({ ...e, mk: s.market }); st.src[e.src] = (st.src[e.src] || 0) + 1; const k = e.src + (e.f < 1 ? '↓' : '↑'); st.srcUpDown[k] = (st.srcUpDown[k] || 0) + 1; } }
    for (const [key, X] of [['old', A], ['neu', B]]) { let mn = Infinity, neg = 0;
      for (let i = 0; i < X.length; i++) { const x = X[i]; const q = x.c / x.rc; if (q < mn) mn = q; if (x.c <= 0 || x.l <= 0) neg++;
        if (i) { const p = X[i - 1]; const L = lim(x.d) + 0.012; const k0 = CAL.null.ix.get(x.d) - CAL.null.ix.get(p.d) === 1;
          const bad = p.c <= 0 || x.c <= 0 || Math.abs(x.c / p.c - 1) > L; if (bad) { st[key].jumps++; if (k0) st[key].jumpsK0++; if (p.c > 0 && x.c > 0) st[key].jumpsPos = (st[key].jumpsPos || 0) + 1; if (/^[1-9]\d{3}$/.test(s.code) && i >= 5) { st[key].jumpsStock = (st[key].jumpsStock || 0) + 1; if (k0) st[key].jumpsStockK0 = (st[key].jumpsStockK0 || 0) + 1; }
            if (key === 'neu') JN.push([s.code, s.market, p.d, x.d, CAL.null.ix.get(x.d) - CAL.null.ix.get(p.d) - 1, p.rc, x.ref ?? '', x.ro, x.rc, (x.c / p.c - 1).toFixed(4), x.ev ? x.ev.src : '', x.ev ? x.ev.f.toFixed(4) : '']); } } }
      st[key].negBars += neg; if (neg) st[key].neg++; if (mn < 0.3) st[key].lt30++; st.minRatio[key].push(mn);
      if (key === 'old' && mn <= 0) WORST.push([s.code, s.name, s.market, mn.toFixed(3)]); } }
  const qs = a => { a = a.slice().sort((x, y) => x - y); return Object.fromEntries([0, 0.01, 0.05, 0.1, 0.25, 0.5].map(p => [p, +a[Math.floor(p * (a.length - 1))].toFixed(3)])); };
  st.minRatioQ = { old: qs(st.minRatio.old), neu: qs(st.minRatio.neu) }; delete st.minRatio;
  fs.writeFileSync(path.join(OUT, 'compare.json'), JSON.stringify(st, null, 1));
  const csv = (f, hdr, rows) => fs.writeFileSync(path.join(OUT, f), '﻿' + [hdr, ...rows.map(r => r.join(','))].join('\n'));
  csv('events.csv', '代號,市場,日期,因子,來源,說明,缺幾天,前收,參考價,開,收', EV.map(e => [e.code, e.mk, e.d, e.f.toFixed(5), e.src, e.why, e.k, e.pc, e.ref ?? '', e.o, e.c]));
  csv('badref.csv', '代號,日期,前收,參考價,開,收', BAD.map(e => [e.code, e.d, e.pc, e.ref, e.o, e.c]));
  csv('jumps_new.csv', '代號,市場,前一筆,日期,缺幾天,前收,參考價,開,收,還原後漲跌,事件來源,因子', JN);
  csv('worst_old.csv', '代號,名稱,市場,舊版最低還原價比例', WORST);
  console.log(JSON.stringify(st, null, 1));
}
