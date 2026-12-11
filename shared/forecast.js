// 歷史相似情況（伺服器端）：依 多空狀態 × 動能 × 大盤在 60 日線上下 分組；網頁只拿到這一格的統計
import FC from './data/forecast.json';
export const fcKey = (st, mom, above, cells = FC.cells) => { if (st == null || !Number.isFinite(mom)) return null; const E = FC.momEdges; let k = 0; while (k < E.length && mom >= E[k]) k++; const a = above ? 1 : 0; return cells[`${st}_${k}_${a}`] ? `${st}_${k}_${a}` : cells[`${st}_x_${a}`] ? `${st}_x_${a}` : null; };
export const fcCell = (st, mom, above) => { const k = fcKey(st, mom, above); return k ? { days: FC.days, ...FC.cells[k] } : null; };
