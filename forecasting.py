"""Daily forecasts shared by the dashboard, training command and backtest."""
from datetime import timedelta
from hashlib import sha256
from math import cos, isfinite, pi, radians, sin
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import TransformedTargetRegressor
from sklearn.ensemble import ExtraTreesRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parent
CSV = ROOT / "cleaned_data" / "all_cities_with_aqi.csv"
ARTIFACT = ROOT / "models" / "aircast.joblib"
CITIES = {
    "Delhi": (28.6139, 77.2090),
    "Kolkata": (22.5726, 88.3639),
    "Jalore": (25.3432, 72.6161),
    "Nagapattinam": (10.7657, 79.8429),
}
TARGETS = ("aqi", "pm25", "pm10")
GASES = ("no2", "so2", "co", "o3")
WEATHER = ("temp", "rh", "ws", "wd", "rain", "bp", "sr")
DAY = timedelta(days=1)
SCHEMA = 2
# Shrink uncertain day-to-day changes toward persistence.
CHANGE_WEIGHT = 0.7


def number(value):
    try:
        value = float(value)
        return value if isfinite(value) else None
    except (TypeError, ValueError):
        return None


def observations():
    data = pd.read_csv(CSV)
    numeric = (*TARGETS, *GASES, *WEATHER, "orig_pm_missing")
    required = {*numeric, "date", "city", "station", "aqi_category", "dominant_pollutant"}
    if required.difference(data):
        raise ValueError(f"Missing CSV columns: {sorted(required.difference(data))}")
    data["date"] = pd.to_datetime(data["date"], format="%Y-%m-%d").dt.date
    if data[["city", "date"]].isna().any().any() or data.duplicated(["city", "date"]).any():
        raise ValueError("Missing or duplicate dated city observations")
    for key in numeric:
        values = pd.to_numeric(data[key], errors="raise")
        limit = {"aqi": 500, "rh": 100, "wd": 360}.get(key)
        if (np.isinf(values).any() or (key != "temp" and (values < 0).any())
                or (limit and (values > limit).any())):
            raise ValueError(f"Invalid CSV measurements in {key}")
        data[key] = values
    result = {}
    for city in CITIES:
        rows = data[data.city == city].sort_values("date").copy()
        if rows.empty or rows.iloc[-1][list(TARGETS)].isna().any():
            raise ValueError(f"Missing starting readings for {city}")
        result[city] = rows.astype(object).where(pd.notna(rows), None).to_dict("records")
    return result


def features(city, history):
    """Only values known at the origin, with exact calendar lags."""
    now = history[-1]
    day = now["date"]
    days = {r["date"]: r for r in history[-7:]}
    tomorrow = day + DAY
    season = 2 * pi * tomorrow.timetuple().tm_yday / 365.25
    bearing = radians(now["wd"]) if now.get("wd") is not None else np.nan
    fields = {key: now.get(key) for key in (*GASES, *WEATHER) if key != "wd"}
    fields.update(
        wind_east=sin(bearing), wind_north=cos(bearing),
        year_sin=sin(season), year_cos=cos(season),
        weekend=int(tomorrow.weekday() >= 5),
        pm_ratio=now["pm25"] / now["pm10"] if now.get("pm10") and now.get("pm25") is not None else None,
    )
    for name in CITIES:
        fields["city_" + name] = int(city == name)
    for key in (*TARGETS, "temp", "ws", "rh"):
        window = [days.get(day - i * DAY, {}).get(key) for i in range(7)]
        present = [v for v in window if v is not None]
        fields[key + "_prev"] = window[1]
        fields[key + "_change"] = window[0] - window[1] if None not in window[:2] else None
        recent = [v for v in window[:3] if v is not None]
        fields[key + "_mean3"] = np.mean(recent) if recent else None
        if key in TARGETS:
            fields[key + "_lag2"] = window[2]
            fields[key + "_mean7"] = np.mean(present) if present else None
            fields[key + "_std7"] = np.std(present) if present else None
            # Learn departures from today's level. Absolute pollution lags
            # pulled winter predictions toward the lower training average.
            for suffix in ("prev", "lag2", "mean3", "mean7"):
                name = f"{key}_{suffix}"
                value = fields[name]
                fields[name] = value - now[key] if value is not None else None
    return fields


