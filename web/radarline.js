// 今日頁：一行大盤體質（放在下方「其他資訊與設定」最上面）（多空雷達的摘要），點了開雷達
(function () {
  const A = window.APP; if (!window.supabase || !A || !A.supabaseUrl) return;
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  const ST = [['多頭強', '#ef4444'], ['多頭整理', '#22d3ee'], ['空頭反彈', '#e040fb'], ['空頭', '#22c55e']];
  async function go() {
    const { data: s } = await sb.auth.getSession(); if (!s.session) return;
    const { data } = await sb.from('daily_plan_public').select('d,breadth:data->breadth').order('d', { ascending: false }).limit(1);
    const B = data && data[0] && data[0].breadth; if (!B || !B.length) return; const L = B[B.length - 1], P = B[B.length - 2]; const tot = L[1] + L[2] + L[3] + L[4];
    const el = document.createElement('a'); el.href = 'radar.html?tab=mkt'; el.className = 'radarline';
    el.innerHTML = `<b>大盤體質</b>${ST.map(([n, c], i) => `<span><i style="background:${c}"></i>${n} ${L[i + 1]}${P ? `<small>（${L[i + 1] - P[i + 1] >= 0 ? '+' : ''}${L[i + 1] - P[i + 1]}）</small>` : ''}</span>`).join('')}<span class="muted">多頭占 ${Math.round((L[1] + L[2]) / tot * 100)}%｜今天新轉多頭強 ${L[5]}、新轉空頭 ${L[6]} ›</span>`;
    if (document.querySelector('.radarline')) return; const slot = document.getElementById('radarSlot'); if (slot) { slot.appendChild(el); return; } /* 今日頁：放在下方折疊區最上面 */
    const st = document.getElementById('status'); if (st) st.after(el);
  }
  const run = () => setTimeout(() => go().catch(() => {}), 1500);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
