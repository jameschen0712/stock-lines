// 每日更新用的 K 線還原設定（和網站 functions/api/lines.js 同一套：shared/calc.js adjust → shared/adjust2.js 比例還原）
//   日曆：加權指數有的日子（靜態檔 web/hist/_t00.json ＋ 資料庫 index_daily），判斷「中間缺了幾個交易日」用
//   市場：TWSE／TPEx（上櫃除權息日沒參考價時用開盤估）
//   外部事件表：web/hist/ev/<代號>.json（官方除權息、減資、變更面額表，tools/patch/build_events.js 產生）
const fs = require('fs'), path = require('path');
const HIST = path.join(__dirname, '..', 'web', 'hist');
const back = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
function histDays(dir = HIST) { try { return JSON.parse(fs.readFileSync(path.join(dir, '_t00.json'), 'utf8')).d.map(back); } catch (e) { return []; } }
const EV = new Map();
function evOf(code, dir = HIST) { if (EV.has(code)) return EV.get(code); let j = null;
  try { j = JSON.parse(fs.readFileSync(path.join(dir, 'ev', `${code}.json`), 'utf8')); } catch (e) { j = null; }
  EV.set(code, j); return j; }
// days：資料庫的加權指數交易日（'YYYY-MM-DD'）；回傳 adjOpt(代號, 市場) → adjust 的 opts
function make(days = [], dir = HIST) {
  const { makeCal } = require('../shared/adjust2.js');
  const all = [...new Set([...histDays(dir), ...days])].sort(); const CAL = {};
  const calOf = m => CAL[m || ''] || (CAL[m || ''] = makeCal(all, m || null));
  const fn = (code, market) => { const e = evOf(code, dir); const m = market || (e && e.m) || null; return { cal: calOf(m), market: m, code, ev: e ? e.e : null }; };
  fn.days = all; return fn;
}
module.exports = { make, evOf, histDays };
