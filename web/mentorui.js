// 今日操作頁：導師模式（股脈祕法）
// 學員登記持股（下面的「持股登記」）和現金，打開導師模式；每天收盤後導師用 Telegram 說明天開盤買賣什麼，按「已照做」就自動登記。
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = v => Number.isFinite(+v) ? (+v).toLocaleString('zh-TW', { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 }) : '—';
  const lot = sh => sh >= 1000 ? `${Math.floor(sh / 1000)} 張${sh % 1000 ? ` ${sh % 1000} 股` : ''}` : `${sh} 股（零股）`;
  const ST = { pending: '等你回覆', done: '已照做', skip: '沒做', expired: '已過期', nochase: '跳空太多不追' };
  let sb = null;
  async function init(client) { sb = client; if (!sb || !$('#mentor')) return; await render();
    window.addEventListener('mentorcash', e => { if (!e.detail || e.detail.src !== 'mentor') render(); }); } // 頁首「總資產」改了帳戶現金：這裡的現金欄同步
  async function render() {
    const box = $('#mentor'); const { data: u } = await sb.auth.getUser(); const uid = u && u.user && u.user.id; if (!uid) return;
    const s = (await sb.from('settings').select('mentor,cash,tg_chat_id').eq('user_id', uid).maybeSingle()).data || {};
    const A = (await sb.from('mentor_actions').select('*').order('plan_d', { ascending: false }).order('id').limit(30)).data || [];
    const E = (await sb.from('mentor_equity').select('d,equity').order('d', { ascending: false }).limit(1)).data || [];
    const last = A.length ? A[0].plan_d : null, cur = A.filter(a => a.plan_d === last);
    const cash = s.cash == null ? '' : s.cash; // 帳戶現金（和頁首「總資產」的現金同一個值）；沒設定就留空，不用 capital 推算
    box.innerHTML = `<p>打開以後，導師每天收盤後照<b>突破新高＋急跌買大盤</b>看你的持股和現金，用 Telegram 告訴你明天開盤要賣什麼、買什麼、買幾股；你按「已照做」就會用開盤價自動登記到持股、更新現金。</p>
      <div class="pbfilt"><label class="chk"><input type="checkbox" id="mOn" ${s.mentor ? 'checked' : ''}> 開啟導師模式</label>
      <label>帳戶現金（元）<input id="mCash" type="number" min="0" step="1000" value="${esc(cash)}" placeholder="還沒設定" style="width:10em"></label><button id="mSave" class="small">儲存</button><span id="mMsg" class="small muted"></span></div>
      <p class="small muted">帳戶現金和頁首「總資產」裡的現金是同一個值，改哪裡都可以；每檔股數照（現金＋持股市值）的 1/10 算，而且不超過可用現金。</p>
      ${s.cash == null ? '<p class="warnbox small">還沒填帳戶現金：開盤的單（急跌買進、突破買點）算不出要買幾股。填好按「儲存」。</p>' : ''}
      ${s.tg_chat_id ? '' : '<p class="warnbox small">還沒綁定 Telegram，導師沒辦法通知你。請先在下面的「Telegram 提醒」綁定。</p>'}
      <ul class="small muted"><li>持股請在下面的「持股登記」或「截圖匯入持股」登記好，導師會一起管。</li><li>賣：月線跌破季線；買進後最高賺過 30% 的，K 棒連 2 天多頭整理（多頭轉弱）；最高賺過 50% 的，連 2 天收盤低於 20 日線、K 棒不是多頭強；大盤跌破 120 日線 3% 全部賣。</li><li>空出來的名額，照突破新高名單補到 10 檔，每檔總資產的 1/10，可以買零股。用<b>限價（昨收 +6%）</b>掛單：開盤跳太高就不追，導師 9 點多會通知、換下一檔。</li><li>成交後在 Telegram 按「買到了」，或「成交在別的價格」直接回覆成交價；沒買到就按「沒買到」。</li><li>賣點以<b>收盤</b>為準：盤中跌破只是提醒，不要急著賣（回測顯示盤中一碰到就賣，成績會差很多），收盤確認後隔天開盤賣。</li><li>提醒時間：收盤後（約 17:40，資料晚到會在 21:45 補送）、早上 8:45、盤中持股跌破季線價、週五附每週成績。</li></ul>
      ${E.length ? `<p class="small">導師估的總資產（${esc(E[0].d)}）：<b>${fmt(E[0].equity)}</b> 元</p>` : ''}
      ${cur.length ? `<h4>${esc(last)} 收盤後的建議</h4><div class="scroll"><table class="tbl mct"><tr><th>動作</th><th>股票</th><th>股數</th><th>原因</th><th>狀態</th></tr>${cur.map(a => `<tr class="${a.kind === 'buy' ? 'rowbuy' : 'rowsell'}"><td>${a.kind === 'buy' ? '買' : '賣'}</td><td>${esc(a.name)} ${esc(a.code)}</td><td>${lot(a.shares)}${a.limit_price ? `<br><span class="muted small">限價 ${fmt(a.limit_price)}</span>` : ''}${a.fill_price ? `<br><span class="small">成交 ${fmt(a.fill_price)}</span>` : ''}</td><td class="small">${esc(a.why)}</td><td class="small">${a.status === 'pending' ? `<button class="small" data-ma="${a.id}" data-v="done">已照做</button> <button class="ghost small" data-ma="${a.id}" data-v="skip">沒做</button>` : esc(ST[a.status] || a.status) + (a.applied ? `（${fmt(a.price)}）` : a.status === 'done' ? '（開盤後登記）' : '')}</td></tr>`).join('')}</table></div>` : (s.mentor ? '<p class="muted small">導師的第一份建議會在下一次收盤後送出。</p>' : '')}`;
    $('#mSave').onclick = async () => { const v = $('#mCash').value === '' ? null : +$('#mCash').value; const { error } = await sb.from('settings').upsert({ user_id: uid, mentor: $('#mOn').checked, cash: v }, { onConflict: 'user_id' });
      if (error) { $('#mMsg').textContent = '儲存失敗：' + error.message; return; }
      window.dispatchEvent(new CustomEvent('mentorcash', { detail: { cash: v, src: 'mentor' } })); await render(); const m = $('#mMsg'); if (m) m.textContent = '已儲存，開盤的單重新計算中…'; };
    document.querySelectorAll('[data-ma]').forEach(b => b.onclick = async () => { await sb.from('mentor_actions').update({ status: b.dataset.v }).eq('id', +b.dataset.ma); render(); });
  }
  window.MentorUI = { init };
})();
