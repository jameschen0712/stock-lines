// 從券商庫存截圖的文字（OCR 結果）抓出持股：代號、名稱、股數、平均成本
// 各家券商畫面不同，所以用「關鍵字＋數字」的寬鬆規則；抓不到的欄位留空，讓使用者自己補。
(function (G) {
  const toHalf = s => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  // OCR 常把數字認成相似的字母：只在「看起來是數字」的片段裡修正
  const fixNum = s => s.replace(/[-+(]?[\dZOoIlS][\dZOoIlS,.\s]*[\d%)]/g, m => /\d.*\d|\d{1,}/.test(m) ? m.replace(/Z/g, '7').replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5') : m);
  const nums = s => (s.match(/-?\d[\d,]*(?:\.\d+)?%?/g) || []).map(x => ({ raw: x, pct: x.endsWith('%'), v: parseFloat(x.replace(/[,%]/g, '')) })).filter(x => Number.isFinite(x.v));

  // names：{ code: name }（網站股票清單），用來在沒有代號時靠名稱找
  function parse(text, names = {}) {
    const byName = {}; for (const [c, n] of Object.entries(names)) if (n && n.length >= 2) byName[n] = c;
    const lines = toHalf(text).split(/\n/).map(l => fixNum(l).trim()).filter(Boolean);
    const blocks = []; let cur = null;
    // 表格型（一行一檔）：看表頭裡「股數」和「成本／均價」誰在前面
    let order = ['shares', 'cost'];
    for (const line of lines) {
      const a = line.search(/股數|數量|庫存股|張數/), b = line.search(/均價|成本|買進價/);
      if (a >= 0 && b >= 0 && !/\d{4}/.test(line)) { order = a < b ? ['shares', 'cost'] : ['cost', 'shares']; break; }
    }
    for (const line of lines) {
      // 代號：4 碼數字（可帶一個英文字母，例如 00631L），前面常有名稱
      const m = line.match(/(?:^|[^\d])(\d{4,5}[A-Z]?)(?![\d%,.])/);
      let code = null, name = null;
      if (m && names[m[1]] !== undefined) { code = m[1]; name = names[m[1]]; }
      else if (m && !/[,.%]/.test(line.slice(m.index, m.index + m[0].length + 1)) && /[一-鿿]/.test(line)) { code = m[1]; }
      if (!code) { for (const n in byName) if (line.includes(n) && n.length >= 2 && !/總|損益|股數|成本|市值/.test(n)) { code = byName[n]; name = n; break; } }
      if (code && !/股數|損益|成本|均價|市值|現價/.test(line.replace(name || '', ''))) {
        if (!name) { const nm = line.slice(0, line.indexOf(code)).replace(/[^一-鿿A-Za-z*]/g, '').replace(/^(現股|融資|融券|普通|集保)/, '').replace(/\*$/, ''); name = nm || null; }
        cur = { code, name, lines: [], rest: line.slice(line.indexOf(code) + code.length) }; blocks.push(cur); continue;
      }
      if (cur) cur.lines.push(line);
    }
    const out = [];
    for (const b of blocks) {
      let shares = null, cost = null, costTotal = null, pnl = null, pnlPct = null, how = null;
      for (const l of b.lines) {
        const N = nums(l); if (!N.length) continue;
        if (/股數|庫存|持有|數量|股$/.test(l) && shares == null) { const n = N.find(x => !x.pct && x.v > 0); if (n) shares = Math.round(n.v * (/張/.test(l) ? 1000 : 1)); }
        else if (/均價|平均|成本價|買進價|成交均/.test(l) && cost == null) { const n = N.find(x => !x.pct && x.v > 0); if (n) cost = n.v; }
        else if (/成本|投入/.test(l) && costTotal == null) { const n = N.find(x => !x.pct && x.v > 0); if (n) costTotal = n.v; }
        else if (/損益|盈虧|報酬/.test(l)) { const a = N.find(x => !x.pct), p = N.find(x => x.pct); if (a && pnl == null) pnl = a.v; if (p && pnlPct == null) pnlPct = p.v / 100; }
      }
      if (cost != null) how = '畫面上的均價';
      // 表格型：同一行代號後面的數字
      if (shares == null && cost == null && b.rest) {
        const N = nums(b.rest).filter(x => !x.pct && x.v > 0);
        if (N.length >= 2) { const v = {}; v[order[0]] = N[0].v; v[order[1]] = N[1].v; shares = Math.round(v.shares * (/張/.test(b.rest) ? 1000 : 1)); cost = v.cost; how = '表格'; }
        else if (N.length === 1) shares = Math.round(N[0].v);
      }
      // 沒有平均成本：用「總成本÷股數」或「損益金額÷損益率」反推
      if (cost == null && costTotal && shares) { cost = costTotal / shares; how = '總成本 ÷ 股數'; }
      if (cost == null && pnl != null && pnlPct && shares) { cost = (pnl / pnlPct) / shares; how = '損益金額 ÷ 損益率 反推（可能差幾毛）'; }
      out.push({ code: b.code, name: b.name, shares, cost: cost != null ? +cost.toFixed(2) : null, how, pnl, pnlPct });
    }
    // 同一檔出現兩次（例如畫面上下重複）只留第一筆
    const seen = new Set(); return out.filter(r => !seen.has(r.code) && seen.add(r.code));
  }
  G.HoldingParse = { parse };
  if (typeof module !== 'undefined') module.exports = { parse };
})(typeof window !== 'undefined' ? window : globalThis);
