import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { transform } from 'esbuild'
import { decodeMap } from '../src/profile.mjs'
import { frameLogs } from '../src/logs.mjs'
import { difference, same } from '../page/picture.js'
const dir = await mkdtemp(join(tmpdir(), 'ferret-test-'))

test('source maps lead back to the original line', async () => {
  const { code, map } = await transform('const a = 1\n\nexport function slow() {\n  return a\n}\n', { minify: true, sourcemap: true, sourcefile: 'game.js' })
  const where = decodeMap(JSON.parse(map)), c = code.split('\n')[0]
  assert.deepEqual(where(0, c.indexOf('function')), { file: 'game.js', line: 3 })
})
test('frame logs of other tools are read', async () => {
  const a = join(dir, 'a.csv'), b = join(dir, 'b.csv'), rows = v => Array.from({ length: 100 }, () => `game.exe,${v}`).join('\n')
  await writeFile(a, `Application,MsBetweenPresents\n${rows(20)}`); await writeFile(b, `os,cpu\nlinux,x\nfps,frametime\n${rows(10000)}`)
  const text = await frameLogs(a, b); assert.match(text, /Middle frame: 20\.0 ms -> 10\.0 ms \(-50%\)/); assert.match(text, /50 -> 100/)
  await writeFile(b, 'a,b\n1,2'); await assert.rejects(frameLogs(b), /no column with frame times/)
})
test('pictures: noise is forgiven, a changed patch is not', () => {
  const w = 128, h = 128, a = new Uint8Array(w * h * 4).fill(100), b = a.map(v => v + (Math.random() * 4 | 0)), c = a.slice()
  for (let y = 40; y < 72; y++) for (let x = 40; x < 72; x++) c[(y * w + x) * 4] = 180
  assert.ok(same(difference(a, b, w, h))); const d = difference(a, c, w, h); assert.ok(!same(d)); assert.ok(Math.abs(d.x - 56) <= 16 && Math.abs(d.y - 56) <= 16)
})
