# Security

Report a problem privately with GitHub's "Report a vulnerability" button in the Security tab.

ferret runs the game you point it at, so use it only on games you trust. A Godot project runs its scripts with your rights, exactly as in the editor. Browser games stay inside the browser's own protection. Only when ferret runs as root on Linux, as in a container, is that protection switched off, because the browser refuses to start otherwise.

The local web server answers this computer only and never leaves the game's folder, also not through links.
