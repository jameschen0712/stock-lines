// 「開盤的單」的文字與格式（標題、底部小字、標籤、Telegram 文字）。**這裡沒有任何判斷**：
//   要賣、要買、轉成急跌持股、只當參考，全部由 shared/advice.js 的 mentor() 算好（網站和 Telegram 同一份），這裡只負責排成文字。
import { lot, SLOTS } from './mentor.js';
import './highbuy.js';
const HB = globalThis.HighBuy; // 高檔買點的字（shared/highbuy.js）

const WD = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const dow = d => new Date(d + 'T00:00:00Z').getUTCDay();
// 數字格式：toLocaleString 每次都要重建格式器（很慢）；先建好兩個（和 toLocaleString('zh-TW', 同樣選項) 的結果相同）
const NF0 = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 }), NF2 = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const fmt = v => Number.isFinite(+v) ? (Math.abs(v) >= 1000 ? NF0 : NF2).format(+v) : '—';
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const SITE = 'https://stock-lines.pages.dev';
const MAXLIST = 30;

// 卡片底部小字（網站）／Telegram 的精簡版；收盤漲停買點的提醒
export const FOOT = '照規則，這些單是隔天開盤成交（可以前一晚掛預約單）。回測測過訊號當天就買賣：年化少 2～7 個百分點以上，不建議。開盤沒辦法下單的話，隔天中午到收盤前再買賣是可接受的替代做法，但要守三條：先賣後買、賣出的錢當天就拿去買；「大盤全賣」和「急跌買進」的進出場還是要在開盤做；中午已經漲停買不到就放棄、不要隔天追（這種情況越多，成績越會低於回測）。這是照規則算出來的提示，不是針對你個人的投資建議。';
export const FOOT_TG = '照規則是隔天開盤成交（可以前一晚掛預約單）；訊號當天就買賣，回測年化少 2～7 個百分點以上，不建議。開盤沒辦法下單，隔天中午到收盤前再做也可以（先賣後買；大盤全賣和急跌買進還是要開盤做；中午已漲停就放棄）。照規則算的提示，不是投資建議。';
export const LU_NOTE = '收盤漲停的買點，隔天開盤平均再跳空約 2.5%～2.9%，約 7% 開盤就漲停買不到（2016–2026 回測）。';
export const INEXACT = '這份計畫資料還沒有週三線、新股和「買點是不是今天才出現」的資料，下一次收盤更新後會補上；收盤漲停是用漲幅 9.5% 以上估的。';

// 計畫日的下一個平日（國定假日這裡判斷不出來）
export function nextOpen(d) { let t = Date.parse(d + 'T00:00:00Z'); do { t += 864e5; } while ([0, 6].includes(new Date(t).getUTCDay()));
  const n = new Date(t).toISOString().slice(0, 10); return { d: n, md: md(n), wd: WD[dow(n)], tomorrow: Date.parse(n) - Date.parse(d) === 864e5 }; }

// 標題依時間變化。d 計畫日（最新收盤）、next 是 nextOpen(d)、now { date, hm }（台北）、closed 今天是平日但休市（查得到才給）
//   回傳 { title, sub, note, day }：day 是內文要用的「明天／今天／下一個交易日」。
//   **web/ordui.js 的 ordTitle 是同一份（網頁讀不到 shared/），改的時候兩邊一起改。**
export function titleOf(d, next, now, closed) {
  const m = md(d), isWk = x => dow(x) > 0 && dow(x) < 6, nx = `（${next.md} ${next.wd}）`, by = `照 ${m} 收盤算的`;
  if (now.date <= d) return next.tomorrow ? { title: `明天${nx}開盤的單`, sub: by, day: '明天' } : { title: `下一個交易日${nx}開盤的單`, sub: by, day: '下一個交易日' };
  let gap = 0; for (let t = Date.parse(d + 'T00:00:00Z') + 864e5; t < Date.parse(now.date + 'T00:00:00Z'); t += 864e5) if (isWk(new Date(t).toISOString().slice(0, 10))) gap++;
  if (gap > 0) return { title: `收盤更新落後了，下面還是照 ${m} 收盤算的`, note: '中間如果不是連假，代表收盤資料沒有更新，這張單可能已經過期。', day: '下一個交易日' };
  if (!isWk(now.date)) return { title: `下一個交易日${nx}開盤的單`, sub: by, day: '下一個交易日' };
  if (closed) return { title: '下一個交易日開盤的單', sub: by, day: '下一個交易日' };
  if (now.hm < '09:00') return { title: `今天（${md(now.date)} ${WD[dow(now.date)]}）開盤的單`, sub: by, day: '今天' };
  if (now.hm < '14:30') return { title: `今天開盤的單（${by}）`, note: '盤中出現的新買點、賣點要等收盤確認，確認後這裡會更新成明天的單。', day: '今天' };
  return { title: `今天的收盤更新還沒完成，下面還是照 ${m} 收盤算的`, note: '收盤更新完成後（約 17:00～19:30），這裡會換成明天開盤的單。', day: '今天' };
}

