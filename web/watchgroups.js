// 多組自選股（自選股1、自選股2…）共用：偵測資料庫是否已升級、讀組別、「＋自選」時選要加到哪一組的小選單
// 資料庫還沒升級（watchlist 沒有 grp 欄位）時，一律退回原本的單一自選股，不報錯。
(function (G) {
  if (G.WatchGroups) return;
  const DEF = '自選股1', MAXLEN = 20;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 1) 偵測：一次查詢、結果記在記憶體。欄位不存在（PostgREST 42703／訊息提到 grp）＝舊表；網路之類的其他錯誤不記住，下次再試
  let det = null;
  function detect(sb) {
    if (det) return det;
    det = Promise.resolve(sb.from('watchlist').select('grp').limit(1)).then(({ error }) => {
      if (!error) return true;
      if (error.code === '42703' || /grp/i.test(error.message || '')) return false;
      det = null; return false;
    }, () => { det = null; return false; });
    return det;
  }
  // 組別順序：settings.watch_groups 在前，自選股列裡出現、但清單沒有的組接在後面；都沒有就是「自選股1」
  function groupsFrom(rows, saved) {
    const out = []; const push = g => { g = typeof g === 'string' ? g.trim() : ''; if (g && !out.includes(g)) out.push(g); };
    (Array.isArray(saved) ? saved : []).forEach(push); (rows || []).forEach(r => push(r.grp));
    if (!out.length) out.push(DEF); return out;
  }
  async function loadSaved(sb) { try { const { data, error } = await sb.from('settings').select('watch_groups').limit(1); if (error) return null; return data && data[0] ? data[0].watch_groups : null; } catch (e) { return null; } }
  async function saveGroups(sb, groups) {
    try { const { data: u } = await sb.auth.getUser(); const { error } = await sb.from('settings').upsert({ user_id: u.user.id, watch_groups: groups }); return error || null; } catch (e) { return e; }
  }
  // 新的一組預設名稱：自選股N（N＝還沒用過的最小數字）
  function nextName(groups) { for (let n = 1; ; n++) { const g = '自選股' + n; if (!groups.includes(g)) return g; } }
  function checkName(name, groups, self) {
    name = String(name || '').trim();
    if (!name) return { err: '名稱不能空白' };
    if (name.length > MAXLEN) return { err: `名稱最多 ${MAXLEN} 個字` };
    if (name !== self && groups.includes(name)) return { err: '已經有同名的一組' };
    return { name };
  }
  const label = gs => gs.length ? '已在 ' + (gs.length > 2 ? gs.slice(0, 2).join('、') + ` 等 ${gs.length} 組` : gs.join('、')) : '';

  // 2) 給雷達等頁面用：記住這個人的「代號 → 在哪幾組」（第一次用到才讀，加入後就地更新）
  let cache = null;
  async function state(sb) {
    if (cache) return cache;
    const multi = await detect(sb);
    if (!multi) { const { data } = await sb.from('watchlist').select('code'); cache = { multi, groups: [DEF], rows: (data || []).map(r => ({ code: r.code, grp: DEF })) }; return cache; }
    const [{ data }, saved] = await Promise.all([sb.from('watchlist').select('code,grp'), loadSaved(sb)]);
    const rows = data || []; cache = { multi, groups: groupsFrom(rows, saved), rows }; return cache;
  }
  async function where(sb, code) { const S = await state(sb); return S.groups.filter(g => S.rows.some(r => r.code === code && r.grp === g)); }
  // 按鈕上要顯示的字：沒加過「＋自選股」；加過「已在 自選股1」（舊表或只有一組時就是「已在自選股」）
  async function btnText(sb, code, plain) { const S = await state(sb); const gs = await where(sb, code); if (!gs.length) return plain || '＋ 加入自選股'; return S.multi && S.groups.length > 1 ? label(gs) : '已在自選股'; }
  // 是不是每一組都已經有這檔（這時候按鈕才變成不能按）
  async function inAll(sb, code) { const S = await state(sb); const gs = await where(sb, code); return gs.length >= S.groups.length; }

  // 3) 小選單：在按鈕下方（同頁、不換頁）
  let css = false, pop = null;
  function style() {
    if (css) return; css = true; const s = document.createElement('style');
    s.textContent = `.wgpop{position:absolute;z-index:300;min-width:200px;max-width:min(300px,92vw);background:var(--panel,#151f2c);border:1px solid #2b3b50;border-radius:12px;padding:6px;box-shadow:0 8px 28px rgba(0,0,0,.5);color:var(--text,#e2e8f0)}
.wgpop h4{margin:4px 8px 6px;font-size:13px;font-weight:600;color:var(--muted,#8391a3)}
.wgpop button{display:flex;width:100%;align-items:center;gap:8px;justify-content:space-between;background:transparent;border:0;color:inherit;padding:11px 10px;border-radius:8px;font-size:15px;text-align:left;cursor:pointer}
.wgpop button:hover:not(:disabled){background:#1e2b3b}.wgpop button:disabled{opacity:.55;cursor:default}.wgpop button small{color:var(--muted,#8391a3);font-size:12px;white-space:nowrap}
.wgpop button b{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wgpop button.danger b{color:#f87171}
.wgtabs{display:flex;gap:6px;overflow-x:auto;padding:2px 0 8px;scrollbar-width:none;-webkit-overflow-scrolling:touch}.wgtabs::-webkit-scrollbar{display:none}
.wgtabs button{flex:0 0 auto;white-space:nowrap;padding:7px 12px;border-radius:999px;font-size:14px;background:transparent;color:var(--muted,#8391a3);border:1px solid var(--line,#1f2b3a);font-weight:400}
.wgtabs button.on{color:var(--text,#e2e8f0);background:#1e2b3b;border-color:#2f6f6a;font-weight:600}.wgtabs button.on i{font-style:normal;margin-left:4px;color:var(--muted,#8391a3);font-size:12px}
.wgtabs button.wgadd{padding:7px 12px;color:var(--accent,#5eead4)}
.wgnote{margin:0 0 8px}
.wgedit{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px;padding:8px;border:1px solid var(--line,#1f2b3a);border-radius:10px;background:#0f1824}
.wgedit input{flex:1 1 150px;min-width:0;padding:8px 10px;font-size:16px}.wgedit .wgerr{flex-basis:100%;color:#f87171;font-size:12px;margin:0}
.wgedit button{padding:8px 12px}`;
    document.head.appendChild(s);
  }
  // 關掉選單（點選單外面、或又開了另一個）＝取消
  function closePop() { if (!pop) return; pop.remove(); pop = null; document.removeEventListener('click', outside, true); const cb = outside.cb; outside.cb = null; if (cb) cb(null); }
  function outside(e) { if (pop && !pop.contains(e.target)) { e.stopPropagation(); e.preventDefault(); closePop(); } }
  function menu(anchor, title, items) { // items: [{t, sub, disabled, cls}] → Promise<index|null>
    style(); closePop();
    return new Promise(res => {
      pop = document.createElement('div'); pop.className = 'wgpop'; pop.setAttribute('role', 'menu');
      pop.innerHTML = `<h4>${esc(title)}</h4>` + items.map((x, i) => `<button type="button" role="menuitem" data-i="${i}" ${x.cls ? `class="${esc(x.cls)}"` : ''} ${x.disabled ? 'disabled' : ''}><b>${esc(x.t)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</button>`).join('');
      document.body.appendChild(pop);
      const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, vw = document.documentElement.clientWidth;
      const left = Math.max(8, Math.min(r.right - w, vw - w - 8)); let top = r.bottom + 6;
      if (r.bottom + pop.offsetHeight + 8 > innerHeight && r.top - pop.offsetHeight - 6 > 0) top = r.top - pop.offsetHeight - 6;
      pop.style.left = (left + scrollX) + 'px'; pop.style.top = (top + scrollY) + 'px';
      pop.addEventListener('click', e => { e.stopPropagation(); const b = e.target.closest('button[data-i]'); if (!b || b.disabled) return; outside.cb = null; closePop(); res(+b.dataset.i); });
      outside.cb = res; setTimeout(() => document.addEventListener('click', outside, true), 0);
    });
  }
  // 加入自選：舊表或只有一組 → 直接加；有多組 → 跳小選單選組。回傳 { ok, groups（加完後在哪幾組）, text（按鈕該顯示的字）, all（每組都有了）, err, cancel }
  async function add(sb, code, name, anchor) {
    const S = await state(sb); let grp = S.groups[0];
    if (S.multi && S.groups.length > 1) {
      const have = await where(sb, code);
      const i = await menu(anchor, '加入哪一組？', S.groups.map(g => ({ t: g, sub: have.includes(g) ? '✓ 已在這組' : '', disabled: have.includes(g) })));
      if (i == null) return { ok: false, cancel: true, text: await btnText(sb, code) };
      grp = S.groups[i];
    }
    const row = S.multi ? { code, name: name || '', grp } : { code, name: name || '' };
    const { error } = await sb.from('watchlist').insert(row);
    if (error && !/duplicate/i.test(error.message || '')) return { ok: false, err: error.message, text: '加入失敗' };
    if (!S.rows.some(r => r.code === code && r.grp === grp)) S.rows.push({ code, grp });
    const gs = await where(sb, code);
    return { ok: true, groups: gs, grp, text: await btnText(sb, code), all: gs.length >= S.groups.length };
  }
  function reset() { cache = null; }
  G.WatchGroups = { DEF, MAXLEN, detect, groupsFrom, loadSaved, saveGroups, nextName, checkName, label, state, where, btnText, inAll, add, menu, closePop, style, reset, esc };
})(window);
