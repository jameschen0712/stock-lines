# 股脈 Telegram 提醒（Cloudflare Worker）

- 盤中（台北 09:00–13:59）每 2 分鐘：持股停利／停損／目標／提醒價、20 天到期、單日跌 5%、跌破 60 日線、加權重挫 3%、恐慌計數達 30 檔、13:00 後的尾盤預備訊號。同一件事一天只通知一次（alerts_sent）。
- 每天 17:40：盤後報告（大盤、明天買進名單、持股狀況）。
- `/setup`：設定 Telegram webhook（密鑰設好後開一次）。
- Telegram 指令：`/start 代碼` 綁定、`/report` 立即報告、`/stop` 暫停、`/go` 恢復。

部署：Cloudflare → Workers & Pages → Create → Import a repository → stock-lines，Root directory 填 `worker`。
密鑰（Settings → Variables and Secrets，類型選 Secret）：`SUPABASE_SERVICE_KEY`、`TELEGRAM_BOT_TOKEN`。
