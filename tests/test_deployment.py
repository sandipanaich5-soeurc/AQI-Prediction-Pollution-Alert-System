"""Offline ASGI checks using the shipped model. No public HTTP or weather calls."""
import asyncio
import json
import unittest
from datetime import datetime, timedelta
from html import unescape
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import conditions
import server


async def request(path, ip="192.0.2.1", expected=200):
    route, _, query = path.partition("?")
    messages = []

    async def send(message):
        messages.append(message)

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    await server.app({
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1", "scheme": "https", "method": "GET",
        "server": ("test.invalid", 443), "client": ("127.0.0.1", 5000),
        "path": route, "raw_path": route.encode(), "query_string": query.encode(),
        "headers": [(b"host", b"test.invalid"), (b"x-vercel-forwarded-for", ip.encode()),
                    (b"origin", b"https://another.invalid")],
    }, receive, send)
    headers = dict(messages[0]["headers"])
    assert messages[0]["status"] == expected, (route, messages[0]["status"])
    assert b"frame-ancestors 'none'" in headers[b"content-security-policy"]
    assert headers[b"x-content-type-options"] == b"nosniff"
    assert b"access-control-allow-origin" not in headers
    if path.startswith("/api/") or expected >= 400:
        assert headers[b"cache-control"] == b"no-store"
        assert b"vercel-cdn-cache-control" not in headers
    if expected == 429:
        assert int(headers[b"retry-after"]) > 0
    return headers, b"".join(m.get("body", b"") for m in messages[1:])


async def api(path, **kwargs):
    _, body = await request("/api/" + path, **kwargs)
    return json.loads(body)


async def hourly(city, fields):
    await asyncio.sleep(0.02)
    end = datetime.now(conditions.IST).replace(minute=0, second=0, microsecond=0)
    index = list(server.CITIES).index(city)
    values = dict(pm25=34 + index, pm10=60, temp=23 + index, rh=50, ws=2, bp=990)
    return {end + timedelta(hours=i): {key: values.get(key, 0) for key in fields}
            for i in range(-192, 170)}


class Deployment(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.clock = 1200
        self.enterContext(patch.object(server, "time", SimpleNamespace(monotonic=lambda: self.clock)))
        self.enterContext(patch.object(server, "ON_VERCEL", True))
        self.enterContext(patch.object(conditions, "KEY", ""))
        self.feeds = self.enterContext(patch.object(conditions, "meteo", side_effect=hourly))
        self.enterContext(patch.object(conditions.requests, "get", side_effect=AssertionError("offline")))
        await self.enterAsyncContext(server.app.router.lifespan_context(server.app))

    async def test_shared_network(self):
        names = list(server.CITIES) * 25
        with patch.object(server, "forecast", wraps=server.forecast) as model:
            results = await asyncio.gather(*(api("city/" + c) for c in names))
            comparisons = await asyncio.gather(*(api("compare") for _ in names))
        self.assertEqual(self.feeds.await_count, 8)
        self.assertEqual(model.call_count, 4)
        for name, data, comparison in zip(names, results, comparisons):
            self.assertEqual(data["status"]["city"], name)
            self.assertEqual(data["status"]["source"], "realtime")
            self.assertEqual(set(comparison), set(server.CITIES))
            self.assertEqual(comparison[name], data["status"])
            self.assertEqual(len(data["forecast"]["forecasts"]), 7)
            self.assertEqual(data["forecast"]["based_on"], data["status"]["observed_at"])
        for _ in range(40):
            await api("realtime-status")
        await api("compare", expected=429)
        await api("compare", ip="192.0.2.2")
        self.clock += 61
        await api("compare")

    async def test_forecast_failure_and_recovery(self):
        with patch.object(server, "forecast", side_effect=ValueError("private detail")) as model:
            with self.assertLogs(server.LOGGER, level="ERROR"):
                results = await asyncio.gather(*(api("city/Delhi") for _ in range(100)))
            self.assertTrue(all(r["forecast"] is None and r["status"]["temp"] == 23 for r in results))
            error = await api("forecast/Delhi", expected=500)
            self.assertEqual(error, {"detail": "Internal error"})
            self.assertEqual(model.call_count, 1)
        self.clock += 61
        recovered = await api("city/Delhi")
        self.assertEqual(len(recovered["forecast"]["forecasts"]), 7)

    async def test_unavailable_feed_does_not_block_other_cities(self):
        original = server.current_snapshot

        async def partial(city):
            if city == "Kolkata":
                raise TimeoutError("provider unavailable")
            return await original(city)

        with patch.object(server, "current_snapshot", side_effect=partial) as provider:
            with self.assertLogs(server.LOGGER, level="ERROR"):
                results = await asyncio.gather(*(api("compare") for _ in range(10)))
            self.assertEqual(provider.await_count, 4)
            for result in results:
                self.assertEqual(result["Kolkata"]["source"], "historical")
                self.assertEqual(result["Delhi"]["source"], "realtime")

    async def test_public_cache_and_error_boundaries(self):
        for path in ("/", "/assets/dashboard.js"):
            headers, _ = await request(path)
            self.assertIn(b"s-maxage=", headers[b"vercel-cdn-cache-control"])
        _, page = await request("/")
        preview = page.decode().split('<template id="station-previews">')[1].split("</template>")[0]
        previews = json.loads(unescape(preview))
        for path in ("/openapi.json", "/models/aircast.joblib", "/api/city/Unknown"):
            await request(path, expected=404)
        for value in ("0", "366", "1.5", "invalid-value"):
            error = await api("history/Delhi?days=" + value, expected=422)
            self.assertEqual(error["detail"], "days must be an integer between 1 and 365")
        await api("history/Delhi?days=" + "1" * 1025, expected=414)
        for name in server.CITIES:
            self.assertEqual(previews[name], await api("archive/" + name))
            self.assertEqual(previews[name]["status"]["source"], "historical")
            history = await api("history/" + name + "?days=7")
            self.assertEqual(len(history["dates"]), 7)
            self.assertEqual(history["station"], server.archive(name)[-1]["station"])
