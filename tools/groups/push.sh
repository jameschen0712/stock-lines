#!/usr/bin/env bash
# commit 產業鏈族群資料（data/groups、web/data/groups）並推上 main；別的工作同時推送時 pull --rebase 後重試（最多 6 次）
set -u
MSG=${1:?commit 訊息}
git config user.name "gumai-bot"; git config user.email "bot@users.noreply.github.com"
for d in data/groups web/data/groups; do [ -e "$d" ] && git add "$d"; done   # 不存在的路徑會讓 git add 整個失敗（之前 probe 沒 commit 就是這樣）
if git diff --cached --quiet; then echo "沒有變更"; exit 0; fi
git commit -qm "$MSG"
for i in 1 2 3 4 5 6; do
  if git pull -q --rebase -X theirs && git push -q; then echo "已推送"; exit 0; fi
  git rebase --abort 2>/dev/null; echo "推送失敗，第 $i 次，等待後重試"; sleep $(( 10 + RANDOM % 30 ))
done
exit 1
