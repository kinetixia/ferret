// What the graphics code should do differently right now. Null means: draw everything as the game asked.
export const state = {
  trial: null,          // { skip(draw), pixel, ... }
  list: null,           // when set, every draw of the frame is written down here
  who: null,            // { key, label } of the object being drawn, when an engine tells us
  shadow: false,        // inside the engine's shadow pass
  playing: false,       // loading is over
}
export const now = { draws: 0, triangles: 0, copies: 0, programs: 0, uniforms: 0, uploads: 0, stalls: 0, skipped: 0 }
export const zero = () => { for (const k in now) now[k] = 0 }
export const totals = { stalls: new Map(), hitches: [], shaderMs: 0, shaders: 0 }

// First line of the call stack that belongs to the game.
export const caller = () => { for (const l of (new Error().stack ?? '').split('\n').slice(2)) if (!l.includes('ferret://')) return l.trim().replace(/^at /, ''); return '' }
