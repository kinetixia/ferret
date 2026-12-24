# Sources and licences

`dist/ferret.mjs` contains the simplifier of [meshoptimizer](https://github.com/zeux/meshoptimizer), MIT, © Arseny Kapoulkine. It is used to find out how many triangles a model really needs, and with its encoder and decoder to write maps in sectors.

It also contains [glTF Transform](https://github.com/donmccurdy/gltf-transform), MIT, © Don McCurdy, with [property-graph](https://github.com/donmccurdy/property-graph) and [ktx-parse](https://github.com/donmccurdy/KTX-Parse), MIT, © Don McCurdy. They read and write models.

The modules in `web/` are ferret's own code and use the three.js of your game.

Everything else is ferret's own code. three.js announces its scenes to developer tools by itself, ferret listens to that and contains no part of three.js. Chrome, Godot and other names belong to their owners, who have nothing to do with this project.

## meshoptimizer

MIT License

Copyright (c) 2016-2026 Arseny Kapoulkine

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
