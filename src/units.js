import { ok } from './geo.js';

export let imperial = false;
export const setImperial = v => { imperial = v; };
export const T = (c, u = true) => !ok(c) ? '–' : `${Math.round(imperial ? c * 1.8 + 32 : c)}°`.replace('-0°', '0°').replace('-', '−') + (u ? (imperial ? 'F' : 'C') : '');
export const W = (ms, u = true) => !ok(ms) ? '–' : `${Math.round(imperial ? ms * 2.23694 : ms * 3.6)}${u ? (imperial ? ' mph' : ' km/h') : ''}`;
export const P = mm => !ok(mm) ? '–' : imperial ? `${(mm / 25.4).toFixed(mm >= 254 ? 1 : 2)} in` : `${mm.toFixed(mm < 10 ? 1 : 0)} mm`;
export const Sn = cm => !ok(cm) ? '–' : imperial ? `${(cm / 2.54).toFixed(1)} in` : `${cm.toFixed(cm < 10 ? 1 : 0)} cm`;
export const Hg = m => !ok(m) ? '–' : imperial ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`;
export const Hg0 = m => imperial ? `${(m * 3.28084).toFixed(1)} ft` : `${m.toFixed(1)} m`;
export const Dist = k => imperial ? `${Math.round(k * .621371).toLocaleString()} mi` : `${Math.round(k).toLocaleString()} km`;
export const Pr = h => !ok(h) ? '–' : imperial ? `${(h * .02953).toFixed(2)} inHg` : `${Math.round(h)} hPa`;

export const WMO = { 0: 'Clear sky', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Heavy freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Heavy freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light showers', 81: 'Showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Severe thunderstorm with hail' };
export function icon(code, day = 1, s = 24) {
  const sun = '<circle cx="12" cy="12" r="4.6" fill="#ffd34d"/><g stroke="#ffd34d" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></g>';
  const moon = '<path d="M16.5 14.8A7 7 0 0 1 9.2 5.5a7 7 0 1 0 7.3 9.3z" fill="#e6e2c4"/>';
  const cl = (c = '#dcebea') => `<path d="M7 17.5a4 4 0 0 1-.3-8 5.4 5.4 0 0 1 10.3 1.2 3.5 3.5 0 0 1 .2 6.8z" fill="${c}"/>`;
  const up = g => `<g transform="translate(0 -4)">${g}</g>`;
  const drops = '<g stroke="#5cc4ff" stroke-width="1.8" stroke-linecap="round"><path d="M8.5 16.5l-1 3.5M12.5 16.5l-1 3.5M16.5 16.5l-1 3.5"/></g>';
  const flakes = '<g fill="#fff"><circle cx="8" cy="17" r="1.3"/><circle cx="12" cy="20" r="1.3"/><circle cx="16" cy="17" r="1.3"/></g>';
  let g;
  if (code <= 1) g = day ? sun : moon;
  else if (code === 2) g = `<g transform="translate(5 -3) scale(.8)">${day ? sun : moon}</g>${cl()}`;
  else if (code === 3) g = cl('#b9cfce');
  else if (code < 50) g = '<g stroke="#c9dcdb" stroke-width="2" stroke-linecap="round"><path d="M4 8h16M6 12h12M4 16h16"/></g>';
  else if (code >= 95) g = up(cl('#9fb8b9')) + '<path d="M12.5 12.5l-3.5 5h3l-1.2 4 4.4-5.6h-3l1.6-3.4z" fill="#ffd34d"/>';
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) g = up(cl()) + flakes;
  else g = up(cl('#b9cfce')) + drops;
  return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${g}</svg>`;
}
export const aqiWord = a => a <= 50 ? 'good' : a <= 100 ? 'moderate' : a <= 150 ? 'poor for sensitive people' : a <= 200 ? 'unhealthy' : a <= 300 ? 'very unhealthy' : 'hazardous';
export const beaufort = w => ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze', 'Strong breeze', 'Near gale', 'Gale', 'Severe gale', 'Storm', 'Violent storm', 'Hurricane force'][[.5, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7].filter(b => w >= b).length];
