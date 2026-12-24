---
name: sectors
description: "Make a big or endless world run in a three.js game: cuts a map into sectors (chunks) that load around the player like in Minecraft, light versions far away, nothing drawn behind houses, memory freed, collision only nearby, and the drawing mode chosen for the scene and the device while the game runs. Use for a large map, open world, chunks, streaming, level of detail, draw distance, city maps from cobblecat, procedural terrain, duża mapa, nieskończona mapa, otwarty świat, sektory, chunki, zasięg rysowania, mapa się tnie albo długo wczytuje."
---

# A world without an end

Command: `node "${CLAUDE_PLUGIN_ROOT}/dist/ferret.mjs"`, run in the game's project folder. For three.js r160 or newer. In Godot, Unity and Unreal use the engine's own streaming (visibility ranges, Addressables, World Partition), these modules do not run there.

First decide if it is worth it. A map that loads in two seconds and draws in time stays whole. `cut` says so when a map is small. If you do not know what is slow, use the skill `hunt` first.

## 1. Cut the map

`cut public/map/Town.glb --out public/map/town` writes `world.json` and its files. Next to the model it also reads `-far.glb`, `-solid.glb` and `-places.json` from cobblecat. Any other `.glb` works too: far versions are then worked out from the model.

- cobblecat 0.7 and newer writes such a world itself with `build --sectors`. Then only run `cut public/map/world.json`, which adds the far distance.
- `cut` chooses how each thing is drawn: shapes used four times or more become instanced, the rest is joined by material inside a sector, the far world becomes tiles of 2, 4, 8 sectors with colours instead of textures.
- What moves by itself (animation, skins) is left out and named. The game keeps loading it as before.
- The files are made, never edit them. Change the model and cut again. Put a new version into a new folder or add `?v=2`, or players keep the old files.
- Serve `.json` with gzip or brotli.

## 2. Load it

`install <source folder>` copies the modules to `ferret/`.

```js
import { openWorld } from './ferret/three.js'
import { Pilot } from './ferret/pilot.js'

const world = await openWorld('/map/town/world.json', { scene, camera, renderer })
camera.position.copy(startPlace)              // first the camera, then settle
await world.settle()                          // behind the loading screen
const pilot = new Pilot({ renderer, world, goal: 60 })

// every frame, after moving the camera
world.update(dt)
pilot.draw(() => renderer.render(scene, camera))      // or composer.render()
```

- Take the old map out of the game, or it is drawn twice.
- Lights, sky and fog stay with the game. With `scene.fog` nothing is loaded beyond the fog. The sun's shadow has to follow the player.
- `reach: { near: 70, data: 96, fine: 2, end: 3000 }` in metres: full quality, collision, how soon tiles get finer, the end of the view. `memory` is in bytes. Start with the defaults, the pilot changes them.
- Without collision boxes the game brings its own ground. With them `world.groundAt(x, z)`, `world.pushOut(point, radius)` and `world.ready(x, z)` work. Before a jump to a far place (teleport, respawn) move the camera there and `await world.settle()`.
- `world.props` are the lamps, trees and cars nearby. Move `prop.object`, then call `world.sync(prop)`. The world remembers it when the player comes back.
- Do not merge, instance or edit things of `world.root`, of kimpact or of ruckus by hand. They are rearranged all the time.

### An endless world made by code

```js
import { Sectors } from './ferret/sectors.js'
const sectors = new Sectors({
  size: 64, reach: { near: 90, end: 900 },
  world: (i, j, size) => ({ box: [i * size, 0, j * size, (i + 1) * size, 80, (j + 1) * size], near: {}, far: {} }),
  load: async (tile, level, signal) => makeMesh(tile.i, tile.j, level),     // level: 'near' or 'far'
  show: (mesh, on) => { on ? scene.add(mesh) : scene.remove(mesh) },
  drop: mesh => mesh.geometry.dispose(), weigh: mesh => 1e6                  // bytes
})
sectors.update(camera.position, dt, direction)
```

Make the content from the numbers of the sector and a seed, never from Math.random, or a place looks different when the player returns. Heavy work belongs into a worker.

## 3. The other plugins

- **kimpact:** `const ground = solidWorld(world, physics, { addCity, cars: false })` from `ferret/kimpact.js`, with `addCity` from `kimpact/map.js`. Set `physics.focus = player.position`, and in every frame after `physics.advance(dt)` or `play.update(dt)` call `ground.update(camera)`. Do not call `play.city(...)` for the same map. Leave out `cars: false` when ruckus is not in the game.
- **ruckus:** pass the world as `city: world` to `addRuckus`. The town file is still baked from the whole map.
- **cobblecat:** `loadCity(world, { renderer, scene, camera })` adds sky, sun, rain and street lamps to the world. In a frame `world.update(dt)` comes first, then `city.update(dt)`.
- Another physics engine: `world.on('data', (sector, { solids }) => ...)` gives boxes with `box`, `position`, `rotation`, `surface`. Take them away in `world.on('gone', sector => ...)`.

## 4. The drawing mode

The pilot measures, changes one thing, measures again and takes it back when it did not help. It knows sharpness, distance of full detail, far detail, small objects, shadows, and skipping what is hidden. A walk, a fast ride and the view from above are kept apart. It remembers the result in the browser's localStorage.

Give it the game's own switches, best step first: `switches: [{ name: 'crowd', steps: [60, 40, 20], set: n => {...}, helps: 'cpu', loss: 2 }]`. `helps` is cpu, gpu or both, `loss` says how much the player misses it. Good ones are the number of people in ruckus, `detail` in kimpact, effects of a composer. If the game limits the pixel ratio, do that before the pilot is made. With a composer pass `pixels: ratio => { renderer.setPixelRatio(ratio); composer.setPixelRatio(ratio) }`. `pilot.facts` and `pilot.log` say what it chose and why.

## 5. Check

Walk, drive fast and look from above. There must be no holes, no falling through the ground and no jump in the picture when sectors change. `world.facts()` shows how much is drawn and loaded. Then `hunt` with a route through the map. Say what you could not try, such as phones.
