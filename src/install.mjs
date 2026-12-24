// Copies the modules for the game. They are plain JavaScript files without a build step.
import { existsSync } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const FILES = ['sectors.js', 'three.js', 'pilot.js', 'kimpact.js'], from = fileURLToPath(new URL('../web/', import.meta.url))
export async function install(folder) {
  if (!folder || !existsSync(folder)) throw new Error('Where are the sources of the game? Give a folder that exists, like src.')
  const to = join(resolve(folder), 'ferret'); await mkdir(to, { recursive: true })
  for (const f of FILES) await copyFile(join(from, f), join(to, f))
  return `Written to ${to}: ${FILES.join(', ')}. The game needs three.js r160 or newer.`
}
