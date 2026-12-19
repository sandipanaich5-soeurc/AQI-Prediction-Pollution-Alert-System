# AeroSense · Air quality and weather

Track Delhi, Kolkata, Jalore and Nagapattinam. The dashboard has an hourly overview,
a seven-day outlook, a comparison of the four cities and a separate station archive.
All dates and times use Indian Standard Time.

## Deploy on Vercel from GitHub

[Open the Vercel dashboard](https://aqi-prediction-pollution-alert-syst.vercel.app/).

Import this repository from GitHub in [Vercel](https://vercel.com/new).
Use the repository root (`./`), the **FastAPI** preset and default install,
build and output settings. Keep `main` as the production branch.
Vercel detects `server.py` and installs `requirements.txt` using Python 3.14
from `.python-version`. The separate `aerosense-web/` directory is excluded
from this build. No Node build or model retraining is needed.

Open-Meteo works without a key. For an optional backup provider, set
`OPENWEATHER_API_KEY` in the project's production environment variables
and redeploy. Keep the key out of Git and browser settings.

After deployment, open the production URL signed out and check all four
cities, the forecast and the station history. Check `/api/status/Delhi`
for the data source. An archived reading indicates that live data is
unavailable. A request to `/api/history/Delhi?days=366` should return 422.

The API allows up to 240 requests per minute per Vercel client address
and 6,000 requests per minute per running Python instance. These counters
reset on restart and are independent across instances. For a site-wide
limit, use Vercel Firewall. Only deploy trusted model files. The server
loads the trained joblib model from the repository at startup.

### Check concurrent requests locally

Run `.\.venv\Scripts\python.exe -B -m unittest discover -s tests -v` from
the project root. The checks use the actual model, simulated weather and
one FastAPI instance. They exercise 100 simultaneous city requests followed
by 100 four-city comparisons from one address, forecast failure and recovery,
rate limits, and response headers. They make no requests to the live site.

The dashboard uses one `/api/compare` request for all four cities. Each
instance reuses city observations, forecast results and encoded JSON.
Failed forecasts can retry after 60 seconds or when the observation changes.
The CDN may cache the public page and static assets. API responses and
errors remain uncached by browsers and the CDN.

## Existing public dashboard

[Open AeroSense](https://aerosense-india-4cities.sandipanaich5.chatgpt.site) in a browser.
The hosted dashboard runs independently of the Windows server. Its Worker
uses the same trained trees and station records as the local application.
The public version uses the keyless Open-Meteo feeds. If a hosted feed is
missing, the browser can request the same public city coordinates directly
from Open-Meteo and return those hourly readings for a private calculation.
The shared cache never stores visitor-supplied inputs. Archived data stays
available if both requests fail. No local API keys are deployed.

The hosted source lives in `aerosense-web/`. After changing the local
model, station records or dashboard, run `.\.venv\Scripts\python.exe export_site.py`
from the project root, then run `node build.mjs` inside `aerosense-web/` and
publish a new version of the existing Site. Changes to Python logic also
require updating the matching JavaScript in `worker.mjs` or `measurements.mjs`.

### Check the hosted build locally

Run these commands inside `aerosense-web/` before publishing.

```powershell
node build.mjs
node security-check.mjs
node concurrency-check.mjs
```

The checks simulate concurrent visitors with mock weather feeds in one Node
process. They do not measure production capacity. Each running Worker instance
shares public city refreshes and limits browser-submitted calculations to 600
per minute, with a limit of 40 per IP when the host provides an address.
Visitors on shared Wi-Fi may see a delayed forecast. If the browser can
retrieve complete air data, current AQI alerts continue during that delay.

## Set up the dashboard on Windows

Use **64-bit CPython 3.14** on Windows x64. The reference installation uses Python 3.14.6.
Open PowerShell in the folder containing `START.bat` and run these commands once.

```powershell
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

If the Python launcher (`py`) is unavailable, check that `python --version` reports
3.14.x and run `python -m venv .venv` for the first command. Activation is optional.
When moving the project, create a fresh `.venv` in the new location.

## Run the dashboard

Double-click `START.bat` or run the following command in PowerShell.

```powershell
.\START.bat
```

Open [the dashboard](http://127.0.0.1:12002/) after Uvicorn reports that startup
is complete. Keep the terminal open and press **Ctrl+C** to stop the server.
The launcher uses the project's `.venv\Scripts\python.exe`. If the environment
is missing, it displays the setup commands and exits.

Keep `assets/`, `dashboard.html`, `cleaned_data/all_cities_with_aqi.csv` and
`models/aircast.joblib` alongside the Python project. Open the dashboard through
the server in a recent browser. The interface, illustrations and charts are served
locally. The server needs internet access for current conditions.

## Readings and alerts

- Select a city at the top. The dashboard checks for updates every five minutes
  while open and when the tab becomes visible. The displayed time is the air
  reading's time. Several checks may return the same hourly estimate. If air
  or temperature data is missing the dashboard checks again after one minute.
- The default feeds are [Open-Meteo weather](https://open-meteo.com/en/docs) and
  [Open-Meteo air quality](https://open-meteo.com/en/docs/air-quality-api) using
  [Copernicus CAMS global forecasts](https://atmosphere.copernicus.eu/).
  The public endpoints support non-commercial use without a key. Review the
  [provider terms](https://open-meteo.com/en/terms) before publishing a service.
  Over India, CAMS uses a grid of roughly 45 km. Its underlying three-hourly
  forecast updates twice daily. Hourly estimates can miss local pollution spikes.
- **Alerts** monitors the selected city. The default threshold is AQI 201 (Poor).
  Change the threshold, include the first forecast day that crosses it, or opt
  into desktop notifications. Browser permission and an open, active dashboard
  are needed for notifications. Browser throttling can delay alerts. Preferences
  are local to that browser. The app has no background push service.
- **Station archive** shows the original dated 2025 CSV readings while current
  air data is unavailable. The dashboard can briefly show the archive as the
  online feeds load. Any projection from those readings follows their original
  dates. Current weather can still appear separately with its own timestamp.
  Alerts pause for archived, incomplete or failed air updates.
- **History** always uses the CSV. The chart leaves gaps for missing days.
  The particle charts use hourly concentrations in the 24-hour view and daily
  concentrations for longer periods. A missing measurement displays as unavailable.

### How the index is estimated

The current display uses the [Indian National AQI breakpoints](https://airquality.cpcb.gov.in/ccr_docs/About_AQI.pdf)
and [CPCB calculation guidance](https://www.airquality.cpcb.gov.in/ccr_docs/How_AQI_Calculated.pdf).
It is an indicative calculation from modelled concentrations. Consult the official
station bulletin for a regulatory reading.

The highest eligible pollutant sub-index sets the result. The app uses 24-hour
windows with at least 16 readings for PM₂.₅, PM₁₀, NO₂, SO₂ and NH₃ when available,
and eight hourly readings for CO and O₃. CO is in mg/m³ and the others in µg/m³.
The open-ended Severe band extends the last slope up to an index of 500.
At least three pollutants including a particulate measure are required. Otherwise
the app can display a labelled PM₂.₅-only estimate, using the latest PM₂.₅ if its
daily mean is unavailable. This pauses full AQI forecasts and warnings. The CSV
retains its supplied AQI and dominant pollutants.

### Optional OpenWeather fallback

If either primary feed fails, the server can use OpenWeather for that feed.
To enable it, stop the server and run these commands in the same PowerShell
window. Paste the key at the masked prompt.

```powershell
$aqiKey = Read-Host "OpenWeather API key" -AsSecureString
$env:OPENWEATHER_API_KEY = [System.Net.NetworkCredential]::new('', $aqiKey).Password
.\START.bat
```

The server reads the key at startup. To disable the fallback, stop it, run
`Remove-Item Env:OPENWEATHER_API_KEY` and relaunch. The browser never needs the key.

## Forecast model

`forecasting.py` trains one Extra Trees regressor across the four cities to
estimate next-day AQI, PM₂.₅ and PM₁₀ together. The shipped model uses **1,416
consecutive-day training pairs** from 1,449 daily records in 2025. Training skips
targets flagged as originally missing PM and pairs separated by a calendar gap.
The pipeline learns median values and missing-data flags from the training inputs.

The 47 inputs include city, seasonal and weekend effects, wind direction, wind
speed, temperature, humidity, rain, pressure, solar radiation, gas levels, the
PM₂.₅/PM₁₀ ratio, recent changes and variability. Pollution lags and rolling
means are expressed as offsets from the most recent reading. Each forecast starts
from the latest available daily windows. Predicted pollution feeds the next
day's inputs. Forecast weather and gas concentrations update those inputs when
available. Otherwise the last conditions carry forward. The first day uses
conditions known at the forecast origin. Future weather cannot change the
archived station records.

The model learns daily changes in AQI and both particle concentrations.
Each step adds 70% of the predicted change to the last level, damping noisy
day-to-day fluctuations. AQI stays between 0 and 500, particle concentrations
stay nonnegative, and forecast PM₁₀ cannot fall below PM₂.₅. The forecast AQI is a statistical
estimate and can differ from an index calculated using its two particle forecasts
alone. The dataset contains about one year from one station per city. Coverage
varies, including missing pressure in Jalore and missing rain in Nagapattinam.
The shift from station measurements to area estimates and errors over seven
recursive days both limit precision.

### Retraining and evaluation

Use the pinned environment with scikit-learn 1.9.1. Restart the server after
retraining. Startup checks the CSV checksum and model version. If the CSV changes,
regenerate the model from the updated data before launching.

```powershell
.\.venv\Scripts\python.exe forecasting.py
```

For a separate retrospective evaluation, run the following command.

```powershell
.\.venv\Scripts\python.exe eval_final.py
```

Evaluation fits a separate model through the earliest of the four chronological
80% cutoffs. From each eligible date it predicts the next seven days without
using later observations as inputs. It matches predictions to exact target
dates and compares each lead with repeating the latest observation. A separate
long recursive run starts at the cutoff and continues without new observations.
Both runs carry weather and gases forward because archived forecasts are unavailable.

#### December 2026 model review

The following mean absolute errors are in AQI points. Lower is better.
Training ended on 18 October 2025. Scoring ran from 19 October to 30 December
2025 (29 December for Nagapattinam). The final deployment retrains on all
available pairs after evaluation.

| City | Next-day samples | Previous model | Repeat last value | Revised model | Day 7 revised | Day 7 repeat |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Delhi | 73 | 93.26 | 42.44 | 41.74 | 51.03 | 59.37 |
| Kolkata | 73 | 33.01 | 34.51 | 32.36 | 47.48 | 52.90 |
| Jalore | 73 | 26.04 | 28.37 | 27.69 | 48.24 | 52.69 |
| Nagapattinam | 65 | 19.42 | 19.03 | 18.45 | 31.49 | 34.92 |

These dates informed model selection, so they provide validation estimates.
The revised model reduced large seasonal errors in Delhi. Jalore lost accuracy
against the previous model, especially at day 7 (previously about 34 points).
Earlier seasonal checks also found intervals where repeating the last reading
worked better. Long recursive runs can drift substantially. Limit dashboard use
to the seven-day outlook and refresh with new data. No independent 2026 station
measurements were supplied for validating the current feed.

### Project files

- `server.py` serves the dashboard and caches snapshots for up to five minutes.
- `conditions.py` fetches air and weather, handles units and estimates the AQI.
  It retries Open-Meteo once on a timeout or connection failure. The weather
  retry requests only today's hours, so the outlook can temporarily lack future
  weather. HTTP errors such as rate limits skip the immediate retry.
- `dashboard.html` and `assets/` contain the interface and charts.
- The original workspace keeps the old debugging server and evaluation
  scripts in `legacy-dashboard/`. The older city-specific
  `models/*_rf_model.pkl` files remain for historical report generation.
- Reports and presentations describe the earlier experiments. Their tools have
  separate dependencies and their metrics do not describe this new model.

## Repository contents

The GitHub project includes the Python dashboard, the four-city CSV, the
trained model, training and evaluation scripts, and the hosted source under
`aerosense-web/`. Run `node build.mjs` in that directory to recreate `dist/`.

The original workspace also keeps earlier models, legacy scripts, research
reports, presentations and their generation tools. These are excluded from
Git along with local environments, credentials and generated build files.
The original `aerosense-web/` checkout retains its own deployment history.
The parent repository tracks its source as ordinary files so a GitHub clone
can build both versions without a separate checkout.
