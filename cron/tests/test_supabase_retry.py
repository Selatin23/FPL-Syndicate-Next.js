"""Клиент Supabase повторяет запрос после таймаута и 5xx (сбой синка 03.12.2026)."""

import requests

from fpl_sync import supabase_rest
from fpl_sync.supabase_rest import Supabase


class FakeResp:
    def __init__(self, status, data=None):
        self.status_code = status
        self.ok = status < 400
        self._data = data if data is not None else []
        self.content = b"x"

    def json(self):
        return self._data


def test_retries_timeout_and_5xx(monkeypatch):
    monkeypatch.setattr(supabase_rest.time, "sleep", lambda s: None)
    db = Supabase("https://x.supabase.co", "key")
    answers = [requests.ReadTimeout("slow"), FakeResp(503), FakeResp(200, [{"gw": 1}])]

    def fake_request(method, url, **kw):
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a

    monkeypatch.setattr(db._http, "request", fake_request)
    assert db.select("gameweeks", {}) == [{"gw": 1}]
    assert answers == []


def test_gives_up_after_retries(monkeypatch):
    monkeypatch.setattr(supabase_rest.time, "sleep", lambda s: None)
    db = Supabase("https://x.supabase.co", "key")
    calls = []

    def fake_request(method, url, **kw):
        calls.append(1)
        raise requests.ReadTimeout("slow")

    monkeypatch.setattr(db._http, "request", fake_request)
    try:
        db.update("sync_runs", {"id": "eq.1"}, {})
    except requests.ReadTimeout:
        pass
    else:
        raise AssertionError("ожидали ReadTimeout")
    assert len(calls) == supabase_rest.RETRIES
