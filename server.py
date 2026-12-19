"""AeroSense city snapshots, daily forecasts and station archive."""
import asyncio
import logging
import mimetypes
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Annotated

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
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


@app.middleware("http")
async def protect(request: Request, call_next):
    api = request.url.path.startswith("/api/")
    try:
        if api and not allow_api_request(request):
            response = JSONResponse({"detail": "Please retry shortly"}, status_code=429,
                                    headers={"Retry-After": "60"})
        else:
            response = await call_next(request)
    except Exception:
        LOGGER.exception("Dashboard request failed")
        response = JSONResponse({"detail": "Internal error"}, status_code=500)
    response.headers.update(SECURITY_HEADERS)
    if api or response.status_code >= 400:
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/")
async def dashboard():
    return FileResponse(ROOT / "dashboard.html", headers={"Cache-Control": "no-cache"})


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
        data, weather = await current_snapshot(city)
        if data is None:
            data = historical_snapshot(rows, weather)
        data["status"].update(city=city, checked_at=datetime.now(IST).isoformat(timespec="seconds"))
        status = data["status"]
        complete = (status["source"] == "realtime" and status["aqi_basis"] == "multi_pollutant"
                    and status.get("temp") is not None and status.get("pm10") is not None)
        lifetime = 300 if complete else 60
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
    async with app.state.locks[city]:
        if "forecast" not in data:
            data["forecast"] = await asyncio.to_thread(forecast, city, data)
        return data["forecast"]


@app.get("/api/status/{city}")
async def get_status(city: str):
    return (await snapshot(city))["status"]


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
        if exc.status_code != 503:
            raise
        LOGGER.info("Insufficient air data to forecast for %s", city)
        outlook = None
    except Exception:
        LOGGER.exception("Forecast unavailable for %s", city)
        outlook = None
    return {"status": data["status"], "daily": data["daily"], "hourly": data["hourly"],
            "forecast": outlook}


@app.get("/api/history/{city}")
async def get_history(city: str, days: Annotated[int, Query(ge=1, le=365)] = 90):
    rows = archive(city)[-days:]
    return {"dates": [r["date"].isoformat() for r in rows],
            **{k: [r[k] for r in rows] for k in (*TARGETS, "temp")},
            "station": rows[-1]["station"], "source": "historical"}


@app.get("/api/archive/{city}")
async def station_snapshot(city: str):
    """A dated, local view while an external feed is loading or unreachable."""
    data = historical_snapshot(archive(city), {})
    return {"status": dict(data["status"], city=city), "hourly": [],
            "daily": data["daily"], "forecast": None}


@app.get("/api/realtime-status")
async def get_realtime_status():
    active = [city for city, cached in app.state.cache.items()
              if cached["until"] > time.monotonic() and cached["data"]["status"]["source"] == "realtime"]
    return {"available": bool(active), "cities": list(CITIES), "current": active}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT)
