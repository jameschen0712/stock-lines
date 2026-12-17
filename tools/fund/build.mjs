// 由 data/fund/financials、dividends 算衍生指標（純本地計算，不連網）：
//   data/fund/metrics.csv.gz           每檔每季：單季／近四季 EPS、ROE、ROA、毛利率、負債比、每股淨值（只含一般產業，金融保險業排除）
//   data/fund/dividends_by_year.csv.gz 每檔每年（除息日所在年）現金股利合計、前一年 EPS、股利支付率
// 公式與可用日說明見 tools/fund/lib.mjs 的 deriveMetrics、dividendsByYear 與 data/fund/README.md
// 用法：node tools/fund/build.mjs [data/fund]
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const DIR = process.argv[2] || 'data/fund';
const readAll = part => { const d = path.join(DIR, part); if (!fs.existsSync(d)) return []; return fs.readdirSync(d).filter(f => /^\d{4}\.csv\.gz$/.test(f)).sort().flatMap(f => L.fromCSV(L.gunz(fs.readFileSync(path.join(d, f))))); };
const fin = readAll('financials'); const div = readAll('dividends');
const met = L.deriveMetrics(fin);
if (met.length) fs.writeFileSync(path.join(DIR, 'metrics.csv.gz'), L.gz(L.toCSV(met, L.MET_COLS)));
const dy = L.dividendsByYear(div, met);
if (dy.length) fs.writeFileSync(path.join(DIR, 'dividends_by_year.csv.gz'), L.gz(L.toCSV(dy, L.DIVY_COLS)));
console.log(`財報 ${fin.length} 列 → metrics ${met.length} 列（一般產業）；除權息 ${div.length} 筆 → 年度股利 ${dy.length} 列`);
