<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="images/banner-still.webp">
    <img src="images/banner.webp" width="100%" alt="Napis ferret z kremowych liter na zielonej łące. Trzy litery są zgniecione żelaznymi odważnikami. Fretka biegnie po napisie i strąca odważniki, a litery odskakują do góry">
  </picture>
</p>

<h1 align="center">Znajduje, co spowalnia Twoją grę, i udowadnia, że poprawka działa</h1>

ferret to plugin do Claude Code, który przyspiesza gry: przeglądarkowe i z Godota. Gra w Twoją grę, wypróbowuje poprawki w trakcie działania i zostawia tylko to, co przyspiesza ją bez zmiany obrazu.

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
| three.js | wszystko |
| Babylon, Phaser, Pixi, inne gry w WebGL | wszystko oprócz poprawek wymagających znajomości silnika |
| Canvas 2D | rysowanie, poświaty, za duże obrazki, skrypty, pamięć, wczytywanie |
| WebGPU | koszt etapów rysowania i shaderów, skrypty, pamięć, wczytywanie |
| Godot 4 | MultiMesh, poziomy szczegółów, cienie, efekty, koszt każdego skryptu |
| Każda inna gra | porównanie logów klatek z PresentMon, CapFrameX albo MangoHud |

## Ograniczenia

- ferret ocenia obraz tylko na trasie, którą gra. Dlatego trasa powinna prowadzić przez miejsce, które się tnie.
- Gra zależna od serwera albo innych graczy nie wygląda dwa razy tak samo, więc porównanie jest słabsze. ferret wtedy o tym mówi.
- Gry rysujące w web workerze nie są jeszcze obsługiwane.

Jeszcze nie sprawdzono: komputera z prawdziwą kartą graficzną, macOS i Windows, WebGPU rysującego na ekran, Babylona ani gier z Unity w przeglądarce. Sprawdzono three.js r188, Phaser, canvas 2D i Godot 4.6, wszystko bez karty graficznej.

[English](../README.md) · [Zmiany](../CHANGELOG.md) · [Prywatność](../PRIVACY.md) · [Bezpieczeństwo](../SECURITY.md)
