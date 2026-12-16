// 換成比例還原（adjust2）後，日三線／K 棒狀態／星星／突破新高買賣點會變多少（和舊版減法還原 adjust 比）
// 用法：node --max-old-space-size=8000 tools/adj2_impact.mjs [web/hist] [recent.jsonl.gz] [輸出目錄] [近期起日 2025-12-01]
// 新版的買賣點用 brkMachine 的「比例版」：買進後最高曾賺＝(最高還原收盤 − 買進還原價) ÷ 買進還原價（舊版除以當時實際股價，只在減法還原下成立）
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { loadAll } from './adj2_compare.mjs'; import { adjust2, makeCal } from '../shared/adjust2.js';
import { adjustSub as adjust, compute, weekly } from '../shared/calc.js'; /* adjust＝舊版減法還原（比較用） */ import { brkMachine, brkPx, brkMa } from '../shared/brkstate.js'; import { dayBits, weekBits } from '../shared/livestar.js';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const H = process.argv[2] || path.join(ROOT, 'web/hist'), RECENT = process.argv[3] || null, OUT = process.argv[4] || '/tmp/adj2', FROM = process.argv[5] || '2025-12-01';

// brkstate.js 的 brkMachine，只把「買進後最高曾賺」的分母換成還原買進價（比例還原用）
function brkMachineRatio(rows, C, state, E) { const px = brkPx(rows, C, E), ma = brkMa; const ev = []; let holding = false, b0 = -1, pk = -Infinity, e0 = null;
  for (let i = 61; i < E; i++) { const m60 = ma(C, 60, i), m20 = ma(C, 20, i), p20 = ma(C, 20, i - 1);
    const hi = k => { let h = -Infinity; for (let q = k - 20; q < k; q++) h = Math.max(h, C[q]); return C[k] > h && C[k] > ma(C, 60, k) && ma(C, 20, k) > ma(C, 60, k) && state[k] !== 2; };
    if (!holding && hi(i)) { ev.push([i, 'b']); holding = true; b0 = i; pk = -Infinity; e0 = null; }
    else if (holding) { if (!e0) e0 = px(b0); pk = Math.max(pk, C[i]); const g = (pk - e0.a) / e0.a;
      const big = g >= 0.3 && state[i] === 1 && state[i - 1] === 1; const wk = g >= 0.5 && C[i] < m20 && state[i] !== 0 && C[i - 1] < p20 && state[i - 1] !== 0;
      if (m20 < m60 || big || wk) { ev.push([i, 's', m20 < m60 ? 'm2060' : big ? 'weak2' : 'weakma']); holding = false; } } }
  return { ev, holding, b0 }; }

const { S, cal } = loadAll(H, RECENT); const CAL = { TWSE: makeCal(cal, 'TWSE'), TPEx: makeCal(cal, 'TPEx'), null: makeCal(cal, null) };
const last = cal.at(-1);
const tot = { stocks: 0, bars: 0, stateDiff: 0, starDayDiff: 0, starWeekDiff: 0, weeks: 0, ptsOld: 0, ptsNew: 0, ptsChanged: 0, stocksPtsChanged: 0, recent: { bars: 0, stateDiff: 0, starDayDiff: 0, ptsOld: 0, ptsNew: 0, ptsChanged: 0, stocksPtsChanged: 0 },
  formulaOnly: 0, nowStarChanged: 0, nowCat: {}, holdingNowChanged: 0 };
