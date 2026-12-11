// 手機：底部分頁列（常用 4 個＋「更多」），上方的橫向選單在手機上收起來
(function () {
  if (window.__mnav) return; window.__mnav = 1;
  const here = (location.pathname.split('/').pop() || 'index.html').replace(/\.html$/, '') || 'index';
  const demo = location.search.includes('demo') ? '?demo' : '';
  const MAIN = [['index', './' + demo, '今日', '🏠'], ['buy', 'buy.html', '買賣點', '🎯'], ['watch', 'watch.html', '自選', '⭐'], ['replay', 'replay.html', '練習', '⏪']];
  const MORE = [['paper', 'paper.html', '模擬投資', '🧪'], ['chart', 'chart.html' + demo, '個股走勢', '📈'], ['pulse', 'pulse.html' + demo, '個股把脈', '🩺'], ['help', 'help.html', '教學', '📖']];
  const isMore = MORE.some(m => m[0] === here);
  const bar = document.createElement('nav'); bar.className = 'mtab';
  bar.innerHTML = MAIN.map(([k, h, t, i]) => `<a href="${h}" class="${k === here ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('') + `<button class="${isMore ? 'on' : ''}" id="mtMore"><span>☰</span>${isMore ? (MORE.find(m => m[0] === here) || [])[2] : '更多'}</button>`;
  const sheet = document.createElement('div'); sheet.className = 'msheet hidden';
  sheet.innerHTML = `<div class="msbox">${MORE.map(([k, h, t, i]) => `<a href="${h}" class="${k === here ? 'on' : ''}"><span>${i}</span>${t}</a>`).join('')}<button id="msOut" class="ghost">登出</button><button id="msClose" class="ghost">關閉</button></div>`;
  const add = () => { document.body.appendChild(bar); document.body.appendChild(sheet); document.body.classList.add('hasmtab');
    bar.querySelector('#mtMore').onclick = () => sheet.classList.toggle('hidden');
    sheet.onclick = e => { if (e.target === sheet || e.target.id === 'msClose') sheet.classList.add('hidden'); };
    sheet.querySelector('#msOut').onclick = () => { const b = document.getElementById('logout'); if (b) b.click(); }; };
  if (document.body) add(); else document.addEventListener('DOMContentLoaded', add);
})();
