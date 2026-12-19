import { icon } from './art.js';

const formats = {
  full: { day: 'numeric', month: 'short', year: 'numeric' },
  short: { day: 'numeric', month: 'short' },
  month: { month: 'short', year: 'numeric' },
  weekday: { weekday: 'short' },
  hour: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
};
const dates = Object.fromEntries(Object.entries(formats).map(([name, options]) =>
  [name, new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'Asia/Kolkata' })]));

export const formatDate = (iso, format = 'full') => dates[format].format(new Date(iso));
export const clock = iso => formatDate(iso, 'hour');
export const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
export const display = (n, unit = '', digits = 0) =>
  Number.isFinite(n) ? Number(n.toFixed(digits)) + unit : 'Unavailable';

const labels = { aqi: 'AQI', pm25: 'PM₂.₅', pm10: 'PM₁₀', temp: 'Temperature' };
const redraws = new WeakMap();
const observer = new ResizeObserver(entries => {
  for (const e of entries) if (e.contentRect.width) redraws.get(e.target)?.();
});

export function clearChart(id) {
  const el = document.getElementById(id + '-chart');
  if (!el) return;
  observer.unobserve(el);
  redraws.delete(el);
  el.replaceChildren();
  el.onpointermove = el.onpointerdown = el.onpointerleave = el.onkeydown = el.onfocus = el.onblur = null;
  el.removeAttribute('tabindex');
  el.removeAttribute('aria-label');
}

