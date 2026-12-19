"""AeroSense city snapshots, daily forecasts and station archive."""
import asyncio
import logging
import mimetypes
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime
from functools import lru_cache
from html import escape
from typing import Annotated

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from conditions import IST, category, current_snapshot, point
from forecasting import CITIES, GASES, ROOT, TARGETS, WEATHER, load_model, observations, predict

LOGGER = logging.getLogger("uvicorn.error")
PORT = 12002
ON_VERCEL = os.getenv("VERCEL") == "1"
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'none'; script-src 'self'; script-src-attr 'none'; "
        "style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self'; "
        "connect-src 'self'; object-src 'none'; base-uri 'none'; "
        "frame-ancestors 'none'; form-action 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
}
if ON_VERCEL:
    SECURITY_HEADERS["Strict-Transport-Security"] = "max-age=31536000"


@asynccontextmanager
async def lifespan(app):
    try:
        app.state.archive = observations()
        app.state.model = load_model()
    except Exception:
        LOGGER.exception("Cannot load the city archive or forecast model")
        raise
    app.state.cache = {}
    app.state.locks = {city: asyncio.Lock() for city in CITIES}
    app.state.history = lru_cache(maxsize=32)(history_bytes)
    # Keep the slow-feed preview off the API request budget. Only public,
    # dated station readings go into this static page, never live observations.
    previews = {city: station_preview(city) for city in CITIES}
    encoded = escape(JSONResponse(previews).body.decode(), quote=False)
    page = (ROOT / "dashboard.html").read_text(encoding="utf-8")
    app.state.page = page.replace("<!-- station previews -->",
                                  f'<template id="station-previews">{encoded}</template>').encode()
    app.state.minute = -1
    app.state.clients = {}
    yield


app = FastAPI(title="AeroSense", openapi_url=None, lifespan=lifespan)
# Some Windows file associations otherwise serve JavaScript modules as plain text.
mimetypes.add_type("text/javascript", ".js")
app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")


