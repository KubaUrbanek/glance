import { useEffect, useState, useRef } from 'preact/hooks';

import './home.css';

const inks = {black: 'Czarny', cyan: 'Cyjan', magenta: 'Magenta', yellow: 'Żółty'};
type Channel = keyof typeof inks;
type Tile = {
  door?: boolean; current?: number; target?: number; temperatureUnit?: string;
  ink?: Partial<Record<Channel, number>>;
  entity: string; label: string; state: string; unit?: string; room?: string; control?: boolean; match?: string };

function Readings({tile, online}: {tile: Tile; online: boolean}) {
  const available = online && !!tile.state && !['unknown','unavailable'].includes(tile.state);
  const temperature = (n?: number) => available && typeof n === 'number' && Number.isFinite(n)
    && ['°C','°F'].includes(tile.temperatureUnit || '') ? String(n).replace('.', ',') + ' ' + tile.temperatureUnit : 'Brak danych';
  if (tile.entity.startsWith('climate.')) return <div class="home-temps">
    <div>Teraz<b>{temperature(tile.current)}</b></div>
    <div>Nastawa<b>{temperature(tile.target)}</b></div>
  </div>;
  if (!tile.ink) return null;
  return <div class="home-ink">{(Object.keys(inks) as Channel[]).map(channel => {
    const level = tile.ink?.[channel];
    const valid = online && typeof level === 'number' && level >= 0 && level <= 100;
    return <div key={channel}>{inks[channel]}
      <i aria-hidden="true"><i class={channel} style={{width: valid ? level + '%' : '0'}} /></i>
      <b>{valid ? String(level).replace('.', ',') + '%' : 'Brak danych'}</b>
    </div>;
  })}</div>;
}

function group(t: Tile) {
  if (t.ink) return 'Drukarka';
  if (t.door) return 'Drzwi';
  switch (t.entity.split('.')[0]) {
    case 'scene': return 'Sceny';
    case 'climate': return 'Termostaty';
    case 'light': return 'Oświetlenie';
    case 'sensor': case 'binary_sensor': return 'Czujniki';
    default: return 'Urządzenia';
  }
}