export function drawChart(id, rows, metric) {
  const el = document.getElementById(id + '-chart');
  const stats = document.getElementById(id + '-stats');
  const values = rows.map(row => row[metric]).filter(Number.isFinite);
  const digits = metric === 'aqi' ? 0 : 1;
  const unit = metric === 'temp' ? '°C' : metric === 'aqi' ? '' : ' µg/m³';
  clearChart(id);
  if (!values.length) {
    el.innerHTML = '<p class="empty">No readings available for this period.</p>';
    stats?.replaceChildren();
    return;
  }
  const low = Math.min(...values), high = Math.max(...values);
  if (stats) {
    const details = [['low', 'Low', low], ['avg', 'Average', mean(values)], ['high', 'Peak', high]];
    stats.innerHTML = details.map(([symbol, label, value]) =>
      `<span>${icon(symbol)}${label} <b>${display(value, unit, digits)}</b></span>`).join('');
  }
  el.tabIndex = 0;
  el.setAttribute('aria-label', `${labels[metric]} chart, ${values.length} readings. Use left and right arrows for details.`);
  const hourly = rows[0].time.includes('T');
  const times = rows.map(row => Date.parse(row.time));
  const interval = hourly ? 3600000 : 86400000;
  const span = times.at(-1) - times[0] || interval;

  function draw() {
    const w = el.clientWidth, h = el.clientHeight;
    if (w < 100 || h < 60) return;
    const left = 39, right = w - 24, top = 14, bottom = h - 31;
    const range = Math.max(high - low, high * .1, 4);
    const size = 10 ** Math.floor(Math.log10(range / 4));
    const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15].map(v => v * size)
      .find(v => v * 4 >= range * 1.14 && (metric !== 'aqi' || Number.isInteger(v))) || size * 20;
    const base = Math.max(metric === 'temp' ? -Infinity : 0, Math.floor(((high + low) / 2 - step * 2) / size) * size);
    const floor = high <= base + 4 * step ? base : high - 4 * step;
    const x = i => left + (times[i] - times[0]) / span * (right - left);
    const y = v => bottom - (v - floor) / (step * 4) * (bottom - top);
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const value = floor + i * step;
      grid += `<text x="${left - 10}" y="${y(value) + 4}" text-anchor="end">${display(value, '', 1)}</text>
        <path d="M${left} ${y(value)}H${right}" stroke="var(--rule)" stroke-dasharray="4 5"/>`;
    }
    const ticks = Math.min(rows.length, Math.max(2, Math.min(7, Math.floor((w - 20) / 67))));
    for (let i = 0; i < ticks; i++) {
      const index = Math.round(i * (rows.length - 1) / Math.max(1, ticks - 1));
      const time = rows[index].time;
      grid += `<text x="${x(index)}" y="${h - 5}" text-anchor="middle">${hourly ? clock(time) : formatDate(time, 'short')}</text>`;
    }

    // Preserve gaps, including absent calendar dates in the station archive.
    const groups = [];
    rows.forEach((row, i) => {
      if (!Number.isFinite(row[metric])) return;
      if (!i || !Number.isFinite(rows[i - 1][metric]) || times[i] - times[i - 1] > interval) groups.push([]);
      groups.at(-1).push([x(i), y(row[metric])]);
    });
    const fill = id + '-fill';
    const curve = groups.map(points => {
      let path = 'M' + points[0].join(' ');
      for (let i = 1; i < points.length; i++) {
        const [x1, y1] = points[i - 1], [x2, y2] = points[i];
        const dx = (x2 - x1) * .36;
        path += ` C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
      }
      const [lastX, lastY] = points.at(-1);
      return `<path d="${path} L${lastX} ${bottom}H${points[0][0]}Z" fill="url(#${fill})"/>
        <path d="${path}" fill="none" stroke="var(--line)" stroke-width="2.6" stroke-linejoin="round"/>
        <circle cx="${lastX}" cy="${lastY}" r="4.2" stroke="var(--surface)" stroke-width="2" fill="var(--line)"/>`;
    }).join('');
    el.innerHTML = `<svg aria-hidden="true" viewBox="0 0 ${w} ${h}">
      <defs><linearGradient id="${fill}" x2="0" y2="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 ${top}) scale(1 ${bottom-top})">
        <stop stop-color="var(--line)" stop-opacity=".28"/><stop offset="1" stop-color="var(--line)" stop-opacity=".018"/>
      </linearGradient></defs>${grid}${curve}<g class="marker"></g></svg><div hidden class="tip" aria-live="polite"></div>`;
    const marker = el.querySelector('.marker'), tip = el.querySelector('.tip');
    let index = rows.length - 1;
    function inspect(i) {
      index = i;
      const row = rows[i], value = row[metric], px = x(i);
      const py = Number.isFinite(value) ? y(value) : bottom;
      marker.innerHTML = `<path d="M${px} ${top}V${bottom}" stroke="var(--sub)" stroke-dasharray="3 3"/>`
        + (Number.isFinite(value) ? `<circle cx="${px}" cy="${py}" r="5" fill="var(--surface)" stroke="var(--line)" stroke-width="3"/>` : '');
      tip.hidden = false;
      tip.innerHTML = formatDate(row.time) + (hourly ? ' · ' + clock(row.time) + ' IST' : '')
        + `<b>${labels[metric]} ${display(value, unit, digits)}</b>`;
      tip.style.left = Math.max(0, Math.min(px - tip.offsetWidth / 2, w - tip.offsetWidth)) + 'px';
      tip.style.top = (py < 80 ? py + 14 : py - tip.offsetHeight - 12) + 'px';
    }
    el.onpointerdown = el.onpointermove = e => {
      const px = e.clientX - el.getBoundingClientRect().left;
      let nearest = 0;
      for (let i = 1; i < rows.length; i++) if (Math.abs(x(i) - px) < Math.abs(x(nearest) - px)) nearest = i;
      inspect(nearest);
    };
    el.onpointerleave = el.onblur = () => { marker.replaceChildren(); tip.hidden = true; };
    el.onfocus = () => inspect(index);
    el.onkeydown = e => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      inspect(Math.min(rows.length - 1, Math.max(0, index + (e.key === 'ArrowLeft' ? -1 : 1))));
    };
  }
  redraws.set(el, draw);
  draw();
  observer.observe(el);
}
