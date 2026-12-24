# Privacy

ferret has no telemetry, account or key.

- It opens your game in a browser on your computer, with an empty temporary profile that is deleted afterwards. Your own browser, sign-ins and history are not touched.
- The game itself can use the network as it always does. ferret sends nothing anywhere.
- To compare versions it keeps the files the game loaded in `.ferret/` in your project, with the answers of the game's server. Cookies are left out. For Godot it keeps a copy of the project. git ignores the folder. Delete it whenever you like.
- The modules for your game send nothing. The pilot keeps its last choice in the localStorage of the player's browser under `ferret-pilot`, with `remember: null` it does not.
- In Claude Code, your messages and the command output are handled under your Claude Code settings.
