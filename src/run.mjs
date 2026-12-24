// Opens the game in a clean tab, waits until it has loaded, and plays the route.
import { readFileSync } from 'node:fs'
import PAGE from 'ferret-page'
const sleep = ms => new Promise(r => setTimeout(r, ms))
export const PHONE = { width: 412, height: 915, scale: 2.625, mobile: true, cpu: 4 }
const KEYS = { Space: [' ', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9], ShiftLeft: ['Shift', 16], ControlLeft: ['Control', 17], AltLeft: ['Alt', 18], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40] }
const key = code => { const k = KEYS[code] ?? (/^Key[A-Z]$/.test(code) ? [code[3].toLowerCase(), code.charCodeAt(3)] : /^Digit\d$/.test(code) ? [code[5], code.charCodeAt(5)] : null); if (!k) throw new Error(`Unknown key ${code} in the route. Use names like KeyW, Digit1, ArrowUp, Space, Enter.`); return { code, key: k[0], windowsVirtualKeyCode: k[1], ...(k[0].length === 1 ? { text: k[0] } : {}) } }

export function readRoute(file) {
  if (!file) return { seconds: 8, steps: [] }
  let r; try { r = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new Error(`${file}: ${e.message}`) }
  const steps = []
  for (const s of r.steps ?? []) {
    if (!(s.at >= 0)) throw new Error(`${file}: every step needs "at" in seconds: ${JSON.stringify(s)}`)
    if (s.hold) { for (const k of [].concat(s.hold)) { key(k); steps.push({ at: s.at, down: k }, { at: s.at + (s.for ?? 0.1), up: k }) } }
    else if (s.click || s.move || s.look || s.run || s.press || s.action) { if (s.press) key(s.press); steps.push(s) }
    else throw new Error(`${file}: a step is one of hold, press, click, move, look, run, action (Godot): ${JSON.stringify(s)}`)
  }
  steps.sort((a, b) => a.at - b.at)
  const seconds = r.seconds ?? Math.max(8, (steps.at(-1)?.at ?? 0) + 2)
  if (!(seconds > 0 && seconds <= 120)) throw new Error(`${file}: "seconds" must be between 1 and 120`)
  return { seconds, steps, ready: r.ready ?? '' }
}
async function act(tab, s) {
  const mouse = (type, [x, y], o = {}) => tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...o })
  if (s.down) await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key(s.down) })
  if (s.up) await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key(s.up), text: undefined })
  if (s.press) { await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key(s.press) }); await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key(s.press), text: undefined }) }
  if (s.move) await mouse('mouseMoved', s.move, { button: 'none' })
  if (s.click) { await mouse('mouseMoved', s.click, { button: 'none' }); await mouse('mousePressed', s.click, { clickCount: 1 }); await mouse('mouseReleased', s.click, { clickCount: 1 }) }
  if (s.look) await tab.run(`__ferret.look(${+s.look[0]}, ${+s.look[1]})`)
  if (s.run) await tab.run(`(async () => { ${s.run} })()`)
}

