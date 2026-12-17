#!/usr/bin/env bash
# 把抓回來的檔案（$1，例 parts/ 或 out/）併入 data/fund：
#   新檔列數少於舊檔 95% 就不覆蓋（避免抓壞的蓋掉好的）；raw、probe 直接複製；整年失敗（沒有 csv）只留 status.json
set -u
SRC=${1:?來源資料夾}; mkdir -p data/fund
for d in raw probe; do [ -d "$SRC/$d" ] && mkdir -p data/fund/$d && cp "$SRC/$d"/* data/fund/$d/ 2>/dev/null; done
for f in "$SRC"/*/*.csv.gz; do
  [ -e "$f" ] || continue
  sub=$(basename "$(dirname "$f")"); y=$(basename "$f" .csv.gz); old=data/fund/$sub/$y.csv.gz; mkdir -p data/fund/$sub
  n=$(zcat "$f" | wc -l); o=0; [ -e "$old" ] && o=$(zcat "$old" | wc -l)
  if [ "$n" -ge $(( o * 95 / 100 )) ]; then cp "$f" "$old"; cp "$SRC/$sub/$y.status.json" data/fund/$sub/ 2>/dev/null; echo "$sub $y：$o → $n 列"
  else echo "::warning::$sub $y 新抓的只有 $n 列（舊檔 $o 列），不覆蓋"; fi
done
for s in "$SRC"/*/*.status.json; do [ -e "$s" ] || continue; sub=$(basename "$(dirname "$s")"); b=$(basename "$s" .status.json); [ -e "data/fund/$sub/$b.csv.gz" ] || { mkdir -p data/fund/$sub; cp "$s" data/fund/$sub/; }; done
exit 0
