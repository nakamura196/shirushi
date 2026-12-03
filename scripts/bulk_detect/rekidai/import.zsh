#!/usr/bin/env zsh
# 歴代亀鑑の 1 冊を、既存のプロジェクトへ一括登録する（文字・花押・資料情報）。
#
# 前提:
#   - prepare.py --vol <n> で <ref>/data/import/rekidai<n>.jsonl と meta<n>.csv ができている
#   - 登録先のプロジェクトを画面で作り、「項目の定義」を設定してある
#   - 環境変数 SHIRYO_STUDIO_URL / SHIRYO_API_KEY（CLI と同じ）。本番は op run で注入する
#   - Python 3.10 以上（CLI が zip(strict=) を使う。既定は /opt/homebrew/bin/python3.12）
#
# 使い方:
#   zsh scripts/bulk_detect/rekidai/import.zsh <1|2> <プロジェクト id>           … 送らずに件数だけ出す
#   zsh scripts/bulk_detect/rekidai/import.zsh <1|2> <プロジェクト id> --apply   … 実際に登録する
#
# 本番では、流す前に書き込み行数の残りを確かめること（docs/BULK_IMPORT.md §3、1 日 10 万行）。
# 同じ冊を 2 回流すと、そのたびに書き込み行数を使う（中身は入れ替わる）。
set -euo pipefail

vol=${1:?冊（1 = 上 / 2 = 下）を渡してください}
project=${2:?プロジェクト id を渡してください}
apply=${3:-}

case $vol in
  1) title='歴代亀鑑(五三通)'; manifest='https://clioapi.hi.u-tokyo.ac.jp/iiif/01/idata/T18/1/1//1/manifest' ;;
  2) title='歴代亀鑑(五四通)'; manifest='https://clioapi.hi.u-tokyo.ac.jp/iiif/01/idata/T18/1/2//1/manifest' ;;
  *) print -u2 "冊は 1 か 2 です: $vol"; exit 2 ;;
esac

repo=${0:A:h:h:h:h}
work=${REKIDAI_WORK:?prepare.py の出力先（<ref>/data/import）を REKIDAI_WORK に渡してください}
py=${PYTHON:-/opt/homebrew/bin/python3.12}
cli() { PYTHONPATH=$repo/cli $py -m kuzushiji_studio.cli "$@" }

for f in $work/rekidai$vol.jsonl $work/meta$vol.csv; do
  [[ -f $f ]] || { print -u2 "ありません: $f（先に prepare.py --vol $vol）"; exit 1 }
done

print "登録先: ${SHIRYO_STUDIO_URL:?SHIRYO_STUDIO_URL がありません} / プロジェクト $project / 史料 $title"

if [[ $apply != --apply ]]; then
  cli import $work/rekidai$vol.jsonl --project $project --title $title --dry-run
  print "送っていません。登録するには末尾に --apply を付けてください。"
  exit 0
fi

: ${SHIRYO_API_KEY:?SHIRYO_API_KEY がありません}

# 1. 文字と花押（史料が無ければこの名前で作られる）
cli import $work/rekidai$vol.jsonl --project $project --title $title

# 2. できた史料の id を引く
source_id=$(curl -sf -H "Authorization: Bearer $SHIRYO_API_KEY" "$SHIRYO_STUDIO_URL/api/v1/projects/$project/sources" | TITLE=$title $py -c '
import json, os, sys
hits = [s["id"] for s in json.load(sys.stdin)["sources"] if s["title"] == os.environ["TITLE"]]
if len(hits) != 1:
    sys.exit(f"同じ名前の史料が {len(hits)} 件あります")
print(hits[0])')
print "史料 id: $source_id"

# 3. 史料ごとの情報をマニフェストから、4. 史料・画像ごとの情報を表から
cli metadata --source $source_id --iiif --manifest $manifest
cli metadata --project $project --file $work/meta$vol.csv

print "登録しました。画面で史料「$title」を開いて確かめてください。"
