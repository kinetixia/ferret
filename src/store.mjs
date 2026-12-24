// Everything ferret writes lives in .ferret/ inside the project: a recording of the game, results and pictures.
import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
export const HOME = '.ferret'
export async function home() { await mkdir(HOME, { recursive: true }); await writeFile(join(HOME, '.gitignore'), '*\n'); return HOME }
export const has = f => access(join(HOME, f)).then(() => true, () => false)
export const load = async (f, none) => { try { return JSON.parse(await readFile(join(HOME, f), 'utf8')) } catch (e) { if (e.code === 'ENOENT') return none; throw new Error(`${join(HOME, f)}: ${e.message}`) } }
export const save = async (f, data) => { await home(); await mkdir(dirname(join(HOME, f)), { recursive: true }); await writeFile(join(HOME, f), typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1)); return join(HOME, f) }
export const drop = (...names) => Promise.all(names.map(n => rm(join(HOME, n), { recursive: true, force: true })))
export const copy = async (a, b) => { await rm(join(HOME, b), { recursive: true, force: true }); await cp(join(HOME, a), join(HOME, b), { recursive: true }) }

// A recording holds every file the game asked for, so this exact version can be played again after the code has changed.
export function recorder(url) {
  const files = new Map(), bodies = new Map()
  return {
    files, bodies,
    add(method, address, status, headers, body) { const name = createHash('sha256').update(body).digest('hex').slice(0, 24); bodies.set(name, body); files.set(`${method} ${address}`, { status, name, headers: headers.filter(h => !/^(content-encoding|content-length|transfer-encoding|connection|keep-alive|set-cookie|strict-transport-security|alt-svc)$/i.test(h.name)) }) },
    async save(dir) { const to = join(await home(), dir); await rm(to, { recursive: true, force: true }); await mkdir(join(to, 'files'), { recursive: true }); for (const [n, b] of bodies) await writeFile(join(to, 'files', n), b); await writeFile(join(to, 'index.json'), JSON.stringify({ url, files: [...files] })) },
  }
}
export async function recording(dir) {
  const index = await load(`${dir}/index.json`); if (!index) return null
  const files = new Map(index.files), cache = new Map()
  return { url: index.url, files, async body(name) { let b = cache.get(name); if (!b) cache.set(name, b = (await readFile(join(HOME, dir, 'files', name))).toString('base64')); return b } }
}
