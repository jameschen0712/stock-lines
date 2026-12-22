// Yahoo 真正代號的記憶（/api/lines、/api/livebar 共用）
import * as Y from './yahoo.js';
export const LIVE_ERR = '即時報價暫時讀不到';
// 代號 → Yahoo 的真正代號（上市 .TW、上櫃 .TWO）：報價成功時記住一天，分 K 就不用每次為了查代號再打一次報價；報價失敗時也靠它補資料
const SYM = new Map(); const symReq = code => new Request('https://cache.local/ysym/v1/' + code);
export async function symGet(code) { if (code === 't00' || code === 'o00') return Y.sym(code); if (SYM.has(code)) return SYM.get(code);
  try { const c = typeof caches !== 'undefined' ? caches.default : null; const hit = c && await c.match(symReq(code)); if (hit) { const v = await hit.text(); if (/^[0-9A-Za-z]{2,7}\.TWO?$/.test(v)) { SYM.set(code, v); return v; } } } catch (e) { } return null; }
export function symPut(code, symbol, waitUntil) { if (!symbol || code === 't00' || code === 'o00' || SYM.get(code) === symbol) return; SYM.set(code, symbol); if (SYM.size > 2000) SYM.delete(SYM.keys().next().value);
  try { const c = typeof caches !== 'undefined' ? caches.default : null; if (c) waitUntil(c.put(symReq(code), new Response(symbol, { headers: { 'Cache-Control': 'public, max-age=86400' } })).catch(() => { })); } catch (e) { } }
// 快取裡沒有時查股票清單（只讀）：上市 .TW、上櫃 .TWO
export async function symDb(D, code) { try { const r = await D.get(`stocks?select=market&code=eq.${encodeURIComponent(code)}&limit=1`); const m = r && r[0] && r[0].market; return m === 'TWSE' ? `${code}.TW` : m === 'TPEx' ? `${code}.TWO` : null; } catch (e) { return null; } }

