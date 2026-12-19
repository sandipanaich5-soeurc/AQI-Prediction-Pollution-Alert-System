import { icon, face, skyline, weatherArt, condition } from './art.js';
import { clearChart, drawChart, display, formatDate, clock, mean } from './charts.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const regions = { Delhi: 'National Capital Territory', Kolkata: 'West Bengal', Jalore: 'Rajasthan', Nagapattinam: 'Tamil Nadu' };
const cities = Object.keys(regions);
const pages = ['overview', 'forecast', 'compare', 'history'];
const limits = [0, 50, 100, 200, 300, 400, 500];
const bands = ['Good', 'Satisfactory', 'Moderate', 'Poor', 'Very Poor', 'Severe'];
const colors = [
  ['#d3f7e6', '#056448', '#26b786'], ['#e3f6d3', '#36640f', '#83bf50'],
  ['#fff0bc', '#805208', '#eab538'], ['#ffe0c6', '#9b3d0b', '#fa9244'],
  ['#ffd9d9', '#a0252d', '#e65856'], ['#efd6eb', '#802568', '#a84695']
];
const names = { pm25: 'PM₂.₅', pm10: 'PM₁₀', no2: 'NO₂', so2: 'SO₂', o3: 'O₃', co: 'CO', nh3: 'NH₃' };
const references = { pm25: 90, pm10: 250, no2: 180, so2: 380, o3: 168, co: 10 };
const band = n => limits.slice(1, -1).filter(limit => n > limit).length;
const tint = n => `--pale:${colors[band(n)][0]};--deep:${colors[band(n)][1]}`;
const badge = (aqi, label = aqi) => Number.isFinite(aqi)
  ? `<span class="badge" style="${tint(aqi)}">${esc(label)}</span>` : 'Unavailable';
