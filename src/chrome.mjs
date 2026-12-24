// Finds a Chromium-based browser, starts it with an empty temporary profile and talks to it over a pipe.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const env = process.env
const PLACES = {
  darwin: ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].map(n => `/Applications/${n}.app/Contents/MacOS/${n}`),
  win32: [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(d => ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Chromium\\Application\\chrome.exe'].map(p => join(d, p))),
  linux: ['/opt/pw-browsers/chromium'],
}
const NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser']

export function findBrowser(given = env.FERRET_BROWSER) {
  if (given) { if (existsSync(given)) return given; throw new Error(`No browser at ${given}`) }
  const hit = (PLACES[process.platform] ?? PLACES.linux).find(p => existsSync(p))
  if (hit) return hit
  if (process.platform === 'linux') for (const n of NAMES) try { return execFileSync('which', [n], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch {}
  throw new Error('No Chrome, Edge, Brave or Chromium found. Install one, or give its path in FERRET_BROWSER.')
}

export async function launch({ show = false, width = 1280, height = 720, software = false } = {}) {
  const exe = findBrowser(), profile = await mkdtemp(join(tmpdir(), 'ferret-'))
  const root = process.platform === 'linux' && process.getuid?.() === 0
  const child = spawn(exe, [
    '--remote-debugging-pipe', `--user-data-dir=${profile}`, `--window-size=${width},${height + (show ? 90 : 0)}`, ...(show ? [] : ['--headless=new']),
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-component-update', '--disable-background-networking', '--disable-default-apps', '--metrics-recording-only', '--password-store=basic', '--use-mock-keychain',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion,Translate,MediaRouter',
    '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--js-flags=--expose-gc',
    ...(software ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader'] : []), ...(root ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })

  const waiting = new Map(), listeners = new Set()
  let last = 0, rest = [], dead = null
  const fail = why => { dead ??= new Error(why); for (const { reject } of waiting.values()) reject(dead); waiting.clear() }
  child.on('error', e => fail(`The browser did not start: ${e.message}`)); child.on('exit', c => fail(`The browser closed (${c ?? 'killed'})`))
  child.stdio[3].on('error', () => {})
  child.stdio[4].on('data', chunk => {
    for (let at; (at = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(at + 1)) {
      const msg = JSON.parse(Buffer.concat([...rest, chunk.subarray(0, at)]).toString('utf8')); rest = []
      const w = msg.id && waiting.get(msg.id)
      if (w) { waiting.delete(msg.id); msg.error ? w.reject(new Error(`${w.method}: ${msg.error.message}`)) : w.resolve(msg.result) }
      else if (msg.method) for (const l of listeners) l(msg)
    }
    if (chunk.length) rest.push(chunk)
  })
  const send = (method, params = {}, sessionId) => dead ? Promise.reject(dead) : new Promise((resolve, reject) => { const id = ++last; waiting.set(id, { resolve, reject, method }); child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0') })
  const stop = async () => {
    if (!dead) { const gone = new Promise(r => child.once('exit', r)); send('Browser.close').catch(() => {}); await Promise.race([gone, new Promise(r => setTimeout(r, 3000))]); if (child.exitCode === null) child.kill('SIGKILL') }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
  // One tab in a clean context of its own: no cache, cookies or storage from the previous run.
  const tab = async () => {
    const { browserContextId } = await send('Target.createBrowserContext'), { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, width, height }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const on = new Map(), mine = new Set([sessionId])
    const hear = m => { if (mine.has(m.sessionId)) for (const f of on.get(m.method) ?? []) f(m.params, m.sessionId) }
    listeners.add(hear)
    return {
      send: (method, params, session = sessionId) => send(method, params, session),
      on: (method, f) => { on.set(method, [...on.get(method) ?? [], f]) },
      adopt: id => mine.add(id),
      async run(expression) {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
        return r.result.value
      },
      async close() { listeners.delete(hear); await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}) },
    }
  }
  return { tab, stop, exe }
}
