import { useEffect, useState, useRef } from 'preact/hooks';

import './home.css';

type Tile = { entity: string; label: string; state: string; unit?: string; control?: boolean; match?: string };

function group(t: Tile) {
  switch (t.entity.split('.')[0]) {
    case 'scene': return 'Sceny';
    case 'light': return 'Oświetlenie';
    case 'sensor': case 'binary_sensor': return 'Czujniki';
    default: return 'Urządzenia';
  }
}

function activation(state: string) {
  const date = new Date(state);
  return isNaN(date.getTime()) ? '' : 'Uruchomiona ' + date.toLocaleDateString('pl-PL') + ' o ' + date.toLocaleTimeString('pl-PL');
}

interface HomeData {
  dashboardUrl?: string;
  updatedAt?: string;
  status: 'setup' | 'offline' | 'online';
  tiles: Tile[];
}

var stateLabels: { [key: string]: string } = {
  on: 'Włączone', off: 'Wyłączone', open: 'Otwarte', closed: 'Zamknięte',
  locked: 'Zamknięty', unlocked: 'Otwarty', unavailable: 'Niedostępne',
  unknown: 'Brak danych', cleaning: 'Sprząta', docked: 'W stacji',
  idle: 'Bezczynne', paused: 'Wstrzymane', returning: 'Wraca do stacji',
  heating: 'Ogrzewanie', cooling: 'Chłodzenie', auto: 'Automatycznie',
};

