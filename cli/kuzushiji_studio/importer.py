"""検出済みデータの一括投入と、学習データの書き出し。

いずれも ``/api/v1`` を叩くだけ。DB に直接触らないので、認可・検証はサーバ側の
1 箇所 (画面と共通) で効く。

**1 コマ = 1 リクエストではない。** コマの登録はまとめて送り、注記だけコマ単位で
送る。大規模な文書群 (約 3,900 コマ / 約 57 万文字) でも、コマ登録は 8 リクエスト、
注記は 3,898 リクエストで済む。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

from .client import ApiError, Client, query
from .schema import CanvasInput

CANVAS_BATCH = 200


@dataclass
class ImportStats:
    created: int = 0
    updated: int = 0
    chars: int = 0
    kaos: int = 0
    kept: int = 0
    failures: list[tuple[str, str]] = field(default_factory=list)

    def summary(self) -> str:
        s = (
            f"コマ 新規 {self.created} / 更新 {self.updated}、"
            f"文字 {self.chars} / 花押 {self.kaos} 件"
        )
        if self.kept:
            s += f"（人手検証済み {self.kept} 件は保持）"
        if self.failures:
            s += f"、失敗 {len(self.failures)} 件"
        return s


def import_canvases(
    client: Client,
    project_id: str,
    source_title: str,
    canvases: list[CanvasInput],
    imported_from: str,
    *,
    progress: Callable[[int, int], None] | None = None,
) -> ImportStats:
    """コマと注記を投入する。

    既存の注記のうち **人手で検証済み (fixed / rejected) のものはサーバ側で残る**。
    再インポートで校訂結果を消さないため。コマ ID は画像 URL から決定的に導かれるので、
    同じファイルを二度流しても重複しない。
    """
    stats = ImportStats()

    # 史料は同名を再利用する (再実行で増殖しないように)
    source = client.post(
        f"/projects/{project_id}/sources",
        {"title": source_title, "reuse": True, "importedFrom": imported_from},
    )["source"]

    # 1. コマをまとめて登録
    ids: list[str] = []
    for i in range(0, len(canvases), CANVAS_BATCH):
        group = canvases[i : i + CANVAS_BATCH]
        payload = [
            {
                "label": c.label,
                "sortOrder": c.order,
                "imageUrl": c.image_url,
                "iiifCanvasId": c.iiif_canvas_id,
                "thumbUrl": c.thumb_url,
                "width": c.width,
                "height": c.height,
                "sha256": c.sha256,
            }
            for c in group
        ]
        res = client.post(
            f"/projects/{project_id}/canvases",
            {"sourceId": source["id"], "canvases": payload},
        )
        stats.created += res.get("created", 0)
        stats.updated += res.get("updated", 0)
        ids.extend(res.get("ids", []))
        if progress:
            progress(min(i + len(group), len(canvases)), len(canvases))

    # 2. 注記はコマ単位で送る (1 コマぶんが 1 リクエスト)
    for canvas_id, ci in zip(ids, canvases, strict=True):
        if not ci.chars and not ci.kaos:
            continue
        body = {
            "chars": [c.to_api() for c in ci.chars],
            "kaos": [k.to_api() for k in ci.kaos],
        }
        try:
            res = client.put(f"/canvases/{canvas_id}/annotations", body)
            stats.chars += res.get("chars", 0)
            stats.kaos += res.get("kaos", 0)
            stats.kept += res.get("kept", 0)
        except ApiError as e:
            stats.failures.append((ci.image_url, str(e)))

    return stats


def get_project(client: Client, project_id: str) -> dict:
    """プロジェクトのメタ情報 (kaos 層の語彙を含む) を取得する。

    `GET /projects/{id}` request 全体 ({project, role, sources, members, invites}) から
    `project` だけを返す。YOLO 書き出しのクラス名 (exporter.write_dataset の object_label)
    に使う (migrations/0015)。
    """
    res = client.get(f"/projects/{project_id}")
    return res["project"]


def export_project(
    client: Client,
    project_id: str,
    *,
    only_verified: bool = True,
    only_approved: bool = False,
    page: int = 50,
) -> list[dict]:
    """校訂結果を取得する。カーソルで最後まで辿る。

    既定は人手で検証済み (fixed / rejected) の注記だけ。
      fixed    … 正例
      rejected … ハードネガティブ (花押なら草名・影字)

    ``only_approved`` を立てると、さらに**レビュアが承認したコマ**だけに絞る
    (docs/COLLABORATION.md §2.1)。承認で絞っても中身が空のページは返りうるので、
    打ち切りの判定は件数ではなく ``nextAfter`` で行う。
    """
    items: list[dict] = []
    after: str | None = None
    while True:
        res = client.get(
            f"/projects/{project_id}/export"
            + query(limit=page, after=after, all=not only_verified, approved=only_approved)
        )
        items.extend(res.get("items", []))
        after = res.get("nextAfter")
        if not after:
            return items