export const PLAN_SEL = 'd,buys:data->buys,rules:data->rules,market:data->market,strong:data->strong,strat:data->strat';
// 急跌買進股數算不出來的原因（網頁 ordui.js 有同一段文字；網頁讀不到 shared/）
export const DIP_NOCASH = O => O.dip && O.dip.noCash === 'unset' ? '⚠️ 你還沒填帳戶現金，股數算不出來：到網站「今日」頁最上面的「總資產」填帳戶現金。'
  : `⚠️ 帳戶現金${O.avail0 != null ? `（先賣出後可用約 ${Math.max(0, O.avail0).toLocaleString('zh-TW')} 元）` : ''}不夠買，股數算不出來：如果現金不對，到網站「今日」頁最上面的「總資產」更新。`;

// 每一列後面的小標籤（網站和 Telegram 同一套字）
export const sinceTxt = x => x.since ? (x.since === 'earlier' ? '買點更早就出現，今天又創新高' : `買點在 ${+x.since.slice(5, 7)}/${+x.since.slice(8, 10)}，今天又創新高`) : '';
export const tagsOf = x => [sinceTxt(x), x.lu ? '今天收盤漲停' : '', x.wk === 1 ? '週三線✓' : x.wk === 0 ? '週三線✗' : '', x.nw || x.wk === -1 ? '新股' : '', HB ? HB.tag(x.hi) : '', x.held ? '已持有' : ''].filter(Boolean);
export const mkWhy = (V, day) => V.mk.stop120 ? `大盤濾網沒過（加權跌破 120 日線 3%），照規則${day}不買。` : `大盤濾網沒過（加權在季線下），照規則${day}不買。`;

