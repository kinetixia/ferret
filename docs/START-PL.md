<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="images/banner-still.webp">
    <img src="images/banner.webp" width="100%" alt="Drogowa tablica z lampek na mokrej ulicy o zmierzchu. Biegnie po niej świetlna fretka, a za nią kwadrat po kwadracie wczytuje się napis ferret">
  </picture>
</p>

<h1 align="center">Znajduje, co spowalnia Twoją grę, i udowadnia, że poprawka działa</h1>

ferret to plugin do Claude Code, który przyspiesza gry: przeglądarkowe i z Godota. Gra w Twoją grę, wypróbowuje poprawki w trakcie działania i zostawia tylko to, co przyspiesza ją bez zmiany obrazu. W grach na three.js dzieli też wielkie mapy na sektory, więc świat może być tak duży, jak chcesz.

## Instalacja

```text
/plugin install ferret --marketplace kinetixia/ferret
```

Uruchom Claude Code ponownie i napisz po swojemu, na przykład „gra mi się tnie, napraw to”. Potrzebujesz Node 20 oraz Chrome, Edge, Brave albo Chromium. Do projektów z Godota potrzebny jest Godot 4.

## Jak to działa

1. **Gra.** Za każdym razem tą samą trasą, klatka po klatce. Zegar i losowość gry są pod kontrolą, więc dwa przebiegi dają ten sam obraz.
2. **Próbuje.** Wyłącza kawałek gry, żeby sprawdzić, ile kosztuje, albo wstawia poprawkę, żeby zobaczyć, ile daje. Wszystko w działającej grze, zanim ktokolwiek ruszy kod.
3. **Claude poprawia jedną rzecz.** Tę, która daje najwięcej.
4. **Porównuje.** Stara i nowa wersja grają tę samą trasę na zmianę, a ferret podaje wynik:

| Wynik | Znaczenie |
| --- | --- |
| KEEP | szybciej, obraz ten sam, zostaje |
| LOOK | szybciej, ale obraz się zmienił, trzeba spojrzeć |
| TRADE | coś lepiej, coś gorzej |
| UNDO | brak zysku albo jest gorzej, zmiana do cofnięcia |

## Świat bez końca

Napisz na przykład „miasto jest za duże, wczytuj je sektorami”. ferret tnie mapę na kwadraty i wstawia do gry na three.js mały moduł, który je wczytuje:

- **Wokół gracza** wszystko jest w pełnej jakości. Dalej są lekkie wersje, a na horyzoncie kawałki coraz większe i prostsze, więc wielkość mapy prawie nie ma znaczenia.
- **Bez dziur.** Kwadrat podmienia się dopiero, gdy następny jest gotowy. Najpierw wczytuje się to, co jest przed szybko jadącym autem.
- **Tego, co stoi za domami, gra nie rysuje.** Karta graficzna sama mówi, czego nie widać. Cienie zostają.
- **Pamięć ma limit.** Kwadraty zostawione z tyłu są zwalniane.
- **Tryb rysowania dobiera się sam.** W trakcie gry ferret zmienia ostrość, zasięgi i cienie, mierzy i cofa to, co na danym urządzeniu nie pomogło.

Próbne miasto 3,5 na 4,5 km ma 3780 kwadratów. Z poziomu ulicy pomijanie zasłoniętych zmniejsza liczbę trójkątów z około 900 tysięcy do 200–380 tysięcy przy tym samym obrazie. Ta sama ulica w mapie z 77 kwadratów to 230–291 tysięcy trójkątów, a w tej 49 razy większej 262–314 tysięcy. Przy przejeździe z prędkością 144 km/h pierwszy widok był gotowy po 1,4 s, a pod autem zawsze była ziemia.

Działa z mapami z [cobblecat](https://github.com/kinetixia/cobblecat), podaje ziemię do [kimpact](https://github.com/kinetixia/kimpact) i współpracuje z [ruckus](https://github.com/kinetixia/ruckus). Światy tworzone kodem, na przykład nieskończony teren, korzystają z tego samego modułu.

## Co znajduje

| | |
| --- | --- |
| Rysowanie | powtarzane obiekty, obiekty niewidoczne, cienie, efekty, światła, poświaty |
| Modele i tekstury | jak bardzo można je zmniejszyć, zanim zmieni się obraz |
| Skrypty | czas każdej funkcji z plikiem i linią |
| Przycięcia | shadery i tekstury przygotowywane w środku gry |
| Pamięć | rzeczy tworzone w kółko i nigdy niezwalniane |
| Wczytywanie | największe pliki, brak kompresji, tekstury, których nikt nie widzi |

## Z czym działa

| Gra | Co dostajesz |
| --- | --- |
| three.js | wszystko, a do tego mapy w sektorach |
| Babylon, Phaser, Pixi, inne gry w WebGL | wszystko oprócz poprawek wymagających znajomości silnika |
| Canvas 2D | rysowanie, poświaty, za duże obrazki, skrypty, pamięć, wczytywanie |
| WebGPU | koszt etapów rysowania i shaderów, skrypty, pamięć, wczytywanie |
| Godot 4 | MultiMesh, poziomy szczegółów, cienie, efekty, koszt każdego skryptu |
| Każda inna gra | porównanie logów klatek z PresentMon, CapFrameX albo MangoHud |

## Ograniczenia

- ferret ocenia obraz tylko na trasie, którą gra. Dlatego trasa powinna prowadzić przez miejsce, które się tnie.
- Gra zależna od serwera albo innych graczy nie wygląda dwa razy tak samo, więc porównanie jest słabsze. ferret wtedy o tym mówi.
- Gry rysujące w web workerze nie są jeszcze obsługiwane.
- Sektory są tylko dla three.js. Z WebGPU się wczytują, ale bez pomijania tego, co zasłonięte.
- Kwadrat, który wyłania się zza domu, może pojawić się o jedną lub dwie klatki później.

Jeszcze nie sprawdzono: komputera z prawdziwą kartą graficzną, macOS i Windows, WebGPU rysującego na ekran, Babylona ani gier z Unity w przeglądarce. Sektorów nie sprawdzono na telefonie. Sprawdzono three.js r188, Phaser, canvas 2D i Godot 4.6, wszystko bez karty graficznej.

[English](../README.md) · [Zmiany](../CHANGELOG.md) · [Prywatność](../PRIVACY.md) · [Bezpieczeństwo](../SECURITY.md)