def fit(cities):
    examples, targets = [], []
    for city, rows in cities.items():
        for i, target in enumerate(rows[1:]):
            origin = rows[i]
            if target["date"] != origin["date"] + DAY or target["orig_pm_missing"]:
                continue
            if any(target[k] is None or origin[k] is None for k in TARGETS):
                continue
            examples.append(features(city, rows[max(0, i - 6):i + 1]))
            targets.append([target[k] - origin[k] for k in TARGETS])
    # Pool the four short records. Scaling keeps the largest target from
    # determining every split. Missing weather has a separate indicator.
    forest = ExtraTreesRegressor(n_estimators=180, min_samples_leaf=4, max_features=0.75,
                                 max_depth=15, random_state=42, n_jobs=1)
    model = make_pipeline(
        SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True),
        TransformedTargetRegressor(regressor=forest, transformer=StandardScaler()),
    )
    model.fit(pd.DataFrame(examples, dtype=float), np.asarray(targets, dtype=float))
    return model, len(examples)


def load_model():
    bundle = joblib.load(ARTIFACT)
    if (bundle["schema"] != SCHEMA or bundle["targets"] != TARGETS
            or bundle["csv_sha256"] != sha256(CSV.read_bytes()).hexdigest()
            or bundle["sklearn"] != sklearn.__version__):
        raise ValueError("Dataset or model version changed. Run forecasting.py to retrain.")
    return bundle["model"]


def predict_many(model, city, histories, steps=7, outlook=None):
    """Batch independent forecast origins without sharing subsequent observations."""
    windows = [list(history[-7:]) for history in histories]
    if not windows:
        return
    for _ in range(steps):
        x = pd.DataFrame([features(city, rows) for rows in windows], dtype=float)
        levels = np.array([[rows[-1][k] for k in TARGETS] for rows in windows])
        values = levels + CHANGE_WEIGHT * model.predict(x)
        if not np.isfinite(values).all():
            raise ValueError("Non-finite model forecast")
        values = np.clip(values, 0, [500, np.inf, np.inf])
        values[:, 2] = np.maximum(values[:, 1], values[:, 2])
        for rows, estimate in zip(windows, values):
            origin = rows[-1]
            target = origin["date"] + DAY
            row = {"date": target, **dict(zip(TARGETS, map(float, estimate)))}
            future = (outlook or {}).get(target, {})
            for key in (*WEATHER, *GASES):
                value = future.get(key)
                row[key] = value if value is not None else origin.get(key)
            rows.append(row)
            del rows[:-7]
        yield [rows[-1] for rows in windows]


def predict(model, city, history, steps=7, outlook=None):
    """Use the same recursive path in production and evaluation."""
    for forecasts in predict_many(model, city, [history], steps, outlook):
        yield forecasts[0]


if __name__ == "__main__":
    source = observations()
    fitted, count = fit(source)
    bundle = {
        "model": fitted, "schema": SCHEMA, "targets": TARGETS, "sklearn": sklearn.__version__,
        "csv_sha256": sha256(CSV.read_bytes()).hexdigest(), "pairs": count,
        "cities": {k: (v[0]["date"], v[-1]["date"]) for k, v in source.items()},
    }
    ARTIFACT.parent.mkdir(exist_ok=True)
    temporary = ARTIFACT.with_suffix(".joblib.tmp")
    joblib.dump(bundle, temporary, compress=3)
    temporary.replace(ARTIFACT)
    print(f"Saved {ARTIFACT.name}: {count} daily pairs, {fitted.n_features_in_} inputs, {TARGETS}")