const wind = speed => display(speed == null ? null : speed * 3.6, ' km/h', 1);
const isHour = value => value?.includes('T');
const stamp = value => !value ? 'Unavailable' : formatDate(value) + (isHour(value) ? ' · ' + clock(value) + ' IST' : '');
const empty = text => `<p class="empty">${text}</p>`;
const pair = (label, value) => `<div class="pair"><span>${label}</span><b>${value}</b></div>`;
const bar = (percent, color) => `<div class="track" aria-hidden="true"><span style="width:${Math.min(100, Math.max(0, percent))}%;background:${color}"></span></div>`;
const table = (headings, rows) => `<div class="table-wrap"><table><thead><tr>${headings.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;

function read(key) {
  try { return localStorage.getItem('air.' + key) ?? memory.get(key); } catch { return memory.get(key); }
}
const memory = new Map();
function save(key, value) {
  memory.set(key, value);
  try { localStorage.setItem('air.' + key, value); } catch { /* Preferences stay in memory. */ }
}

let city = cities.includes(read('city')) ? read('city') : 'Delhi';
let data = null, period = null, page, station;
let generation = 0, archiveRequest = 0, comparisonRequest = 0;
let pending = false, failed = false;
let retryTimer;
const thresholds = [51, 101, 201, 301, 401];
const settings = {
  threshold: thresholds.find(n => String(n) === read('threshold')) ?? 201,
  forecast: read('forecast') !== 'false',
  desktop: read('desktop') === 'true'
};

const pendingReads = new Map();
async function requestData(path) {
  const response = await fetch('/api/' + path, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  // Older standalone exports expose only the individual city routes.
  if (path === 'compare' && response.status === 404) {
    const rows = await Promise.allSettled(cities.map(name => get('status/' + name)));
    return Object.fromEntries(cities.map((name, i) => [name, rows[i].value]));
  }
  if (!response.ok) throw new Error('Data unavailable');
  return response.json();
}

function get(path) {
  if (!pendingReads.has(path)) {
    pendingReads.set(path, requestData(path).finally(() => pendingReads.delete(path)));
  }
  return pendingReads.get(path);
}

function renderOverview(s) {
  const night = s.daylight === 0 && s.source === 'realtime';
  $('scene').innerHTML = skyline(city, s.source === 'realtime' ? s.code : null, night);
  $('scene').parentElement.classList.toggle('night', night);
  const partial = s.aqi_basis === 'pm25_only';
  $('metric').options[0].disabled = partial;
  if (partial && $('metric').value === 'aqi') $('metric').value = 'pm25';
  $('index-title').textContent = partial ? 'PM₂.₅ sub-index' : 'Air quality index';
  $('aqi').textContent = display(s.aqi);
  const i = band(s.aqi);
  $('category').style.cssText = tint(s.aqi);
  $('category').innerHTML = face(i) + esc(s.category);
  const part = (s.aqi - limits[i]) / (limits[i + 1] - limits[i]);
  $('pointer').style.left = 100 * (i + part) / 6 + '%';
  $('main-pollutant').innerHTML = partial ? 'Limited data · PM₂.₅ only'
    : `Main pollutant &nbsp;<b>${names[s.pollutant] || 'Unavailable'}</b>`;
  const detail = !s.weather_at ? 'Weather feed unavailable'
    : !isHour(s.weather_at) ? 'Daily average · ' + formatDate(s.weather_at)
    : s.source === 'historical' || s.observed_at !== s.weather_at ? 'Weather · ' + stamp(s.weather_at)
    : s.code == null ? 'Hourly weather' : condition(s.code, s.daylight);
  const readings = [
    ['drop', 'Humidity', display(s.rh, '%')], ['wind', 'Wind speed', wind(s.ws)],
    ['rain', isHour(s.weather_at) ? 'Precipitation · 1h' : 'Rain', display(s.rain, ' mm', 1)],
    ['pressure', 'Pressure', display(s.bp, ' hPa')]
  ];
  $('weather').innerHTML = `<div class="now">${weatherArt(s.code, s.daylight)}
    <div><div class="${s.temp == null ? 'sub' : 'degrees'}">${display(s.temp, '°C')}</div>
    <p>${detail}${s.feels == null ? '' : ' · Feels like ' + display(s.feels, '°')}</p></div></div>
    <div class="weather-grid">${readings.map(([symbol, label, value]) =>
      `<div class="reading">${icon(symbol)}<div><small>${label}</small>${value}</div></div>`).join('')}</div>`;
  $('pollutant-period').textContent = s.source === 'historical' ? 'Daily station readings'
    : partial ? 'Hourly concentrations' : 'Hourly concentrations · AQI uses 8–24 hour averages';
  $('pollutants').innerHTML = Object.entries(references).map(([key, reference]) => {
    const value = s[key];
    const ratio = value == null ? 0 : value / reference;
    const color = ratio < .33 ? '#34b492' : ratio < .67 ? '#95c450' : ratio < 1 ? '#eab538' : '#f28347';
    const unit = key === 'co' ? 'mg/m³' : 'µg/m³';
    return `<div class="pollutant"><b>${names[key]}</b>${bar(ratio * 100, color)}
      <span>${display(value, '', key === 'co' ? 2 : 1)} ${value == null ? '' : '<small>' + unit + '</small>'}</span></div>`;
  }).join('');
  showTrend();
}

function showTrend() {
  if (!data || page !== 'overview') return;
  const choices = data.hourly.length ? ['24h', '7D', '30D'] : ['7D', '30D', '90D'];
  if (!choices.includes(period)) period = data.hourly.length ? '24h' : '30D';
  $('period').innerHTML = choices.map(label =>
    `<button aria-pressed="${label === period}" data-period="${label}">${label}</button>`).join('');
  const start = Date.parse(data.daily.at(-1)?.time) - (parseInt(period) - 1) * 86400000;
  const rows = period === '24h' ? data.hourly : data.daily.filter(row => Date.parse(row.time) >= start);
  drawChart('trend', rows, $('metric').value);
}

function forecastView() {
  clearChart('future');
  const f = data.forecast;
  const rows = f?.forecasts;
  const historical = f?.source === 'historical';
  const title = historical ? 'Historical projection' : '7-day forecast';
  $('week-title').textContent = title;
  const note = rows?.length ? (historical ? 'Based on station data from ' : 'Based on the air estimate for ') + stamp(f.based_on)
    + (historical ? ' · Archived conditions only' : f.weather_forecast ? ' · Uses forecast weather' : ' · Future weather unavailable') : '';
  $('week-note').textContent = note;
  const problem = empty(pending ? 'Preparing forecast…'
    : data.forecast_limited ? 'Forecast busy. Current readings are available. Retrying in about a minute.'
    : data.status.aqi_basis === 'pm25_only'
    ? 'Forecast paused. A PM₂.₅ reading alone is insufficient.' : 'Forecast unavailable. Refresh to try again.');
  $('week').innerHTML = !rows?.length ? problem : rows.map(r => `<div>
    <b>${formatDate(r.date, 'weekday')}</b><small>${formatDate(r.date, 'short')}</small>
    ${r.code == null ? '' : weatherArt(r.code)}${badge(r.aqi, 'AQI ' + r.aqi)}</div>`).join('');
  $('forecast').innerHTML = `<h2>${title} · ${city}</h2>` + (!rows?.length ? problem :
    `<p class="caption">${note}</p><div class="chart" id="future-chart"></div>
     <p class="caption">Daily model estimates. Uncertainty increases with each day. Temperatures are for noon, wind is averaged over 24 hours.</p>`
    + table(['Date', 'AQI', 'Air quality', 'PM₂.₅ · µg/m³', 'PM₁₀ · µg/m³', 'Weather', 'Wind'],
      rows.map(r => `<tr><td>${formatDate(r.date, 'weekday')}, ${formatDate(r.date)}</td>
        <td>${badge(r.aqi)}</td><td>${esc(r.category)}</td><td>${display(r.pm25, '', 1)}</td><td>${display(r.pm10, '', 1)}</td>
        <td>${r.code == null ? '' : weatherArt(r.code)}${display(r.temp, '°C')}</td><td>${wind(r.ws)}</td></tr>`).join('')));
  if (page === 'forecast' && rows?.length) drawChart('future', rows.map(r => ({ ...r, time: r.date })), 'aqi');
}

async function loadComparison() {
  const request = ++comparisonRequest;
  if (!$('compare').querySelector('table')) $('compare').innerHTML = empty('Checking conditions in all four cities…');
  const comparison = await get('compare').catch(() => ({}));
  if (request !== comparisonRequest) return;
  $('compare').innerHTML = '<h2>City comparison</h2><p class="caption">Check each reading’s source and time before comparing. Select a city to see its overview.</p>'
    + table(['City', 'Air reading · IST', 'Index', 'Category', 'PM₂.₅ · µg/m³', 'PM₁₀ · µg/m³', 'Temperature'],
      cities.map(name => {
        const s = comparison[name];
        const link = `<td><button data-city="${name}">${name} ${icon('arrow')}</button></td>`;
        if (!s) return `<tr>${link}<td colspan="6">Couldn’t load data. Try refreshing.</td></tr>`;
        const label = s.source === 'historical' ? 'Station archive' : stale(s) ? 'Last estimate' : 'Hourly estimate';
        return `<tr>${link}<td>${label}<small>${stamp(s.observed_at)}</small></td>
          <td>${badge(s.aqi)}<small>${s.aqi_basis === 'pm25_only' ? 'PM₂.₅ only' : 'AQI'}</small></td>
          <td>${esc(s.category)}</td><td>${display(s.pm25, '', 1)}</td><td>${display(s.pm10, '', 1)}</td>
          <td>${display(s.temp, '°C')}<small>${stamp(s.weather_at)}</small></td></tr>`;
      }).join(''));
}

function summary(label, value, width, color) {
  return `<div class="summary"><span>${label}</span>${bar(width, color)}<b>${value}</b></div>`;
}

function showHistory() {
  if (!station || page !== 'history') return;
  showStamp();
  const rows = station.dates.map((time, i) => ({
    time, aqi: station.aqi[i], pm25: station.pm25[i], pm10: station.pm10[i], temp: station.temp[i]
  }));
  const valid = rows.filter(r => Number.isFinite(r.aqi));
  $('station').textContent = `${station.station} · ${formatDate(rows[0].time)} – ${formatDate(rows.at(-1).time)} · ${rows.length} readings`;
  drawChart('history', rows, $('history-metric').value);
  const months = new Map();
  for (const row of valid) {
    const key = formatDate(row.time, 'month');
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(row.aqi);
  }
  $('patterns').innerHTML = !valid.length ? '' : '<div><h3>Days by air quality</h3>' + bands.map((name, i) => {
    const percentage = valid.filter(r => band(r.aqi) === i).length / valid.length * 100;
    return summary(name, display(percentage, '%', 1), percentage, colors[i][2]);
  }).join('') + '</div><div><h3>Average AQI by month</h3>' + Array.from(months, ([month, values]) => {
    const avg = mean(values);
    return summary(month, display(avg), avg / 5, colors[band(avg)][2]);
  }).join('') + '</div>';
}

async function loadHistory() {
  const request = ++archiveRequest;
  clearChart('history');
  station = null;
  showStamp();
  $('station').textContent = '';
  $('history-chart').innerHTML = empty('Loading station records…');
  $('history-stats').replaceChildren();
  $('patterns').replaceChildren();
  try {
    const result = await get(`history/${city}?days=${$('days').value}`);
    if (request !== archiveRequest) return;
    station = result;
    showHistory();
  } catch {
    if (request === archiveRequest) $('history-chart').innerHTML = empty('Couldn’t load station history. Refresh to try again.');
  }
}

function modal(title, html) {
  $('dialog-title').textContent = title;
  $('dialog-content').innerHTML = html;
  if (!$('modal').open) $('modal').showModal();
}

function details(key) {
  if (key === 'index') {
    modal('India’s air quality scale', `<p>Current estimates use modelled air concentrations and India’s National AQI thresholds. Local station readings may differ.</p>
      <p>The highest eligible pollutant sub-index sets the AQI. We use 24-hour windows for particles, NO₂, SO₂ and NH₃, and 8 hours for CO and O₃. A PM₂.₅-only estimate is labelled separately. Station history retains the original dataset’s AQI.</p>
      ${bands.map((name, i) => pair(badge(limits[i + 1], name), (limits[i] + (i ? 1 : 0)) + '–' + limits[i + 1])).join('')}
      <p><a class="text-btn" href="https://airquality.cpcb.gov.in/ccr_docs/About_AQI.pdf" target="_blank" rel="noopener">CPCB breakpoints ${icon('arrow')}</a></p>`);
  } else if (key === 'pollutants') {
    modal('Pollutant levels', `<p>Bars show concentration relative to each pollutant’s upper limit in the Moderate band. A full bar means the concentration has reached or exceeded that reference.</p>
      <p>Hourly values can differ from the averages used to calculate AQI. Station values are daily readings.</p>
      ${Object.entries(references).map(([key, ref]) => pair(names[key], ref + (key === 'co' ? ' mg/m³' : ' µg/m³'))).join('')}`);
  } else if (data) {
    const s = data.status;
    modal(city + ' weather', `<p>${stamp(s.weather_at)} · ${esc(s.weather_provider || 'No reading')}</p>
      ${pair('Temperature', display(s.temp, '°C', 1))}${pair('Feels like', display(s.feels, '°C', 1))}
      ${pair('Wind speed', wind(s.ws))}${pair('Wind direction', display(s.wd, '°'))}
      ${pair('Solar radiation', display(s.sr, ' W/m²'))}${pair('Humidity', display(s.rh, '%'))}
      ${pair('Pressure', display(s.bp, ' hPa'))}${pair('Precipitation', display(s.rain, ' mm', 1))}`);
  }
}

function stale(s) {
  const age = Date.now() - Date.parse(s.observed_at);
  return !Number.isFinite(age) || age < -60000 || age >= 3 * 3600000;
}

// Alerts are evaluated only for the selected city and a recent, complete estimate.
function alertState() {
  const s = data?.status;
  const events = [];
  let message = '';
  if (!s || failed || stale(s) || s.source !== 'realtime') {
    message = 'Alerts paused until current air data is available.';
  } else if (s.aqi_basis !== 'multi_pollutant') {
    message = 'Alerts paused. Only a PM₂.₅ estimate is available.';
  } else {
    if (s.aqi >= settings.threshold) {
      events.push({ key: 'current', value: s.aqi, title: 'Current AQI estimate ' + s.aqi,
        text: s.category + ' · ' + stamp(s.observed_at) });
    }
    if (settings.forecast) {
      const f = data.forecast;
      const first = f?.source === 'realtime' && f.based_on === s.observed_at
        && f.forecasts.find(row => row.aqi >= settings.threshold);
      if (first) events.push({ key: 'forecast-' + first.date, value: first.aqi,
        title: 'Forecast AQI ' + first.aqi, text: first.category + ' · ' + formatDate(first.date) });
      if (!f) message = 'Forecast alerts are unavailable.';
    }
    if (!events.length) message = 'Current AQI is below ' + settings.threshold + '. ' + message;
  }
  return { events, message };
}

const canNotify = () => 'Notification' in window && window.isSecureContext;
let notificationIssue = false;
function alertSummary({ events, message }) {
  return events.map(e => `<div class="event" style="${tint(e.value)}"><b>${e.title}</b>${esc(e.text)}</div>`).join('')
    + (message ? '<p>' + message + '</p>' : '');
}

function updateAlerts() {
  const state = alertState();
  const { events } = state;
  if ($('modal').open && $('alert-summary')) $('alert-summary').innerHTML = alertSummary(state);
  $('count').hidden = $('warning').hidden = !events.length;
  $('count').textContent = events.length;
  $('alerts').setAttribute('aria-label', `Pollution alerts, ${events.length} active`);
  if (events.length) {
    const e = events[0];
    $('warning').style.cssText = tint(e.value);
    $('warning').innerHTML = `${icon('alert')}<span><b>${city} · ${e.title}</b> ${esc(e.text)}
      ${events.length > 1 ? ' · 1 forecast alert' : ''}</span>${icon('arrow')}`;
  }
  if (!settings.desktop || !canNotify() || Notification.permission !== 'granted') return;
  const key = 'sent.' + city;
  const prior = (read(key) ?? '').split(',');
  const sent = [];
  for (const event of events) {
    const tag = event.key + '-' + settings.threshold + '-' + band(event.value);
    if (!prior.includes(tag)) {
      try {
        new Notification(city + ' · ' + event.title, { body: event.text, tag: city + event.key, icon: '/assets/wind.svg' });
      } catch {
        notificationIssue = true;
        continue;
      }
    }
    sent.push(tag);
  }
  if (data?.status.aqi_basis === 'multi_pollutant' && !failed && !stale(data.status)) save(key, sent.join(','));
}

function alertDialog(note = '') {
  const possible = canNotify() && Notification.permission !== 'denied' && !notificationIssue;
  modal('Pollution alerts · ' + city, `
    <div id="alert-summary" aria-live="polite">${alertSummary(alertState())}</div>
    <label class="setting">Alert at AQI<select id="limit">${thresholds.map((v,i) =>
      `<option value="${v}" ${v === settings.threshold ? 'selected' : ''}>${v}+ · ${bands[i + 1]}</option>`).join('')}</select></label>
    <label class="setting">Include 7-day forecast<input id="predict-alert" type="checkbox" ${settings.forecast ? 'checked' : ''}></label>
    <label class="setting">Browser notifications<input id="notify" type="checkbox" ${possible && settings.desktop ? 'checked' : ''} ${possible ? '' : 'disabled'}></label>
    <p>Checks the selected city while this dashboard is open. Forecast alerts show the first day at or above your threshold.</p>
    ${possible ? '' : '<p>Browser notifications unavailable. In-app alerts remain on.</p>'}
    <div role="status">${note}</div><button id="save-alerts" class="btn solid">Save settings</button>`);
  $('save-alerts').onclick = async () => {
    settings.threshold = Number($('limit').value);
    settings.forecast = $('predict-alert').checked;
    const requested = $('notify').checked;
    settings.desktop = false;
    if (requested && canNotify()) {
      try { settings.desktop = await Notification.requestPermission() === 'granted'; }
      catch { notificationIssue = true; }
    }
    for (const [key, value] of Object.entries(settings)) save(key, String(value));
    updateAlerts();
    if (requested && (!settings.desktop || notificationIssue)) alertDialog('Saved. Only in-app alerts are active.');
    else $('modal').close();
  };
}

function menu(open) {
  $('cities').hidden = !open;
  $('place').setAttribute('aria-expanded', open);
}
function selectCity(name) {
  if (!cities.includes(name)) return;
  menu(false);
  city = name;
  save('city', city);
  $('city-name').innerHTML = city + '<small>, India</small>';
  $('cities').innerHTML = cities.map(c =>
    `<button data-city="${c}" aria-pressed="${city === c}">${icon('pin')}<span>${c}<small>${regions[c]}</small></span>${c === city ? icon('check') : ''}</button>`).join('');
  data = station = period = null;
  ++archiveRequest;
  failed = false;
  loadCity();
  if (page === 'history') loadHistory();
}

function showStamp() {
  const s = data?.status;
  const live = s?.source === 'realtime';
  const archive = page === 'history';
  const outdated = live && (failed || stale(s));
  $('feed').classList.toggle('archive', archive || !live || outdated);
  $('feed').textContent = archive ? 'Station archive' : outdated ? 'Last estimate'
    : live ? 'Hourly estimate' : s ? 'Station archive' : pending ? 'Connecting…' : 'Offline';
  $('timestamp').textContent = archive ? (station ? stamp(station.dates.at(-1)) : '')
    : s ? stamp(s.observed_at) : '';
  $('timestamp').title = !archive && s?.checked_at ? 'Last checked ' + stamp(s.checked_at) : '';
  $('source').textContent = archive ? (station ? 'Station archive · ' + station.station : '')
    : s ? 'Air data · ' + s.provider + (live ? ' · Modelled estimate' : ' · Station archive') : '';
}

function render() {
  const s = data?.status;
  const live = s?.source === 'realtime';
  const expired = live && stale(s);
  const message = failed ? 'Update failed. Current alerts are paused. Refresh to try again.'
    : expired ? 'The latest air estimate is out of date. Alerts are paused until new data arrives.'
    : s?.aqi_basis === 'pm25_only' ? 'Only a PM₂.₅ estimate is available. AQI alerts and forecasts are paused.'
    : s && !live && !pending ? 'Current air data unavailable. Showing archived station readings. Pollution alerts are paused.' : '';
  $('notice').hidden = !message;
  $('notice').textContent = message;
  $('loading').hidden = !!s || !pending || page === 'history' || page === 'compare';
  showStamp();
  $('refresh').disabled = pending;
  for (const name of pages) $(name).hidden = page !== name || (!s && ['overview', 'forecast'].includes(name));
  if (s && page === 'overview') renderOverview(s);
  if (s && ['overview', 'forecast'].includes(page)) forecastView();
  updateAlerts();
}

let previews;
async function archivePreview(name) {
  const template = $('station-previews');
  if (template) {
    previews ??= JSON.parse(template.content.textContent);
    if (previews[name]) return previews[name];
  }
  return get('archive/' + name);
}

async function loadCity() {
  clearTimeout(retryTimer);
  const request = ++generation;
  const name = city;
  pending = true;
  if (!data) render();
  else $('refresh').disabled = true;
  // A local, explicitly dated preview keeps the view usable during provider delays.
  const preview = !data && setTimeout(async () => {
    try {
      const result = await archivePreview(name);
      if (request !== generation || data) return;
      data = result;
      render();
    } catch { /* The main request owns the error state. */ }
  }, 600);
  try {
    const next = await get('city/' + name);
    if (request !== generation) return;
    if (data?.status.source !== next.status.source) period = null;
    data = next;
    failed = false;
  } catch {
    if (request !== generation) return;
    failed = true;
    if (!data) {
      try {
        const backup = await archivePreview(name);
        if (request === generation) data = backup;
      } catch { /* Show the offline notice and retry control. */ }
    }
  } finally {
    if (preview) clearTimeout(preview);
    if (request === generation) {
      pending = false;
      render();
      const status = data?.status;
      if (failed || !data?.forecast || status?.source !== 'realtime' || status.aqi_basis !== 'multi_pollutant'
          || status.temp == null || status.pm10 == null) {
        const spread = Math.random() * 14000;
        retryTimer = setTimeout(() => refresh(), 61000 + spread);
      }
    }
  }
}

function route() {
  page = pages.find(p => '#' + p === location.hash) || 'overview';
  document.querySelectorAll('nav a').forEach(link => {
    if (link.hash === '#' + page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  render();
  if (page === 'history' && generation) loadHistory();
  if (page === 'compare') loadComparison();
  window.scrollTo(0, 0);
}

function theme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme').innerHTML = icon(dark ? 'sun' : 'moon');
  $('theme').setAttribute('aria-label', 'Switch to ' + (dark ? 'light' : 'dark') + ' theme');
}

function refresh(manual = false) {
  if (!pending) loadCity();
  if (page === 'compare') loadComparison();
  if (manual && page === 'history') loadHistory();
}

document.querySelectorAll('[data-icon]').forEach(el => { el.outerHTML = icon(el.dataset.icon); });
$('theme').onclick = () => {
  theme(document.documentElement.dataset.theme !== 'dark');
  save('theme', document.documentElement.dataset.theme);
};
$('place').onclick = () => menu($('cities').hidden);
$('alerts').onclick = $('warning').onclick = () => alertDialog();
$('close').onclick = () => $('modal').close();
$('refresh').onclick = () => refresh(true);
$('metric').onchange = showTrend;
$('days').onchange = loadHistory;
$('history-metric').onchange = showHistory;
document.addEventListener('click', e => {
  if (!e.target.closest('.location')) menu(false);
  const button = e.target.closest('button');
  if (!button) return;
  const action = button.dataset;
  if (action.city) {
    if (page === 'compare') location.hash = 'overview';
    selectCity(action.city);
    $('place').focus();
  } else if (action.info) details(action.info);
  else if (action.period) {
    period = action.period;
    showTrend();
    $('period').querySelector('[aria-pressed=true]').focus();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('cities').hidden) { menu(false); $('place').focus(); }
});
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
theme(read('theme') === 'dark');
route();
selectCity(city);
setInterval(() => refresh(), 5 * 60 * 1000);
