"""Optional chronological evaluation. Never score the production fit on its own inputs."""
from sklearn.metrics import mean_absolute_error, root_mean_squared_error, r2_score

from forecasting import DAY, TARGETS, fit, observations, predict, predict_many


def report(label, pairs):
    if not pairs:
        print(label, "No matching dates")
        return
    dates = [actual["date"] for actual, _ in pairs]
    print(f"{label}: {min(dates)} to {max(dates)} | n={len(pairs)}")
    for field in TARGETS:
        y = [actual[field] for actual, _ in pairs]
        predicted = [estimate[field] for _, estimate in pairs]
        r2 = f"{r2_score(y, predicted):.3f}" if len(set(y)) > 1 else "undefined"
        print(f"  {field}: MAE={mean_absolute_error(y, predicted):.2f} "
              f"RMSE={root_mean_squared_error(y, predicted):.2f} R²={r2}")


def evaluate():
    cities = observations()
    # Align the four 80% cutoffs so a different city's future cannot enter training.
    cutoff = min(rows[int(len(rows) * .8) - 1]["date"] for rows in cities.values())
    train = {c: [r for r in rows if r["date"] <= cutoff] for c, rows in cities.items()}
    fitted, count = fit(train)
    print(f"Training through {cutoff} on {count} pairs. Recursive runs persist weather and gases.")
    for city, rows in cities.items():
        print(city)
        history = train[city]
        actuals = {r["date"]: r for r in rows if r["date"] > cutoff and not r["orig_pm_missing"]
                   and all(r[k] is not None for k in TARGETS)}
        windows = [rows[max(0, i - 6):i + 1] for i in range(len(history) - 1, len(rows) - 1)
                   if all(rows[i][k] is not None for k in TARGETS)]
        for lead, estimates in enumerate(predict_many(fitted, city, windows), 1):
            pairs, baseline = [], []
            for window, estimate in zip(windows, estimates):
                target = actuals.get(estimate["date"])
                if target is not None:
                    pairs.append((target, estimate))
                    baseline.append((target, window[-1]))
            if lead == 1:
                report("Persistence", baseline)
                report("One-step", pairs)
            elif pairs:
                actual = [r["aqi"] for r, _ in pairs]
                mae = mean_absolute_error(actual, [r["aqi"] for _, r in pairs])
                ref = mean_absolute_error(actual, [r["aqi"] for _, r in baseline])
                print(f"Day {lead} AQI | n={len(pairs)} MAE={mae:.2f} persistence={ref:.2f}")
        sequence = predict(fitted, city, history, (rows[-1]["date"] - history[-1]["date"]).days)
        report("Recursive", [(actuals[r["date"]], r) for r in sequence if r["date"] in actuals])


if __name__ == "__main__":
    evaluate()
