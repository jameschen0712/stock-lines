// 官方除權息、減資／變更面額／ETF 分割表 → K 線還原（shared/adjust2.js）的外部事件表
//   輸出 web/hist/ev/<代號>.json：{ m: 'TWSE'|'TPEx', e: [[yymmdd, 因子, 種類], ...] }（照日期排序）
//     因子＝官方參考價 ÷ 停止買賣前收盤（ref / pc；除權息表的 ref 是「除權息參考價」，不是開盤基準 base），這一天之前的價格都乘上它
//     種類：除息／除權／除權息／減資／變更面額／ETF分割…（只給畫面說明用）
//   Pages Function（/api/lines）和每日更新一次只讀一檔的小檔（大多數幾百位元組），和 web/hist/<代號>.json 同時讀
//   日期對到這檔實際有成交的那一列（事件日沒成交就移到下一個有成交的日子，同一列多個事件連乘）由 shared/calc.js 的 extEvents 做
// 用法：node tools/patch/build_events.js [data/patch] [web/hist]
const fs = require('fs'), path = require('path');
const P = process.argv[2] || path.join(__dirname, '..', '..', 'data', 'patch'), H = process.argv[3] || path.join(__dirname, '..', '..', 'web', 'hist');
const O = path.join(H, 'ev');
const jl = f => fs.readFileSync(path.join(P, f), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
const keep = code => /^[1-9]\d{3}$/.test(code) || /^00\d{2,4}[A-Z]?$/.test(code);
const ymd = d => +d.replace(/-/g, '').slice(2);
const names = JSON.parse(fs.readFileSync(path.join(H, '_names.json'), 'utf8'));
const E = {}, MK = {}, st = { exright: 0, corp: 0, skip: 0, dup: 0, codes: 0, bytes: 0, maxBytes: 0, maxCode: '' };
const put = (x, kind) => { const code = String(x.code).trim(); if (!keep(code)) return; if (!(x.ref > 0 && x.pc > 0)) { st.skip++; return; }
  const f = +(x.ref / x.pc).toPrecision(10), a = E[code] = E[code] || [];
  if (a.some(e => e[0] === ymd(x.d) && Math.abs(e[1] - f) < 1e-9)) { st.dup++; return; } // 同一張表重複列
  a.push([ymd(x.d), f, kind]); MK[code] = MK[code] || x.mkt; return true; };
for (const fn of ['exright_tpex.jsonl', 'exright_twse.jsonl']) for (const x of jl(fn)) if (put(x, x.kind || '除權息')) st.exright++;
for (const x of jl('corp.jsonl')) if (put(x, x.type)) st.corp++;
fs.rmSync(O, { recursive: true, force: true }); fs.mkdirSync(O, { recursive: true });
for (const [code, a] of Object.entries(E)) { a.sort((p, q) => p[0] - q[0]);
  let m = MK[code]; try { const h = JSON.parse(fs.readFileSync(path.join(H, `${code}.json`), 'utf8')); if (h.market) m = h.market; } catch (e) { if (names[code] && names[code][1]) m = names[code][1]; }
  const s = JSON.stringify({ m, e: a }); fs.writeFileSync(path.join(O, `${code}.json`), s); st.codes++; st.bytes += s.length; if (s.length > st.maxBytes) { st.maxBytes = s.length; st.maxCode = code; } }
const all = Object.values(E).flat().map(e => e[0]).sort((a, b) => a - b);
fs.writeFileSync(path.join(O, '_info.json'), JSON.stringify({ from: all[0], to: all.at(-1), n: all.length, codes: st.codes, built: new Date().toISOString().slice(0, 10) }));
console.log(JSON.stringify({ ...st, from: all[0], to: all.at(-1) }));
