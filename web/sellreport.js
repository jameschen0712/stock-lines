// 回報賣出（今日頁，真實持股）：一次勾多檔，填賣掉幾股、成交價、日期 → 持股標成已賣出（賣一部分就拆成兩筆）、賣得的錢加進帳戶現金
//   同一檔有好幾筆買進：先賣最早買的。導師在 Telegram 還沒處理的「賣出」建議一併標成已登記，之後不會再重複扣股數、加現金
//   plan()、fee() 是純計算（tools/test_sellreport.mjs）；存檔有一步失敗就把前面做的全部還原
(function (G) {
  const fee = (code, amt) => Math.max(1, Math.round(amt * 0.001425)) + Math.round(amt * (/^00/.test(code) ? 0.001 : 0.003)); // 手續費＋證交稅（ETF 0.1%、股票 0.3%）；手續費不算折扣
  // pos：沒賣掉的持股列；items：[{ code, shares, price }] → { ops:[{ id, all, sell, left, row, price }], net, pnl }；股數不對就丟錯
  function plan(pos, items) {
    const ops = []; let net = 0, pnl = 0;
    for (const it of items) { const L = pos.filter(p => p.code === it.code && !p.sell_date).sort((a, b) => String(a.buy_date).localeCompare(String(b.buy_date)) || a.id - b.id), have = L.reduce((a, p) => a + +p.shares, 0), nm = (L[0] && L[0].name) || it.code;
      if (!(Number.isInteger(it.shares) && it.shares > 0)) throw new Error(`${nm}：股數要填 1 以上的整數`); if (it.shares > have) throw new Error(`${nm}：只有 ${have} 股，不能賣 ${it.shares} 股`); if (!(it.price > 0)) throw new Error(`${nm}：請填成交價`);
      const amt = it.shares * it.price, f = fee(it.code, amt); net += amt - f; pnl -= f; let left = it.shares;
      for (const p of L) { if (!left) break; const n = Math.min(left, +p.shares); left -= n; pnl += (it.price - +p.buy_price) * n; ops.push({ id: p.id, all: n === +p.shares, sell: n, left: +p.shares - n, had: +p.shares, row: p, price: it.price }); } }
    return { ops, net: Math.round(net), pnl: Math.round(pnl) };
  }
  // 真的寫入。S：{ upd(id, 改的欄位), add(列)→id, del(id), setCash(v), acts(codes)→[{id,code,status,applied,price}], updAct(id, 欄位) }；回傳 undo()
  async function commit(S, ops, date, cash) {
    const back = [], undo = async () => { while (back.length) { await back[back.length - 1](); back.pop(); } };
    try {
      for (const o of ops) {
        if (o.all) { await S.upd(o.id, { sell_date: date, sell_price: o.price }); back.push(() => S.upd(o.id, { sell_date: null, sell_price: null })); }
        else { await S.upd(o.id, { shares: o.left }); back.push(() => S.upd(o.id, { shares: o.had }));
          const r = o.row, id = await S.add({ code: r.code, name: r.name, rule: r.rule, buy_date: r.buy_date, buy_price: r.buy_price, shares: o.sell, tp: r.tp, max_days: r.max_days, note: r.note, sell_date: date, sell_price: o.price }); back.push(() => S.del(id)); } }
      const px = Object.fromEntries(ops.map(o => [o.row.code, o.price]));
      for (const a of await S.acts(Object.keys(px))) { await S.updAct(a.id, { status: 'done', applied: true, price: px[a.code] }); back.push(() => S.updAct(a.id, { status: a.status, applied: a.applied, price: a.price })); }
      if (cash && cash.to !== cash.from) { await S.setCash(cash.to); back.push(() => S.setCash(cash.from)); }
    } catch (e) { try { await undo(); } catch (e2) { throw new Error(`${e.message || e}；而且沒辦法完全還原，請到「持股登記」檢查`); } throw e; }
    return undo;
  }
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), fmt = v => Math.round(v).toLocaleString('zh-TW'), sg = v => (v > 0 ? '+' : '') + fmt(v);
  // O：{ pos(), price(code), name(code), today(), cash(), store, after(cash) }；only：只先勾這一檔
  let BUSY = false;
  function open(O, only) {
    if (document.querySelector('.vtmodal')) return; const P = O.pos().filter(p => !p.sell_date), codes = [...new Set(P.map(p => p.code))]; if (!codes.length) return;
    const have = c => P.filter(p => p.code === c).reduce((a, p) => a + +p.shares, 0), c0 = O.cash(); const d = document.createElement('div'); d.className = 'vtmodal';
    d.innerHTML = `<div class="vtbox vtwide srbox" role="dialog" aria-modal="true" aria-label="回報賣出"><h3>回報賣出（真實持股）</h3><div class="vtbody">
      <p class="small muted">勾你已經賣掉的，股數和成交價改成券商的數字。這裡只是記錄，不會替你下單。</p>
      ${codes.length > 1 ? '<p><button type="button" class="ghost small" data-srall>全部勾選</button></p>' : ''}
      ${codes.map(c => { const px = O.price(c); return `<div class="srrow" data-c="${esc(c)}"><label class="srn"><input type="checkbox"${c === only || codes.length === 1 ? ' checked' : ''}> <b>${esc(O.name(c))}</b> <span class="cd">${esc(c)}</span><br><span class="muted small">持有 ${have(c).toLocaleString('zh-TW')} 股</span></label>
        <label class="small">賣掉幾股<input data-s type="number" inputmode="numeric" min="1" step="1" max="${have(c)}" value="${have(c)}"></label><label class="small">成交價<input data-p type="number" inputmode="decimal" min="0" step="0.01" value="${px > 0 ? px : ''}"></label></div>`; }).join('')}
      <p><label>賣出日期 <input id="srDate" type="date" max="${O.today()}" value="${O.today()}"></label></p>
      ${c0 == null ? '<p class="small muted">你還沒填帳戶現金，所以這次不會更新現金；存好後可以點頁首「總資產」填。</p>' : `<p><label><input id="srCash" type="checkbox" checked> 賣得的錢加進帳戶現金（目前 ${fmt(c0)} 元）</label></p>`}
      <p id="srSum" class="srsum" aria-live="polite"></p><p id="srErr" class="err" role="alert"></p></div><div class="vtbtns"><button class="ghost" data-x>取消</button><button data-ok>確定回報</button></div></div>`;
    const q = s => d.querySelector(s), rows = [...d.querySelectorAll('.srrow')], on = r => r.querySelector('input[type=checkbox]');
    const items = () => rows.filter(r => on(r).checked).map(r => ({ code: r.dataset.c, shares: +r.querySelector('[data-s]').value, price: +r.querySelector('[data-p]').value }));
    const calc = () => { const it = items(); rows.forEach(r => r.classList.toggle('on', on(r).checked)); q('[data-ok]').disabled = !it.length || BUSY; q('#srErr').textContent = ''; if (!it.length) { q('#srSum').textContent = '還沒勾選'; return null; }
      try { const R = plan(P, it), up = q('#srCash') && q('#srCash').checked; q('#srSum').innerHTML = `${it.length} 檔，扣手續費和稅後約收回 <b>${fmt(R.net)}</b> 元，實現損益約 <b class="${R.pnl > 0 ? 'upc' : R.pnl < 0 ? 'dnc' : ''}">${sg(R.pnl)}</b> 元${up ? `；帳戶現金 ${fmt(c0)} → <b>${fmt(c0 + R.net)}</b>` : ''}`; return R; } catch (e) { q('#srSum').textContent = ''; q('#srErr').textContent = e.message; q('[data-ok]').disabled = true; return null; } };
    const close = () => { if (BUSY) return; d.remove(); document.removeEventListener('keydown', key); }, key = e => { if (e.key === 'Escape') close(); };
    d.addEventListener('input', e => { const r = e.target.closest('.srrow'); if (r && e.target.type === 'number') on(r).checked = true; calc(); });
    d.onclick = async e => { if (e.target === d || e.target.closest('[data-x]')) return close(); if (e.target.closest('[data-srall]')) { const a = rows.every(r => on(r).checked); rows.forEach(r => { on(r).checked = !a; }); calc(); return; }
      if (!e.target.closest('[data-ok]') || BUSY) return; const R = calc(); if (!R) return; const date = q('#srDate').value; if (!date || date > O.today()) { q('#srErr').textContent = '請填賣出日期（不能是未來）'; return; }
      const early = R.ops.find(o => o.row.buy_date > date); if (early) { q('#srErr').textContent = `${O.name(early.row.code)}：賣出日期比買進日期 ${early.row.buy_date} 還早`; return; }
      BUSY = true; q('[data-ok]').disabled = true; q('[data-ok]').textContent = '儲存中…'; const cash = q('#srCash') && q('#srCash').checked ? { from: c0, to: Math.max(0, Math.round(c0 + R.net)) } : null;
      try { const undo = await commit(O.store, R.ops, date, cash); BUSY = false; close(); const n = new Set(R.ops.map(o => o.row.code)).size; bar(`已登記賣出 ${n} 檔${cash ? `，帳戶現金 ${fmt(cash.to)} 元` : ''}`, async () => { await undo(); await O.after(cash ? cash.from : undefined); }); await O.after(cash ? cash.to : undefined); }
      catch (err) { BUSY = false; if (d.isConnected) { q('[data-ok]').textContent = '確定回報'; calc(); q('#srErr').textContent = '儲存失敗，沒有任何變更：' + (err.message || err); } } };
    document.addEventListener('keydown', key); document.body.appendChild(d); calc(); (codes.length > 1 ? q('[data-srall]') : q('[data-p]')).focus();
  }
  function bar(text, undo) { const old = document.getElementById('srBar'); if (old) old.remove(); const b = document.createElement('div'); b.id = 'srBar'; b.className = 'srbar'; b.setAttribute('role', 'status'); b.innerHTML = `<span>✅ ${esc(text)}</span><button class="ghost small" data-u>復原</button><button class="ghost small" data-c aria-label="關閉">✕</button>`;
    b.querySelector('[data-c]').onclick = () => b.remove(); b.querySelector('[data-u]').onclick = async e => { e.target.disabled = true; e.target.textContent = '復原中…'; try { await undo(); b.querySelector('span').textContent = '已復原，持股和現金都改回來了'; e.target.remove(); } catch (err) { b.querySelector('span').textContent = '復原失敗：' + (err.message || err); e.target.disabled = false; e.target.textContent = '再試一次'; } };
    document.body.appendChild(b); }
  const btn = (code, n) => code ? `<button type="button" class="ghost small" data-sellrep="${esc(code)}">回報賣出</button>` : `<p class="srtop" data-n="${n}"><button type="button" data-sellrep="">💰 回報賣出</button> <span class="muted small">已經在券商賣掉的，在這裡登記（持有 ${n} 檔）</span></p>`;
  const api = { fee, plan, commit, open, btn }; if (typeof module !== 'undefined' && module.exports) module.exports = api; else G.SellReport = api;
})(typeof window !== 'undefined' ? window : globalThis);
