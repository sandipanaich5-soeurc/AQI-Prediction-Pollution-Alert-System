"""Hourly air and weather data. All time buckets use local Indian civil time."""
import asyncio
import logging
import math
import os
from datetime import datetime, timedelta, timezone
from statistics import mean

import requests

from forecasting import CITIES, DAY, GASES, WEATHER, number

IST = timezone(timedelta(hours=5, minutes=30))
HOUR = timedelta(hours=1)
KEY = os.environ.get("OPENWEATHER_API_KEY", "").strip()
LOGGER = logging.getLogger("uvicorn.error")
AIR = {
    "pm25": "pm2_5", "pm10": "pm10", "no2": "nitrogen_dioxide",
    "so2": "sulphur_dioxide", "o3": "ozone", "co": "carbon_monoxide",
}
MET = {
    "temp": "temperature_2m", "rh": "relative_humidity_2m", "ws": "wind_speed_10m",
    "wd": "wind_direction_10m", "rain": "precipitation", "bp": "surface_pressure",
    "sr": "shortwave_radiation", "code": "weather_code", "daylight": "is_day",
    "feels": "apparent_temperature",
}
# Indian National AQI breakpoints. CO is mg/m³ and the rest are µg/m³.
# https://airquality.cpcb.gov.in/ccr_docs/About_AQI.pdf
LIMITS = {
    "pm25": (30, 60, 90, 120, 250), "pm10": (50, 100, 250, 350, 430),
    "no2": (40, 80, 180, 280, 400), "so2": (40, 80, 380, 800, 1600),
    "co": (1, 2, 10, 17, 34), "o3": (50, 100, 168, 208, 748),
    "nh3": (200, 400, 800, 1200, 1800),
}
BANDS = ("Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe")


def category(value):
    return BANDS[sum(value > x for x in (50, 100, 200, 300, 400))] if value is not None else None


def subindex(key, value):
    bounds = LIMITS[key]
    # Continue the last slope in the open severe band, capped at 500.
    lower = score = 0
    for upper, top in zip((*bounds, 2 * bounds[-1] - bounds[-2]), (50, 100, 200, 300, 400, 500)):
        if value <= upper:
            return round(score + (value - lower) * (top - score) / (upper - lower))
        lower, score = upper, top
    return 500


def readings(raw, names):
    row = {}
    for key, name in names.items():
        value = number(raw.get(name))
        if value is not None and key not in ("temp", "feels") and value < 0:
            value = None
        row[key] = value / 1000 if key == "co" and value is not None else value
    return row


async def download(url, *, retry=False, retry_params=None, **params):
    for attempt in range(2):
        try:
            response = await asyncio.to_thread(requests.get, url, params=params,
                                               timeout=(3, 5), allow_redirects=False)
            if 300 <= response.status_code < 400:
                LOGGER.warning("Provider %s returned a redirect", url.split("/")[2])
                return {}
            response.raise_for_status()
            body = response.json()
            return body if isinstance(body, dict) else {}
        except (requests.RequestException, ValueError) as exc:
            # Retry transient transport failures once. Respect HTTP errors such
            # as a rate limit and never log a URL that may contain a credential.
            if retry and attempt == 0 and isinstance(exc, (requests.Timeout, requests.ConnectionError)):
                params.update(retry_params or {})
                await asyncio.sleep(0.25)
                continue
            LOGGER.warning("Provider %s unavailable (%s)", url.split("/")[2], type(exc).__name__)
            return {}


async def meteo(city, names):
    lat, lon = CITIES[city]
    air = names is AIR
    url = ("https://air-quality-api.open-meteo.com/v1/air-quality" if air
           else "https://api.open-meteo.com/v1/forecast")
    options = {"domains": "cams_global"} if air else {"wind_speed_unit": "ms"}
    # A smaller weather request can still provide today's readings on a slow
    # connection. Air needs its averaging history even on a retry.
    fallback = None if air else {"past_days": 0, "forecast_days": 1}
    body = await download(url, retry=True, retry_params=fallback,
                          latitude=lat, longitude=lon, timezone="Asia/Kolkata",
                          hourly=",".join(names.values()), past_days=31 if air else 8,
                          forecast_days=5 if air else 8, **options)
    columns = body.get("hourly")
    if not isinstance(columns, dict) or not isinstance(columns.get("time"), list):
        return {}
    rows = {}
    for i, stamp in enumerate(columns["time"]):
        try:
            hour = datetime.fromisoformat(stamp).replace(tzinfo=IST, minute=0)
        except (ValueError, TypeError):
            continue
        raw = {k: v[i] for k, v in columns.items() if isinstance(v, list) and i < len(v)}
        rows[hour] = readings(raw, names)
    return rows


