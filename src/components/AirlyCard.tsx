import { useEffect, useState, useRef } from 'preact/hooks';

const AIRLY_WIDGET = 'https://airly.org/widget/v2/?width=280&height=380&autoHeight=true&autoWidth=false&displayMeasurements=true&displayCAQI=true&latitude=50.665546&longitude=17.897025&installationId=123514&legacy=false&indexType=AIRLY_CAQI&language=pl&unitSpeed=metric&unitTemperature=celsius';

interface AirState {
  good?: { at: string; label: string; pm: Record<string, number>; percent: Record<string, number> };
  next?: number;
  failed?: boolean;
  fallback?: boolean;
}

function timestamp(value: string | number) {
  return new Date(value).toLocaleString('pl-PL', {
    timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
}

export function AirlyCard({ entry, visible }: { entry: number; visible: boolean }) {
  const [state, setState] = useState<AirState>({});
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function refresh() {
    if (!visible || document.hidden || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/airly', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'X-Glance-Panel': 'weather' }
      });
      if (!response.ok) throw Error();
      const result: AirState = await response.json();
      setState(old => ({ ...result, good: result.good || old.good }));
    } catch {
      setState(old => ({ ...old, failed: true }));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (entry) void refresh();
  }, [entry]);

  const m = state.good;
  return <section class="airly-panel" aria-label="Jakość powietrza Airly">
    <h3>Jakość powietrza</h3>
    Opole · Hallera / Półwieś
    <div role="status">
      {m && <>
        <p><strong>{m.label}</strong>Pomiar {timestamp(m.at)}</p>
        {['PM25', 'PM10'].map(key => <div class="airly-pm" key={key}>
          <b>{key === 'PM25' ? 'PM2.5' : 'PM10'}</b>
          <span>{m.pm[key].toFixed(1).replace('.', ',')} µg/m³</span>
          <small>{Math.round(m.percent[key])}% normy wg Airly</small>
        </div>)}
      </>}
      {state.failed && <p>{m ? 'Ostatni dostępny pomiar.' : 'Brak nowego pomiaru.'}</p>}
      {state.fallback && <p>API niedostępne. Odczyt awaryjny w Airly.</p>}
      {state.next && <p>Kolejna próba od {timestamp(Math.ceil(state.next / 1000) * 1000)}</p>}
    </div>
    <div class="airly-actions">
      <a href={AIRLY_WIDGET} target="_blank" rel="noopener noreferrer">
        {state.failed || state.fallback ? 'Awaryjnie · Airly ↗' : 'Dane · Airly ↗'}
      </a>
      <button type="button" disabled={!visible || busy} onClick={refresh}>{busy ? 'Pobieram…' : 'Odśwież'}</button>
    </div>
  </section>;
}
