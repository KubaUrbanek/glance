# Airly w zakładce Pogoda

1. W [Airly Developer](https://developer.airly.org/en/login) zaloguj się lub wybierz „Create an Account”. Użyj wyłącznie bezpłatnego dostępu i klucza przeznaczonego dla Glance. Nie udostępniaj go w czacie.
2. W projekcie Vercel ustaw `AIRLY_API_KEY` wyłącznie w Production. Serwer wybiera w pierwszej kolejności parę `UPSTASH_REDIS_REST_URL` i `UPSTASH_REDIS_REST_TOKEN`. Tylko gdy obie wartości są puste lub nie istnieją, korzysta z istniejącej pary `KV_REST_API_URL` i `KV_REST_API_TOKEN` (odczyt i zapis). Nie łączy różnych par i nie korzysta z tokenu tylko do odczytu. Niepełna konfiguracja lub błąd połączenia blokują próbę Airly. Wszystkie wdrożenia korzystające z tego samego klucza muszą używać tej samej trwałej bazy Redis bez eksmisji kluczy. Nie ustawiaj zmiennych VITE_. Nie kasuj `glance:airly:123514`. Przy zmianie bazy przenieś stan lub odczekaj pełne 24 h od ostatniej próby.
3. Po uzgodnieniu wdrożenia otwórz Pogodę, następnie dotknij „Odśwież” na drugim urządzeniu. Godzina pomiaru i termin kolejnej próby powinny się zgadzać po zakończeniu pierwszego żądania. Bez klucza działa link do oficjalnego widgetu. Przy błędzie Redis serwer nie odpytuje Airly.

Każda rezerwacja wlicza się do limitu 100 w ruchomych 24 godzinach. Minimalny odstęp to 864 s. Awaria procesu może wydłużyć go o 5 s. Po HTTP 429 serwer ostrożnie wstrzymuje próby na 24 h. Dane pochodzą z current, z procentami standards.percent (preferowane WHO). Odświeżenie strony przez aplikację i automatyczna rotacja nie pobierają danych.

Testy integracyjne wymagają lokalnych redis-server i redis-cli w PATH. Uruchom `go test -v ./api -run Airly` oraz `npm run build`. Test tworzy odizolowany Redis na tymczasowym gnieździe Unix.