async def openweather(city, now):
    """Optional alternate feed, used when the keyless service is unavailable."""
    lat, lon = CITIES[city]
    params = {"lat": lat, "lon": lon, "appid": KEY}
    base = "https://api.openweathermap.org/data/2.5/"
    history, latest, conditions = await asyncio.gather(
        download(base + "air_pollution/history", start=int((now - 8 * DAY).timestamp()),
                 end=int(now.timestamp()), **params),
        download(base + "air_pollution", **params),
        download(base + "weather", units="metric", **params),
    )
    air, weather = {}, {}
    for body in (history, latest):
        for item in body.get("list") or []:
            if not isinstance(item, dict) or not isinstance(item.get("dt"), int):
                continue
            hour = datetime.fromtimestamp(item["dt"], IST).replace(minute=0, second=0)
            if isinstance(item.get("components"), dict):
                air[hour] = readings(item["components"], {k: "pm2_5" if k == "pm25" else k for k in LIMITS})
    if conditions.get("dt") and isinstance(conditions.get("main"), dict):
        hour = datetime.fromtimestamp(conditions["dt"], IST).replace(minute=0, second=0)
        main, wind = conditions["main"], conditions.get("wind") or {}
        weather[hour] = dict(temp=number(main.get("temp")), feels=number(main.get("feels_like")),
                             rh=number(main.get("humidity")), bp=number(main.get("grnd_level")),
                             ws=number(wind.get("speed")), wd=number(wind.get("deg")),
                             rain=number((conditions.get("rain") or {}).get("1h")))
    return air, weather


def hours_ending(series, end):
    return [series.get(end - i * HOUR, {}) for i in range(24)]


def air_window(series, end):
    rows = hours_ending(series, end)
    values, indices = {}, {}
    for key in LIMITS:
        short = key in ("co", "o3")
        samples = [r[key] for r in rows[:8 if short else 24] if r.get(key) is not None]
        values[key] = None
        if len(samples) >= (8 if short else 16):
            values[key] = mean(samples)
            indices[key] = subindex(key, values[key])
    if len(indices) >= 3 and ("pm25" in indices or "pm10" in indices):
        dominant = max(indices, key=indices.get)
        return dict(values, aqi=indices[dominant], pollutant=dominant, aqi_basis="multi_pollutant")
    pm = values["pm25"] if values["pm25"] is not None else rows[0].get("pm25")
    if pm is None:
        return None
    return dict(values, pm25=pm, aqi=subindex("pm25", pm), pollutant=None, aqi_basis="pm25_only")


def weather_window(series, end):
    rows = hours_ending(series, end)
    result = {}
    for key in WEATHER:
        values = [r[key] for r in rows if r.get(key) is not None]
        if not values:
            continue
        if key == "wd":
            angles = [math.radians(v) for v in values]
            result[key] = math.degrees(math.atan2(mean(map(math.sin, angles)), mean(map(math.cos, angles)))) % 360
        else:
            result[key] = mean(values)
    return result


def latest(series, end, fields):
    for i in range(3):
        stamp = end - i * HOUR
        if any(series.get(stamp, {}).get(key) is not None for key in fields):
            return stamp
    return None


def point(row, stamp):
    # A single-pollutant sub-index must not appear on the full AQI series.
    aqi = None if row.get("aqi_basis") == "pm25_only" else row.get("aqi")
    return dict(time=stamp.isoformat(), aqi=aqi, pm25=row.get("pm25"), pm10=row.get("pm10"))


async def current_snapshot(city):
    now = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
    air, weather = await asyncio.gather(meteo(city, AIR), meteo(city, MET))
    provider = "Open-Meteo · CAMS"
    weather_provider = "Open-Meteo"
    end = latest(air, now, ("pm25", "pm10"))
    met_hour = latest(weather, now, ("temp", "ws", "rh"))
    index = air_window(air, end) if end else None
    if KEY and (index is None or met_hour is None):
        alternate_air, alternate_weather = await openweather(city, now)
        if index is None:
            air = alternate_air
            end = latest(air, now, ("pm25", "pm10"))
            index = air_window(air, end) if end else None
            provider = "OpenWeather"
        if met_hour is None:
            weather = alternate_weather
            met_hour = latest(weather, now, ("temp", "ws", "rh"))
            weather_provider = "OpenWeather"

    current_weather = weather.get(met_hour, {})
    weather_status = {k: current_weather.get(k) for k in MET}
    weather_status["weather_at"] = met_hour.isoformat() if met_hour else None
    weather_status["weather_provider"] = weather_provider if met_hour else None
    if not index:
        return None, weather_status
    current = air[end]
    status = {
        **weather_status, **current, "aqi": index["aqi"], "category": category(index["aqi"]),
        "pollutant": index["pollutant"], "aqi_basis": index["aqi_basis"],
        "source": "realtime", "provider": provider, "observed_at": end.isoformat(),
    }

    hourly, daily, inputs = [], [], []
    for i in reversed(range(24)):
        hour = end - i * HOUR
        window = air_window(air, hour) or {}
        hourly.append(point(dict(air.get(hour, {}), aqi=window.get("aqi"),
                                 aqi_basis=window.get("aqi_basis")), hour))
    for i in reversed(range(30)):
        hour = end - i * DAY
        window = air_window(air, hour)
        daily.append(point(window or {}, hour.date()))
        if i < 7 and window and window["aqi_basis"] == "multi_pollutant":
            inputs.append({**window, **weather_window(weather, hour), "date": hour.date()})

    outlook = {}
    for lead in range(1, 8):
        hour = end + lead * DAY
        day = hour.date()
        future = weather_window(weather, hour)
        gases = air_window(air, hour)
        if gases:
            future.update({k: gases.get(k) for k in GASES})
        midday = weather.get(hour.replace(hour=12), {})
        future["code"] = midday.get("code")
        future["midday_temp"] = midday.get("temp")
        outlook[day] = future

    return dict(status=status, hourly=hourly, daily=daily, inputs=inputs, outlook=outlook), weather_status
