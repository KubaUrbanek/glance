# Prywatne integracje Glance

## Home Assistant na QNAP-ie

1. Połącz projekt Glance z Upstash Redis w środowisku **Production**. Obsługiwane pary zmiennych to `KV_REST_API_URL` i `KV_REST_API_TOKEN` albo `UPSTASH_REDIS_REST_URL` i `UPSTASH_REDIS_REST_TOKEN`.
2. W projekcie Glance w Vercel dodaj jako **Sensitive** zmienną `GLANCE_HA_PUSH_KEY` z losową wartością co najmniej 32 znaków. W `/config/secrets.yaml` Home Assistanta zapisz tę samą wartość jako `glance_push_authorization: "Bearer <wartość-klucza>"`.
3. Skopiuj [pakiet HA](home-assistant/glance.yaml) do `/config/packages/glance.yaml`. Jeśli pakiety są jeszcze wyłączone, dodaj `packages: !include_dir_named packages` pod istniejącym kluczem `homeassistant:` w `configuration.yaml`.
4. W pakiecie wpisz identyfikatory encji z **Narzędzia deweloperskie → Stany**. Ustaw maksymalnie 24 urządzenia i czujniki, które chcesz pokazać na ekranie. Po sprawdzeniu konfiguracji zrestartuj HA i uruchom akcje automatyzacji.
5. Otwórz **Dom** w Glance i sprawdź czas ostatniego odczytu. HA wysyła co minutę tylko wybrane wartości i etykiety, a poprzedni odczyt jest zastępowany. Po trzech minutach bez aktualizacji ekran zgłosi brak danych.

Token Home Assistanta jest zbędny. HA sam łączy się z Glance po HTTPS. Nie dodawaj przekierowania portu ani Tailscale Funnel.

## Album QNAP

Glance może czytać prywatne źródło bezpośrednio z iPada. Potrzebny jest zaufany adres HTTPS manifestu dostępny wyłącznie w prywatnej sieci, z dostępem tylko do odczytu. Serwer źródłowy musi dopuścić origin `https://glance-psi-seven.vercel.app` przez CORS dla manifestu i obrazów. Dostęp opiera się na prywatnej sieci (np. dostępie iPada do właściwego tailnetu). Nie używaj adresu panelu QTS ani danych logowania w URL.

Ustaw w Vercel `GLANCE_PHOTOS_SOURCE=qnap` oraz `GLANCE_QNAP_GALLERY_URL` z adresem manifestu. Manifest jest tablicą rekordów `{"id":"…","width":1200,"height":800}`, w tym z podfolderów, a każde zdjęcie jest dostępne w `image/<id>` obok manifestu. Opcjonalnie dodaj `GLANCE_QNAP_COVER_URL` z adresem jednego zdjęcia pod tym samym hostem. Widoczna karta pobierze tylko tę okładkę przed otwarciem panelu Zdjęcia. Podczas przejścia ze Zdjęć na inny panel widoczna karta przygotuje jedno następne zdjęcie. Bieżące i do pięciu wcześniejszych zdjęć oraz jedno przygotowane zdjęcie pozostają wyłącznie w pamięci karty. Ukrycie karty wstrzymuje pobieranie.

Jeżeli NAS oferuje zdjęcia jedynie przez SMB albo File Station, lokalny wariant to serwowanie Glance i katalogu zdjęć z tego samego prywatnego źródła HTTPS z odczytem zamontowanego udziału. Takie połączenie wymaga osobnego, działającego prywatnego serwera WWW. Zdjęcia nie muszą trafiać do Vercel.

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

Domyślnie po kanałach RSS pojawia się YouTube (Fireship i Anthropic). Z publicznych kanałów Atom wybieramy do ośmiu najnowszych pasujących tytułów. Czas odczytujemy z metadanych HTML strony filmu. Pokazujemy linki do materiałów od 4 do 15 minut, zaczynając od najbliższych 10 minutom. Jeśli żaden film się nie kwalifikuje lub YouTube blokuje dostęp, domyślna lista pokazuje osobno oznaczony wybór redakcyjny z datami publikacji. To trzy ręcznie wybrane linki w api/news.go, bez deklaracji czasu trwania. Nie potrzeba klucza API ani konta.

`NEWS_YOUTUBE_CHANNELS=off` wyłącza YouTube. Pusta wartość i `default` włączają domyślne kanały. Możesz też podać do czterech identyfikatorów kanału YouTube (zaczynających się od `UC`), oddzielonych przecinkiem. Własne kanały nie korzystają z listy zapasowej. `NEWS_FEEDS` działa niezależnie.
