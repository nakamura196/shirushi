-- 0029: コマに IIIF 配信の原寸 (iiif_width / iiif_height) を足す
--
-- width / height は「取り込んだときに読み込めた画像」の大きさで、枠の座標の基準になっている。
-- **IIIF の `full/full` が原寸を返すとは限らない。** 史料編纂所の配信は原寸 7360 画素の画像を
-- 5000 画素に縮めて返すので、width は 5000 になる。いっぽう IIIF の領域指定やキャンバスの座標は
-- 原寸の画素で読まれる。書き出しの切り出し URL がこの差で約 1.47 倍ずれていた (2026-11-13)。
--
-- 枠の座標は書き換えない (取り込んだ画像の画素のまま)。原寸をここに持ち、書き出しのときに
-- 倍率 (iiif_width / width) を掛ける。値は info.json の width / height。
-- IIIF でない画像や、info.json が取れなかったコマは NULL (= 倍率 1 として扱う)。
-- 既存のコマは scripts/backfill-iiif-size.ts で埋める。
ALTER TABLE canvases ADD COLUMN iiif_width INTEGER;
ALTER TABLE canvases ADD COLUMN iiif_height INTEGER;
