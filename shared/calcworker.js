// K 線計算的 Web Worker（登入後才由 web/linesapi.js 載入）。打包：node tools/build_calc.mjs → web/calc/<雜湊>.js
//   靜態檔存在瀏覽器的 Cache Storage（網址帶內容版本 ?v=，版本沒變就不再下載；變了就換掉同一檔的舊版本）
import { makeEngine, toCols } from './calcengine.js';
const ROOT = new URL('../', self.location.href).href, STORE = 'sl-hist-1', MAXN = 1200;
const PATH = { t: k => `hist/t/${k}.json`, ix: () => 'hist/r/_ix.json', r: k => `hist/r/${k}.json`, h: k => `hist/${k}.json`, ev: k => `hist/ev/${k}.json` }, VER = { t: 't', ix: 'r', r: 'r', h: 'h', ev: 'h' };
let cacheP = null, puts = 0; const store = () => cacheP || (cacheP = (self.caches ? caches.open(STORE) : Promise.resolve(null)).catch(() => null));
const MEM = new Map(); class NotLocal extends Error { }
async function trim(C) { try { const K = await C.keys(); if (K.length > MAXN) for (const k of K.slice(0, K.length - MAXN + 100)) await C.delete(k); } catch (e) { } }
function load(kind, code, M) {
  const url = `${ROOT}${PATH[kind](code)}?v=${M[VER[kind]]}`; if (MEM.has(url)) return MEM.get(url);
  const p = (async () => { const C = await store();
    if (C) { try { const h = await C.match(url); if (h) return await h.json(); } catch (e) { } }
    if (M.local) throw new NotLocal('本機沒有'); // 只看本機（先畫上次看過的）：沒有就不要為了它上網
    const r = await fetch(url); if (r.status === 404 || (r.ok && !/json/.test(r.headers.get('Content-Type') || ''))) return null; // 沒有這個檔（Pages 找不到時可能回首頁）
    if (!r.ok) throw new Error('靜態檔 ' + r.status); const t = await r.text(), j = JSON.parse(t);
    if (C) (async () => { try { const u = url.split('?')[0]; await C.delete(u, { ignoreSearch: true }); await C.put(url, new Response(t, { headers: { 'Content-Type': 'application/json' } })); if (++puts % 60 === 1) trim(C); } catch (e) { } })();
    return j; })();
  if ((kind === 't' || kind === 'ix') && !M.local) { MEM.set(url, p); if (MEM.size > 260) MEM.delete(MEM.keys().next().value); p.catch(() => MEM.delete(url)); }
  return p; }
const E = makeEngine(load);
self.onmessage = async e => { const { id, op, a } = e.data;
  try {
    if (op === 'ping') { self.postMessage({ id, ok: 1 }); return; }
    if (op === 'wlive') { self.postMessage({ id, j: JSON.stringify(await E.wlive(a)) }); return; }
    if (op === 'have') { const C = await store(), out = []; for (const c of a.codes) { let ok = false; try { ok = !!(C && await C.match(`${ROOT}${PATH.h(c)}?v=${a.M.h}`)); } catch (e) { } if (ok) out.push(c); } self.postMessage({ id, have: out }); return; } // 哪些已經在本機（不用下載）
    if (op === 'fill') { await Promise.all([load('h', a.code, a.M), load('r', a.code, a.M), load('ev', a.code, a.M)]); self.postMessage({ id }); return; } // 只下載到本機，不算
    const r = await E.calc(a); if (r.err) { self.postMessage({ id, meta: r.meta, err: r.err }); return; }
    const { msg, tr } = toCols(r.out); self.postMessage({ id, meta: r.meta, r: msg }, tr);
  } catch (x) { self.postMessage({ id, err: String(x && x.message || x), local: x instanceof NotLocal ? 1 : 0 }); }
};
