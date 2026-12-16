// 讀 data/patch/ 抓回來的官方資料，和 web/hist（＋2026 資料庫匯出）、稽核明細比對，印出補了多少、參考價涵蓋多少。只讀不寫（--json 才另存報告）。
//   node tools/patch/verify.js [--patch data/patch] [--hist web/hist] [--recent /path/recent.jsonl.gz] [--audit /path/audit] [--json 報告.json]
//   --recent：資料庫匯出（「匯出資料庫行情」工作流程的 recent.jsonl.gz），web/hist 只到 2025-12-31，沒給就只比到那天
//   --audit：資料稽核資料夾（nullref_gapdown.csv、adjust_events.csv），沒給就略過那兩項
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => { if (x.startsWith('--')) a.push([x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : '1']); return a; }, []));
const ROOT = path.resolve(__dirname, '../..');
const PD = args.patch || path.join(ROOT, 'data/patch'), HD = args.hist || path.join(ROOT, 'web/hist');
const out = {}; const say = (...a) => console.log(...a);
const readJSON = f => { try { return JSON.parse(fs.readFileSync(path.join(PD, f), 'utf8')); } catch { return null; } };
const readJSONL = f => { try { return fs.readFileSync(path.join(PD, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
function csv(f) { const t = fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean); const h = t[0].split(','); return t.slice(1).map(l => { const c = l.split(','); return Object.fromEntries(h.map((k, i) => [k, c[i]])); }); }

// ---------- 讀現有行情：S[code] = { market, rows:[[d,o,h,l,c,v,ref]] } ----------
const S = {}; const names = (() => { try { return JSON.parse(fs.readFileSync(path.join(HD, '_names.json'), 'utf8')); } catch { return {}; } })();
for (const f of fs.readdirSync(HD)) { if (!/^[0-9A-Z]+\.json$/.test(f)) continue; const j = JSON.parse(fs.readFileSync(path.join(HD, f), 'utf8'));
  S[j.code] = { market: j.market, rows: j.d.map((d, i) => [back(d), j.o[i], j.h[i], j.l[i], j.c[i], j.v[i], j.r[i]]) }; }
const meta = JSON.parse(fs.readFileSync(path.join(HD, '_meta.json'), 'utf8')); let until = meta.until;
const T00 = new Set(JSON.parse(fs.readFileSync(path.join(HD, '_t00.json'), 'utf8')).d.map(back));
if (args.recent) { const R = zlib.gunzipSync(fs.readFileSync(args.recent)).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  for (const x of R) { if (x.d <= meta.until) continue; if (x.ix) T00.add(x.d); for (const [code, o, h, l, c, v, ref] of x.p) { const mk = (x.n && x.n[code] && x.n[code][1]) || (names[code] && names[code][1]) || (S[code] && S[code].market) || ''; (S[code] = S[code] || { market: mk, rows: [] }).rows.push([x.d, o, h, l, c, v, ref]); if (!S[code].market) S[code].market = mk; } if (x.d > until) until = x.d; } }
const HDAY = { TWSE: new Map(), TPEx: new Map() }; // 每天每市場幾檔
for (const s of Object.values(S)) { s.rows.sort((a, b) => (a[0] < b[0] ? -1 : 1)); const M = HDAY[s.market]; if (M) for (const r of s.rows) M.set(r[0], (M.get(r[0]) || 0) + 1); }
const FIRST = Object.values(S).reduce((m, s) => (s.rows.length && s.rows[0][0] < m ? s.rows[0][0] : m), '9999');
say(`現有行情：${Object.keys(S).length} 檔，${FIRST} ～ ${until}${args.recent ? '（含資料庫匯出）' : '（只有 web/hist）'}`);

const idx = {}; for (const [code, s] of Object.entries(S)) { const m = new Map(); s.rows.forEach((r, i) => m.set(r[0], i)); idx[code] = m; }
const oc = v => (v === true ? '開' : v === false ? '休' : '?');

// ---------- 1. 日曆 ----------
const C = readJSON('calendar.json');
if (C) {
  say('\n一、官方交易日 vs 現有資料');
  const r = {};
  for (const [mk, key] of [['TWSE', 'twse'], ['TPEx', 'tpex']]) {
    const off = Object.keys(C[key] || {}).filter(d => d >= FIRST && d <= until).sort(); if (!off.length) { say(`  ${mk}：calendar.json 沒有這個市場（還沒抓）`); continue; }
    const H = HDAY[mk]; const miss = off.filter(d => !(H.get(d) > 0)); const offS = new Set(off); const extra = [...H.keys()].filter(d => d >= off[0] && d <= off[off.length - 1] && !offS.has(d)).sort();
    const thin = off.filter(d => H.get(d) > 0).map(d => [d, H.get(d)]); const med = (() => { const v = thin.map(x => x[1]).sort((a, b) => a - b); return v[v.length >> 1] || 0; })();
    r[mk] = { official: off.length, missing: miss, notOfficial: extra, weekend: off.filter(d => dow(d) % 6 === 0) };
    say(`  ${mk}：官方 ${off.length} 天；現有資料整天沒有的 ${miss.length} 天 ${miss.join(' ')}`);
    if (extra.length) say(`  ${mk}：現有資料有、官方說休市的 ${extra.length} 天 ${extra.join(' ')}`);
    say(`  ${mk}：官方週末交易日 ${r[mk].weekend.join(' ') || '（無）'}`);
  }
  const ixMiss = Object.keys(C.twse || {}).filter(d => d >= FIRST && d <= until && !T00.has(d)).sort();
  say(`  加權指數（_t00）缺 ${ixMiss.length} 天 ${ixMiss.join(' ')}`); r.taiexMissing = ixMiss;
  const tg = JSON.parse(fs.readFileSync(path.join(__dirname, 'targets.json'), 'utf8'));
  say('  平日沒資料的幾天，官方說：' + tg.weekdayChecks.map(d => `${d} ${d in (C.twse || {}) ? '上市有交易' : (Object.keys(C.twse || {}).length ? '上市休市' : '上市?')}／${d in (C.tpex || {}) ? '上櫃有交易' : (Object.keys(C.tpex || {}).length ? '上櫃休市' : '上櫃?')}`).join('；'));
  for (const [y, ds] of Object.entries(C.makeup || {})) if (ds.length) say(`  ${y} 開休市表的補行上班週六：${ds.map(d => `${d}${d in (C.twse || {}) || d in (C.tpex || {}) ? '（有交易）' : '（無交易）'}`).join(' ')}`);
  out.calendar = r;
}

// ---------- 2. 缺漏日 ----------
const DAYS = readJSONL('days.jsonl');
if (DAYS.length) {
  say('\n二、缺漏日全市場（days.jsonl）');
  let addD = 0, addR = 0; const rows = [];
  for (const x of DAYS) {
    const n = { TWSE: 0, TPEx: 0 }; x.p.forEach(p => { const mk = (x.n[p[0]] || [])[1]; if (mk in n) n[mk]++; });
    const have = { TWSE: HDAY.TWSE.get(x.d) || 0, TPEx: HDAY.TPEx.get(x.d) || 0 };
    const fill = { TWSE: 0, TPEx: 0 }; x.p.forEach(p => { const mk = (x.n[p[0]] || [])[1]; if (mk in fill && !(idx[p[0]] && idx[p[0]].has(x.d))) fill[mk]++; }); // 逐檔：現有資料這天沒有的
    const nf = fill.TWSE + fill.TPEx; if (nf) { addD++; addR += nf; }
    rows.push({ d: x.d, official: x.official, n, have, fill, ix: x.ix, tix: x.tix, ixMissing: x.ix && !T00.has(x.d), rs: x.rs });
    say(`  ${x.d}（週${'日一二三四五六'[dow(x.d)]}）官方 上市${oc(x.official && x.official.twse)}／上櫃${oc(x.official && x.official.tpex)}；抓到 上市 ${n.TWSE}／上櫃 ${n.TPEx} 檔；現有 ${have.TWSE}／${have.TPEx}；可補 ${nf} 筆（上市 ${fill.TWSE}／上櫃 ${fill.TPEx}）；加權 ${x.ix ?? '-'}${x.ix && !T00.has(x.d) ? '（_t00 缺，可補）' : ''}；櫃買指數 ${x.tix ?? '-'}；參考價來源 ${JSON.stringify(x.rs || {})}`);
  }
  say(`  → 可補 ${addD} 天、${addR} 筆個股日行情`); out.days = { rows, addDays: addD, addRows: addR };
}

// ---------- 3. 新股前段 ----------
const NS = readJSONL('newstocks.jsonl');
if (NS.length) {
  say('\n三、新股前段（newstocks.jsonl）'); let tot = 0; const r = [];
  for (const s of NS) { const h = S[s.code]; const first = h && h.rows.length ? h.rows[0][0] : null; const add = s.p.filter(p => !first || p[0] < first).length; tot += add;
    const lastP = s.p.length ? s.p[s.p.length - 1][0] : null; const offDays = Object.keys((C || {})[s.market === 'TWSE' ? 'twse' : 'tpex'] || {}).filter(d => d >= s.listed && first && d < first).length;
    r.push({ code: s.code, listed: s.listed, got: s.p.length, add, histFirst: first, officialDaysBeforeFirst: offDays || null });
    say(`  ${s.code} ${s.name} ${s.market} 上市 ${s.listed}：抓到 ${s.p.length} 天（${s.p.length ? s.p[0][0] + '～' + lastP : '-'}），現有資料從 ${first || '（沒有）'} 開始，可補 ${add} 天${offDays ? `（官方日曆這段共 ${offDays} 個交易日）` : ''}`); }
  say(`  → 可補 ${NS.filter(s => s.p.length).length} 檔、${tot} 筆`); out.newstocks = { rows: r, addRows: tot };
}

// ---------- 4. 除權息參考價 ----------
const EX = { TPEx: readJSONL('exright_tpex.jsonl'), TWSE: readJSONL('exright_twse.jsonl') }; const CORP = readJSONL('corp.jsonl');
const OFF = new Map(); // code|d → { ex, corp }
for (const mk of ['TPEx', 'TWSE']) for (const e of EX[mk]) OFF.set(e.code + '|' + e.d, { ...(OFF.get(e.code + '|' + e.d) || {}), ex: e });
for (const e of CORP) OFF.set(e.code + '|' + e.d, { ...(OFF.get(e.code + '|' + e.d) || {}), corp: e });
const offRef = o => (o.corp ? (o.corp.base || o.corp.ref) : (o.ex.base || o.ex.ref));
if (EX.TPEx.length || EX.TWSE.length || CORP.length) {
  say('\n四、除權息／減資等參考價');
  out.ref = {};
  for (const mk of ['TPEx', 'TWSE']) {
    const ev = [...EX[mk], ...CORP.filter(e => e.mkt === mk)].filter(e => e.d >= FIRST && e.d <= until); if (!ev.length) { say(`  ${mk}：沒有官方資料（還沒抓）`); continue; }
    let noRow = 0, nul = 0, same = 0, diff = 0; const diffs = [];
    for (const e of ev) { const i = idx[e.code] && idx[e.code].get(e.d); if (i === undefined) { noRow++; continue; } const ref = S[e.code].rows[i][6]; const want = e.base || e.ref;
      if (ref == null) nul++; else if (Math.abs(ref - want) <= Math.max(0.011, want * 0.001) || Math.abs(ref - e.ref) <= 0.011) same++; else { diff++; if (diffs.length < 15) diffs.push(`${e.code} ${e.d} 現有 ${ref} 官方 ${e.ref}/${e.base}${e.type ? '（' + e.type + '）' : ''}`); } }
    say(`  ${mk}：官方事件 ${ev.length} 次（除權息 ${EX[mk].filter(e => e.d >= FIRST && e.d <= until).length}、減資等 ${ev.length - EX[mk].filter(e => e.d >= FIRST && e.d <= until).length}）；現有資料當天 ref=null ${nul}、已有且一致 ${same}、已有但不同 ${diff}、當天沒有成交資料 ${noRow}`);
    diffs.forEach(s => say('     不同：' + s));
    // 反過來：現有 ref=null 的列，有幾筆被官方表涵蓋
    let all = 0, cov = 0, gapAll = 0, gapCov = 0; const left = {}; const covCodes = new Set(), allCodes = new Set();
    for (const [code, s] of Object.entries(S)) { if (s.market !== mk) continue; for (let i = 1; i < s.rows.length; i++) { const r = s.rows[i]; if (r[6] != null) continue; const pc = s.rows[i - 1][4]; const gd = r[1] / pc - 1 < -0.005;
      all++; allCodes.add(code); if (gd) gapAll++; if (OFF.has(code + '|' + r[0])) { cov++; covCodes.add(code); if (gd) gapCov++; } else if (gd) { const y = r[0].slice(0, 4); left[y] = (left[y] || 0) + 1; } } }
    say(`  ${mk}：現有 ref=null 的列 ${all}（${allCodes.size} 檔），官方表涵蓋 ${cov}（${pct(cov, all)}，${covCodes.size} 檔）；其中開盤比前收低 0.5% 以上的 ${gapAll}，涵蓋 ${gapCov}（${pct(gapCov, gapAll)}）`);
    say(`     開盤跳空但官方表沒有的（多半是停牌後恢復、處置、ETF 等），依年份：${JSON.stringify(left)}`);
    out.ref[mk] = { events: ev.length, nullOnDay: nul, same, diff, noRow, nullRows: all, nullCovered: cov, gapRows: gapAll, gapCovered: gapCov, uncoveredGapByYear: left };
  }
  if (args.audit) {
    const ng = csv(path.join(args.audit, 'nullref_gapdown.csv')); const ad = csv(path.join(args.audit, 'adjust_events.csv'));
    for (const mk of ['TPEx', 'TWSE']) { const a = ng.filter(r => r['市場'] === mk); const c = a.filter(r => OFF.has(r['代號'] + '|' + r['日期'])).length; say(`  稽核 nullref_gapdown.csv（${mk}）${a.length} 筆，官方表涵蓋 ${c}（${pct(c, a.length)}）`); }
    const cats = {}; for (const r of ad) { const k = r['分類'].slice(0, 1) + ' ' + r['市場']; const o = OFF.get(r['代號'] + '|' + r['日期']); (cats[k] = cats[k] || [0, 0])[0]++; if (o) cats[k][1]++; }
    say('  稽核 adjust_events.csv 各分類被官方表涵蓋：' + Object.entries(cats).sort().map(([k, [n, c]]) => `${k} ${c}/${n}`).join('，'));
    out.audit = cats;
  }
}

// ---------- 5. 參考價核對 ----------
const RC = readJSONL('refcheck.jsonl');
if (RC.length) { say('\n五、稽核的 11 筆疑似錯誤參考價'); for (const r of RC) { const o = OFF.get(r.code + '|' + r.d); say(`  ${r.code} ${r.d} 現有 ref ${r.ref}（前收 ${r.pc}）→ 官方個股日成交推算 ${r.officialRef ?? '-'} ${r.official ? '漲跌 ' + r.official.diffText : ''}${o ? `；官方${o.corp ? o.corp.type : '除權息'}表 參考價 ${(o.corp || o.ex).ref}／基準 ${(o.corp || o.ex).base}` : ''} ${r.note || ''}`); } }

if (args.json) { fs.writeFileSync(args.json, JSON.stringify(out, null, 1)); say('\n報告另存', args.json); }
