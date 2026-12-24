# Changes

## 0.2.0

Big and endless maps for three.js games.

- `cut`: cuts a map into sectors that load around the player, with light versions for the distance. It reads any `.glb`, maps of cobblecat, and adds the far distance to a `world.json` that another program wrote.
- `install`: copies the modules for the game. `openWorld` loads and frees sectors, never leaves a hole, draws nothing behind houses and gives the ground to the physics engine. `Sectors` does the same for worlds made by code.
- `Pilot`: chooses sharpness, distances, shadows and your own switches while the game runs. What does not help on a device is taken back.
- Works together with cobblecat, kimpact and ruckus.
- `hunt` tells how much script time each of these plugins, three.js and the game itself take, and tries a new cure: materials shared by plain and instanced objects.
- Fixed: a hunt could wait forever for a picture of the browser. Games that ask the graphics card about hidden objects themselves are measured correctly.

## 0.1.0

First version.

- `hunt`: plays a browser game (WebGL, canvas 2D, WebGPU) or a Godot 4 game, measures it and tries cures while it runs.
- `check` and `keep`: old and new version side by side, frame by frame, with a picture comparison and a clear verdict.
- `frames`: reads frame logs of any other game.
