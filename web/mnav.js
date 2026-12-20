// 全站導覽（共用，各頁的 <nav class="nav"> 由這裡畫）：今日｜雷達｜自選股｜模擬投資｜更多（個股走勢、個股把脈、歷史練習、操作回放、教學）
//   電腦：頁首 5 項，「更多」是下拉選單；手機：底部分頁列同樣 5 項，「更多」從下面拉出來。目前這一頁高亮。
//   「今日買點」頁（buy.html）已併進雷達的「今日買點」分頁，buy.html 只負責轉址，這裡把它算在雷達。
(function () {
  if (window.__mnav) return; window.__mnav = 1;
  let here = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index'; if (here === 'buy') here = 'radar';
  const demo = location.search.includes('demo') ? '?demo' : '';
  const MAIN = [['index', './' + demo, '今日', '今日', '🏠'], ['radar', 'radar.html', '雷達', '雷達', '📡'], ['watch', 'watch.html', '自選股', '自選', '⭐'], ['paper', 'paper.html', '模擬投資', '模擬', '🧪']];
  const MORE = [['chart', 'chart.html' + demo, '個股走勢', '📈'], ['pulse', 'pulse.html' + demo, '個股把脈', '🩺'], ['replay', 'replay.html', '歷史練習', '⏪'], ['playback', 'playback.html', '操作回放', '🎬'], ['help', 'help.html', '教學', '📖']];
  const cur = MORE.find(m => m[0] === here), isMore = !!cur;
  // 電腦版頁首
  const desk = () => document.querySelectorAll('header nav.nav').forEach(nv => {
    nv.innerHTML = MAIN.map(([k, h, t]) => `<a href="${h}" class="${k === here ? 'on' : ''}">${t}</a>`).join('') +
      `<span class="navmore"><button type="button" class="navmb${isMore ? ' on' : ''}" aria-haspopup="true" aria-expanded="false">${isMore ? '更多｜' + cur[2] : '更多'} ▾</button><span class="navdd hidden">${MORE.map(([k, h, t, i]) => `<a href="${h}" class="${k === here ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('')}</span></span>`;
    const b = nv.querySelector('.navmb'), dd = nv.querySelector('.navdd');
    b.onclick = e => { e.stopPropagation(); const open = dd.classList.toggle('hidden') === false; b.setAttribute('aria-expanded', open); };
    document.addEventListener('click', e => { if (!dd.contains(e.target)) { dd.classList.add('hidden'); b.setAttribute('aria-expanded', 'false'); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') dd.classList.add('hidden'); }); });
  desk();
  if (document.documentElement.classList.contains('embed')) return;
  // 手機底部分頁列
  const bar = document.createElement('nav'); bar.className = 'mtab';
  bar.innerHTML = MAIN.map(([k, h, , t, i]) => `<a href="${h}" class="${k === here ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('') + `<button class="${isMore ? 'on' : ''}" id="mtMore"><span>☰</span>${isMore ? cur[2] : '更多'}</button>`;
  const sheet = document.createElement('div'); sheet.className = 'msheet hidden';
  sheet.innerHTML = `<div class="msbox">${MORE.map(([k, h, t, i]) => `<a href="${h}" class="${k === here ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('')}<button id="msOut" class="ghost">登出</button><button id="msClose" class="ghost">關閉</button></div>`;
  const add = () => { document.body.appendChild(bar); document.body.appendChild(sheet); document.body.classList.add('hasmtab');
    bar.querySelector('#mtMore').onclick = () => sheet.classList.toggle('hidden');
    sheet.onclick = e => { if (e.target === sheet || e.target.id === 'msClose') sheet.classList.add('hidden'); };
    sheet.querySelector('#msOut').onclick = () => { const b = document.getElementById('logout'); if (b) b.click(); }; };
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();
// 手機的卡片式表格：把表頭文字貼到每一格前面（例如「收盤 55.9」），不會看不懂數字是什麼
(function () {
  const lab = () => document.querySelectorAll('table.mct').forEach(t => { if (t.dataset.l === String(t.rows.length)) return; const h = t.rows[0] ? [...t.rows[0].cells].map(c => c.textContent.trim()) : []; for (let i = 1; i < t.rows.length; i++) [...t.rows[i].cells].forEach((c, k) => { if (h[k] && !c.dataset.l) c.dataset.l = h[k]; }); t.dataset.l = String(t.rows.length); });
  const go = () => { lab(); new MutationObserver(() => { clearTimeout(go.t); go.t = setTimeout(lab, 80); }).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
})();
