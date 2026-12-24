// Builds the small test scenes into a temporary folder.
import { build } from 'esbuild'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = fileURLToPath(new URL('scenes/', import.meta.url))
export async function forest(to, fixed = '') { await mkdir(to, { recursive: true }); await build({ entryPoints: [here + 'forest/main.js'], bundle: true, format: 'esm', outfile: join(to, 'main.js'), sourcemap: true, logLevel: 'error' }); await writeFile(join(to, 'index.html'), `<!doctype html><meta charset="utf-8"><title>forest</title><style>body{margin:0;overflow:hidden}</style><body><script>globalThis.fixed=${JSON.stringify(fixed)}</script><script type="module" src="main.js"></script>`) }
export async function meadow(to) { await cp(here + 'meadow', to, { recursive: true }) }
export async function arcade(to) { await mkdir(to, { recursive: true }); await cp(here + 'arcade', to, { recursive: true }) }
