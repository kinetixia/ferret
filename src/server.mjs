// Serves a folder on this computer only, for games that are plain files.
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', svg: 'image/svg+xml', glb: 'model/gltf-binary', gltf: 'model/gltf+json', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf' }

export async function serve(dir, { isolate = false } = {}) {
  const root = await realpath(dir)
  const server = createServer(async (q, s) => {
    try {
      let p = await realpath(join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)))
      if ((await stat(p)).isDirectory()) p = await realpath(join(p, 'index.html'))
      if (p !== root && !p.startsWith(root + sep)) throw 0
      s.writeHead(200, { 'content-type': TYPES[extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream', 'content-length': (await stat(p)).size, 'cache-control': 'no-store', ...(isolate ? { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'credentialless' } : {}) })
      createReadStream(p).on('error', () => s.destroy()).pipe(s)
    } catch { s.writeHead(404).end() }
  })
  await new Promise((ok, no) => server.once('error', no).listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${server.address().port}/`, stop: () => { server.closeAllConnections(); server.close() } }
}
