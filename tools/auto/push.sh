#!/usr/bin/env bash
# commit 指定的路徑並推上 main：tools/auto/push.sh "commit 訊息" 路徑…；別的工作同時推送時 pull --rebase 後重試（最多 6 次）
set -u
MSG=${1:?commit 訊息}; shift
git config user.name "gumai-bot"; git config user.email "bot@users.noreply.github.com"
for d in "$@"; do [ -e "$d" ] && git add -- "$d"; done
if git diff --cached --quiet; then echo "沒有變更"; exit 0; fi
git commit -qm "$MSG"
for i in 1 2 3 4 5 6; do
  if git pull -q --rebase -X theirs && git push -q; then echo "已推送"; exit 0; fi
  git rebase --abort 2>/dev/null; echo "推送失敗，第 $i 次，等待後重試"; sleep $(( 10 + RANDOM % 30 ))
done
exit 1
