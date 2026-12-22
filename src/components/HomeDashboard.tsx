import { useEffect, useState } from 'preact/hooks';

interface HomeData {
  dashboardUrl?: string;
  updatedAt?: string;
  status: 'setup' | 'offline' | 'online';
  tiles: Array<{ entity: string; label: string; state: string; unit?: string }>;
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

  useEffect(function () {
    if (!props.isActive) return;
    var cancelled = false;

    function refresh() {
      fetch('/api/home', { credentials: 'same-origin', cache: 'no-store' })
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
          if (!cancelled) {
            setData(null);
            setFailed(true);
          }
        });
    }

    refresh();
    var timer = window.setInterval(refresh, 30000);
    return function () {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [props.isActive, props.onUnauthorized]);

  return (
    <main class="home-dashboard">
      <header class="home-header">
        <p>Home Assistant · QNAP</p>
        <h1>Dom</h1>
      </header>
      {data && data.status === 'online' && data.updatedAt ? (
        <p class="home-status">Odczyt z {new Date(data.updatedAt).toLocaleTimeString('pl-PL')}</p>
      ) : null}
      {data && data.tiles.length ? (
        <section class="home-tiles" aria-label="Urządzenia i czujniki">
          {data.tiles.map(function (tile) {
            var label = stateLabels[tile.state];
            var value = label || (tile.unit ? tile.state.replace('.', ',') + ' ' + tile.unit : tile.state);
            return (
              <article class="home-card" key={tile.entity}>
                <span>{tile.label}</span>
                <strong>{value}</strong>
              </article>
            );
          })}
        </section>
      ) : null}
      {failed || !data || data.status !== 'online' ? (
        <p class="home-status" role="status">
          {failed ? 'Nie udało się połączyć z Glance.' :
            !data ? 'Wczytywanie danych domu…' :
            data.status === 'offline' ? 'Dane urządzeń są chwilowo niedostępne.' :
            'Podgląd na żywo czeka na połączenie z Home Assistantem.'}
        </p>
      ) : null}
      {data && data.dashboardUrl ? (
        <a class="home-link" href={data.dashboardUrl} target="_blank" rel="noopener noreferrer">
          Otwórz panel Home Assistant
        </a>
      ) : null}
    </main>
  );
}
