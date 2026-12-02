"""Минимальный клиент PostgREST (Supabase REST) на requests.

Ключ — service_role: он обходит RLS, поэтому живёт только в секретах
GitHub Actions / окружении сервера и никогда не попадает в браузер или логи.
"""

from __future__ import annotations

import logging
from typing import Any

import requests

log = logging.getLogger(__name__)

TIMEOUT = 30
CHUNK = 500


class SupabaseError(RuntimeError):
    pass


class Supabase:
    def __init__(self, url: str, service_key: str, dry_run: bool = False):
        self.base = f"{url}/rest/v1"
        self.dry_run = dry_run
        self.written: dict[str, int] = {}
        self._http = requests.Session()
        self._http.headers.update({
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        })

    def _check(self, resp: requests.Response, what: str) -> None:
        if resp.ok:
            return
        try:
            data = resp.json()
            detail = " | ".join(str(data.get(k)) for k in ("message", "details", "hint", "code") if data.get(k))
        except ValueError:
            detail = resp.text[:300]
        raise SupabaseError(f"{what}: HTTP {resp.status_code} {detail}")

    def upsert(self, table: str, rows: list[dict], on_conflict: str, ignore_duplicates: bool = False) -> None:
        """INSERT ... ON CONFLICT. ignore_duplicates=True не трогает существующие строки."""
        if not rows:
            return
        self.written[table] = self.written.get(table, 0) + len(rows)
        if self.dry_run:
            return
        resolution = "ignore-duplicates" if ignore_duplicates else "merge-duplicates"
        for i in range(0, len(rows), CHUNK):
            resp = self._http.post(
                f"{self.base}/{table}",
                params={"on_conflict": on_conflict},
                headers={"Prefer": f"resolution={resolution},return=minimal,missing=default"},
                json=rows[i:i + CHUNK],
                timeout=TIMEOUT,
            )
            self._check(resp, f"upsert {table}")

    def insert_returning(self, table: str, row: dict) -> dict | None:
        if self.dry_run:
            return None
        resp = self._http.post(
            f"{self.base}/{table}",
            headers={"Prefer": "return=representation"},
            json=row,
            timeout=TIMEOUT,
        )
        self._check(resp, f"insert {table}")
        data = resp.json()
        return data[0] if data else None

    def update(self, table: str, filters: dict[str, str], values: dict) -> None:
        if self.dry_run:
            return
        resp = self._http.patch(
            f"{self.base}/{table}",
            params=filters,
            headers={"Prefer": "return=minimal"},
            json=values,
            timeout=TIMEOUT,
        )
        self._check(resp, f"update {table}")

    def delete(self, table: str, filters: dict[str, str]) -> None:
        if not filters:
            raise ValueError("delete без фильтра запрещён")
        if self.dry_run:
            return
        resp = self._http.delete(
            f"{self.base}/{table}",
            params=filters,
            headers={"Prefer": "return=minimal"},
            timeout=TIMEOUT,
        )
        self._check(resp, f"delete {table}")

    def rpc(self, fn: str, args: dict | None = None) -> Any:
        """Вызов SQL-функции (POST /rest/v1/rpc/<fn>)."""
        if self.dry_run:
            return None
        resp = self._http.post(f"{self.base}/rpc/{fn}", json=args or {}, timeout=TIMEOUT)
        self._check(resp, f"rpc {fn}")
        return resp.json() if resp.content else None

    def select(self, table: str, params: dict[str, str], page_size: int = 1000) -> list[dict[str, Any]]:
        """SELECT с постраничной выборкой: Supabase отдаёт не больше 1000 строк за раз."""
        if self.dry_run:
            return []
        rows: list[dict[str, Any]] = []
        offset = 0
        while True:
            resp = self._http.get(
                f"{self.base}/{table}",
                params={**params, "limit": str(page_size), "offset": str(offset)},
                timeout=TIMEOUT,
            )
            self._check(resp, f"select {table}")
            batch = resp.json()
            rows.extend(batch)
            if len(batch) < page_size:
                return rows
            offset += page_size