export async function open(browser, { url, mode = 'step', epoch, view = {}, route, record = null, replay = null }) {
  const tab = await browser.tab(), net = new Map(), errors = [], missing = new Set()
  let started = 0, lastNet = Date.now()
  tab.on('Network.requestWillBeSent', p => { if (p.request.url.startsWith('data:') || p.request.url.startsWith('blob:') || p.type === 'EventSource' || p.type === 'Ping') return; started++; lastNet = Date.now(); net.set(p.requestId, { url: p.request.url, type: p.type, at: p.timestamp, since: Date.now() }) })
  tab.on('Network.responseReceived', p => { const r = net.get(p.requestId); if (r) Object.assign(r, { status: p.response.status, mime: p.response.mimeType, encoding: Object.entries(p.response.headers).find(([k]) => k.toLowerCase() === 'content-encoding')?.[1] ?? '' }) })
  tab.on('Network.dataReceived', p => { const r = net.get(p.requestId); if (r) r.size = (r.size ?? 0) + p.dataLength })
  const over = p => { const r = net.get(p.requestId); if (r) { r.done = true; r.end = p.timestamp; r.bytes = p.encodedDataLength ?? 0; lastNet = Date.now() } }
  tab.on('Network.loadingFinished', over); tab.on('Network.loadingFailed', over)
  tab.on('Runtime.exceptionThrown', p => { if (errors.length < 10) errors.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).split('\n').slice(0, 2).join(' ')) })
  tab.on('Page.javascriptDialogOpening', () => tab.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}))
  tab.on('Fetch.requestPaused', async (p, session) => {
    const address = p.request.url, id = p.requestId, go = () => tab.send('Fetch.continueRequest', { requestId: id }, session).catch(() => {})
    try {
      if (replay) {
        const f = replay.files.get(`${p.request.method} ${address}`) ?? replay.files.get(`${p.request.method} ${address.split('?')[0]}`)
        if (!f) { missing.add(address); return go() }
        return await tab.send('Fetch.fulfillRequest', { requestId: id, responseCode: f.status, responseHeaders: f.headers, body: await replay.body(f.name) }, session)
      }
      const status = p.responseStatusCode, type = p.responseHeaders?.find(h => h.name.toLowerCase() === 'content-type')?.value ?? ''
      if (!status || (status >= 300 && status < 400) || type.includes('event-stream')) return go()
      const r = await tab.send('Fetch.getResponseBody', { requestId: id }, session)
      record.add(p.request.method, address, status, p.responseHeaders, Buffer.from(r.body, r.base64Encoded ? 'base64' : 'utf8')); go()
    } catch { go() }
  })
  const catchAll = session => record || replay ? tab.send('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: replay ? 'Request' : 'Response' }] }, session).catch(() => {}) : null
  tab.on('Target.attachedToTarget', async p => { tab.adopt(p.sessionId); if (p.targetInfo.type === 'worker') await catchAll(p.sessionId); tab.send('Runtime.runIfWaitingForDebugger', {}, p.sessionId).catch(() => {}) })
  const v = { width: 1280, height: 720, scale: 1, ...view }
  await Promise.all([
    tab.send('Page.enable'), tab.send('Runtime.enable'), tab.send('Network.enable', { maxTotalBufferSize: 1e6, maxResourceBufferSize: 5e5 }), tab.send('Network.setBypassServiceWorker', { bypass: true }), tab.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }),
    tab.send('Emulation.setDeviceMetricsOverride', { width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: !!v.mobile }), tab.send('Emulation.setFocusEmulationEnabled', { enabled: true }),
    v.mobile && tab.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }), v.cpu > 1 && tab.send('Emulation.setCPUThrottlingRate', { rate: v.cpu }), catchAll(),
    tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `globalThis.__ferretConfig=${JSON.stringify({ mode, epoch })};\n${PAGE}\ndelete globalThis.__ferretConfig;\n//# sourceURL=ferret://page` }),
  ])
  const t0 = Date.now(), nav = await tab.send('Page.navigate', { url }); if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`)
  const pending = () => [...net.values()].filter(r => !r.done && Date.now() - r.since < 15000).length
  const quiet = () => pending() === 0 && Date.now() - lastNet > 40
  const alive = async () => { for (let i = 0; i < 200; i++) { if (await tab.run('!!globalThis.__ferret && document.readyState !== "loading"').catch(() => false)) return; await sleep(50) } throw new Error('The page never finished opening') }
  const run = { tab, net, errors, missing, loadFrames: 0 }

  // Loading: frames only move on while no file is on its way, so every run loads in the same order.
  run.ready = async () => {
    await alive()
    let good = 0, seen = started, told = !route.ready
    for (const end = Date.now() + 120000; ;) {
      if (Date.now() > end) throw new Error(run.loadFrames && !told ? `The "ready" condition of the route never came true: ${route.ready}` : 'The game drew nothing for two minutes. If it needs a click to start, put the click into the route and a "ready" condition that is true before it.')
      if (!quiet()) { await sleep(10); continue }
      if (mode === 'live') { const l = await tab.run('({ d: __ferret.live().draws, n: __ferret.live().frames.length, t: ' + (route.ready ? `!!(${route.ready})` : 'true') + ' })'); if (l.d && l.t && Date.now() - lastNet > 500 && (l.n >= 10 || run.took() > 40000)) return; await sleep(50); continue }
      const [f] = await tab.run('__ferret.play(1)'); run.loadFrames++
      if (!told) told = await tab.run(`!!(${route.ready})`).catch(() => false)
      if (started !== seen) { good = 0; seen = started } else if (told && f[2]) good++; else if (told && run.loadFrames > 900 && !route.ready) break
      if (good >= 30) break
    }
    await tab.run('__ferret.start()')
  }
  run.took = () => Date.now() - t0
  // Plays from one frame of the route to another.
  const total = Math.round(route.seconds * 60); let at = 0, step = 0
  run.length = total
  run.play = async (to = total) => {
    const out = []
    while (at < to) {
      while (step < route.steps.length && Math.round(route.steps[step].at * 60) <= at) await act(tab, route.steps[step++])
      const n = Math.min(step < route.steps.length ? Math.round(route.steps[step].at * 60) : Infinity, to, at + 60) - at
      out.push(...await tab.run(`__ferret.play(${n})`)); at += n
    }
    return out
  }
  run.playLive = async () => { const t = Date.now(); for (const s of route.steps) { const wait = s.at * 1000 - (Date.now() - t); if (wait > 0) await sleep(wait); await act(tab, s) } await sleep(Math.max(0, route.seconds * 1000 - (Date.now() - t))) }
  run.picture = async () => { await tab.run('__ferret.settle()'); const shot = tab.send('Page.captureScreenshot', { format: 'png' }).then(r => r.data); shot.catch(() => {}); return Promise.race([shot, sleep(20000).then(() => { throw new Error('The browser gave no picture') })]) }
  run.facts = () => tab.run('__ferret.facts()')
  run.heap = async () => { await tab.send('HeapProfiler.collectGarbage'); return (await tab.send('Runtime.getHeapUsage')).usedSize }
  run.close = () => tab.close()
  return run
}
