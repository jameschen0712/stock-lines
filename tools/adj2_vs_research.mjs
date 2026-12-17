// 網站算法（shared/calc.js adjust＋compute，和 /api/lines 相同的接法）和研究正式版（rs/agent13/bin，build13.mjs＋prep13.mjs）抽樣比對：
//   還原收盤（網站 c ÷ 研究 c×fa）、K 棒狀態（0–3）逐日比
//   網站的資料＝web/hist（靜態檔）＋ rs/recent.jsonl.gz（2026 起資料庫匯出，代替資料庫）；日曆＝_t00 ＋ recent 的日子；外部事件表＝web/hist/ev
//   node tools/adj2_vs_research.mjs [研究資料夾=/home/claude/rs/agent13/bin] [recent.jsonl.gz=/home/claude/rs/recent.jsonl.gz] [抽樣檔數=300]
import fs from 'fs'; import path from 'path'; import zlib from 'zlib'; import { fileURLToPath } from 'url';
import { adjust, compute } from '../shared/calc.js';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url))), H = path.join(ROOT, 'web', 'hist');
const B = (process.argv[2] || '/home/claude/rs/agent13/bin').replace(/\/?$/, '/'), RECENT = process.argv[3] || '/home/claude/rs/recent.jsonl.gz', NS = +(process.argv[4] || 300);
const M = JSON.parse(fs.readFileSync(B + 'meta.json')); const N = M.dates.length, S = M.codes.length, DI = new Map(M.dates.map((d, i) => [d, i])), CI = new Map(M.codes.map((c, j) => [c, j]));
const f32 = k => new Float32Array(fs.readFileSync(B + k).buffer.slice(0)); const C = f32('c.f32'), FA = f32('fa.f32'), MOM = f32('cache/mom.f32'), TRN = f32('cache/trn.f32'); const ST = new Int8Array(fs.readFileSync(B + 'cache/st.i8').buffer.slice(0));
const REC = zlib.gunzipSync(fs.readFileSync(RECENT)).toString().trim().split('\n').map(JSON.parse);
const back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
const t00 = JSON.parse(fs.readFileSync(path.join(H, '_t00.json'), 'utf8')).d.map(back); const CAL = [...new Set([...t00, ...REC.map(r => r.d)])].sort();
const RB = new Map(), NM = {}; for (const r of REC) { for (const q of r.p) { if (!RB.has(q[0])) RB.set(q[0], []); RB.get(q[0]).push({ d: r.d, o: q[1], h: q[2], l: q[3], c: q[4], v: q[5], ref: q[6] }); } Object.assign(NM, r.n || {}); }
const evOf = c => { try { return JSON.parse(fs.readFileSync(path.join(H, 'ev', c + '.json'), 'utf8')); } catch (e) { return null; } };
// 抽樣：固定的幾檔（本次修正相關）＋照代號平均抽
const FIX = ['9962', '5465', '6131', '2330', '2317', '5274', '4706', '6242', '8921', '1259', '6272', '7767'];
const pool = M.codes.filter(c => /^[1-9]\d{3}$/.test(c)); const step = Math.max(1, Math.floor(pool.length / NS)); const SAMPLE = [...new Set([...FIX.filter(c => CI.has(c)), ...pool.filter((_, i) => i % step === 0)])];
let nC = 0, nCbad = 0, maxRel = 0, nS = 0, nSbad = 0, nTie = 0; const bad = [];
for (const code of SAMPLE) { const j = CI.get(code); let h = null; try { h = JSON.parse(fs.readFileSync(path.join(H, code + '.json'), 'utf8')); } catch (e) { }
  const db = RB.get(code) || []; const first = db.length ? db[0].d : '9999';
  const raw = (h ? h.d.map((d, i) => ({ d: back(d), o: h.o[i], h: h.h[i], l: h.l[i], c: h.c[i], v: h.v[i], ref: h.r[i] })).filter(r => r.d < first) : []).concat(db)
    .filter(r => +r.c > 0).map(r => ({ d: r.d, o: +r.o || +r.c, h: +r.h || +r.c, l: +r.l || +r.c, c: +r.c, v: +r.v || 0, ref: r.ref == null ? null : +r.ref })); // 和 lines.js 讀進來的格式相同
  if (raw.length < 30) continue; const E = evOf(code); const market = (E && E.m) || (h && h.market) || (NM[code] || [])[1] || null;
  const R = adjust(raw, { cal: CAL, market, code, ev: E && E.e }), L = compute(R); let bc = 0, bs = 0;
  R.forEach((r, k) => { const i = DI.get(r.d); if (i == null) return; const p = i * S + j; if (!(C[p] > 0 && FA[p] > 0)) return;
    const want = C[p] * FA[p], rel = Math.abs(r.c / want - 1); nC++; if (rel > maxRel) maxRel = rel; if (rel > 2e-5) { nCbad++; bc++; }
    if (ST[p] >= 0 && L.state[k] != null) { nS++; if (ST[p] !== L.state[k]) { if ((Math.abs(L.mom[k]) < 1e-7 && Math.abs(MOM[p]) < 1e-6) || (Math.abs(L.trend[k] / r.c) < 1e-7 && Math.abs(TRN[p]) < 1e-6)) nTie++; /* 動能或趨勢剛好＝0（平盤）：兩邊浮點誤差正負不同 */ else { nSbad++; bs++; } } } });
  if (bc || bs) bad.push(`${code} 還原價不同 ${bc} 天、K 棒狀態不同 ${bs} 天`); }
console.log(`抽樣 ${SAMPLE.length} 檔（含 ${FIX.filter(c => CI.has(c)).join(' ')}）｜研究資料到 ${M.dates.at(-1)}`);
console.log(`還原收盤：比 ${nC} 天，相對差超過 0.002% 的 ${nCbad} 天，最大相對差 ${(maxRel * 100).toFixed(5)}%（研究版用 Float32 存）`);
console.log(`K 棒狀態：比 ${nS} 天，不同 ${nSbad} 天（另有 ${nTie} 天是動能或趨勢剛好＝0（平盤）的浮點誤差：研究版用 Float32 算出 ±1e-8、網站 ±1e-15，正負不同，不算不一致）`); bad.slice(0, 20).forEach(x => console.log('  ', x));
console.log(nCbad || nSbad ? '有不一致' : '全部一致'); process.exit(nCbad || nSbad ? 1 : 0);
