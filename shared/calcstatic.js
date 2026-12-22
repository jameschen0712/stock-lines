// 把靜態檔（hist、ev、r、t，格式見 updater/recentfmt.js）接成「伺服器從資料庫讀到的那一份」：純計算，瀏覽器和測試用
import { ymd, histRows, mergeDb, mergeIx } from './linescore.js';
export const SH = 256;
export const shardOf = code => { let h = 0; for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) >>> 0; return String(h % SH).padStart(3, '0'); }; // 和 updater/recentfmt.js 相同
// 日曆（加權指數）：ix＝r/_ix.json、tail＝任何一個 t/ 分檔（每個都帶同一份）
export function joinIx(ix, tail) { if (!ix || ix.to !== tail.R) throw new Error('指數檔版本不合'); return mergeIx(null, ix.d.map((d, i) => ({ d: ymd(d), c: ix.c[i] })).concat(tail.d.map((d, i) => ({ d: ymd(d), c: tail.ix[i] })).filter(r => r.c != null))); }
export function joinCode(code, { hist, ev, r, tail }) {
  const f = tail.f[code]; if (f == null) throw new Error('靜態檔沒有這一檔');
  if ((f & 1) && !r || (f & 2) && !hist || (f & 4) && !ev) throw new Error('靜態檔不完整'); // 應該有卻沒讀到：不能拿殘缺的資料算
  if (r && r.to !== tail.R) throw new Error('靜態檔版本不合');
  const db0 = r ? r.d.map((d, i) => ({ d: ymd(d), o: r.o[i], h: r.h[i], l: r.l[i], c: r.c[i], v: r.v[i], ref: r.r[i] })) : [];
  tail.s[code].forEach((x, i) => { if (x) db0.push({ d: ymd(tail.d[i]), o: x[0], h: x[1], l: x[2], c: x[3], v: x[4], ref: x[5] }); });
  const H = f & 2 ? histRows(hist, code) : null, raw = mergeDb({ code, H, db0 });
  return { raw, H: H && { market: H.market }, EV: f & 4 ? ev : null, name: (hist && hist.name) || '', first: raw.length ? raw[0].d : '', last: raw.length ? raw.at(-1).d : '' };
}
