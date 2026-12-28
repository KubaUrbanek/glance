import type { CityWeather, TempUnit } from '../types';
import { formatWeekdayFromISO } from '../utils/time';
import {
  describeDewPoint,
  describeUV,
  describeWMO,
  formatConditionsSummary,
  formatDailySummary,
  formatTemp,
  formatTempDeltaYesterday,
  formatWeekOutlook,
  formatWind,
} from '../utils/weather';
import { WeatherIcon } from './WeatherIcon';

const AIRLY_WIDGET = 'https://airly.org/widget/v2/?width=280&height=452&autoHeight=true&autoWidth=true&displayMeasurements=true&displayCAQI=true&latitude=50.665546&longitude=17.897025&installationId=123514&legacy=false&indexType=AIRLY_CAQI&language=pl&unitSpeed=metric&unitTemperature=celsius';

interface InsightsBandProps {
  weather: CityWeather | undefined;
  units: TempUnit;
}

export function InsightsBand(props: InsightsBandProps) {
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

  // Today's rain total / sunshine hours sit in the Air & Conditions bottom row;
  // low-visibility notes sit in its header, and the forecast card gets the week outlook.
  var todayStat = formatDailySummary(
    weather.precipSumMm,
    weather.sunshineSeconds,
    props.units
  );
  const deltaText = formatTempDeltaYesterday(weather.tempDeltaYesterdayC, props.units);
  var conditionsSummary = formatConditionsSummary(weather, props.units);
  var weekOutlook = formatWeekOutlook(daily, props.units);

  var locale = function (value: number, precision: number) {
    return value.toFixed(precision).replace('.', ',');
  };
  var directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  var metrics = [
    { label: 'Ciśnienie', value: weather.pressureHpa == null ? '—' : locale(weather.pressureHpa, 0) + ' hPa' },
    { label: 'Porywy wiatru', value: weather.windGustKmh == null ? '—' : formatWind(weather.windGustKmh, props.units) },
    { label: 'Kierunek wiatru', value: weather.windDirection == null ? '—' : directions[Math.round(weather.windDirection / 45) % 8] },
    { label: 'Widoczność', value: weather.visibilityM == null ? '—' : locale(weather.visibilityM / 1000, 1) + ' km' },
    { label: 'Zachmurzenie', value: weather.cloudCover + '%' },
    { label: 'Opady dziś', alreadyShown: todayStat?.label === 'Deszcz', value: weather.precipSumMm == null ? '—' : locale(weather.precipSumMm, 1) + ' mm' },
  ];

  return (
    <div class="weather-overview">
      <div class="weather-local-forecast">
      <section class="insights-band" aria-label="Prognoza i warunki pogodowe">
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

        <div class="insights-card insights-atmosphere">
          <div class="insights-header">
            <span class="insights-title">Warunki pogodowe</span>
            {conditionsSummary ? (
              <span class="insights-sub">{conditionsSummary}</span>
            ) : null}
          </div>

          <div class="daylight-block">
            <div class="daylight-row">
              <div class="daylight-item">
                <span class="daylight-item-label">
                  {showUV ? 'Indeks UV' : 'Punkt rosy'}
                </span>
                {showUV ? (
                  uvVal !== null && uvDesc ? (
                    <span class="daylight-item-value daylight-item-value-rated">
                      <span
                        class="daylight-metric-dot"
                        style={{ backgroundColor: uvDesc.color }}
                      />
                      <span>{Math.round(uvVal)}</span>
                      <span class="daylight-item-tag">{uvDesc.label}</span>
                    </span>
                  ) : (
                    <span class="daylight-item-value">—</span>
                  )
                ) : dewVal !== null && dewDesc ? (
                  <span class="daylight-item-value daylight-item-value-rated">
                    <span
                      class="daylight-metric-dot"
                      style={{ backgroundColor: dewDesc.color }}
                    />
                    <span>{formatTemp(dewVal, props.units)}</span>
                    <span class="daylight-item-tag">{dewDesc.label}</span>
                  </span>
                ) : (
                  <span class="daylight-item-value">—</span>
                )}
              </div>
              <div class="daylight-item">
                <span class="daylight-item-label">Wiatr</span>
                <span class="daylight-item-value">
                  {formatWind(weather.windKmh, props.units)}
                </span>
              </div>
              <div
                class={
                  todayStat ? 'daylight-item' : 'daylight-item daylight-item-right'
                }
              >
                <span class="daylight-item-label">Wilgotność</span>
                <span class="daylight-item-value">
                  {String(weather.humidity) + '%'}
                </span>
              </div>
              {todayStat ? (
                <div class="daylight-item daylight-item-right">
                  <span class="daylight-item-label">{todayStat.label}</span>
                  <span class="daylight-item-value">{todayStat.value}</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>
      <div class="local-weather-metrics" aria-label="Szczegóły pogody">
        {deltaText && <div class="weather-phone-only weather-delta">{deltaText}</div>}
        {showUV && dewVal !== null && (
          <div class="local-weather-metric weather-phone-only">
            <span>Punkt rosy</span><strong>{formatTemp(dewVal, props.units)}</strong>
          </div>
        )}
        {metrics.map(function (metric) {
          return (
            <div key={metric.label} class={metric.alreadyShown ? 'local-weather-metric rain-repeated' : 'local-weather-metric'}>
              <span>{metric.label}</span>
              <strong>{metric.value}</strong>
            </div>
          );
        })}
      </div>
      </div>
      <section class="airly-panel" aria-label="Jakość powietrza Airly">
        <header class="airly-heading">
          <h2 class="insights-title">Jakość powietrza</h2>
          <a href={AIRLY_WIDGET} target="_blank" rel="noopener noreferrer"
            aria-label="Otwórz odczyt Airly w nowej karcie">
            Airly
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
              stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 12L12 4M5 4h7v7" />
            </svg>
          </a>
        </header>
        <iframe
          title="Airly — jakość powietrza, Opole ul. Hallera, Półwieś"
          src={AIRLY_WIDGET}
          height="452"
          referrerPolicy="no-referrer"
        />
      </section>
    </div>
  );
}
