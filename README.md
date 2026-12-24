<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/banner-still.webp">
    <img src="docs/images/banner.webp" width="100%" alt="The word ferret in cream letters on a green meadow. Three letters are squashed flat by iron weights. A ferret runs along the word and knocks the weights off, the letters spring up, and the ferret stands on the last one and looks around">
  </picture>
</p>

<h1 align="center">Finds what slows your game down, and proves the fix</h1>

ferret is a Claude Code plugin that makes games run faster: browser games and Godot games. It plays your game, tries cures while the game is running, and keeps only what makes it faster without changing the picture.

<p align="center">
  <a href="#install"><strong>Install</strong></a> &nbsp;&nbsp;
  <a href="#example">Example</a> &nbsp;&nbsp;
  <a href="#what-it-works-with">Engines</a> &nbsp;&nbsp;
  <a href="#limits">Limits</a> &nbsp;&nbsp;
  <a href="PRIVACY.md">Privacy</a> &nbsp;&nbsp;
  <a href="docs/START-PL.md" lang="pl">Po&nbsp;polsku</a>
</p>

## Install

```text
/plugin install ferret --marketplace kinetixia/ferret
```

Restart Claude Code and ask the way you always do, for example "my game stutters, fix it". You need Node 20 and Chrome, Edge, Brave or Chromium. For Godot projects you need Godot 4.

<details>
<summary>Claude Code older than 2.1.275</summary>

Run these two commands, one at a time.

```text
/plugin marketplace add kinetixia/ferret
```

```text
/plugin install ferret@ferret
```

</details>

## How it works

1. **It plays.** The same route every time, frame by frame, with the game's clock and dice under control. Two runs show the same picture.
2. **It tries.** ferret leaves a part out to see what it costs, or puts a cure in to see what it gives. All of that in the running game, before anyone touches the code.
3. **Claude fixes one thing.** The one that saves the most.
4. **It compares.** The old and the new version play the route in turns. ferret says KEEP, LOOK, TRADE or UNDO.

A fix without a measured gain is taken back, even if every guide recommends it.

## Example

A forest with mistakes put in on purpose. ferret was not told which. Part of its report:

```text
CURES THAT WORKED (tried in the running game, picture unchanged)
- Lighter versions of heavy models: saves 17.6 ms of every frame (27%)
    Statue: 162 000 triangles, 16 200 look the same
- Skip objects that never reach the picture: saves 14.5 ms of every frame (22%)
    61 of 746 draws, 4 of them in the shadow pass, 119 418 triangles
    Mostly: Barrel x40, Tree x17
- Draw repeated objects with one InstancedMesh each: saves 8.53 ms of every frame (13%)
    300 objects become 1 draws

NOT WORTH IT (tried, no clear gain)
- Join standing objects that share a material (61)
```

After the statue was made lighter:

```text
KEEP. It helps and the picture is the same.
- Work per frame: 78.5 ms -> 51.7 ms (-34%)
- Triangles: 462 522 -> 144 282 (-69%)
- Picture: the same at 4 places
```

These times come from a computer without a graphics card. On yours they will differ, which is why ferret always measures on your own.

## What it finds

| | |
| --- | --- |
| Drawing | repeated objects, hidden objects, shadows, effects, lights, glow |
| Models and textures | how far they can shrink before the picture changes |
| Scripts | time per function with file and line, objects thrown away every frame |
| Stutters | shaders and textures prepared in the middle of play |
| Memory | what is made again and again and never freed |
| Loading | biggest files, missing compression, textures nobody sees |

## What it works with

| Game | What you get |
| --- | --- |
| three.js | everything |
| Babylon, Phaser, Pixi, other WebGL games | everything except cures that need to know the engine, such as instancing |
| Canvas 2D | drawing, glow, pictures that are too large, scripts, memory, loading |
| WebGPU | the cost of passes and shaders, scripts, memory, loading |
| Godot 4 | MultiMesh, levels of detail, shadows, effects, the cost of each script |
| Any other game | comparison of frame logs from PresentMon, CapFrameX or MangoHud |

## Commands

You do not need them, Claude runs them for you.

| `node dist/ferret.mjs …` | |
| --- | --- |
| `hunt <address or folder>` | play, measure, try cures |
| `hunt … --phone` | the same with a phone screen and a slow processor |
| `check` | old against new |
| `check --first` | the very first version against now |
| `keep` | accept the change |
| `frames a.csv b.csv` | compare two frame logs |

## Limits

- ferret judges the picture on the route it plays. What the route does not show, it cannot judge.
- Games that depend on a live server or other players are not the same twice, so their comparison is weaker. ferret says so.
- Games that draw in a web worker are not supported yet.

Not tested yet: a computer with a real graphics card, macOS and Windows, WebGPU drawing to the screen, Babylon and Unity web builds. Tested with three.js r188, Phaser, canvas 2D and Godot 4.6, all without a graphics card.

[Changes](CHANGELOG.md) · [Security](SECURITY.md) · [Sources and licences](NOTICE.md) · [MIT](LICENSE)
