// 月營收解析的離線測試（假回應在 tools/revenue_fixtures/）：node tools/test_revenue_parse.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { decode, parseHTML, parseCSV, isBlocked, isEmptyPage, pubDate, toCSV, fromCSV, htmlURL, csvReq } from './revenue_lib.mjs';

const fx = f => fs.readFileSync(new URL('./revenue_fixtures/' + f, import.meta.url));
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('Big5 解碼＋HTML 彙總表解析', () => {
  const text = decode(fx('sii_113_1_0.html'));
  assert.match(text, /台積電/);
  const { rows, unit } = parseHTML(text);
  assert.equal(unit, '千元');
  assert.equal(rows.length, 3); // 合計列不算
  const [a, b, c] = rows;
  assert.deepEqual(a, { code: '1101', name: '台泥', industry: '水泥工業', rev: 9447183, rev_pm: 11284525, rev_ly: 8153370, mom: '-16.28', yoy: '15.86', cum: 9447183, cum_ly: 8153370, cum_yoy: '15.86', note: '' });
  assert.equal(b.rev_ly, 0); assert.equal(b.yoy, ''); assert.equal(b.note, '前期營收為零');
  assert.equal(c.code, '2330'); assert.equal(c.industry, '半導體業'); assert.equal(c.rev, 215785127); assert.equal(c.note, '營收增加，主因"3奈米"需求');
});

t('表頭順序不同時用名稱對應', () => {
  // 把第二列表頭的「當月營收」「上月營收」對調，資料也對調
  let text = decode(fx('sii_113_1_0.html'));
  text = text.replace(/<tr><th class='tt'>當月營收<\/th><th class='tt'>上月營收<\/th>/, "<tr><th class='tt'>上月營收</th><th class='tt'>當月營收</th>")
    .replace('<td nowrap>  9,447,183</td><td nowrap>  11,284,525</td>', '<td nowrap>  11,284,525</td><td nowrap>  9,447,183</td>');
  const { rows } = parseHTML(text);
  assert.equal(rows[0].rev, 9447183); assert.equal(rows[0].rev_pm, 11284525);
});

t('CSV 彙總表解析（BOM、引號內逗號、百分比四捨五入）', () => {
  const { rows, printed } = parseCSV(decode(fx('otc_113_1.csv')));
  assert.equal(printed, '115/12/16');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rev, 9447183); assert.equal(rows[0].ymRaw, '113/1'); assert.equal(rows[0].note, '');
  assert.equal(rows[1].yoy, '23.46'); assert.equal(rows[1].note, '含, 逗號'); assert.equal(rows[1].industry, '半導體業');
});

t('被擋／查無資料偵測', () => {
  assert.equal(isBlocked(decode(fx('blocked.html'))), true);
  assert.equal(isBlocked(decode(fx('sii_113_1_0.html'))), false);
  assert.equal(isEmptyPage('<html>查無資料</html>'), true);
  assert.equal(parseHTML(decode(fx('blocked.html'))).rows.length, 0);
});

t('公布日（次月 10 日）', () => {
  assert.equal(pubDate('2024-01'), '2024-02-10');
  assert.equal(pubDate('2024-12'), '2025-01-10');
});

t('輸出 CSV 來回一致', () => {
  const rows = parseHTML(decode(fx('sii_113_1_0.html'))).rows.map(r => ({ ...r, ym: '2024-01', mkt: 'L', pub: pubDate('2024-01') }));
  const back = fromCSV(toCSV(rows));
  assert.equal(back.length, 3);
  assert.equal(back[2].note, rows[2].note); assert.equal(back[2].rev, rows[2].rev); assert.equal(back[1].rev_ly, 0); assert.equal(back[1].yoy, '');
});

t('網址', () => {
  assert.equal(htmlURL('mopsov.twse.com.tw', 'otc', 103, 1, 1), 'https://mopsov.twse.com.tw/nas/t21/otc/t21sc03_103_1_1.html');
  assert.match(csvReq('mopsov.twse.com.tw', 'sii', 113, 1).body, /filePath=\/t21\/sii\/&fileName=t21sc03_113_1\.csv/);
});

console.log(`全部 ${n} 項通過`);
