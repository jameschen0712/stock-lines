// 上線前後差異（給使用者看）：舊版（main：舊靜態檔＋減法還原）和新版（這個分支：補齊的靜態檔＋比例還原＋官方事件表）在同一份日線上比
//   日線＝靜態檔 web/hist ＋ rs/recent.jsonl.gz（2026 起資料庫匯出，代替資料庫）；「今天」＝recent 的最後一天
//   比：近一年（最近 245 個交易日）各檔突破新高買賣點日期、最後是否持有中、多空五星六星、雷達「今天的新買點」「買點已過、還沒賣」名單
//   node tools/adj2_rollout_diff.mjs <舊版程式資料夾（main 的 worktree）> [recent.jsonl.gz] [輸出 JSON]
import fs from 'fs'; import path from 'path'; import zlib from 'zlib'; import { createRequire } from 'module'; import { fileURLToPath } from 'url';
const require = createRequire(import.meta.url);
const NEWR = path.dirname(path.dirname(fileURLToPath(import.meta.url))), OLDR = path.resolve(process.argv[2]), RECENT = process.argv[3] || '/home/claude/rs/recent.jsonl.gz', OUT = process.argv[4] || '/home/claude/rs/rollout/diff.json';
const REC = zlib.gunzipSync(fs.readFileSync(RECENT)).toString().trim().split('\n').map(JSON.parse); const END = REC.at(-1).d;
const back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const RB = new Map(), NM = {}; for (const r of REC) { for (const q of r.p) { if (!RB.has(q[0])) RB.set(q[0], []); RB.get(q[0]).push({ d: r.d, o: q[1], h: q[2], l: q[3], c: q[4], v: q[5], ref: q[6] }); } Object.assign(NM, r.n || {}); }
function side(root, isNew) {
  const H = path.join(root, 'web', 'hist'); const bh = require(path.join(root, 'updater', 'brkheld.js'));
  const L_ = { ...require(path.join(root, 'shared', 'calc.js')), ...require(path.join(root, 'shared', 'brkstate.js')), ...require(path.join(root, 'shared', 'livestar.js')) };
  const t00 = JSON.parse(fs.readFileSync(path.join(H, '_t00.json'), 'utf8')).d.map(back); const days = [...new Set([...t00, ...REC.map(r => r.d)])].sort();
  const adjOpt = isNew ? require(path.join(root, 'updater', 'adjctx.js')).make(REC.map(r => r.d), H) : () => ({});
  const raw = code => { let h = null; try { h = JSON.parse(fs.readFileSync(path.join(H, code + '.json'), 'utf8')); } catch (e) { } const db = RB.get(code) || []; const first = db.length ? db[0].d : '9999';
    return { market: (h && h.market) || (NM[code] || [])[1] || null, name: (h && h.name) || (NM[code] || [])[0] || '', rows: (h ? h.d.map((d, i) => ({ d: back(d), o: h.o[i], h: h.h[i], l: h.l[i], c: h.c[i], v: h.v[i], ref: h.r[i] })).filter(r => r.d < first && r.d >= '2015-01-01') : []).concat(db).map(bh.norm) }; };
  return { bh, L_, adjOpt, raw, days };
}
const O = side(OLDR, false), N = side(NEWR, true);
const codes = [...new Set([...fs.readdirSync(path.join(NEWR, 'web', 'hist')).map(f => (/^([1-9]\d{3})\.json$/.exec(f) || [])[1]).filter(Boolean), ...[...RB.keys()].filter(c => /^[1-9]\d{3}$/.test(c))])].sort();
const Y0 = N.days[N.days.indexOf(END) - 244]; // 近一年
const kind = v => { if (v == null || v & 64) return ''; let c = 0; for (const b of [1, 2, 4, 8, 16, 32]) if (v & b) c++; return c === 6 ? '多頭六星' : c === 5 ? '多頭五星' : c === 1 ? '空頭五星' : c === 0 ? '空頭六星' : ''; };
function one(S, code) { const x = S.raw(code); const raw = x.rows; if (raw.length < 62) return null; const opt = S.adjOpt(code, x.market);
  const rows = S.L_.adjust(raw, opt), C = rows.map(r => r.c), L = S.L_.compute(rows), M = S.L_.brkMachine(rows, C, L.state, rows.length);
  const ev = M.ev.filter(([i]) => rows[i].d >= Y0).map(([i, t, w]) => `${t === 'b' ? '買' : '賣'} ${rows[i].d}`);
  const last = raw.at(-1); const val20 = raw.length >= 20 ? raw.slice(-20).reduce((a, r) => a + r.c * r.v, 0) / 20 : 0; const inScope = last.d === END && raw.slice(-20).every(r => r.d >= N.days[N.days.indexOf(END) - 19]) && val20 >= 5e7;
  let h = null, s = null; if (inScope) { try { h = S.bh.heldOf(raw, S.L_, opt); } catch (e) { } try { s = S.bh.starsOf(raw, S.L_, opt); } catch (e) { } }
  return { name: x.name, market: x.market, live: last.d === END, ev, holding: M.holding, b0: M.holding ? rows[M.b0].d : null, val20, inScope, star: kind(s), fresh: !!(h && h.bp == null && h.d === END), held: !!(h && h.bp != null && Math.abs(h.close / h.bp - 1) <= 0.12), hd: h ? h.d : null, bp: h ? h.bp : null }; }
