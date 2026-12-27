// 首頁「世界股市」：加權、櫃買下面一條細列（費半、那斯達克、日經、韓國、台積電 ADR），點開展開全部；點任何一個在原地看 K 線圖（顏色＝多空，和台股同一套公式），不跳頁
// 資料：/api/world（清單和說明都在 functions/api/world.js，要增減改那裡）。只看不動：不影響買賣點、任何建議
(function () {
  const bar = document.getElementById('ixbar'); if (!bar || !window.authFetch) return;
  const box = document.createElement('div'); box.id = 'world'; box.className = 'world'; bar.after(box);
  const css = document.createElement('style'); css.textContent = `.world:empty{display:none}.world{margin:0 0 10px;font-variant-numeric:tabular-nums}
.wbar{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;align-items:stretch}.wbar::-webkit-scrollbar{display:none}
.wbar button,.wcard{background:var(--panel);border:1px solid var(--line);border-radius:10px;color:inherit;cursor:pointer;font:inherit}
.wbar button{padding:5px 10px;font-size:13px;white-space:nowrap;flex:none}.wbar .wall{position:sticky;left:0;z-index:1;font-weight:700}
.wbox{margin-top:8px;border:1px solid var(--line);border-radius:12px;padding:4px 12px 12px}.wbox h4{margin:12px 0 6px;font-size:14px}
.wgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;grid-auto-flow:dense}.wcard{text-align:left;padding:8px 10px;display:flex;flex-direction:column;justify-content:flex-start;min-width:0}.wcard.on{border-color:#38bdf8}
.wcard .r{display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-top:2px}.wcard b{font-size:15px}.wcard small{display:block;color:var(--muted);font-size:12px;margin-top:2px}.wdot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#22c55e;margin-left:4px;vertical-align:1px}
.wchart{grid-column:1/-1;border:1px solid var(--line);border-radius:10px;padding:8px 10px}.wchart canvas{display:block;width:100%;height:360px;margin-top:4px}.wlg{display:flex;flex-wrap:wrap;gap:4px 12px;margin:6px 0 2px}.wlg i,.wst i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px}.wst{font-size:12px;margin-top:2px}.wchart .t{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:13px;align-items:center}.wchart button{font-size:12px;padding:3px 10px}
@media (max-width:700px){.world{margin:0 10px 8px}.wgrid{grid-template-columns:repeat(2,1fr)}.wbox{padding:2px 10px 10px}}`; document.head.appendChild(css);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => { if (!Number.isFinite(v)) return '—'; const n = d ?? (v >= 10000 ? 0 : 2); return v.toLocaleString('zh-TW', { minimumFractionDigits: n, maximumFractionDigits: n }); };
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '', sg = v => v > 0 ? '▲' : v < 0 ? '▼' : '';
  const chg = x => x.y ? (Number.isFinite(x.dv) ? `<span class="${cls(x.dv)}">${sg(x.dv)}${Math.abs(x.dv).toFixed(2)}</span>` : '') : Number.isFinite(x.c) ? (c => `<span class="${cls(c)}">${sg(c)}${Math.abs(c * 100).toFixed(2)}%</span>`)(Math.abs(x.c) < 5e-5 ? 0 : x.c) : '';
  const when = t => { if (!t) return ''; const z = new Date(t + 8 * 3600e3).toISOString(); return `${+z.slice(5, 7)}/${+z.slice(8, 10)} ${z.slice(11, 16)}`; };
  let W = null, open = false, sel = null, tf = 'd', CH = {}, busy = false, last = 0, msg = '';
  const sb = () => window.__sb || null;
  async function get(u) { const r = await authFetch(sb(), u); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || (window.apiErrText ? apiErrText(r) : r.status)); return j; }
  async function load() { if (busy || !sb()) return; busy = true; try { W = await get('/api/world'); msg = ''; last = Date.now(); } catch (e) { msg = e.message || String(e); } finally { busy = false; } if (!box.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') draw(); }
  const all = () => W ? W.groups.flatMap(g => g.items) : [];
  // K 線圖：和台股同一個元件（chart.js）、同一套公式。圖的外框是同一個元素，每分鐘重畫清單時搬回原位，不會重設使用者正在看的位置
  const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'], SC = ['#ef4444', '#22d3ee', '#e040fb', '#22c55e']; let STS = {}, stAt = 0, kbox = null, kkey = '';
  const HINT = { '^VIX': '恐慌指數和股市相反：它變多頭，代表市場越來越緊張。', 'USDTWD=X': '美元多頭＝台幣走弱。', 'USDJPY=X': '美元多頭＝日圓走弱。', '^TNX': '利率多頭＝利率往上，通常對股市不利。' };
  async function states() { if (Date.now() - stAt < 25 * 60e3 || !sb()) return; stAt = Date.now(); let n = 1, bad = false; for (let i = 0; i < n; i++) { try { const j = await get('/api/world?st=' + i); n = j.n || n; Object.assign(STS, j.st); draw(); } catch (e) { bad = true; } } if (bad) stAt = Date.now() - 23 * 60e3; } // 有一批失敗：2 分鐘後再補
  function chart(x) { const key = x.s + tf, D = CH[key]; if (!kbox || kkey !== key + (D ? (D.err ? 'e' : 'k') : '')) { kkey = key + (D ? (D.err ? 'e' : 'k') : ''); kbox = document.createElement('div'); kbox.className = 'wchart';
      kbox.innerHTML = `<div class="t"><b>${esc(x.n)}</b><span>${[['d', '日 K'], ['w', '週 K']].map(([k, t]) => `<button class="ghost" data-wtf="${k}" ${tf === k ? 'aria-pressed="true" style="border-color:#38bdf8"' : ''}>${t}</button>`).join(' ')}</span></div><div class="mtitle muted small">${D ? (D.err ? '走勢讀取失敗：' + esc(D.err) : '') : '讀取中…'}</div>${D && !D.err ? `<canvas></canvas><p class="small wlg">${ST.map((n, i) => `<span><i style="background:${SC[i]}"></i>${n}</span>`).join('')}</p><p class="muted small">${HINT[x.s] ? esc(HINT[x.s]) + ' ' : ''}${D.nv ? '這一個沒有成交量，資金線算不出來，多空只看趨勢和動能。' : ''}顏色和三條線跟台股 K 線圖同一套公式，但買賣規則沒有在國外股市測過，所以不標買賣點。</p>` : ''}`;
      if (D && !D.err) { const k = kbox; setTimeout(() => { if (kbox !== k || !k.isConnected || !window.Chart) return; const T = k.querySelector('.mtitle'), rows = D.rows, L = D.L; const ch = new Chart(k.querySelector('canvas'), i => { const r = rows[i]; T.textContent = `${r.d}　收 ${fmt(r.c, x.d)}　${ST[L.state[i]] || '資料不足'}${Number.isFinite(L.mom[i]) ? `　動能 ${(L.mom[i] * 100).toFixed(1)}%` : ''}`; }); ch.set({ rows, L, idx: [], rules: {}, swing: {}, mini: true, ...(tf === 'w' ? { tf: 'w', noCross: true } : {}) }); }, 0); } }
    return '<div data-wslot></div>'; }
  function draw() {
    if (!W) { box.innerHTML = msg ? `<p class="muted small">世界股市暫時讀不到，稍後會自動再試。</p>` : ''; return; }
    const sx = (box.querySelector('.wbar') || {}).scrollLeft || 0, K = all().filter(x => x.k).sort((a, b) => a.k - b.k);
    const tag = x => { const z = STS[x.s]; return z ? `<span class="wst" style="color:${SC[z[0]]}"><i style="background:${SC[z[0]]}"></i>${ST[z[0]]} <span class="muted">第 ${z[1]} 天</span></span>` : ''; };
    const card = x => `<button class="wcard${sel === x.s ? ' on' : ''}" data-ws="${esc(x.s)}"><span>${esc(x.n)}${x.live ? '<i class="wdot" title="交易中"></i>' : ''}</span>${tag(x)}<span class="r"><b class="${cls(x.y ? x.dv : x.c)}">${fmt(x.p, x.d)}</b>${chg(x)}</span><small>${x.tw ? `約台股 ${fmt(x.tw, x.tw >= 100 ? 0 : 1)} 元${Number.isFinite(x.pr) ? `，比台股${x.pr >= 0 ? '貴' : '便宜'} ${Math.abs(x.pr * 100).toFixed(1)}%` : ''}` : esc(x.note)}</small>${x.live ? '' : `<small>${when(x.t)}</small>`}</button>${sel === x.s ? chart(x) : ''}`;
    box.innerHTML = `<div class="wbar"><button class="wall" data-wall aria-expanded="${open}">🌏 世界股市 ${open ? '▴' : '▾'}</button>${K.map(x => `<button data-wk="${esc(x.s)}"><span class="muted">${esc(x.n)}</span> ${chg(x) || '—'}</button>`).join('')}</div>${open ? `<div class="wbox">${W.groups.map(g => `<h4>${esc(g.name)}</h4><div class="wgrid">${g.items.map(card).join('')}</div>`).join('')}<p class="muted small">數字紅漲綠跌；「多頭強、空頭」是日 K 的多空狀態，和台股 K 線圖同一套公式；<i class="wdot" style="margin:0 2px"></i>＝正在交易。時間是台北時間，美股報價可能晚約 15 分鐘。只供參考，不影響買賣點。${W.stale ? '<br>行情來源忙碌，現在顯示的是稍早的數字。' : ''}</p></div>` : ''}`;
    const b = box.querySelector('.wbar'); if (b) b.scrollLeft = sx; const sl = box.querySelector('[data-wslot]'); if (sl && kbox) sl.replaceWith(kbox);
  }
  async function pick(s) { sel = s; draw(); const k = s + tf; if (!CH[k] || CH[k].err || Date.now() - CH[k].at > 20 * 60e3) { let D; try { const j = await get(`/api/world?s=${encodeURIComponent(s)}&tf=${tf}`), n = a => a.map(v => v == null ? NaN : v); D = { at: Date.now(), nv: j.nv, rows: j.rows.map(([d, o, h, l, c, v]) => ({ d, o, h, l, c, v, ro: o, rh: h, rl: l, rc: c })), L: { trend: n(j.L.trend), flow: n(j.L.flow), mom: n(j.L.mom), m26: n(j.L.m26), state: j.L.state } }; } catch (e) { D = { err: e.message || String(e) }; } CH[k] = D; kkey = ''; if (sel === s && k === s + tf) draw(); } }
  box.addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.wall != null) { open = !open; if (!open) sel = null; draw(); if (open) { if (Date.now() - last > 30e3) load(); states(); } }
    else if (t.dataset.wk) { open = true; states(); pick(t.dataset.wk).then(() => { const c = box.querySelector('.wchart'); if (c) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }); }
    else if (t.dataset.ws) { if (sel === t.dataset.ws) { sel = null; draw(); } else pick(t.dataset.ws); }
    else if (t.dataset.wtf) { tf = t.dataset.wtf; if (sel) pick(sel); } });
  // 等今日頁登入好（window.__sb 由 auth.js 設定）再讀；展開或有市場在交易時每分鐘更新，其他時候 5 分鐘一次，頁面在背景不更新
  let n = 0; const first = setInterval(() => { if (sb()) { clearInterval(first); load(); } else if (++n > 120) clearInterval(first); }, 500);
  setInterval(() => { if (document.hidden || !sb()) return; const age = Date.now() - last; if (open) states(); if (age > (open || all().some(x => x.live && x.k) ? 55e3 : 290e3)) load(); }, 60000);
})();
