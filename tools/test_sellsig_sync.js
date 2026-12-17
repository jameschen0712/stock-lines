// 檢查網頁用的 web/sellsig.js（只有名稱和說明）和伺服器用的 shared/sellsig.js 的 TYPES 一模一樣
// 用法：node tools/test_sellsig_sync.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const S = require('../shared/sellsig.js');
const win = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/sellsig.js'), 'utf8'), { window: win });
const a = JSON.stringify(S.TYPES), b = JSON.stringify(win.SellSig.TYPES);
if (a !== b) { console.error('不一致：web/sellsig.js 的 TYPES 和 shared/sellsig.js 不同'); for (const k of new Set([...Object.keys(S.TYPES), ...Object.keys(win.SellSig.TYPES)])) if (JSON.stringify(S.TYPES[k]) !== JSON.stringify(win.SellSig.TYPES[k])) console.error(' -', k); process.exit(1); }
const g = ['top', 'fade', 'hot', 'flipdn', 'brk20', 'low20'];
if (JSON.stringify(S.good(g)) !== JSON.stringify(win.SellSig.good(g))) { console.error('不一致：good() 結果不同'); process.exit(1); }
console.log('OK：TYPES 一致；回測有效的風險提醒只有', S.good(g).join('、'));