def allow_api_request(request):
    # Per-process burst protection. Only trust the platform header on Vercel.
    state = request.app.state
    minute = int(time.monotonic() // 60)
    if minute != state.minute:
        state.minute = minute
        state.clients.clear()
        state.total = 0
    if state.total >= 6000:
        return False
    client = request.headers.get("x-vercel-forwarded-for") if ON_VERCEL else None
    if client:
        client = client.split(",", 1)[0].strip()[:64]
        count = state.clients.get(client, 0)
        if count >= 240:
            return False
        state.clients[client] = count + 1
    state.total += 1
    return True


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # Avoid reflecting arbitrary input strings in FastAPI's validation response.
    detail = ("days must be an integer between 1 and 365"
              if request.url.path.startswith("/api/history/") else "Invalid request")
    return JSONResponse({"detail": detail}, status_code=422)


@app.middleware("http")
async def protect(request: Request, call_next):
    api = request.url.path.startswith("/api/")
    try:
        if api and not allow_api_request(request):
            response = JSONResponse({"detail": "Please retry shortly"}, status_code=429,
                                    headers={"Retry-After": "60"})
        elif api and len(request.scope["query_string"]) > 1024:
            response = JSONResponse({"detail": "Query too long"}, status_code=414)
        else:
            response = await call_next(request)
    except Exception:
        LOGGER.exception("Dashboard request failed")
        response = JSONResponse({"detail": "Internal error"}, status_code=500)
    response.headers.update(SECURITY_HEADERS)
    if api or response.status_code >= 400:
        response.headers["Cache-Control"] = "no-store"
    elif response.status_code == 200 and request.method == "GET" and (
            request.url.path == "/" or request.url.path.startswith("/assets/")):
        # Only deployment assets are public and identical for every visitor.
        response.headers["Cache-Control"] = "public, max-age=0, must-revalidate"
        response.headers["Vercel-CDN-Cache-Control"] = "public, s-maxage=86400"
    return response


@app.get("/")
async def dashboard():
    return HTMLResponse(app.state.page)


def archive(city):
    rows = app.state.archive.get(city)
    if not rows:
        raise HTTPException(status_code=404, detail="No data for this city")
    return rows


def historical_snapshot(rows, current_weather):
    last = rows[-1]
    status = {k: last[k] for k in (*TARGETS, *GASES, *WEATHER)}
    status.update(source="historical", provider=last["station"], observed_at=last["date"].isoformat(),
                  aqi_basis="historical", category=last["aqi_category"],
                  pollutant=last["dominant_pollutant"], weather_at=last["date"].isoformat(),
                  weather_provider=last["station"])
    # Weather may still be available during an air feed outage. Display it
    # independently and never use it to seed an old projection.
    if current_weather.get("weather_at"):
        status.update(current_weather)
    return dict(status=status, hourly=[], daily=[point(r, r["date"]) for r in rows[-90:]],
                inputs=rows[-7:], outlook={})


async def snapshot(city):
    rows = archive(city)
    async with app.state.locks[city]:
        cached = app.state.cache.get(city)
        hour = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
        if cached and cached["until"] > time.monotonic() and cached["hour"] == hour:
            return cached["data"]
        try:
            data, weather = await asyncio.wait_for(current_snapshot(city), timeout=24)
        except Exception:
            # The dated fallback also prevents every waiter retrying a failed feed.
            LOGGER.exception("Current conditions unavailable for %s", city)
            data, weather = None, {}
        if data is None:
            data = historical_snapshot(rows, weather)
        data["status"].update(city=city, checked_at=datetime.now(IST).isoformat(timespec="seconds"))
        status = data["status"]
        complete = (status["source"] == "realtime" and status["aqi_basis"] == "multi_pollutant"
                    and status.get("temp") is not None and status.get("pm10") is not None)
        lifetime = 300 if complete else 60
        data["prediction_lock"] = asyncio.Lock()
        app.state.cache[city] = {"until": time.monotonic() + lifetime, "hour": hour, "data": data}
        return data


def forecast(city, data):
    status, outlook = data["status"], data["outlook"]
    if (status["aqi_basis"] == "pm25_only" or not data["inputs"]
            or any(data["inputs"][-1].get(key) is None for key in TARGETS)):
        raise HTTPException(503, detail="Insufficient air data for this forecast")
    results = []
    for row in predict(app.state.model, city, data["inputs"], outlook=outlook):
        target = row["date"]
        met = outlook.get(target, {})
        aqi = round(row["aqi"])
        results.append({
            "date": target.isoformat(), "aqi": aqi, "category": category(aqi),
            "pm25": round(row["pm25"], 1), "pm10": round(row["pm10"], 1),
            "temp": met.get("midday_temp"), "code": met.get("code"),
            "rh": met.get("rh"), "ws": met.get("ws"),
        })
    return {"forecasts": results, "source": status["source"], "based_on": status["observed_at"],
            "weather_forecast": any(v.get("temp") is not None for v in outlook.values())}


async def prediction(city, data):
    # Do not make status-only visitors wait for CPU-bound model work.
    async with data["prediction_lock"]:
        if "forecast" in data:
            return data["forecast"]
        if data.get("retry_after", 0) > time.monotonic():
            raise HTTPException(*data["forecast_error"])
        try:
            data["forecast"] = await asyncio.to_thread(forecast, city, data)
        except HTTPException as exc:
            data["forecast_error"] = (exc.status_code, exc.detail)
        except Exception:
            LOGGER.exception("Forecast unavailable for %s", city)
            data["forecast_error"] = (500, "Internal error")
        if "forecast" not in data:
            data["retry_after"] = time.monotonic() + 60
            raise HTTPException(*data["forecast_error"])
        data.pop("dashboard_body", None)
        return data["forecast"]


@app.get("/api/status/{city}")
async def get_status(city: str):
    return (await snapshot(city))["status"]


@app.get("/api/compare")
async def compare_cities():
    # Fetch only the four configured cities. A partial failure leaves the
    # remaining rows usable and no exception text goes to the dashboard.
    async def status(city):
        try:
            return await get_status(city)
        except Exception:
            LOGGER.exception("Comparison unavailable for %s", city)
            return None

    readings = await asyncio.gather(*(status(city) for city in CITIES))
    return JSONResponse(dict(zip(CITIES, readings)))


@app.get("/api/forecast/{city}")
async def get_forecast(city: str):
    return await prediction(city, await snapshot(city))


@app.get("/api/city/{city}")
async def city_dashboard(city: str):
    """Return the chart and predictions from the same timestamp as the main card."""
    data = await snapshot(city)
    try:
        outlook = await prediction(city, data)
    except HTTPException as exc:
        if exc.status_code not in (500, 503):
            raise
        outlook = None
    # Reuse immutable JSON only, never an HTTP response or visitor headers.
    if "dashboard_body" not in data:
        data["dashboard_body"] = JSONResponse({
            "status": data["status"], "daily": data["daily"], "hourly": data["hourly"],
            "forecast": outlook,
        }).body
    return Response(data["dashboard_body"], media_type="application/json")


def history_bytes(city, days):
    rows = archive(city)[-days:]
    return JSONResponse({
        "dates": [r["date"].isoformat() for r in rows],
        **{k: [r[k] for r in rows] for k in (*TARGETS, "temp")},
        "station": rows[-1]["station"], "source": "historical",
    }).body


@app.get("/api/history/{city}")
async def get_history(city: str, days: Annotated[int, Query(ge=1, le=365)] = 90):
    return Response(app.state.history(city, days), media_type="application/json")


def station_preview(city):
    data = historical_snapshot(archive(city), {})
    return {"status": dict(data["status"], city=city), "hourly": [],
            "daily": data["daily"], "forecast": None}


@app.get("/api/archive/{city}")
async def station_snapshot(city: str):
    """A dated, local view while an external feed is loading or unreachable."""
    return station_preview(city)


@app.get("/api/realtime-status")
async def get_realtime_status():
    hour = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
    active = [city for city, cached in app.state.cache.items()
              if cached["hour"] == hour and cached["until"] > time.monotonic()
              and cached["data"]["status"]["source"] == "realtime"]
    return {"available": bool(active), "cities": list(CITIES), "current": active}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT)