function Icon({kind}: {kind: string}) {
  const shapes: Record<string,string> = {
    printer: 'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
    scene: 'M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2v6m-3-3h6',
    light: 'M9 18h6M10 21h4M9 15C9 12 6 12 6 8a6 6 0 1 1 12 0c0 4-3 4-3 7Z',
    temp: 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0Zm2 2v2M17 6h3m-3 4h2',
    room: 'M3 21h18M6 21V4l12-2v19M14 12h.1',
    sensor: 'M3 12h5l3-8 3 16 3-8h4',
  };
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[kind] || shapes.sensor}/></svg>;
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
  heat: 'Tryb grzania', cool: 'Tryb chłodzenia', printing: 'Drukowanie', standby: 'Czuwanie',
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

  const sections: {title: string; items: Tile[]; scene: boolean; room: boolean}[] = [];
  const ordered = tiles.filter(t => group(t) === 'Sceny').concat(tiles.filter(t => group(t) !== 'Sceny'));
  for (const tile of ordered) {
    const scene = group(tile) === 'Sceny';
    const room = !scene && !!tile.room?.trim();
    const title = room ? tile.room!.trim() : group(tile);
    let section = sections.find(s => s.title === title && s.room === room);
    if (!section) {
      section = {title, items: [], room, scene};
      sections.push(section);
    }
    section.items.push(tile);
  }

  return (
    <main class="home-dashboard">
      <div class="home-wrap">
      <header class="home-header">
        <h1>Dom</h1>
        <span class={online ? 'fresh' : ''}>{online ? 'Odczyt · ' + new Date(stamp).toLocaleTimeString('pl-PL') :
          failed ? 'Brak połączenia' : !data ? 'Wczytywanie…' : 'Brak aktualnych danych'}</span>
      </header>
      {!tiles.length && <p role="status">{failed ? 'Sprawdź połączenie. Ponowię próbę automatycznie.' :
        data?.status === 'setup' ? 'Czekam na pierwszy odczyt z Home Assistant.' : data ? 'Dane urządzeń są chwilowo niedostępne.' : ''}</p>}
      {online && tiles.some(t => t.control && ['light','scene'].includes(t.entity.split('.')[0])) && <input type="password" ref={key} autoComplete="off"
        placeholder="Klucz sterowania" aria-label="Klucz sterowania" />}
      <div role="status" class="home-feedback">{message}</div>
      <div class="home-sections">{sections.map(({title, items, scene, room}) => {
        const lights = items.filter(t => t.entity.startsWith('light.'));
        return <section key={(room ? 'room:' : 'type:') + title} aria-label={title} class={scene ? 'home-scenes' : ''}>
          <h2>{room && <Icon kind="room" />}{title}
            {online && lights.length > 0 && lights.every(t => ['on','off'].includes(t.state)) &&
              <small>Włączone · {lights.filter(t => t.state === 'on').length} z {lights.length}</small>}
          </h2>
          <div class="home-tiles">{items.map(t => {
            const on = t.state === 'on';
            const match = online && t.state !== 'unavailable' ? t.match : undefined;
            const value = !online ? 'Stan nieznany' : scene ?
              match === 'active' ? 'Aktywna' : match === 'inactive' ? 'Nieaktywna' : 'Stan nieznany' :
              !t.state || ['unknown','unavailable'].includes(t.state) ? 'Niedostępne' :
              t.door && (on || t.state === 'off') ? (on ? 'Otwarte' : 'Zamknięte') :
              t.ink && t.state === 'idle' ? 'Bezczynna' :
              Object.prototype.hasOwnProperty.call(stateLabels, t.state) ? stateLabels[t.state] : (t.unit ? t.state.replace('.', ',') + ' ' + t.unit : t.state);
            const active = online && (scene ? match === 'active' : on);
            const light = t.entity.startsWith('light.');
            return <article class={'home-card' + (active ? ' lit' : '')} key={t.entity}>
              <button class="home-info" aria-expanded={detail === t.entity}
                onClick={() => expand(detail === t.entity ? '' : t.entity)}>
                <span><Icon kind={t.door ? 'room' : t.ink ? 'printer' : t.entity.startsWith('climate.') || t.unit?.startsWith('°') ? 'temp' : t.entity.split('.')[0]} /></span>
                <div>{t.label}<strong>{value}</strong></div>
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M4 7l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" />
                </svg>
              </button>
              <Readings tile={t} online={online} />
              {scene && activation(t.state) && <small>{activation(t.state)}</small>}
              {(scene || light) && (t.control ?
                <button class="home-action" disabled={!online || busy || (light && !['on','off'].includes(t.state)) || t.state === 'unavailable'}
                  aria-label={(scene ? 'Uruchom ' : on ? 'Wyłącz ' : 'Włącz ') + t.label}
                  role={scene || !online || !['on','off'].includes(t.state) ? undefined : 'switch'} aria-checked={scene || !online || !['on','off'].includes(t.state) ? undefined : on}
                  onClick={() => send(t, scene ? 'run' : on ? 'off' : 'on')}>
                  {scene ? 'Uruchom' : !online || !['on','off'].includes(t.state) ? 'Niedostępne' : on ? 'Wyłącz' : 'Włącz'}
                  {light && online && ['on','off'].includes(t.state) && <i aria-hidden="true" />}
                </button> : <small>Tylko podgląd</small>)}
              {detail === t.entity && <small>
                {scene && <>Stan wynika z ustawień świateł. Godzina oznacza ostatnie uruchomienie.<br /></>}
                Odczyt · {stamp && new Date(stamp).toLocaleString('pl-PL')}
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
      </div>
    </main>
  );
}
