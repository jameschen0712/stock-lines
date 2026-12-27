// 首頁「世界股市」：加權、櫃買下面一條細列（費半、那斯達克、日經、韓國、台積電 ADR），點開展開全部；點任何一個在原地看走勢，不跳頁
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
.wchart{grid-column:1/-1;border:1px solid var(--line);border-radius:10px;padding:8px 10px}.wchart svg{display:block;width:100%;height:150px;touch-action:pan-y}.wchart .t{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:13px;align-items:center}.wchart button{font-size:12px;padding:3px 10px}
@media (max-width:700px){.world{margin:0 10px 8px}.wgrid{grid-template-columns:repeat(2,1fr)}.wbox{padding:2px 10px 10px}}`; document.head.appendChild(css);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, d) => { if (!Number.isFinite(v)) return '—'; const n = d ?? (v >= 10000 ? 0 : 2); return v.toLocaleString('zh-TW', { minimumFractionDigits: n, maximumFractionDigits: n }); };
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '', sg = v => v > 0 ? '▲' : v < 0 ? '▼' : '';
  const chg = x => x.y ? (Number.isFinite(x.dv) ? `<span class="${cls(x.dv)}">${sg(x.dv)}${Math.abs(x.dv).toFixed(2)}</span>` : '') : Number.isFinite(x.c) ? (c => `<span class="${cls(c)}">${sg(c)}${Math.abs(c * 100).toFixed(2)}%</span>`)(Math.abs(x.c) < 5e-5 ? 0 : x.c) : '';
  const when = t => { if (!t) return ''; const z = new Date(t + 8 * 3600e3).toISOString(); return `${+z.slice(5, 7)}/${+z.slice(8, 10)} ${z.slice(11, 16)}`; };
  let W = null, open = false, sel = null, span = 63, CH = {}, busy = false, last = 0, msg = '';
  const sb = () => window.__sb || null;
  async function get(u) { const r = await authFetch(sb(), u); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || (window.apiErrText ? apiErrText(r) : r.status)); return j; }
  async function load() { if (busy || !sb()) return; busy = true; try { W = await get('/api/world'); msg = ''; last = Date.now(); } catch (e) { msg = e.message || String(e); } finally { busy = false; } if (!box.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') draw(); }
  const all = () => W ? W.groups.flatMap(g => g.items) : [];
  function chart(x) { const R = CH[x.s]; if (!R) return '<div class="wchart muted small">走勢讀取中…</div>'; if (R.err) return `<div class="wchart small">走勢讀取失敗：${esc(R.err)}</div>`;
    const L = R.slice(-span), v = L.map(r => r[1]), lo = Math.min(...v), hi = Math.max(...v), w = 600, h = 150, X = i => i / Math.max(1, L.length - 1) * w, Y = p => 8 + (hi - p) / ((hi - lo) || 1) * (h - 16), up = v.at(-1) >= v[0], c = up ? '#ef4444' : '#22c55e', d = L.map((r, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(r[1]).toFixed(1)}`).join('');
    const ch = v.at(-1) - v[0]; return `<div class="wchart"><div class="t"><span><b>${esc(x.n)}</b> <span class="wtip muted">${esc(L[0][0])} 到 ${esc(L.at(-1)[0])}：${x.y ? `<span class="${cls(ch)}">${ch >= 0 ? '+' : ''}${ch.toFixed(2)} 個百分點</span>` : `<span class="${cls(ch)}">${ch >= 0 ? '+' : ''}${(ch / v[0] * 100).toFixed(1)}%</span>`}</span></span><span>${[[63, '3 個月'], [250, '1 年'], [600, '2 年']].map(([n, t]) => `<button class="ghost${span === n ? ' on' : ''}" data-wspan="${n}" ${span === n ? 'aria-pressed="true" style="border-color:#38bdf8"' : ''}>${t}</button>`).join(' ')}</span></div>
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" data-wsvg><path d="${d}L${w} ${h}L0 ${h}Z" fill="${c}" opacity=".12"/><path d="${d}" fill="none" stroke="${c}" stroke-width="2" vector-effect="non-scaling-stroke"/><line class="wx" y1="0" y2="${h}" stroke="currentColor" opacity=".5" vector-effect="non-scaling-stroke" x1="-9" x2="-9"/></svg><div class="muted small">最高 ${fmt(hi, x.d)}｜最低 ${fmt(lo, x.d)}</div></div>`; }
  function draw() {
    if (!W) { box.innerHTML = msg ? `<p class="muted small">世界股市暫時讀不到，稍後會自動再試。</p>` : ''; return; }
    const sx = (box.querySelector('.wbar') || {}).scrollLeft || 0, K = all().filter(x => x.k).sort((a, b) => a.k - b.k);
    const card = x => `<button class="wcard${sel === x.s ? ' on' : ''}" data-ws="${esc(x.s)}"><span>${esc(x.n)}${x.live ? '<i class="wdot" title="交易中"></i>' : ''}</span><span class="r"><b class="${cls(x.y ? x.dv : x.c)}">${fmt(x.p, x.d)}</b>${chg(x)}</span><small>${x.tw ? `約台股 ${fmt(x.tw, x.tw >= 100 ? 0 : 1)} 元${Number.isFinite(x.pr) ? `，比台股${x.pr >= 0 ? '貴' : '便宜'} ${Math.abs(x.pr * 100).toFixed(1)}%` : ''}` : esc(x.note)}</small>${x.live ? '' : `<small>${when(x.t)}</small>`}</button>${sel === x.s ? chart(x) : ''}`;
    box.innerHTML = `<div class="wbar"><button class="wall" data-wall aria-expanded="${open}">🌏 世界股市 ${open ? '▴' : '▾'}</button>${K.map(x => `<button data-wk="${esc(x.s)}"><span class="muted">${esc(x.n)}</span> ${chg(x) || '—'}</button>`).join('')}</div>${open ? `<div class="wbox">${W.groups.map(g => `<h4>${esc(g.name)}</h4><div class="wgrid">${g.items.map(card).join('')}</div>`).join('')}<p class="muted small">紅漲綠跌；<i class="wdot" style="margin:0 2px"></i>＝正在交易。時間是台北時間，美股報價可能晚約 15 分鐘。只供參考，不影響買賣點。${W.stale ? '<br>行情來源忙碌，現在顯示的是稍早的數字。' : ''}</p></div>` : ''}`;
    const b = box.querySelector('.wbar'); if (b) b.scrollLeft = sx;
  }
  async function pick(s) { sel = s; draw(); if (!CH[s] || CH[s].err) { try { CH[s] = (await get('/api/world?s=' + encodeURIComponent(s))).rows; } catch (e) { CH[s] = { err: e.message || String(e) }; } if (sel === s) draw(); } }
  box.addEventListener('click', e => { const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.wall != null) { open = !open; if (!open) sel = null; draw(); if (open && Date.now() - last > 30e3) load(); }
    else if (t.dataset.wk) { open = true; pick(t.dataset.wk).then(() => { const c = box.querySelector('.wchart'); if (c) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }); }
    else if (t.dataset.ws) { if (sel === t.dataset.ws) { sel = null; draw(); } else pick(t.dataset.ws); }
    else if (t.dataset.wspan) { span = +t.dataset.wspan; draw(); } });
  box.addEventListener('pointermove', e => { const g = e.target.closest('[data-wsvg]'); if (!g || !CH[sel] || CH[sel].err) return; const L = CH[sel].slice(-span), r = g.getBoundingClientRect(), i = Math.max(0, Math.min(L.length - 1, Math.round((e.clientX - r.left) / r.width * (L.length - 1)))), x = i / Math.max(1, L.length - 1) * 600, l = g.querySelector('.wx'); l.setAttribute('x1', x); l.setAttribute('x2', x); const it = all().find(z => z.s === sel) || {}; box.querySelector('.wtip').textContent = `${L[i][0]}　${fmt(L[i][1], it.d)}`; });
  // 等今日頁登入好（window.__sb 由 auth.js 設定）再讀；展開或有市場在交易時每分鐘更新，其他時候 5 分鐘一次，頁面在背景不更新
  let n = 0; const first = setInterval(() => { if (sb()) { clearInterval(first); load(); } else if (++n > 120) clearInterval(first); }, 500);
  setInterval(() => { if (document.hidden || !sb()) return; const age = Date.now() - last; if (age > (open || all().some(x => x.live && x.k) ? 55e3 : 290e3)) load(); }, 60000);
})();
