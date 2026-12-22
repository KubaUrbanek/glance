# Instrukcje projektu Glance

## Home Assistant i QNAP w Codex Cloud

- Przy zadaniach dotyczących Home Assistanta, QTS lub QNAP-a użyj skilla `dostep-qnap-ha`. Nie jest potrzebny przy zwykłych zmianach wyglądu lub konfiguracji Glance.
- Jeśli Codex nie pokazuje skilla na liście, odczytaj bezpośrednio plik `.agents/skills/dostep-qnap-ha/SKILL.md` z autoryzowanej kopii repozytorium `home-assistant-hallera`. Plik należy do tamtego repozytorium, nie do Glance. Jeśli Codex Cloud nie ma do niego dostępu, zgłoś brak i kontynuuj tylko kroki, które nie wymagają połączenia z domową siecią.
- Jeśli zadanie wymaga dostępu do domowego środowiska, użyj zatwierdzonego środowiska Codex Cloud `home-assistant-hallera` z jego skonfigurowanym VPN. Najpierw potwierdź dostępność połączenia. Nie zakładaj, że dostęp z Codex Cloud oznacza dostęp z produkcji na Vercelu.
- Nie wystawiaj QNAP-a ani Home Assistanta publicznie. Nie umieszczaj prywatnych adresów ani sekretów w tym repozytorium, kodzie przeglądarki lub logach. Zacznij od weryfikacji tylko do odczytu. Nie zmieniaj ustawień NAS-a, VPN, Home Assistanta ani Vercela bez osobnego polecenia.