// Telegram 文字（HTML）：M 是 shared/advice.js mentor() 的結果（和網站同一份；頂端一句話、每一檔的原因都是同一段字）。每檔的名稱就是 K 線圖連結。
export function tgText(M) {
  const V = M.order, T = M.T, day = M.day, a = x => `<a href="${SITE}/chart.html#${encodeURIComponent(x.code)}">${esc(x.name)} ${esc(x.code)}</a>`;
  const names = (L, n) => L.slice(0, 8).map(a).join('、') + (n > 8 ? ` 等 ${n} 檔` : '');
  const L = [`🧾 <b>${esc(T.title)}</b>`, [T.sub, V.per ? `每檔約 ${fmt(V.per)} 元（總資產約 ${fmt(V.equity)} 的 1/10${V.cash != null ? `，現金 ${fmt(V.cash)}` : ''}）` : ''].filter(Boolean).join('｜')].filter(Boolean);
  if (T.note) L.push(`<i>${esc(T.note)}</i>`);
  L.push(`📌 ${esc(M.headline.text)}`);
  const sl = p => `🔻 ${a(p)}　${lot(p.shares)}｜${esc(p.why)}${p.ref ? `｜收盤 ${fmt(p.ref)}` : ''}`;
  L.push('', `<b>開盤賣</b>${V.sells.length ? `（${V.sells.length} 檔）` : ''}`);
  if (V.mk.stop120 && V.sells.length) L.push('大盤跌破 120 日線 3%，照規則突破持股全部賣出（急跌持股不受影響）。');
  const S0 = V.sells.filter(x => !x.afterPlan), S1 = V.sells.filter(x => x.afterPlan);
  L.push(S0.length ? S0.map(sl).join('\n') : '沒有要賣的。');
  if (S1.length) L.push(`今天收盤剛出現賣點（${S1[0].day}開盤賣）：`, S1.map(sl).join('\n'));
  if (V.toDip.length) L.push('', `<b>轉成急跌持股（不賣、不重買）</b>`, V.toDip.map(p => `🔁 ${a(p)}　${lot(p.shares)}｜${esc(p.why)}`).join('\n'), '抱到大盤站回季線才賣。');
  if (V.ref.length) L.push('', `<b>參考（不是照規則買的持股）</b>`, V.ref.map(p => `▫️ ${a(p)}　${lot(p.shares)}｜${esc(p.why)}`).join('\n'), '照規則屬於要出場的情況，但這些不是照規則買的，要不要賣自己決定。');
  const nB = V.stars.length + (V.dip ? V.dip.items.length : 0);
  L.push('', `<b>開盤買</b>${nB ? `（${nB} 檔）` : ''}`);
  if (!V.mk.known) L.push('大盤資料還沒更新，先不列。');
  else { L.push('<u>突破買點</u>');
    if (!V.mk.ok) L.push(mkWhy(V, day) + (V.nRef ? `\n只供參考、符合買進條件的 ${V.nRef} 檔：${names(V.refOnly, V.nRef)}` : ''));
    else if (V.stars.length) { L.push(`★ 照成交值大的先買，補到 ${SLOTS} 檔（這次買 ${V.stars.length} 檔）：`, V.stars.map(b => `★ ${a(b)}${b.shares ? `　${lot(b.shares)}` : ''}｜收盤 ${fmt(b.close)}${tagsOf(b).length ? '｜' + tagsOf(b).join('｜') : ''}`).join('\n'));
      if (V.nRest) L.push(`其他符合買進條件的 ${V.nRest} 檔（名額滿了，不買）：${names(V.rest, V.nRest)}`); }
    else L.push(V.nNew ? `這次收盤有符合買進條件的股票，但${V.full ? `你的 ${SLOTS} 檔名額已經滿了` : '現金不夠再買一檔'}，不買${V.nRest ? '：' + names(V.rest, V.nRest) : '。'}` : '這次收盤沒有符合買進條件的股票。');
    if (V.dip) L.push('<u>急跌買進</u>' + `（${V.dip.items.length} 檔）`, ...(V.dip.fill ? [`急跌買進第一天：補滿名單，已持有 ${V.dip.nHeld} 檔${V.dip.start ? `（${md(V.dip.start)} 收盤觸發）` : ''}，第一天之後不再加買。`] : []), `大盤比季線低 10% 以上：空手的錢平均買成交值前 10 大${V.dip.nToDip ? `（其中 ${V.dip.nToDip} 檔已持有、轉成急跌持股，不重買）` : ''}，大盤站回季線再全部賣（2015 年以來只觸發過 8 次，次數很少，跌不回頭會虧更多）：`, ...(V.dip.noCash ? [DIP_NOCASH(V)] : []), V.dip.items.map(b => `🔺 ${a(b)}${b.shares ? `　${lot(b.shares)}` : ''}｜收盤 ${fmt(b.close)}`).join('\n')); }
    if (V.dipRef) L.push('<u>急跌買進（只供參考，不買）</u>', `${esc(V.dipRef.txt)}${V.dipRef.items.length ? `：${names(V.dipRef.items, V.dipRef.items.length)}` : '。'}`);
  if ([...V.stars, ...V.rest, ...V.refOnly].some(x => x.lu)) L.push(`<i>${LU_NOTE}</i>`);
  if (HB && V.mk.ok && V.stars.some(x => HB.is(x.hi))) L.push(`<i>「高檔 +X%」＝高檔買點：收盤已高於季線 30% 以上。${esc(HB.TXT)}</i>`); // 只是提醒，買不買照規則；Telegram 只有要買的那幾檔有標籤，說明也只在那時候寫
  if (!V.exact && V.nNew) L.push(`<i>${INEXACT}</i>`);
  L.push('', `<i>${FOOT_TG}</i>`);
  return L.join('\n');
}
