import { useState } from 'preact/hooks';
import type { CityWeather, TempUnit } from '../types';
import { formatWeekdayFromISO } from '../utils/time';
import {
  describeDewPoint,
  describeUV,
  describeWMO,
  formatDailySummary,
  formatTemp,
  formatWeekOutlook,
  formatWind,
} from '../utils/weather';
import { WeatherIcon } from './WeatherIcon';

const AIRLY_WIDGET = 'https://airly.org/widget/v2/?width=280&height=452&autoHeight=true&autoWidth=true&displayMeasurements=true&displayCAQI=true&latitude=50.665546&longitude=17.897025&installationId=123514&legacy=false&indexType=AIRLY_CAQI&language=pl&unitSpeed=metric&unitTemperature=celsius';

const AIRLY_COMPACT_WIDGET = AIRLY_WIDGET.replace('height=452', 'height=180').replace('displayMeasurements=true', 'displayMeasurements=false');

interface InsightsBandProps {
  weather: CityWeather | undefined;
  units: TempUnit;
}

export function InsightsBand(props: InsightsBandProps) {
  const [airlyExpanded, setAirlyExpanded] = useState(false);
  var weather = props.weather;
  if (!weather) {
    return null;
  }

  var daily = weather.daily ? weather.daily.slice(0, 5) : [];
  var weekMin = 999;
  var weekMax = -999;
  for (var i = 0; i < daily.length; i++) {
    if (daily[i].lowC < weekMin) weekMin = daily[i].lowC;
    if (daily[i].highC > weekMax) weekMax = daily[i].highC;
  }
  var weekSpan = Math.max(1, weekMax - weekMin);

  var showUV = weather.isDay;
  var uvVal =
    typeof weather.uvIndex === 'number'
      ? weather.uvIndex
      : daily.length > 0
        ? daily[0].uvIndexMax
        : null;
  var uvDesc = uvVal !== null ? describeUV(uvVal) : null;
  var dewVal = typeof weather.dewPointC === 'number' ? weather.dewPointC : null;
  var dewDesc = dewVal !== null ? describeDewPoint(dewVal) : null;

  const sunshine = formatDailySummary(undefined, weather.sunshineSeconds, props.units);
  var weekOutlook = formatWeekOutlook(daily, props.units);

  var locale = function (value: number, precision: number) {
    return value.toFixed(precision).replace('.', ',');
  };
  var directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const groups = [
    { title: 'Warunki', items: [
      ['Opady dziś', weather.precipSumMm == null ? '—' : locale(weather.precipSumMm, 1) + ' mm'],
      ['Wilgotność', weather.humidity + '%'],
      ['Ciśnienie', weather.pressureHpa == null ? '—' : locale(weather.pressureHpa, 0) + ' hPa'],
      ['Zachmurzenie', weather.cloudCover + '%'],
    ] },
    { title: 'Wiatr', items: [
      ['Prędkość', formatWind(weather.windKmh, props.units)],
      ['Kierunek', weather.windDirection == null ? '—' : directions[Math.round(weather.windDirection / 45) % 8]],
      ['Porywy', weather.windGustKmh == null ? '—' : formatWind(weather.windGustKmh, props.units)],
    ] },
    { title: 'Pozostałe dane', items: [
      ['Punkt rosy', dewVal == null ? '—' : formatTemp(dewVal, props.units), dewDesc?.label],
      ['Słońce', sunshine?.value || '—'],
      ['Widoczność', weather.visibilityM == null ? '—' : locale(weather.visibilityM / 1000, 1) + ' km'],
      ...(showUV && uvVal != null ? [[weather.uvIndex == null ? 'Maks. UV' : 'Indeks UV', String(uvVal), uvDesc?.label]] : []),
    ] },
  ];

  return (
    <div class="weather-overview">
      <section class={airlyExpanded ? "airly-panel airly-expanded" : "airly-panel airly-compact"} aria-label="Jakość powietrza Airly">
        <header class="airly-heading">
          <h2 class="insights-title">Jakość powietrza</h2>
          <div class="airly-actions">
            <button type="button" class="airly-details-toggle" aria-expanded={airlyExpanded}
              aria-controls="airly-widget" onClick={() => setAirlyExpanded(value => !value)}>
              {airlyExpanded ? 'Zwiń PM' : 'Szczegóły PM'}
            </button>
          <a href={AIRLY_WIDGET} target="_blank" rel="noopener noreferrer"
            aria-label="Otwórz odczyt Airly w nowej karcie">
            Airly
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
              stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 12L12 4M5 4h7v7" />
            </svg>
          </a>
          </div>
        </header>
        <iframe
          id="airly-widget"
          title="Airly — jakość powietrza, Opole ul. Hallera, Półwieś"
          src={airlyExpanded ? AIRLY_WIDGET : AIRLY_COMPACT_WIDGET}
          height={airlyExpanded ? 452 : 180}
          referrerPolicy="no-referrer"
        />
      </section>
      <div class="weather-local-forecast">
        <section class="local-weather-metrics insights-card" aria-label="Szczegóły pogody">
          {groups.map(group => (
            <div key={group.title}>
              <h2 class="insights-title">{group.title}</h2>
              <dl class={group.items.length === 4 ? "weather-four" : undefined}>
                {group.items.map(([label, value, note]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}{note && <small>{note}</small>}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
        <div class="insights-card insights-forecast">
          <div class="insights-header">
            <span class="insights-title">
              <span class="forecast-five">Prognoza na 5 dni</span>
              <span class="weather-phone-only">Kolejne dni</span>
            </span>
            {weekOutlook ? <span class="insights-sub">{weekOutlook}</span> : null}
          </div>

          <div class="daily-grid">
            {daily.map(function (day, idx) {
              var desc = describeWMO(day.weatherCode);
              var leftPct = Math.round(((day.lowC - weekMin) / weekSpan) * 100);
              var widthPct = Math.max(
                14,
                Math.round(((day.highC - day.lowC) / weekSpan) * 100)
              );
              if (leftPct + widthPct > 100) {
                widthPct = 100 - leftPct;
              }

              var precipAmt = '';
              if (typeof day.precipSumMm === 'number' && day.precipSumMm > 0) {
                if (props.units === 'F') {
                  var inches = day.precipSumMm / 25.4;
                  if (inches >= 0.05) {
                    precipAmt = inches.toFixed(1) + '"';
                  }
                } else if (day.precipSumMm >= 0.5) {
                  precipAmt =
                    day.precipSumMm >= 10
                      ? String(Math.round(day.precipSumMm)) + 'mm'
                      : day.precipSumMm.toFixed(1) + 'mm';
                }
              }
              var showProb =
                day.precipProbMax >= 20 || (Boolean(precipAmt) && day.precipProbMax > 0);
              var precipText = showProb
                ? String(day.precipProbMax) + '%' + (precipAmt ? ' · ' + precipAmt : '')
                : precipAmt || '\u00A0';

              return (
                <div class={idx === 0 ? 'daily-col daily-today' : 'daily-col'} key={day.date}>
                  <div class={idx === 0 ? 'daily-day daily-day-today' : 'daily-day'}>
                    {formatWeekdayFromISO(day.date, idx === 0)}
                  </div>
                  <div class="daily-icon-wrap">
                    <WeatherIcon kind={desc.kind} isDay={true} size={28} />
                  </div>
                  <div class="daily-precip">{precipText}</div>
                  <div class="daily-bar-track">
                    <div
                      class="daily-bar-fill"
                      style={{
                        left: String(leftPct) + '%',
                        width: String(widthPct) + '%',
                      }}
                    />
                  </div>
                  <div class="daily-temps">
                    <span class="daily-low">{formatTemp(day.lowC, props.units)}</span>
                    <span class="daily-temp-sep" aria-hidden="true">/</span>
                    <span class="daily-high">{formatTemp(day.highC, props.units)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

      </div>
    </div>
  );
}
