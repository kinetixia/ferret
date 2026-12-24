// Packs the command into dist/. The part that runs inside the game's page and the Godot script travel as text.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const page = await build({ entryPoints: [root + 'page/index.js'], bundle: true, format: 'iife', target: 'chrome110', minify: true, write: false, legalComments: 'none', logLevel: 'error' })
const texts = { 'ferret-page': page.outputFiles[0].text, 'ferret-godot': readFileSync(root + 'godot/ferret.gd', 'utf8') }
await build({
  entryPoints: [root + 'src/cli.mjs'], bundle: true, platform: 'node', format: 'esm', target: 'node20', minifySyntax: true, outfile: root + 'dist/ferret.mjs', legalComments: 'none', logLevel: 'error',
  plugins: [{ name: 'texts', setup(b) { b.onResolve({ filter: /^ferret-(page|godot)$/ }, a => ({ path: a.path, namespace: 'text' })); b.onLoad({ filter: /.*/, namespace: 'text' }, a => ({ contents: `export default ${JSON.stringify(texts[a.path])}`, loader: 'js' })) } }],
})
