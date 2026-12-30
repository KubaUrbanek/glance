# Google Tasks w Glance

Opcjonalne połączenie jednego konta. Każda osoba z sesją po wpisaniu PIN-u
będzie mogła czytać zadania z datą i zmieniać ich status. Zdarzenia ICS
pozostają tylko do odczytu. Bez konfiguracji Glance działa jak dotychczas.

1. W dedykowanym projekcie [Google Cloud](https://console.cloud.google.com/apis/library/tasks.googleapis.com)
   włącz Google Tasks API. W Google Auth Platform → Branding uzupełnij nazwę
   i kontakt. W Audience dodaj właściciela jako testera, jeśli aplikacja jest
   w trybie Testing. W Data Access wybierz openid, userinfo.email i
   https://www.googleapis.com/auth/tasks. Google nie udostępnia węższego
   zakresu zapisu statusu. E-mail służy do jednorazowego potwierdzenia konta.
   Nie dodawaj uprawnień Calendar. W trybie Testing zgoda z dostępem do Tasks
   zwykle wygasa po 7 dniach. Do trwałego użycia przejdź przez wymagania
   publikacji Google dla tego projektu.
2. W [Clients](https://console.cloud.google.com/auth/clients) dodaj osobnego
   klienta Web application z dokładnym Authorized redirect URI
   `http://127.0.0.1:8765/callback`. Jest to tylko lokalna pętla zwrotna.
3. W zaufanej sesji administratora z Pythonem 3.10+ i aktualnym Vercel CLI
   wykonaj `vercel login` i `vercel link` dla właściwego projektu glance.
   Z katalogu repo uruchom `python3 scripts/connect_tasks.py`.
   Sprawdź identyfikator projektu w Vercel → Settings → General.
   Wpisz oczekiwany e-mail i dane dedykowanego klienta w ukrytych polach
   terminala. W przeglądarce wybierz to samo konto i zatwierdź dostęp.
   Lokalny serwer obsługuje wyłącznie jednorazową zgodę. Przekazuje konfigurację
   do zmiennej wrażliwej GLANCE_TASKS_OAUTH w Vercel Production przez stdin.
   Nie zapisuje tokenów na dysku. Nie wysyłaj kluczy ani adresu zwrotnego
   z kodem w wiadomościach. Nie używaj zmiennych VITE_ ani trybu debug.
4. W Vercel Deployments wdróż ponownie najnowszą produkcyjną wersję main.
   Po PIN-ie otwórz Kalendarz na głównej domenie. Sprawdź zadania z datą
   bez klikania pól wyboru. Podglądy PR i tryb demo nie korzystają z konta.

Wyłączenie wymaga cofnięcia dostępu w ustawieniach konta Google, usunięcia
GLANCE_TASKS_OAUTH i ponownego wdrożenia. Przy zmianie konta najpierw wyłącz
poprzednie połączenie. Ustawienia ICS i filtry źródeł pozostają niezależne.