export function HomeDashboard(props: { isActive: boolean; onUnauthorized: () => void }) {
  var [data, setData] = useState<HomeData | null>(null);
  var [failed, setFailed] = useState(false);

  const [detail, expand] = useState('');
  const [message, report] = useState('');
  const [now, tick] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const key = useRef<HTMLInputElement>(null);
  const pending = useRef<{tile: Tile; action: string; since: number; snapshot: string} | null>(null);
  const stamp = data?.updatedAt || '';
  const age = Math.max(now, Date.now()) - Date.parse(stamp);
  const online = !failed && data?.status === 'online' && age >= -5000 && age < 180000;
  const tiles = data?.tiles || [];

  useEffect(() => {
    if (!props.isActive && key.current) key.current.value = '';
    if (!props.isActive) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [props.isActive]);

  useEffect(() => {
    const job = pending.current;
    if (!job) return;
    const next = tiles.find(t => t.entity === job.tile.entity);
    const confirmed = online && Date.parse(stamp) > Date.parse(job.snapshot) && next &&
      (job.action === 'run' ? !!activation(next.state) && next.state !== job.tile.state &&
        Date.parse(next.state) > Date.parse(job.snapshot) : next.state === job.action);
    if (confirmed || now - job.since > 90000 || failed) {
      report(job.tile.label + (confirmed ? ' · Potwierdzono w Home Assistant' : ' · Brak potwierdzenia. Sprawdź stan w Home Assistant.'));
      pending.current = null;
      setBusy(false);
    }
  }, [data, now, failed]);

  async function send(tile: Tile, action: string) {
    if (!online || busy || !key.current || document.hidden || !navigator.onLine || Date.now() - Date.parse(stamp) >= 180000) return;
    if (!key.current.value) {
      key.current.focus();
      report('Wpisz klucz sterowania.');
      return;
    }
    setBusy(true);
    report(tile.label + ' · Wysyłanie…');
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch('/api/home', {
        method: 'POST', credentials: 'same-origin', redirect: 'error', signal: controller.signal,
        headers: { 'X-Glance-Home': 'control', 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.current.value },
        body: JSON.stringify({entity: tile.entity, action, snapshot: stamp}),
      });
      if (response.status === 401) props.onUnauthorized();
      if (response.status !== 202) throw new Error();
      pending.current = {tile, action, snapshot: stamp, since: Date.now()};
      report(tile.label + ' · Oczekuje na odbiór i potwierdzenie (do 90 s)…');
    } catch {
      setBusy(false);
      report('Nie udało się potwierdzić wysłania. Sprawdź klucz i odczyt urządzeń.');
    } finally {
      window.clearTimeout(timeout);
    }
  }

  useEffect(function () {
    if (!props.isActive) return;
    var cancelled = false;

    let request: AbortController | undefined;
    function disconnected() {
      if (key.current) key.current.value = '';
      request?.abort();
      setFailed(true);
    }
    function visibility() {
      if (document.hidden) {
        if (key.current) key.current.value = '';
      } else {
        tick(Date.now());
        refresh();
      }
    }
    function refresh() {
      if (request || document.hidden) return;
      if (!navigator.onLine) return disconnected();
      request = new AbortController();
      const timeout = window.setTimeout(() => request?.abort(), 10000);
      fetch('/api/home', { credentials: 'same-origin', cache: 'no-store', signal: request.signal })
        .then(function (response) {
          if (cancelled) return null;
          if (response.status === 401) {
            props.onUnauthorized();
            return null;
          }
          if (!response.ok) throw new Error('Dane domu są niedostępne');
          return response.json();
        })
        .then(function (next) {
          if (!cancelled && next) {
            setData(next);
            setFailed(false);
          }
        })
        .catch(function () {
          if (!cancelled) setFailed(true);
        }).then(() => {
          window.clearTimeout(timeout);
          request = undefined;
        });
    }

    window.addEventListener('offline', disconnected);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', visibility);
    refresh();
    var timer = window.setInterval(refresh, busy ? 5000 : 30000);
    return function () {
      cancelled = true;
      request?.abort();
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', visibility);
      window.clearInterval(timer);
    };
  }, [props.isActive, props.onUnauthorized, busy]);

  return (
    <main class="home-dashboard">
      <header class="home-header">
        <h1>Dom</h1>
        <span>{online ? 'Odczyt · ' + new Date(stamp).toLocaleTimeString('pl-PL') :
          failed ? 'Brak połączenia' : !data ? 'Wczytywanie…' : 'Brak aktualnych danych'}</span>
      </header>
      {online && tiles.some(t => t.control) && <input type="password" ref={key} autoComplete="off"
        placeholder="Klucz sterowania" aria-label="Klucz sterowania" />}
      <div role="status" class="home-feedback">{message}</div>
      <div class="home-sections">{['Sceny', 'Oświetlenie', 'Czujniki', 'Urządzenia'].map(title => {
        const items = tiles.filter(t => group(t) === title);
        const scene = title === 'Sceny';
        if (!items.length && !scene) return null;
        return <section key={title} aria-label={title}>
          <h2>{title}</h2>
          {!items.length && <p class="home-status">Brak scen w odczycie Home Assistant.</p>}
          <div class="home-tiles">{items.map(t => {
            const on = t.state === 'on';
            const match = online && t.state !== 'unavailable' ? t.match : undefined;
            const value = !online ? 'Stan nieznany' : scene ?
              match === 'active' ? 'Aktywna' : match === 'inactive' ? 'Nieaktywna' : 'Stan nieznany' :
              stateLabels[t.state] || (t.unit ? t.state.replace('.', ',') + ' ' + t.unit : t.state);
            const active = online && (scene ? match === 'active' : on);
            const light = title === 'Oświetlenie';
            return <article class={'home-card' + (active ? ' lit' : '')} key={t.entity}>
              <button class="home-info" aria-expanded={detail === t.entity}
                onClick={() => expand(detail === t.entity ? '' : t.entity)}>
                <span aria-hidden="true">{scene ? '✦' : light ? on && online ? '☀' : '○' : active ? '●' : '◇'}</span>
                <div>{t.label}<strong>{value}</strong></div>
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M4 7l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" />
                </svg>
              </button>
              {scene && activation(t.state) && <small>{activation(t.state)}</small>}
              {(scene || light) && (t.control ?
                <button class="home-action" disabled={!online || busy}
                  aria-label={(scene ? 'Uruchom ' : on ? 'Wyłącz ' : 'Włącz ') + t.label}
                  role={scene ? undefined : 'switch'} aria-checked={scene ? undefined : on}
                  onClick={() => send(t, scene ? 'run' : on ? 'off' : 'on')}>
                  {scene ? 'Uruchom' : on ? 'Wyłącz' : 'Włącz'}
                  {light && online && <i aria-hidden="true" />}
                </button> : <small>Tylko podgląd</small>)}
              {detail === t.entity && <small>
                {scene && <>Stan wynika z ustawień świateł. Godzina oznacza ostatnie uruchomienie.<br /></>}
                {t.entity} · {stamp && new Date(stamp).toLocaleString('pl-PL')}
              </small>}
            </article>;
          })}</div>
        </section>;
      })}</div>
      {data && data.dashboardUrl ? (
        <a class="home-link" href={data.dashboardUrl} target="_blank" rel="noopener noreferrer">
          Otwórz panel Home Assistant
        </a>
      ) : null}
    </main>
  );
}
