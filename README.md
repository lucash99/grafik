# Grafik

Generator miesięcznego grafiku zmian. Działa jako statyczna strona: bez serwera, bazy danych i instalacji.

## Uruchomienie

Otwórz `index.html` w przeglądarce albo opublikuj repozytorium na GitHub Pages:

1. Wypchnij pliki do repozytorium na GitHubie.
2. Wejdź w **Settings → Pages**.
3. W **Source** wybierz **Deploy from a branch**, gałąź `main` i folder `/ (root)`.

Strona będzie publiczna, ale dane z niej nie trafiają na GitHuba.

## Dane i prywatność

Nazwiska, prośby i L4 zapisują się tylko w pamięci tej przeglądarki. Przycisk **Zapisz plik** tworzy kopię JSON, którą **Wczytaj plik** przywraca na tym samym lub innym urządzeniu.

Nie commituj pliku z danymi. `.gitignore` pomija pliki `grafik-dane-*.json` oraz eksporty, ale inna nazwa pliku nie będzie chroniona.

## Jak korzystać

1. Dodaj osoby. Kolejny miesiąc może skopiować listę z poprzedniego.
2. Wybierz **W** i klikaj lub przeciągaj po dniach, o które ktoś prosi. **C** wpisuje chorobowe.
3. Kliknij **Generuj grafik**. Generator nie rusza komórek z rogiem, czyli wpisów ręcznych.
4. Popraw, co trzeba, i wygeneruj ponownie. Każde generowanie daje inny wariant.

Na zaznaczonej komórce działają strzałki, litery `D N R W C`, minus (dzień bez zmiany) i Delete (oddanie komórki generatorowi). Kliknięcie w nagłówek dnia przełącza obsadę tego dnia między roboczą a weekendową.

## Reguły

Wszystkie wartości można zmienić w **Ustawieniach**.

| Zmiana | Godziny | Liczone do normy |
| --- | --- | --- |
| D | 7:00–19:00 | 12:00 |
| N | 19:00–7:00 | 12:00 |
| R | 7:25–15:00 | 7:35 |
| W | wolne, urlop | 7:35 |
| C | chorobowe | 7:35 |

**Obsada w dzień roboczy:** w godzinach 7:25–15:00 pracuje 8 osób (D + R), w 15:00–19:00 od 2 do 4 osób (D), w nocy 1 osoba.

**Obsada w sobotę i niedzielę:** 1 osoba na D i 1 na N.

**Reguły twarde:** obsada, co najmniej 11 godzin odpoczynku, zakaz zmiany dziennej dzień po nocnej i nocnej dzień po dziennej. Jeśli nie da się ich spełnić, grafik zostaje z pustym miejscem i listą błędów. Generator nie łamie po cichu odpoczynku, żeby załatać obsadę.

**Reguły miękkie, od najważniejszej:** liczba nocek zgodna z celem, godziny jak najbliżej normy, najwyżej 5 dni pracy pod rząd, równy podział weekendów i świąt, równy podział zmian 12-godzinnych.

**Norma:** dni od poniedziałku do piątku minus święta w tygodniu i święta w sobotę, razy 7:35, razy etat. Miesiące liczą się osobno, a koniec poprzedniego miesiąca nie wpływa na kolejny.

## Założenia do sprawdzenia

- Święto w tygodniu ma obsadę jak weekend.
- R też jest zmianą dzienną, więc N nie wypada dzień po R.
- W i C dodają 7:35 tylko w dni robocze. Tygodniowe L4 liczy się jako 5 dni, a nie 7.
- Puste pole oznacza zwykły dzień wolny bez godzin. Dzień z minusem to wolne bez godzin, którego generator nie zajmie.
- Aplikacja nie sprawdza tygodniowego odpoczynku 35 godzin ani wolnych niedziel. Grafik warto skonsultować z kadrami.

## Budowa

| Plik | Rola |
| --- | --- |
| `index.html`, `style.css` | strona |
| `js/engine.js` | kalendarz, reguły, generator, eksport `.ics`; bez zależności od DOM |
| `js/worker.js` | liczenie w tle |
| `js/app.js` | interfejs, zapis danych, eksport Excel |
| `vendor/` | ExcelJS 4.4.0, licencja MIT |
| `fonts/` | Sofia Sans Semi Condensed, licencja SIL OFL 1.1 |
| `test/` | testy silnika |

Generator startuje od układu zachłannego i poprawia go wyżarzaniem symulowanym. Liczy około 3 sekund na miesiąc. Otwarty z dysku może nie mieć dostępu do Web Workera i wtedy liczy w głównym wątku.

Testy (Node.js 20 lub nowszy):

```
node --test
```
