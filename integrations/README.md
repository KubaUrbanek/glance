# Prywatne integracje Glance

## Home Assistant na QNAP-ie

1. Połącz projekt Glance z Upstash Redis w środowisku **Production**. Obsługiwane pary zmiennych to `KV_REST_API_URL` i `KV_REST_API_TOKEN` albo `UPSTASH_REDIS_REST_URL` i `UPSTASH_REDIS_REST_TOKEN`.
2. W projekcie Glance w Vercel dodaj jako **Sensitive** zmienną `GLANCE_HA_PUSH_KEY` z losową wartością co najmniej 32 znaków. W `/config/secrets.yaml` Home Assistanta zapisz tę samą wartość jako `glance_push_authorization: "Bearer <wartość-klucza>"`.
3. Skopiuj [pakiet HA](home-assistant/glance.yaml) do `/config/packages/glance.yaml`. Jeśli pakiety są jeszcze wyłączone, dodaj `packages: !include_dir_named packages` pod istniejącym kluczem `homeassistant:` w `configuration.yaml`.
4. W pakiecie wpisz identyfikatory encji z **Narzędzia deweloperskie → Stany**. Ustaw maksymalnie 24 urządzenia i czujniki, które chcesz pokazać na ekranie. Po sprawdzeniu konfiguracji zrestartuj HA i uruchom akcje automatyzacji.
5. Otwórz **Dom** w Glance i sprawdź czas ostatniego odczytu. HA wysyła co minutę tylko wybrane wartości i etykiety, a poprzedni odczyt jest zastępowany. Po trzech minutach bez aktualizacji ekran zgłosi brak danych.

Token Home Assistanta jest zbędny. HA sam łączy się z Glance po HTTPS. Nie dodawaj przekierowania portu ani Tailscale Funnel.

## Album QNAP

1. Uruchom [galerię](qnap-gallery/) jako osobny kontener. Wskaż główny katalog zdjęć jako wolumen tylko do odczytu. Galeria odczyta również jego podfoldery.
2. Przykład na hoście z Dockerem. Zastąp ścieżkę przykładową i nadaj użytkownikowi kontenera prawo odczytu wyłącznie albumu.
   ```sh
   docker build -t glance-qnap-gallery integrations/qnap-gallery
   docker run -d --name glance-qnap-gallery --restart unless-stopped \
     -p 127.0.0.1:8765:8765 -v /share/Multimedia/Album:/photos:ro glance-qnap-gallery
   ```
3. Udostępnij usługę pod prywatnym HTTPS w tailnecie przez Tailscale Serve, np. `tailscale serve --bg --set-path=/glance-photos http://127.0.0.1:8765`. Sprawdź najpierw `tailscale serve status`, aby wybrać wolną ścieżkę. Urządzenie wyświetlające musi mieć dostęp do tej prywatnej sieci.
4. W Vercel ustaw `GLANCE_PHOTOS_SOURCE=qnap` oraz `GLANCE_QNAP_GALLERY_URL=https://<prywatny-host>/glance-photos/manifest.json` i ponów wdrożenie. Zdjęcia płyną bezpośrednio z NAS-a do iPada. Ramka obsługuje JPEG, PNG, GIF i WebP oraz odtwarza losową kolejkę pojedynczych zdjęć.

## Kalendarze Google

Dla każdego kalendarza, który chcesz dodać, w Google Calendar otwórz **Ustawienia → wybrany kalendarz → Integracja kalendarza → Tajny adres w formacie iCal**. W projekcie Glance w Vercel dodaj jedną zmienną **Sensitive** `CALENDAR_ICS_URLS` na środowisku **Production**, np.:

```json
[
  {"name":"Mój kalendarz","url":"https://calendar.google.com/calendar/ical/.../basic.ics","color":"#38bdf8"},
  {"name":"Kalendarz rodzinny","url":"https://calendar.google.com/calendar/ical/.../basic.ics","color":"#f472b6"}
]
```

Wstaw właściwe tajne adresy bezpośrednio w Vercel i ponów wdrożenie. Dostęp Glance jest tylko do odczytu. Łącza iCal są niezależne od dostępu do Gmaila.

## YouTube w wiadomościach

`NEWS_YOUTUBE_CHANNELS=default` dodaje kolumnę z krótkimi, sprawdzonymi filmami oraz dopasowanymi nowościami z publicznych kanałów Fireship i Anthropic. Możesz wpisać zamiast tego do czterech identyfikatorów kanału YouTube (zaczynających się od `UC`), oddzielonych przecinkiem. Publiczne kanały Atom podają tytuły i daty, więc długość nowości może być różna. Wybór źródeł RSS w `NEWS_FEEDS` działa niezależnie.
