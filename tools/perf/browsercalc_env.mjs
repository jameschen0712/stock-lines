// 在 node 裡跑「瀏覽器那一套」：真正的 web/linesapi.js＋真正的打包檔 web/calc/*.js（用 vm 假裝成頁面和 Web Worker），資料由 cpuenv.mjs 的同一份假資料庫產生靜態檔
//   （瀏覽器實際跑的程式就是這兩個檔，所以這裡逐位相同＝瀏覽器逐位相同；V8 是同一顆引擎）
import vm from 'node:vm'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const RF = createRequire(import.meta.url)('../../updater/recentfmt.js');
export function staticFiles(E, codes, web) {
  const days = E.series('t00').map(r => r.d), to = days.at(-1), R = RF.cutR(to), F = new Map();
  const hx = JSON.parse(fs.readFileSync(path.join(web, 'hist/_t00.json'), 'utf8')), b = x => { const s = String(x).padStart(6, '0'); return `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
  const db = E.series('t00'), full = hx.d.map((d, i) => ({ d: b(d), c: hx.c[i] })).filter(r => r.d < db[0].d).concat(db);
  F.set('hist/r/_ix.json', RF.ixFile(full.filter(r => r.d <= R), R)); const by = new Map();
  for (const c of codes) { const S = E.series(c) || []; const old = S.filter(r => r.d <= R), nw = S.filter(r => r.d > R); if (old.length) F.set(`hist/r/${c}.json`, RF.rFile(c, old, R)); by.set(c, new Map(nw.map(r => [r.d, r]))); }
  const has = p => fs.existsSync(path.join(web, p));
  for (const [k, o] of Object.entries(RF.tailFiles(full.filter(r => r.d > R), by, c => (F.has(`hist/r/${c}.json`) ? 1 : 0) + (has(`hist/${c}.json`) ? 2 : 0) + (has(`hist/ev/${c}.json`) ? 4 : 0), R, to))) F.set(`hist/t/${k}.json`, o);
  F.set('hist/t/_ver.json', { v: RF.V, sh: RF.SH, R, to, h: 'h', r: 'r', t: 't' + to }); return F;
}
export function makePage(root, E, F, { net = {} } = {}) {
  const web = path.join(root, 'web'), log = []; const BASE = 'https://page.test/';
  const get = async u => { const p = new URL(u, BASE).pathname.slice(1); log.push(p); if (net.miss && net.miss(p)) return new Response('nf', { status: 404 }); let t = F.has(p) ? JSON.stringify(F.get(p)) : null; if (t == null && fs.existsSync(path.join(web, p))) t = fs.readFileSync(path.join(web, p), 'utf8');
    return t == null || /^hist\/(r|t)\//.test(p) && !F.has(p) ? new Response('nf', { status: 404 }) : new Response(t, { headers: { 'Content-Type': 'application/json' } }); };
  class W { constructor(url) { const self = { location: { href: String(url) }, postMessage: (d, tr) => { const c = structuredClone(d, { transfer: tr || [] }); setImmediate(() => this.onmessage && this.onmessage({ data: c })); } };
      const cx = vm.createContext({ self, fetch: get, URL, Response, console, Date, setTimeout });
      try { vm.runInContext(fs.readFileSync(path.join(web, new URL(url).pathname.slice(1)), 'utf8'), cx); } catch (e) { setImmediate(() => this.onerror && this.onerror({ message: e.message })); } this.self = self; }
    postMessage(d) { const c = structuredClone(d); setImmediate(() => { if (!this.dead) this.self.onmessage({ data: c }); }); } terminate() { this.dead = 1; } }
  const store = new Map(); const win = { Worker: W, fetch: get, URL, URLSearchParams, Date, setTimeout, clearTimeout, console, document: { baseURI: BASE }, location: { search: '' }, localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)) } };
  win.window = win; win.parent = win; win.authFetch = async (sb, u) => { log.push(u); if (net.api) { const r = net.api(u); if (r) return r; } const m = u.match(/^\/api\/(\w+)\?(.*)$/); const r = await E.call(m[1], m[2]); return new Response(r.body, { status: r.status, headers: r.headers }); };
  const cx = vm.createContext(win); vm.runInContext(fs.readFileSync(path.join(web, 'linesapi.js'), 'utf8'), cx); win.LinesAPI.local = true; return { win, log, api: win.LinesAPI, store };
}
