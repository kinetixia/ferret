---
name: hunt
description: "Find and fix what makes a browser game or an ordinary game slow. Plays the game, tries cures while it runs, then compares before and after with pictures. Use for lag, low FPS, stutters, long loading, memory growth, too many draw calls, heavy models or textures in three.js, Babylon, Phaser, Pixi, plain WebGL or canvas games and Godot 4, optymalizacja gry, spadki FPS, gra się tnie, laguje, długo się wczytuje. Not for Roblox and not for websites that are no games."
---

# Hunt for what slows a game down

Command: `node "${CLAUDE_PLUGIN_ROOT}/dist/ferret.mjs"`, run in the game's project folder. It needs Chrome, Edge, Brave or Chromium, or Godot 4 for a Godot project. Never optimise by guessing. Measure, change one thing, check, keep or undo.

## 1. Hunt

- A game with a dev server: start it, then `hunt http://localhost:5173`. Prefer a production build when there is one, dev servers slow scripts and loading down.
- Plain files: `hunt <folder with index.html>`. Unity and Godot web exports work the same way, add `--isolate` if the game asks for shared memory.
- Godot 4: `hunt <folder with project.godot>`.
- The user complains about phones: add `--phone`.

A hunt takes a few minutes, with a slow game longer. Give the command a long timeout.

First write what the player does into `.ferret/route.json`, or the hunt only sees the start screen. Read the game's code for its keys and menus. Take the route through the place that is slow.

```json
{ "seconds": 12, "ready": "window.game?.started",
  "steps": [ { "at": 0, "click": [640, 420] }, { "at": 1, "hold": ["KeyW", "ShiftLeft"], "for": 5 }, { "at": 3, "look": [300, 0] }, { "at": 8, "press": "Space" }, { "at": 9, "run": "game.player.position.set(40, 0, 12)" } ] }
```

`at` is seconds of game time. `ready` is optional: a condition in the page that tells when loading is over. Keys are browser codes. `run` is only for browser games, `action` only for Godot input actions. If the game needs a click before it draws, put the click into the route and leave out `ready`.

Look at the pictures in `.ferret/spots/` once. If they show a menu or an empty scene, fix the route and hunt again.

## 2. Choose

Read the report from the top and take the largest saving that is real:

- **CURES THAT WORKED** were tried in the running game and the picture stayed the same. Do these first.
- **WHERE THE TIME GOES** shows what each part costs. These are places to look, not fixes.
- **NOT WORTH IT** was tried without gain. Do not do it, even if every guide recommends it.
- If scripts take more time than drawing, start with SCRIPTS. If both are small, look at loading and memory.
- A report from a computer without a graphics card overstates pixels and effects. Trust its counts, pictures and script times.

| Finding | Usual fix |
| --- | --- |
| Repeated objects | One InstancedMesh per kind. If the report says identical copies, share the geometry and the material first |
| Standing objects that share a material | Merge geometries in chunks, not the whole world, so that the camera can still skip some |
| Shadows only when something moves | `renderer.shadowMap.autoUpdate = false`, `needsUpdate = true` when a caster or light moved. With moving casters: fewer casters, a smaller shadow area, or an update every second frame |
| Objects that never reach the picture | Turn frustum culling on, set `visible = false` by room or distance, no shadows from far or tiny things |
| Lighter models | `npx @gltf-transform/cli simplify in.glb out.glb --ratio 0.25 --error 0.01`, or fewer segments in code. Add a light version for the distance if the player can get close |
| Smaller textures | Resize the source files. KTX2 also saves graphics memory, WebP only saves download |
| Pixels cost most | Limit the pixel ratio, fewer full-screen effects, effects at half size |
| Glow in canvas 2D | Draw the glow once into its own small canvas and reuse the picture |
| New objects per frame | Reuse vectors and arrays, no closures or `map` in the frame loop |
| Shader build or upload during play | `renderer.compileAsync` and `initTexture` while loading |
| Memory keeps growing | Free it where it is created: `dispose()`, remove listeners |
| Godot | MultiMesh, levels of detail in the import settings, visibility ranges, `set_process(false)` for sleeping things, `queue_free()` |

## 3. Change one thing, then check

1. Make one change, with the smallest edit that does it. With a build step, build again.
2. Run `check`. It plays the old and the new version in turns, frame by frame, and prints one word:
   - **KEEP**: run `keep`, then go on with the next finding.
   - **LOOK**: open the pictures it names. Keep the change only if the difference is acceptable, and show it to the user when in doubt.
   - **TRADE**: something got better and something worse. Decide by the numbers and tell the user.
   - **UNDO**: take your change back. No gain is a reason to undo, simpler code is worth more.
3. Stop when the frame stays clearly under 16.7 ms (8.3 ms for 120 Hz), or when the remaining cures save almost nothing.

Finish with `check --first`, which compares with the version from before the first change. Report these numbers, name what you undid and why, and say on which graphics card they were measured. Do not promise the same gain on other computers.

## Other engines

Unity and Unreal: hunt a Unity web build, or let the user record the same route with PresentMon, CapFrameX or MangoHud and compare with `frames before.csv after.csv`. ferret cannot try cures there.

Roblox is another job, use `rocore` if it is installed.

`.ferret/` holds a recording of the game and git ignores it. Do not commit it or quote its files, it can contain what the game's server sent.