const PER = [];
const cat = s => { if (s == null) return 'na'; if (s & 64) return 'na'; const d = s & 7, w = (s >> 3) & 7; const nb = (d & 1) + ((d >> 1) & 1) + ((d >> 2) & 1) + (w & 1) + ((w >> 1) & 1) + ((w >> 2) & 1); return nb === 6 ? '多6' : nb === 5 ? '多5' : nb === 0 ? '空6' : nb === 1 ? '空5' : '其他'; };
for (const s of S.values()) { const R = s.rows.filter(r => r.d >= '2015-01-01'); if (R.length < 152) continue; if (!/^[1-9]\d{3}$|^00/.test(s.code)) continue;
  tot.stocks++;
  const A = adjust(R), B = adjust2(R, { cal: CAL[s.market] || CAL.null, market: s.market, code: s.code });
  const LA = compute(A), LB = compute(B); const E = R.length;
  let sd = 0, dd = 0, rsd = 0, rdd = 0, rb = 0;
  for (let i = 0; i < E; i++) { const re = R[i].d >= FROM; if (re) rb++;
    if (LA.state[i] !== LB.state[i]) { sd++; if (re) rsd++; }
    if (dayBits({ trend: LA.trend[i], flow: LA.flow[i], mom: LA.mom[i] }) !== dayBits({ trend: LB.trend[i], flow: LB.flow[i], mom: LB.mom[i] })) { dd++; if (re) rdd++; } }
  const WA = weekly(A), WB = weekly(B), LWA = compute(WA), LWB = compute(WB); let wd = 0; for (let q = 0; q < WA.length; q++) if (weekBits(LWA, q) !== weekBits(LWB, q)) wd++;
  tot.bars += E; tot.stateDiff += sd; tot.starDayDiff += dd; tot.starWeekDiff += wd; tot.weeks += WA.length; tot.recent.bars += rb; tot.recent.stateDiff += rsd; tot.recent.starDayDiff += rdd;
  // 現在（最後一根）的多空星星（日三線看最後一根、週三線看上一個收完的週）
  if (R.at(-1).d === last) { const so = dayBits({ trend: LA.trend[E - 1], flow: LA.flow[E - 1], mom: LA.mom[E - 1] }) | weekBits(LWA, WA.length - 2), sn = dayBits({ trend: LB.trend[E - 1], flow: LB.flow[E - 1], mom: LB.mom[E - 1] }) | weekBits(LWB, WB.length - 2);
    if (so !== sn) tot.nowStarChanged++; const k = cat(so) + '→' + cat(sn); if (cat(so) !== cat(sn)) tot.nowCat[k] = (tot.nowCat[k] || 0) + 1; }
  // 買賣點
  const CA = A.map(r => r.c), CB = B.map(r => r.c);
  const ea = brkMachine(A, CA, LA.state, E), eb = brkMachineRatio(B, CB, LB.state, E), eb0 = brkMachine(B, CB, LB.state, E);
  const key = (e) => R[e[0]].d + e[1]; const SA = new Set(ea.ev.map(key)), SB = new Set(eb.ev.map(key)), SB0 = new Set(eb0.ev.map(key));
  const onlyA = [...SA].filter(x => !SB.has(x)), onlyB = [...SB].filter(x => !SA.has(x)); const ch = onlyA.length + onlyB.length;
  const rA = onlyA.filter(x => x.slice(0, 10) >= FROM), rB = onlyB.filter(x => x.slice(0, 10) >= FROM);
  tot.formulaOnly += [...SB].filter(x => !SB0.has(x)).length + [...SB0].filter(x => !SB.has(x)).length;
  tot.ptsOld += SA.size; tot.ptsNew += SB.size; tot.ptsChanged += ch; if (ch) tot.stocksPtsChanged++;
  tot.recent.ptsOld += [...SA].filter(x => x.slice(0, 10) >= FROM).length; tot.recent.ptsNew += [...SB].filter(x => x.slice(0, 10) >= FROM).length; tot.recent.ptsChanged += rA.length + rB.length; if (rA.length + rB.length) tot.recent.stocksPtsChanged++;
  if (ea.holding !== eb.holding) tot.holdingNowChanged++;
  const evs = B.filter(r => r.ev).length;
  PER.push({ code: s.code, name: s.name, mk: s.market, ch, rch: rA.length + rB.length, onlyOld: onlyA.slice(0, 6), onlyNew: onlyB.slice(0, 6), recentOld: rA, recentNew: rB, holdOld: ea.holding, holdNew: eb.holding, sd, dd, events: evs, minOld: Math.min(...A.map(r => r.c / r.rc)) });
}
PER.sort((a, b) => b.ch - a.ch);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'impact.json'), JSON.stringify({ tot, top20: PER.slice(0, 20), recentTop: PER.filter(p => p.rch).sort((a, b) => b.rch - a.rch).slice(0, 40) }, null, 1));
fs.writeFileSync(path.join(OUT, 'impact_per_stock.csv'), '﻿代號,名稱,市場,買賣點改變數,近期改變數,K棒狀態不同天數,日星不同天數,新版事件數,舊版最低還原比例,現在持有(舊),現在持有(新)\n' + PER.map(p => [p.code, p.name, p.mk, p.ch, p.rch, p.sd, p.dd, p.events, p.minOld.toFixed(3), p.holdOld ? 1 : 0, p.holdNew ? 1 : 0].join(',')).join('\n'));
// 改變多寡和舊版最低還原比例的關係
const grp = { '舊版≤0': [], '0~0.3': [], '0.3~0.7': [], '>0.7': [] }; for (const p of PER) (p.minOld <= 0 ? grp['舊版≤0'] : p.minOld < 0.3 ? grp['0~0.3'] : p.minOld < 0.7 ? grp['0.3~0.7'] : grp['>0.7']).push(p.ch);
const byMin = Object.fromEntries(Object.entries(grp).map(([k, a]) => [k, { stocks: a.length, changedStocks: a.filter(x => x).length, avgChanged: +(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(2) }]));
console.log(JSON.stringify({ tot, byMin }, null, 1));
