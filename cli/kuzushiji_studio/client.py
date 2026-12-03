"""REST API クライアント。

Firestore を使っていた頃は Admin SDK で DB に直接書いていたが、いまはアプリの
``/api/v1`` を叩く。**画面と CLI が同じ口を通る**ので、片方でしか通らない道が
できにくい。

認証は API キー (``Authorization: Bearer``)。キーは画面の「API キー」から発行し、
**平文はディスクに置かない** — 環境変数か 1Password から実行時に渡す:

    SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')" \\
      shiryo-studio import ...

標準ライブラリだけで動かす (外部依存を増やさない)。
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


#: 名乗り。バージョンはパッケージのものに合わせる (問い合わせ時の切り分けに使う)。
USER_AGENT = "shiryo-studio-cli/0.1 (+https://github.com/nakamura196/shiryo-studio)"


def query(**params: object) -> str:
    """クエリ文字列を組み立てる。

    **必ずこれを通すこと。** 検索語は日本語 (``?q=花``) なので、素の f-string で
    URL に埋めると urllib が ASCII しか送れずに落ちる。値が None / 空文字 /
    False のキーは落とすので、任意の絞り込みをそのまま渡せる。
    """
    kept = [(k, v) for k, v in params.items() if v not in (None, "", False)]
    if not kept:
        return ""
    return "?" + urllib.parse.urlencode([(k, "1" if v is True else str(v)) for k, v in kept])


class ApiError(RuntimeError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"HTTP {status}: {message}")
        self.status = status


class Client:
    def __init__(self, base_url: str, api_key: str, timeout: float = 60.0) -> None:
        self.base = base_url.rstrip("/")
        self.key = api_key
        self.timeout = timeout

    def _request(self, method: str, path: str, body: Any | None = None) -> dict:
        url = f"{self.base}/api/v1{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Authorization", f"Bearer {self.key}")
        req.add_header("Accept", "application/json")
        # **User-Agent を必ず名乗る。** 既定の `Python-urllib/3.x` は Cloudflare の
        # ボット判定で弾かれ (Error 1010 browser_signature_banned)、**本番に配備した
        # 途端に CLI が 1 件も通らなくなる**。ローカルでは再現しないので、
        # ここを外すと「画面は動くのに CLI だけ全滅」に戻る。
        req.add_header("User-Agent", USER_AGENT)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as res:  # noqa: S310
                raw = res.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="replace")
            try:
                msg = json.loads(raw).get("error", raw)
            except json.JSONDecodeError:
                msg = raw[:400]
            raise ApiError(e.code, msg) from None
        except urllib.error.URLError as e:
            raise ApiError(0, f"{self.base} に接続できません: {e.reason}") from None
        return json.loads(raw) if raw else {}

    def get(self, path: str) -> dict:
        return self._request("GET", path)

    def post(self, path: str, body: Any) -> dict:
        return self._request("POST", path, body)

    def put(self, path: str, body: Any) -> dict:
        return self._request("PUT", path, body)

    def patch(self, path: str, body: Any) -> dict:
        return self._request("PATCH", path, body)

    def delete(self, path: str) -> dict:
        return self._request("DELETE", path)


def build_client(base_url: str | None, api_key: str | None) -> Client:
    base = base_url or os.environ.get("SHIRYO_STUDIO_URL")
    key = api_key or os.environ.get("SHIRYO_API_KEY")
    if not base:
        sys.exit(
            "アプリの URL を指定してください:\n"
            "  --url https://shiryo-studio.example.workers.dev\n"
            "  または環境変数 SHIRYO_STUDIO_URL"
        )
    if not key:
        sys.exit(
            "API キーを指定してください (画面の「API キー」から発行できます):\n"
            "  環境変数 SHIRYO_API_KEY\n\n"
            "平文をディスクに置かないため、1Password から実行時に渡すのを勧めます:\n"
            "  SHIRYO_API_KEY=\"$(op read 'op://Personal/shiryo-studio/api_key')\" \\\n"
            "    shiryo-studio import ..."
        )
    return Client(base, key)
