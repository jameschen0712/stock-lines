// 上市櫃前的興櫃價：Yahoo 日線會一起回，混進來均線、三條線、賣點判斷都會用到上市櫃前的價格（和 K 線圖、回測用的官方資料不同）。
//   web/data/listed.json（updater/recent.js 每日更新，部署時打包進來）：{ to, c: { 代號: 官方日線第一天 yymmdd } }，只有近兩年多才上市櫃的
//   名單裡沒有這一檔（老股票、剛上市還沒收進來、檔案是空的）→ 原樣不動
import L from '../web/data/listed.json';
export const firstDay = (code, T = L) => { const d = T && T.c && T.c[code]; if (!d) return null; const s = String(d).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
export const official = (code, bars, T = L) => { const d0 = firstDay(code, T); return d0 && bars && bars.length && bars[0].d < d0 ? bars.filter(b => b.d >= d0) : bars; };