const R = { end: END, y0: Y0, n: 0, evDiff: [], holdDiff: [], starDiff: [], fresh: { old: [], new: [] }, held: { old: [], new: [] }, stars: { old: {}, new: {} } };
for (const code of codes) { const a = one(O, code), b = one(N, code); if (!a || !b) continue; R.n++;
  const A = new Set(a.ev), B = new Set(b.ev); const lost = a.ev.filter(e => !B.has(e)), add = b.ev.filter(e => !A.has(e));
  if (lost.length || add.length) R.evDiff.push({ code, name: b.name, market: b.market, val20: Math.round(b.val20 / 1e6), lost, add });
  if (b.live) R.nLive = (R.nLive || 0) + 1; if (a.ev.length || b.ev.length) R.nEv = (R.nEv || 0) + 1;
  if (b.live && (a.holding !== b.holding || a.b0 !== b.b0)) R.holdDiff.push({ code, name: b.name, market: b.market, val20: Math.round(b.val20 / 1e6), old: a.holding ? `持有中（買點 ${a.b0}）` : '空手', new: b.holding ? `持有中（買點 ${b.b0}）` : '空手' });
  if (b.inScope || a.inScope) { if (a.star !== b.star) R.starDiff.push({ code, name: b.name, old: a.star || '—', new: b.star || '—' }); if (a.star) (R.stars.old[a.star] ||= []).push(code); if (b.star) (R.stars.new[b.star] ||= []).push(code);
    if (a.fresh) R.fresh.old.push(code); if (b.fresh) R.fresh.new.push(code); if (a.held) R.held.old.push(code); if (b.held) R.held.new.push(code); } }
// 摘要：同一種訊號前後 10 天內找得到的算「日期挪動」，找不到的算「多出來／不見」
{ const dd = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5; let shift = 0, gone = 0, added = 0, tw = 0, tp = 0, big = 0;
  for (const x of R.evDiff) { if (x.market === 'TWSE') tw++; else tp++; if (x.val20 >= 50) big++; const A = x.add.map(e => e.split(' '));
    for (const l of x.lost.map(e => e.split(' '))) { const k = A.findIndex(a => a[0] === l[0] && dd(a[1], l[1]) <= 10); if (k >= 0) { shift++; A.splice(k, 1); } else gone++; } added += A.length; }
  R.sum = { shift, gone, added, twse: tw, tpex: tp, big }; }
R.evDiff.sort((p, q) => q.val20 - p.val20); R.holdDiff.sort((p, q) => q.val20 - p.val20);
fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
const nm = c => { const x = N.raw(c); return `${c} ${x.name}`; };
console.log(`今天＝${END}｜近一年從 ${Y0}｜比 ${R.n} 檔｜買賣點日期有變 ${R.evDiff.length} 檔（少了 ${R.evDiff.reduce((a, x) => a + x.lost.length, 0)} 個、多了 ${R.evDiff.reduce((a, x) => a + x.add.length, 0)} 個）｜持有狀態變 ${R.holdDiff.length} 檔｜星星分類變 ${R.starDiff.length} 檔`);
console.log(JSON.stringify(R.sum), '有買賣點的', R.nEv, '還在交易的', R.nLive); console.log('今天的新買點 舊', R.fresh.old.length, '新', R.fresh.new.length, '｜買點已過 舊', R.held.old.length, '新', R.held.new.length);
