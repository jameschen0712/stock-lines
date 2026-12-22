// 「資料庫裡最近一年多的日線」變成靜態檔的格式（updater/recent.js 每日更新用；測試的假網站也用同一份，格式才不會兩邊寫）
//   web/hist/r/<代號>.json   資料庫第一天～R（R＝上上個月底或上個月底，見 cutR），格式和 web/hist/<代號>.json 相同，多一個 to:R
//   web/hist/r/_ix.json      加權指數收盤（伺服器算 K 線用的整段日曆，2015～R）{ to, d, c }
//   web/hist/t/<000～255>.json R 之後的每一天（最多約 32 個交易日），全市場依代號分 256 檔：{ v, R, to, d:[yymmdd], ix:[收盤], f:{代號:旗標}, s:{代號:[[o,h,l,c,v,ref]|0,…]} }
//                            旗標：1＝有 r/<代號>.json、2＝有 hist/<代號>.json、4＝有 hist/ev/<代號>.json（瀏覽器用來分辨「本來就沒有」和「沒讀到」）
//   web/hist/t/_ver.json     { v, sh:256, R, to, h, r, t }：h＝hist＋ev、r＝r/、t＝t/ 的內容雜湊；瀏覽器用它判斷本機快取要不要換
const SH = 256, V = 1;
const y6 = d => +String(d).slice(0, 10).replace(/-/g, '').slice(2);
// 代號 → 第幾個分檔（shared/calcstatic.js 有一份一樣的，tools/test_calc_bundle.mjs 檢查）
const shardOf = code => { let h = 0; for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0; return String(h % SH).padStart(3, '0'); };
// R：每日更新每次重抓最近 10 天（會修正），所以月初 11 天內先不把上個月收進 r/
function cutR(to) { const [y, m, d] = to.split('-').map(Number); return new Date(Date.UTC(y, m - 1 - (d >= 12 ? 0 : 1), 0)).toISOString().slice(0, 10); }
const num = v => v == null ? null : +v;
// 一檔的 r/ 內容；rows：[{d,o,h,l,c,v,ref}]（照日期）
const rFile = (code, rows, R) => ({ code, to: R, d: rows.map(r => y6(r.d)), o: rows.map(r => +r.o), h: rows.map(r => +r.h), l: rows.map(r => +r.l), c: rows.map(r => +r.c), v: rows.map(r => +r.v), r: rows.map(r => num(r.ref)) });
const ixFile = (ix, R) => ({ to: R, d: ix.map(r => y6(r.d)), c: ix.map(r => +r.c) });
// 尾端分檔：days＝[{d, c}]（R 之後的加權指數）、by＝Map(代號 → Map(日期 → 列))、flag(代號) → 旗標
function tailFiles(days, by, flag, R, to) {
  const F = {}; for (let i = 0; i < SH; i++) F[String(i).padStart(3, '0')] = { v: V, R, to, d: days.map(x => y6(x.d)), ix: days.map(x => x.c == null ? null : +x.c), f: {}, s: {} };
  for (const code of [...by.keys()].sort()) { const M = by.get(code), o = F[shardOf(code)]; o.f[code] = flag(code); o.s[code] = days.map(x => { const r = M.get(x.d); return r ? [+r.o, +r.h, +r.l, +r.c, +r.v, num(r.ref)] : 0; }); }
  return F;
}
module.exports = { SH, V, y6, shardOf, cutR, rFile, ixFile, tailFiles };
