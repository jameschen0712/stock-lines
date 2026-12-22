// 今日操作頁頂端：盤前快報（夜盤、美股、ADR、預估開盤）＋今天的持股功課＋盤前觀察名單＋自選股昨天的變化
// 今日頁下方折疊區；09:00 前標題列寫夜盤方向，點開看全部。
(function () {
  const A = window.APP; if (!window.supabase || !A || !A.supabaseUrl) return;
  const sb = window.supabase.createClient(A.supabaseUrl, A.supabaseAnonKey);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (v, d) => Number.isFinite(v) ? v.toLocaleString('zh-TW', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2) }) : '—';
  const pct = (v, d = 2) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const cls = v => v > 0 ? 'upc' : v < 0 ? 'dnc' : '';
  const ST = ['多頭強', '多頭整理', '空頭反彈', '空頭'], SC = ['#ef4444', '#22d3ee', '#e040fb', '#22c55e'];
  const tag = s => s == null ? '' : `<span class="tag" style="background:${SC[s]};color:#fff">${ST[s]}</span>`;
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return { date: t.slice(0, 10), hm: t.slice(11, 16), dow: new Date(Date.now() + 8 * 3600e3).getUTCDay() }; };
  const af = async (s, path) => { const r = await fetch(path, { headers: { Authorization: 'Bearer ' + s.access_token } }); const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || r.status); return j; };

  async function go() {
    const { data: ss } = await sb.auth.getSession(); const s = ss.session; if (!s) return;
    let box = document.getElementById('preBlock');
    if (!box) { box = document.createElement('section'); box.className = 'block'; box.id = 'preBlock'; const slot = document.getElementById('preSlot'), b = document.getElementById('briefBlock'); if (slot) slot.appendChild(box); else if (b) b.before(box); else return; }
    const t = now(); const pre = t.dow > 0 && t.dow < 6 && t.hm < '09:00';
    // 收合著的時候只需要標題列那一句（夜盤）：全市場清單（約 250 KB）、自選股等點開才讀
    const old = box.querySelector('details'), open = !!(old && old.open);
    const [M, plan, wl = [], pulse] = await Promise.all([
      af(s, '/api/premarket').catch(() => null), ...(!open ? [] : [
      sb.from('daily_plan_public').select('d,scan:data->scan').order('d', { ascending: false }).limit(1).then(r => r.data && r.data[0]).catch(() => null),
      sb.from('watchlist').select('code,name').then(r => { const m = new Map(); for (const w of r.data || []) if (!m.has(w.code)) m.set(w.code, w); return [...m.values()]; }).catch(() => []), // 多組自選股：所有組合併、同代號只算一次
      (window.pulseShared ? window.pulseShared() : af(s, '/api/pulse')).catch(() => null)])]); // 把脈：和今日頁上面用同一份，不另外打一次
    const q = (M && M.q) || {};
    // 1) 市場
    const f = q.fut; const night = f && f.chg;
    const dir = !Number.isFinite(night) ? '' : Math.abs(night) < 0.005 ? '夜盤變動不大，開盤大概在平盤附近' : night > 0 ? '開盤大概會<b class="upc">開高</b>' : '開盤大概會<b class="dnc">開低</b>';
    const us = [['費半', 'sox'], ['那斯達克', 'nas'], ['道瓊', 'dji'], ['台積電 ADR', 'tsm']].map(([n, k]) => `<span>${n} <b class="${cls(q[k] && q[k].chg)}">${pct(q[k] && q[k].chg)}</b></span>`).join('');
    const mkt = f ? (pre ? `<p class="prem">台指期夜盤 <b>${fmt(f.price, 0)}</b>（<b class="${cls(night)}">${pct(night)}</b>）→ ${dir}${M.estOpen ? `，加權約 <b>${fmt(M.estOpen, 0)}</b>（昨收 ${fmt(M.ixPrev, 0)}）` : ''}。</p>` : `<p class="prem">已開盤：台指期目前 <b>${fmt(f.price, 0)}</b>（<b class="${cls(night)}">${pct(night)}</b>）。盤前的夜盤數字只在 09:00 前顯示。</p>`) + `
      <p class="preus">昨晚美股：${us}${q.fx && q.fx.price ? `<span>美元兌台幣 <b>${q.fx.price.toFixed(3)}</b></span>` : ''}</p>
      <p class="muted small">過去兩年（488 個交易日）：夜盤漲跌超過 0.5% 時，加權開盤 98% 同方向，開盤點位誤差約 0.2%；費半漲跌超過 1% 時開盤同方向 86%。<b>但開盤之後會漲還是跌，跟夜盤無關（約一半一半）</b>——開高不代表會收高，不要因為開高就追。</p>` : '<p class="muted">夜盤和美股行情讀取失敗。</p>';
    // 2) 持股功課
    const cards = ((pulse && pulse.cards) || []).filter(c => !c.error && c.hold);
    const KEYS = { m60: '季線（收盤跌破＝祕法賣點）', lo20: '防守價（近 20 日低點）', m20: '20 日線', stop: '停損', cost: '成本' };
    const hold = cards.length ? `<div class="scroll"><table class="tbl"><tr><th>持股</th><th>昨收／現價</th><th>今天要注意的價位</th></tr>${cards.map(c => `<tr><td><a href="pulse.html#${esc(c.code)}">${esc(c.name)} ${esc(c.code)}</a></td><td>${fmt(c.price)}</td><td>${(c.levels || []).filter(l => KEYS[l.key]).map(l => `${KEYS[l.key]} <b>${fmt(l.price)}</b>（${pct(l.dist, 1)}）`).join('<br>') || '—'}</td></tr>`).join('')}</table></div>` : '<p class="muted small">沒有登記持股。</p>';
    const S = (plan && plan.scan) || []; const byCode = Object.fromEntries(S.map(r => [r[0], r]));
    // 4) 自選股昨天的變化
    const chg = wl.map(w => byCode[w.code]).filter(r => r && r[6] !== r[7]);
    const wlh = wl.length ? (chg.length ? chg.map(r => `<div class="prew"><a href="chart.html#${esc(r[0])}">${esc(r[1])} ${esc(r[0])}</a> ${tag(r[7])} → ${tag(r[6])} <span class="${cls(r[5])}">${pct(r[5])}</span></div>`).join('') : '<p class="muted small">自選股昨天都沒有換顏色。</p>') : '<p class="muted small">還沒有自選股。</p>';
    const body = !open ? `${mkt}<p class="muted small">持股功課、自選股變化讀取中…</p>` : `${mkt}
      <h3>今天的持股功課</h3>${hold}
      <h3>自選股昨天的變化</h3>${wlh}`;
    // 今日頁整併後一律收合（放在下方折疊區）；盤前在標題列直接寫夜盤方向，不用點開也看得到重點
    const keep = box.querySelector('details'), wasOpen = !!(keep && keep.open);
    box.innerHTML = `<details${wasOpen ? ' open' : ''}><summary><b>🌅 盤前快報</b> <span class="muted small">${pre && f && Number.isFinite(night) ? `夜盤 ${pct(night)}，${dir.replace(/<[^>]+>/g, '')}｜${t.hm} 更新` : '今天早上的夜盤、美股、持股功課'}</span></summary>${body}</details>`;
    if (!open) box.querySelector('details').addEventListener('toggle', e => { if (e.target.open) go().catch(() => {}); }, { once: true });
  }
  const run = () => setTimeout(() => go().catch(() => {}), 800);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
  // 盤前每 2 分鐘更新（夜盤和試撮會一直變）
  setInterval(() => { const t = now(); if (!document.hidden && t.dow > 0 && t.dow < 6 && t.hm >= '07:00' && t.hm < '09:01') go().catch(() => {}); }, 120000);
})();
