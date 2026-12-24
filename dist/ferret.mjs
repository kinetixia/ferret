#!/usr/bin/env node

// src/cli.mjs
import { existsSync as existsSync5, statSync } from "node:fs";
import { join as join7, resolve as resolve3 } from "node:path";
import { parseArgs } from "node:util";

// src/chrome.mjs
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
var env = process.env, PLACES = {
  darwin: ["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`),
  win32: [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "BraveSoftware\\Brave-Browser\\Application\\brave.exe", "Chromium\\Application\\chrome.exe"].map((p) => join(d, p))),
  linux: ["/opt/pw-browsers/chromium"]
}, NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
function findBrowser(given = env.FERRET_BROWSER) {
  if (given) {
    if (existsSync(given)) return given;
    throw new Error(`No browser at ${given}`);
  }
  let hit = (PLACES[process.platform] ?? PLACES.linux).find((p) => existsSync(p));
  if (hit) return hit;
  if (process.platform === "linux") for (let n of NAMES) try {
    return execFileSync("which", [n], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
  }
  throw new Error("No Chrome, Edge, Brave or Chromium found. Install one, or give its path in FERRET_BROWSER.");
}
async function launch({ show = !1, width = 1280, height = 720, software: software2 = !1 } = {}) {
  let exe = findBrowser(), profile = await mkdtemp(join(tmpdir(), "ferret-")), root = process.platform === "linux" && process.getuid?.() === 0, child = spawn(exe, [
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height + (show ? 90 : 0)}`,
    ...show ? [] : ["--headless=new"],
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-component-update",
    "--disable-background-networking",
    "--disable-default-apps",
    "--metrics-recording-only",
    "--password-store=basic",
    "--use-mock-keychain",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-features=CalculateNativeWinOcclusion,Translate,MediaRouter",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--ignore-gpu-blocklist",
    "--enable-unsafe-webgpu",
    "--js-flags=--expose-gc",
    ...software2 ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-webgpu-adapter=swiftshader"] : [],
    ...root ? ["--no-sandbox"] : [],
    "about:blank"
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }), waiting = /* @__PURE__ */ new Map(), listeners = /* @__PURE__ */ new Set(), last = 0, rest = [], dead = null, fail = (why) => {
    dead ??= new Error(why);
    for (let { reject } of waiting.values()) reject(dead);
    waiting.clear();
  };
  child.on("error", (e) => fail(`The browser did not start: ${e.message}`)), child.on("exit", (c) => fail(`The browser closed (${c ?? "killed"})`)), child.stdio[3].on("error", () => {
  }), child.stdio[4].on("data", (chunk) => {
    for (let at; (at = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(at + 1)) {
      let msg = JSON.parse(Buffer.concat([...rest, chunk.subarray(0, at)]).toString("utf8"));
      rest = [];
      let w = msg.id && waiting.get(msg.id);
      if (w)
        waiting.delete(msg.id), msg.error ? w.reject(new Error(`${w.method}: ${msg.error.message}`)) : w.resolve(msg.result);
      else if (msg.method) for (let l of listeners) l(msg);
    }
    chunk.length && rest.push(chunk);
  });
  let send = (method, params = {}, sessionId) => dead ? Promise.reject(dead) : new Promise((resolve4, reject) => {
    let id = ++last;
    waiting.set(id, { resolve: resolve4, reject, method }), child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
  return { tab: async () => {
    let { browserContextId } = await send("Target.createBrowserContext"), { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId, width, height }), { sessionId } = await send("Target.attachToTarget", { targetId, flatten: !0 }), on = /* @__PURE__ */ new Map(), mine = /* @__PURE__ */ new Set([sessionId]), hear = (m) => {
      if (mine.has(m.sessionId)) for (let f of on.get(m.method) ?? []) f(m.params, m.sessionId);
    };
    return listeners.add(hear), {
      send: (method, params, session = sessionId) => send(method, params, session),
      on: (method, f) => {
        on.set(method, [...on.get(method) ?? [], f]);
      },
      adopt: (id) => mine.add(id),
      async run(expression) {
        let r = await send("Runtime.evaluate", { expression, awaitPromise: !0, returnByValue: !0 }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      async close() {
        listeners.delete(hear), await send("Target.disposeBrowserContext", { browserContextId }).catch(() => {
        });
      }
    };
  }, stop: async () => {
    if (!dead) {
      let gone = new Promise((r) => child.once("exit", r));
      send("Browser.close").catch(() => {
      }), await Promise.race([gone, new Promise((r) => setTimeout(r, 3e3))]), child.exitCode === null && child.kill("SIGKILL");
    }
    await rm(profile, { recursive: !0, force: !0, maxRetries: 5, retryDelay: 200 }).catch(() => {
    });
  }, exe };
}

// src/server.mjs
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, join as join2, sep } from "node:path";
var TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", wasm: "application/wasm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", avif: "image/avif", gif: "image/gif", svg: "image/svg+xml", glb: "model/gltf-binary", gltf: "model/gltf+json", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf" };
async function serve(dir, { isolate = !1 } = {}) {
  let root = await realpath(dir), server = createServer(async (q, s) => {
    try {
      let p = await realpath(join2(root, decodeURIComponent(new URL(q.url, "http://x").pathname)));
      if ((await stat(p)).isDirectory() && (p = await realpath(join2(p, "index.html"))), p !== root && !p.startsWith(root + sep)) throw 0;
      s.writeHead(200, { "content-type": TYPES[extname(p).slice(1).toLowerCase()] ?? "application/octet-stream", "content-length": (await stat(p)).size, "cache-control": "no-store", ...isolate ? { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "credentialless" } : {} }), createReadStream(p).on("error", () => s.destroy()).pipe(s);
    } catch {
      s.writeHead(404).end();
    }
  });
  return await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok)), { url: `http://127.0.0.1:${server.address().port}/`, stop: () => {
    server.closeAllConnections(), server.close();
  } };
}

// src/hunt.mjs
import { gzipSync } from "node:zlib";

// src/run.mjs
import { readFileSync } from "node:fs";

// text:ferret-page
var ferret_page_default = '(()=>{var Q=globalThis,D={now:performance.now.bind(performance),raf:Q.requestAnimationFrame.bind(Q),setTimeout:Q.setTimeout.bind(Q),clearTimeout:Q.clearTimeout.bind(Q),random:Math.random},Qe=1e3/60,Y={begin:[],end:[],sync:[],redraw:null},V={count:0,live:[],errors:[],trying:!1,broke:null},ea=0,Wa=49734321,wa=1e6,Aa=new Map,ja=new Map,Ze=()=>{let a=Wa+=1831565813;return a=Math.imul(a^a>>>15,a|1),a^=a+Math.imul(a^a>>>7,a|61),((a^a>>>14)>>>0)/4294967296},ce=(a,...d)=>{try{typeof a=="function"?a.apply(Q,d):a?.handleEvent?.(...d)}catch(e){if(V.broke=e,V.trying)return!1;V.errors.length<20&&V.errors.push(String(e?.stack??e).slice(0,400)),D.setTimeout(()=>{throw e})}return!0},ne=new MessageChannel,re=[];ne.port1.onmessage=()=>re.shift()?.();var Ta=()=>new Promise(a=>{re.push(a),ne.port2.postMessage(0)}),fe=a=>new Promise(d=>D.setTimeout(d,a));function he({mode:a,epoch:d}){if(a==="live"){let b=0;Q.requestAnimationFrame=t=>D.raf(r=>{r!==b&&(V.live.push([r,0]),b=r,V.count++);let i=D.now();try{t(r)}finally{V.live[V.live.length-1][1]+=D.now()-i}});return}let e=Q.Date;e.now=()=>Math.floor(d+ea),Q.Date=new Proxy(e,{construct:(b,t,r)=>Reflect.construct(b,t.length?t:[d+ea],r),apply:()=>new e(d+ea).toString()}),performance.now=()=>ea,Math.random=Ze,Q.requestAnimationFrame=b=>(ja.set(++wa,b),wa),Q.cancelAnimationFrame=b=>{ja.delete(b)};let n=b=>(t,r=0,...i)=>{if(typeof t!="function")return D.setTimeout(t,r);let y=Math.max(1,+r||0);return Aa.set(++wa,{at:ea+y,every:b?Math.max(y,4):0,f:t,a:i}),wa},c=b=>{Aa.delete(Number(b))||D.clearTimeout(b)};Q.setTimeout=n(!1),Q.setInterval=n(!0),Q.clearTimeout=c,Q.clearInterval=c,Q.requestIdleCallback=b=>Q.setTimeout(()=>b({didTimeout:!1,timeRemaining:()=>8}),1),Q.cancelIdleCallback=c}function $e(a){for(let d=0;d<5e3;d++){let e,n=null;for(let[c,b]of Aa)b.at<=a&&(!n||b.at<n.at)&&(n=b,e=c);if(!n)break;ea=Math.max(ea,n.at),n.every?n.at=ea+n.every:Aa.delete(e),ce(n.f,...n.a)}ea=a}async function Oa(a=!1){let d=Wa,e=[];for(let t of Y.begin)t();let n=D.now();if(a||$e(ea+Qe),a&&Y.redraw)Y.redraw();else for(let[t,r]of ja)e.push(r),ja.delete(t);for(let t of e)ce(t,ea)||ja.set(++wa,t);let c=D.now();for(let t of Y.sync){let r=t();r&&await r}let b=D.now();for(let t of Y.end)t();return a&&(Wa=d),V.count++,await Ta(),[c-n,b-n]}var aa=globalThis,Ua=new Set,va=new Map,Ja=a=>{let d={since:D.now()};Ua.add(d);let e=()=>Ua.delete(d);return a.then(e,e),a},ia=(a,d)=>{for(let e of d){let n=a?.[e];typeof n=="function"&&(a[e]=function(...c){let b=n.apply(this,c);return b?.then?Ja(b):b})}};function ie(){ia(aa,["fetch","createImageBitmap"]),ia(aa.Response?.prototype,["arrayBuffer","blob","json","text"]),ia(aa.Blob?.prototype,["arrayBuffer","text"]),ia(aa.WebAssembly,["compile","instantiate","compileStreaming","instantiateStreaming"]),ia(aa.HTMLImageElement?.prototype,["decode"]),ia(aa.BaseAudioContext?.prototype,["decodeAudioData"]),ia(aa.FontFace?.prototype,["load"]);let a=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...e){return Ja(new Promise(n=>this.addEventListener("loadend",n,{once:!0}))),a.apply(this,e)};let d=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src");if(Object.defineProperty(HTMLImageElement.prototype,"src",{...d,set(e){e&&Ja(new Promise(n=>{this.addEventListener("load",n,{once:!0}),this.addEventListener("error",n,{once:!0})})),d.set.call(this,e)}}),aa.Worker){let e=aa.Worker.prototype.postMessage;aa.Worker=class extends aa.Worker{constructor(...n){super(...n),va.set(this,{owed:0,silent:0}),this.addEventListener("message",()=>{let c=va.get(this);c.owed=0,c.silent=0})}},aa.Worker.prototype.postMessage=function(...n){let c=va.get(this);return c&&(c.owed=D.now()),e.apply(this,n)}}}var Ra=()=>{let a=D.now(),d=0;for(let e of Ua)a-e.since<15e3?d++:Ua.delete(e);for(let e of va.values())e.owed&&e.silent<5&&(a-e.owed<60?d++:(e.owed=0,e.silent++));return d};async function ge(a=15e3){for(let d=D.now();Ra()&&D.now()-d<a;)await Ta(),Ra()&&await fe(1)}var z={trial:null,list:null,who:null,shadow:!1,playing:!1},H={draws:0,triangles:0,copies:0,programs:0,uniforms:0,uploads:0,stalls:0,skipped:0},Ea=()=>{for(let a in H)H[a]=0},P={stalls:new Map,hitches:[],shaderMs:0,shaders:0},da=()=>{for(let a of(new Error().stack??"").split(`\n`).slice(2))if(!a.includes("ferret://"))return a.trim().replace(/^at /,"");return""};var oe=36160,eb=36009,me=36008,Ka=3089,ma=3553,bb=33084,Fa=35887,za=35051,db=35052,tb={33321:1,33323:2,36194:2,32854:2,32855:2,33189:2,33325:2,34842:8,34843:8,34836:16,34837:16,33328:8,36013:8,6403:1,6409:1,6406:1,6410:2},na=new Map,se=new WeakMap,cb=0,Z=a=>{if(!a)return 0;let d=se.get(a);return d||se.set(a,d=++cb),d},le=new FinalizationRegistry(([a,d])=>a.delete(d));function G(a){let d=na.get(a);return d||na.set(a,d={gl:a,two:typeof WebGL2RenderingContext<"u"&&a instanceof WebGL2RenderingContext,program:null,fb:null,vao:null,unit:0,units:[],buffers:{},scissor:!1,box:null,pass:-1,passFb:void 0,drew:!1,textures:new Map,memory:new Map,targets:new WeakMap}),d}var nb=a=>tb[a]??([33776,33777,37492,37493,37494,37495,36196].includes(a)?.5:a>=33778&&a<=33779||a>=36492&&a<=36495||a>=37488&&a<=37853?1:4),oa=(a,d,e)=>a*d*nb(e),C=(a,d,e)=>{for(let n of[].concat(d))if(a?.[n]){let c=a[n];a[n]=e(c,n)}},ca=(a,d)=>a===4?d/3:a===5||a===6?Math.max(0,d-2):0;function ba(a,d,e,n,c){let b=G(a),t=H.draws++;b.drew=!0,H.triangles+=d*e,e>1&&(H.copies+=e),b.passFb!==b.fb&&(b.passFb=b.fb,b.pass++);let{trial:r,list:i}=z;if(!r&&!i)return n.apply(a,c);let y=z.who??{key:`${Z(b.program)}/${Z(b.vao)}`,label:""},k={i:t,tris:d*e,copies:e,pass:b.pass,target:Z(b.fb),shadow:z.shadow||b.fb!==null&&b.targets.get(b.fb)?.color===!1,program:Z(b.program),key:y.key,label:y.label};if(i){let f=a.getParameter(2978);i.push({...k,w:f[2],h:f[3],textures:b.units.flat().filter(Boolean).map(Z)})}if(r?.skip?.(k)){H.skipped++;return}if(r?.ask&&b.two&&a.getQuery(Fa,34917))r.ask.push(null);else if(r?.ask&&b.two){let f=a.createQuery();a.beginQuery(Fa,f),n.apply(a,c),a.endQuery(Fa),r.ask.push([a,f,k]);return}return n.apply(a,c)}var rb=(a,d)=>function(...e){if(!z.playing||d==="readPixels"&&G(this).buffers[za])return a.apply(this,e);let n=D.now(),c=a.apply(this,e),b=D.now()-n,t=`${d} ${da()}`,r=P.stalls.get(t)??{name:d,n:0,ms:0};return r.n++,r.ms+=b,P.stalls.set(t,r),H.stalls++,c},Ya=(a,d,e)=>function(...n){if(!z.playing)return d.apply(this,n);let c=D.now(),b=d.apply(this,n),t=D.now()-c;return t>2&&P.hitches.length<400&&P.hitches.push({frame:V.count,ms:t,what:a,size:e?.(n,this)??"",from:da()}),b};function fb(a,d){let e=(t,r)=>{let i=G(t),y=i.units[i.unit]?.[r===ma?0:1];return y?i.textures.get(Z(y)):null},n=(t,r)=>{let i=e(t,r);i&&(i.filled=!0)},c=(t,r,i,y,k,f)=>{t&&(t.faces[r]=i,t.w=y,t.h=k,t.format=f,t.fresh=!0)};C(a,"createTexture",t=>function(){let r=t.call(this),i=G(this);return r&&(i.textures.set(Z(r),{id:Z(r),faces:{},w:0,h:0,mips:!1,uses:0,fresh:!0,ref:new WeakRef(r),from:da()}),le.register(r,[i.textures,Z(r)])),r}),C(a,"deleteTexture",t=>function(r){return G(this).textures.delete(Z(r)),t.call(this,r)}),C(a,"activeTexture",t=>function(r){return G(this).unit=r-33984,t.call(this,r)}),C(a,"bindTexture",t=>function(r,i){let y=G(this),k=y.units[y.unit]??=[null,null];if(k[r===ma?0:1]=i,k[r===ma?1:0]=null,i){let f=y.textures.get(Z(i));f&&(f.uses++,f.target=r)}return t.call(this,r,i)}),C(a,"texImage2D",t=>Ya("texture upload",function(...r){if(r[1]===0){let i=r[5];(r.length<9||r[8])&&n(this,r[0]),r.length>=9?c(e(this,r[0]),r[0],oa(r[3],r[4],r[2]),r[3],r[4],r[2]):i&&c(e(this,r[0]),r[0],oa(i.videoWidth||i.naturalWidth||i.width||0,i.videoHeight||i.naturalHeight||i.height||0,r[2]),i.videoWidth||i.naturalWidth||i.width,i.videoHeight||i.naturalHeight||i.height,r[2])}else{let i=e(this,r[0]);i&&(i.mips=!0)}return H.uploads++,t.apply(this,r)},r=>r.length>=9?`${r[3]}x${r[4]}`:`${r[5]?.width??"?"}x${r[5]?.height??"?"}`)),C(a,"texSubImage2D",t=>Ya("texture upload",function(...r){return n(this,r[0]),H.uploads++,t.apply(this,r)},r=>r.length>=9?`${r[4]}x${r[5]}`:`${r[6]?.width??"?"}x${r[6]?.height??"?"}`)),C(a,"compressedTexImage2D",t=>function(...r){if(r[1]===0){let i=e(this,r[0]);c(i,r[0],r[6]?.byteLength??r[6]??0,r[3],r[4],"compressed")}else{let i=e(this,r[0]);i&&(i.mips=!0)}return t.apply(this,r)}),C(a,"texStorage2D",t=>function(r,i,y,k,f){let m=e(this,r);return c(m,r,oa(k,f,y)*(r===34067?6:1),k,f,y),m&&(m.mips=i>1),t.call(this,r,i,y,k,f)}),C(a,"texStorage3D",t=>function(r,i,y,k,f,m){let o=e(this,r);return c(o,r,oa(k,f,y)*m,k,f,y),o&&(o.mips=i>1),t.call(this,r,i,y,k,f,m)}),C(a,"texImage3D",t=>function(...r){return r[1]===0&&c(e(this,r[0]),r[0],oa(r[3],r[4],r[2])*r[5],r[3],r[4],r[2]),t.apply(this,r)}),C(a,"generateMipmap",t=>function(r){let i=e(this,r);return i&&(i.mips=!0),t.call(this,r)}),C(a,"bindBuffer",t=>function(r,i){return G(this).buffers[r]=i,t.call(this,r,i)}),C(a,"bufferData",t=>Ya("geometry upload",function(...r){let i=G(this),y=i.buffers[r[0]],k=typeof r[1]=="number"?r[1]:r[4]?r[4]*(r[1].BYTES_PER_ELEMENT??1):r[1]?.byteLength??0;return y&&(i.memory.has(Z(y))||le.register(y,[i.memory,Z(y)]),i.memory.set(Z(y),k)),H.uploads++,t.apply(this,r)},r=>`${((r[1]?.byteLength??r[1])/1e6).toFixed(1)} MB`)),C(a,"bufferSubData",t=>function(...r){return H.uploads++,t.apply(this,r)}),C(a,"deleteBuffer",t=>function(r){return G(this).memory.delete(Z(r)),t.call(this,r)}),C(a,["bindRenderbuffer"],t=>function(r,i){return G(this).render=i,t.call(this,r,i)});let b=t=>r=>function(...i){let y=G(this),k=t?i[1]:1,[f,m,o]=i.slice(t?2:1);return y.render&&y.memory.set(Z(y.render),oa(m,o,f)*Math.max(1,k)),r.apply(this,i)};C(a,"renderbufferStorage",b(!1)),C(a,"renderbufferStorageMultisample",b(!0)),C(a,"deleteRenderbuffer",t=>function(r){return G(this).memory.delete(Z(r)),t.call(this,r)})}function hb(a){fb(a),C(a,"bindFramebuffer",c=>function(b,t){return(b===oe||b===eb)&&(G(this).fb=t),c.call(this,b,t)}),C(a,["framebufferTexture2D","framebufferRenderbuffer","framebufferTextureLayer"],c=>function(...b){let t=G(this);if(t.fb&&b[0]!==me){let r=t.targets.get(t.fb)??{color:!1};b[1]>=36064&&b[1]<=36079&&(r.color=!0),t.targets.set(t.fb,r)}return c.apply(this,b)}),C(a,"useProgram",c=>function(b){let t=G(this);return t.program!==b&&(t.program=b,H.programs++),c.call(this,b)}),C(a,"bindVertexArray",c=>function(b){return G(this).vao=b,c.call(this,b)}),C(a,["enable","disable"],(c,b)=>function(t){if(!(t===Ka&&(G(this).scissor=b==="enable",z.trial?.pixel)))return c.call(this,t)}),C(a,"scissor",c=>function(...b){if(G(this).box=b,!z.trial?.pixel)return c.apply(this,b)});for(let c of Object.getOwnPropertyNames(a))/^uniform(Matrix)?\\d/.test(c)&&C(a,c,b=>function(...t){return H.uniforms++,b.apply(this,t)});C(a,"drawArrays",c=>function(...b){return ba(this,ca(b[0],b[2]),1,c,b)}),C(a,"drawElements",c=>function(...b){return ba(this,ca(b[0],b[1]),1,c,b)}),C(a,"drawRangeElements",c=>function(...b){return ba(this,ca(b[0],b[3]),1,c,b)}),C(a,"drawArraysInstanced",c=>function(...b){return ba(this,ca(b[0],b[2]),b[3],c,b)}),C(a,"drawElementsInstanced",c=>function(...b){return ba(this,ca(b[0],b[1]),b[4],c,b)}),C(a,["readPixels","finish","getError","getTexParameter","getBufferSubData","checkFramebufferStatus"],rb);let e=c=>function(...b){let t=D.now(),r=c.apply(this,b),i=D.now()-t;return P.shaderMs+=i,z.playing&&i>2&&P.hitches.push({frame:V.count,ms:i,what:"shader build",size:"",from:da()}),r};C(a,["compileShader","getShaderParameter","getShaderInfoLog","getProgramInfoLog","getProgramParameter"],e),C(a,"linkProgram",c=>{let b=e(c);return function(t){return P.shaders++,b.call(this,t)}});let n=new WeakSet;C(a,"getExtension",c=>function(b){let t=c.call(this,b),r=this,i=t&&Object.getPrototypeOf(t);if(!t||n.has(i))return t;n.add(i);let y=(k,f,m,o,x,E)=>{let T=0;for(let F=0;F<m;F++)T+=ca(o,k[f+F])*(x?x[E+F]:1);return T};return C(i,"drawArraysInstancedANGLE",k=>function(...f){return ba(r,ca(f[0],f[2]),f[3],k.bind(this),f)}),C(i,"drawElementsInstancedANGLE",k=>function(...f){return ba(r,ca(f[0],f[1]),f[4],k.bind(this),f)}),C(i,"bindVertexArrayOES",k=>function(f){return G(r).vao=f,k.call(this,f)}),C(i,"multiDrawArraysWEBGL",k=>function(...f){return ba(r,y(f[3],f[4],f[5],f[0]),1,k.bind(this),f)}),C(i,"multiDrawElementsWEBGL",k=>function(...f){return ba(r,y(f[1],f[2],f[6],f[0]),1,k.bind(this),f)}),C(i,"multiDrawElementsInstancedWEBGL",k=>function(...f){return ba(r,y(f[1],f[2],f[8],f[0],f[6],f[7]),1,k.bind(this),f)}),C(i,"multiDrawArraysInstancedWEBGL",k=>function(...f){return ba(r,y(f[3],f[4],f[7],f[0],f[5],f[6]),1,k.bind(this),f)}),t})}var ue={};function ye(){for(let a of["WebGLRenderingContext","WebGL2RenderingContext"]){let d=globalThis[a]?.prototype;d&&(ue[a]={readPixels:d.readPixels,bindFramebuffer:d.bindFramebuffer,bindBuffer:d.bindBuffer,enable:d.enable,disable:d.disable,scissor:d.scissor,bindTexture:d.bindTexture,getError:d.getError},hb(d))}Y.begin.push(()=>{for(let a of na.values())if(a.pass=-1,a.passFb=void 0,a.drew=!1,z.trial?.pixel){let d=Ca(a);d.enable.call(a.gl,Ka),d.scissor.call(a.gl,0,0,1,1),a.squeezed=!0}}),Y.sync.push(()=>{for(let a of na.values())a.drew&&Xa(a,1,1)}),Y.end.push(()=>{for(let a of na.values())if(a.squeezed){let d=Ca(a);d[a.scissor?"enable":"disable"].call(a.gl,Ka);let e=a.box??[0,0,a.gl.drawingBufferWidth,a.gl.drawingBufferHeight];d.scissor.call(a.gl,...e),a.squeezed=!1}})}var Ca=a=>ue[a.two?"WebGL2RenderingContext":"WebGLRenderingContext"];function Xa(a,d,e){let{gl:n}=a,c=Ca(a),b=new Uint8Array(d*e*4),t=a.two?me:oe,r=n.getParameter(a.two?36010:36006),i=a.two?a.buffers[za]:null;return c.bindFramebuffer.call(n,t,null),i&&c.bindBuffer.call(n,za,null),c.readPixels.call(n,0,0,d,e,6408,5121,b),i&&c.bindBuffer.call(n,za,i),c.bindFramebuffer.call(n,t,r),b}var Ia=()=>[...na.values()].filter(a=>a.gl.drawingBufferWidth>1&&!a.gl.isContextLost()).sort((a,d)=>d.drew-a.drew||d.gl.drawingBufferWidth*d.gl.drawingBufferHeight-a.gl.drawingBufferWidth*a.gl.drawingBufferHeight)[0];function Va(a,d,e){let n=a.textures.get(d)?.ref.deref(),c=Ca(a);if(!n)return;let b=a.gl.getParameter(32873),t=a.buffers[db];c.bindTexture.call(a.gl,ma,n),a.gl.texParameteri(ma,bb,e),c.bindTexture.call(a.gl,ma,b)}var ra=a=>Object.values(a.faces).reduce((d,e)=>d+e,0)*(a.mips?4/3:1);function ke(a){let d=[...a.textures.values()];return{textures:d.length,textureBytes:d.reduce((e,n)=>e+ra(n),0),others:a.memory.size,otherBytes:[...a.memory.values()].reduce((e,n)=>e+n,0)}}var Sa=new Map,ta=null,Ma=globalThis.CanvasRenderingContext2D?.prototype,Ba={},ib=a=>{let d=Sa.get(a);return d||Sa.set(a,d={ctx:a,drew:!1}),d};function gb(a,d,e,n,c){if(![d,e,n,c].every(Number.isFinite))return!1;let b=a.getTransform(),t=4+(a.shadowBlur||0)*2+a.lineWidth*Math.hypot(b.a,b.b),r=[],i=[];for(let[y,k]of[[d,e],[d+n,e],[d,e+c],[d+n,e+c]])r.push(b.a*y+b.c*k+b.e),i.push(b.b*y+b.d*k+b.f);return Math.max(...r)<-t||Math.min(...r)>a.canvas.width+t||Math.max(...i)<-t||Math.min(...i)>a.canvas.height+t}var qa=new Map;function sb(a,d,e){let n=`${Math.ceil(d)}x${Math.ceil(e)}`,c=qa.get(a);c||qa.set(a,c=new Map);let b=c.get(n);if(!b){b=new OffscreenCanvas(Math.ceil(d),Math.ceil(e));let t=b.getContext("2d");t.imageSmoothingQuality="high",t.drawImage(a,0,0,b.width,b.height),c.set(n,b)}return b}var je=()=>qa.clear();function lb(a,d,e){return function(...n){let c=ib(this),b=H.draws++;c.drew=!0;let{trial:t,list:r}=z;if(!t&&!r)return d.apply(this,n);let i=this.shadowBlur>0&&!/^rgba\\(.*, 0\\)$/.test(this.shadowColor),y=this.filter&&this.filter!=="none",k=e?.(n),f={i:b,kind:a,tris:0,copies:1,key:a,label:"",glow:i,filter:y,pass:0,target:this.canvas.isConnected?0:1};if(f.hidden=!!k&&!y&&gb(this,...k),a==="picture"){let E=n[0],T=n.length>5?n[3]:E.naturalWidth||E.videoWidth||E.width,F=n.length>5?n[4]:E.naturalHeight||E.videoHeight||E.height,X=this.getTransform(),W=k[2]*Math.hypot(X.a,X.b),h=k[3]*Math.hypot(X.c,X.d);if(f.waste=W&&h?T*F/Math.max(1,W*h):1,f.size=`${T}x${F}`,f.shown=`${Math.round(W)}x${Math.round(h)}`,f.source=(E.src??E.id??"").slice(-80),t?.fit&&n.length===5&&f.waste>4&&W>=1&&h>=1)return d.call(this,sb(E,W,h),...k)}if(r&&r.push({...f,from:da()}),t?.skip?.(f)||t?.hidden&&f.hidden){H.skipped++;return}let m=this.shadowBlur,o=this.filter;t?.glow&&i&&(this.shadowBlur=0),t?.filter&&y&&(this.filter="none");let x=d.apply(this,n);return t?.glow&&i&&(this.shadowBlur=m),t?.filter&&y&&(this.filter=o),x}}function Ie(){if(!Ma)return;let a=(d,e,n)=>{for(let c of d)Ma[c]=lb(e,Ba[c]=Ma[c],n)};a(["drawImage"],"picture",d=>d.length===3?[d[1],d[2],d[0].naturalWidth||d[0].videoWidth||d[0].width,d[0].naturalHeight||d[0].videoHeight||d[0].height]:d.length===5?d.slice(1):d.slice(5)),a(["fillRect","strokeRect","clearRect"],"rectangle",d=>d),a(["fill","stroke"],"shape"),a(["fillText","strokeText"],"text"),a(["putImageData"],"raw pixels"),Ba.getImageData=Ma.getImageData,Ma.getImageData=function(...d){if(!z.playing)return Ba.getImageData.apply(this,d);let e=D.now(),n=Ba.getImageData.apply(this,d),c=`getImageData ${da()}`,b=P.stalls.get(c)??{name:"getImageData",n:0,ms:0};return b.n++,b.ms+=D.now()-e,P.stalls.set(c,b),H.stalls++,n},Y.begin.push(()=>{for(let d of Sa.values())d.drew=!1}),Y.sync.push(()=>{let d=Pa();if(!d?.drew)return;if(!ta){let b=new OffscreenCanvas(1,1).getContext("webgl");if(!b)return;ta=b,b.bindTexture(3553,b.createTexture()),b.bindFramebuffer(36160,b.createFramebuffer())}let e=z.trial,n=z.list,c=z.playing;z.trial=z.list=null,z.playing=!1,ta.texImage2D(3553,0,6408,6408,5121,d.ctx.canvas),ta.framebufferTexture2D(36160,36064,3553,ta.getParameter(32873),0),ta.readPixels(0,0,1,1,6408,5121,new Uint8Array(4)),z.trial=e,z.list=n,z.playing=c})}var Me=()=>{let a=ta?.getExtension("WEBGL_debug_renderer_info");return a?ta.getParameter(a.UNMASKED_RENDERER_WEBGL):""},Ne=a=>a===ta,Pa=()=>[...Sa.values()].filter(a=>a.ctx.canvas.isConnected).sort((a,d)=>d.ctx.canvas.width*d.ctx.canvas.height-a.ctx.canvas.width*a.ctx.canvas.height)[0],pe=a=>{let{width:d,height:e}=a.ctx.canvas,n=new OffscreenCanvas(d,e),c=n.getContext("2d",{willReadFrequently:!0});return c.drawImage(a.ctx.canvas,0,0),c.getImageData(0,0,d,e).data};var ve=globalThis,Na=new WeakMap,Ga=new Set,Ae=new WeakMap,pa=new WeakMap,Ha=new Map,fa=null,Qa="",Oe=-1,ob=0,Da=!1,_=(a,d,e)=>{let n=ve[a]?.prototype;n?.[d]&&(n[d]=e(n[d]))},mb=(a,d)=>{let e=Ae.get(a);return e||Ae.set(a,e=a.label||`${d} ${++ob}`),e};function Ue(){if(!ve.GPUDevice)return;_("GPU","requestAdapter",d=>async function(e){let n=await d.call(this,e),c=n?.info;return c&&(Qa=[c.vendor,c.architecture,c.description].filter(Boolean).join(" ")),n});for(let d of["configure","getCurrentTexture"])_("GPUCanvasContext",d,e=>function(...n){return fa=this.canvas,e.apply(this,n)});_("GPUDevice","createTexture",d=>function(e){let n=d.call(this,e),c=e.size,[b,t,r]=Symbol.iterator in c?[...c,1,1]:[c.width,c.height??1,c.depthOrArrayLayers??1];return Ha.set(n,{bytes:b*t*r*(/bc1|etc2-rgb8unorm|bc4/.test(e.format)?.5:/bc|astc|etc|r8/.test(e.format)?1:/rgba16|rg32/.test(e.format)?8:/rgba32/.test(e.format)?16:4)*(e.sampleCount??1)*((e.mipLevelCount??1)>1?4/3:1),w:b,h:t,label:e.label??"",texture:!0}),n}),_("GPUDevice","createBuffer",d=>function(e){let n=d.call(this,e);return Ha.set(n,{bytes:e.size,label:e.label??""}),n});for(let d of["GPUTexture","GPUBuffer"])_(d,"destroy",e=>function(){return Ha.delete(this),e.call(this)});_("GPUDevice","createRenderPipeline",d=>function(e){let n=D.now(),c=d.call(this,e),b=D.now()-n;return P.shaders++,P.shaderMs+=b,z.playing&&P.hitches.push({frame:V.count,ms:b,what:"shader build",size:"",from:da()}),c}),_("GPUCommandEncoder","beginRenderPass",d=>function(e){let n=d.call(this,e),c=[...e.colorAttachments??[]].some(Boolean);return Na.set(n,{index:++Oe,shadow:!c,label:e.label||(c?"":"depth only"),pipeline:null}),n}),_("GPURenderPassEncoder","setPipeline",d=>function(e){let n=Na.get(this);return n&&n.pipeline!==e&&(n.pipeline=e,H.programs++),d.call(this,e)});let a=(d,e,n)=>_(d,e,c=>function(...b){let t=Na.get(this);if(!t)return c.apply(this,b);Da=!0;let r=H.draws++,i=b[1]??1,y=n?b[0]/3:0;if(H.triangles+=y*i,i>1&&(H.copies+=i),z.trial||z.list){let k=z.who??{key:mb(t.pipeline??this,"pipeline"),label:""},f={i:r,tris:y*i,copies:i,pass:t.index,target:t.index,passLabel:t.label,shadow:t.shadow,key:k.key,label:k.label,textures:[]};if(z.list?.push(f),z.trial?.skip?.(f)){H.skipped++;return}}return c.apply(this,b)});a("GPURenderPassEncoder","draw",!0),a("GPURenderPassEncoder","drawIndexed",!0),a("GPURenderPassEncoder","drawIndirect"),a("GPURenderPassEncoder","drawIndexedIndirect");for(let d of["draw","drawIndexed"])_("GPURenderBundleEncoder",d,e=>function(...n){let c=pa.get(this)??{draws:0,tris:0};return c.draws++,c.tris+=n[0]/3*(n[1]??1),pa.set(this,c),e.apply(this,n)});_("GPURenderBundleEncoder","finish",d=>function(e){let n=d.call(this,e);return pa.set(n,pa.get(this)),n}),_("GPURenderPassEncoder","executeBundles",d=>function(e){Da=!0;for(let n of e){let c=pa.get(n);c&&(H.draws+=c.draws,H.triangles+=c.tris)}if(!z.trial?.skip?.({i:-1,bundle:!0,tris:0,key:"bundle",pass:Na.get(this)?.index,shadow:Na.get(this)?.shadow}))return d.call(this,e)}),_("GPUQueue","submit",d=>function(e){return Ga.add(this),d.call(this,e)});for(let d of["writeBuffer","writeTexture","copyExternalImageToTexture"])_("GPUQueue",d,e=>function(...n){return H.uploads++,e.apply(this,n)});Y.begin.push(()=>{Oe=-1,Da=!1}),Y.sync.push(()=>Da&&Ga.size?Promise.all([...Ga].map(d=>d.onSubmittedWorkDone())):null)}var Re=()=>{let a=0,d=0,e=0,n=0;for(let c of Ha.values())c.texture?(a++,d+=c.bytes):(e++,n+=c.bytes);return{textures:a,textureBytes:d,others:e,otherBytes:n}};function Ee(){let a=new OffscreenCanvas(fa.width,fa.height),d=a.getContext("2d",{willReadFrequently:!0});return d.drawImage(fa,0,0),d.getImageData(0,0,a.width,a.height).data}var K={version:"",scenes:new Set,renderers:new Set,scene:null,camera:null,calls:[],deep:0},sa=a=>{let d=a;for(let e=0;d&&e<4;e++,d=d.parent)if(d.name)return d===a?d.name:`${a.type} in ${d.name}`;return a.geometry?.name||`${a.type} (${a.geometry?.type??"?"})`},Ce=new WeakMap,ub=0,ga=a=>{let d=Ce.get(a);return d||Ce.set(a,d=++ub),d};function De(){let a=globalThis.__THREE_DEVTOOLS__??=new EventTarget;a.addEventListener("register",d=>{K.version=d.detail.revision}),a.addEventListener("observe",d=>{let e=d.detail;if(e.isScene)K.scenes.add(e);else if(e.isWebGLRenderer||e.isWebGPURenderer||e.isRenderer){K.renderers.add(e);let n=e.renderBufferDirect,c=e.render,b=e.shadowMap?.render;n&&(e.renderBufferDirect=function(t,r,i,y,k,f){let m=z.who;(z.trial||z.list)&&(z.who={key:`${ga(i)}/${ga(y)}`,label:sa(k)});try{return n.call(this,t,r,i,y,k,f)}finally{z.who=m}}),e.render=function(t,r,...i){(t?.isScene&&!r?.isOrthographicCamera||!K.scene)&&(K.scene=t,K.camera=r,K.renderer=e),K.deep||K.calls.push([e,this.getRenderTarget?.()??null,t,r]),K.deep++;try{return c.call(this,t,r,...i)}finally{K.deep--}},b&&(e.shadowMap.render=function(...t){z.shadow=!0;try{return b.apply(this,t)}finally{z.shadow=!1}})}})}function He(){let a=K.calls.slice();return a.length?()=>{for(let[d,e,n,c]of a)d.setRenderTarget?.(e),d.render(n,c);a.at(-1)[0].setRenderTarget?.(null)}:null}var ha=()=>{let a=[];return K.scene?.traverseVisible(d=>{d.isMesh&&d.geometry?.attributes?.position&&a.push(d)}),a},Be=new WeakMap;function yb(a){let d=Be.get(a);if(d)return d;let e=2166136261,n=c=>{let b=new Uint8Array(c.buffer,c.byteOffset,c.byteLength),t=Math.max(1,b.length>>14);for(let r=0;r<b.length;r+=t)e=Math.imul(e^b[r],16777619)};for(let c of Object.keys(a.attributes).sort()){let b=a.attributes[c];if(b.isInterleavedBufferAttribute||!b.array)return`one ${ga(a)}`;n(b.array)}return a.index&&n(a.index.array),Be.set(a,d=`${Object.keys(a.attributes).sort()}|${a.attributes.position.count}|${a.index?.count}|${a.drawRange.start}|${a.drawRange.count}|${e}`),d}function Le(a){if(Array.isArray(a))return`list ${ga(a)}`;let d=[a.type];for(let e in a){if(/^(uuid|name|id|version|userData|_.*)$/.test(e))continue;let n=a[e];n==null||typeof n=="function"||d.push(e+":"+(typeof n!="object"?n:n.isTexture?`t${ga(n.source??n)}${n.repeat?.x},${n.repeat?.y},${n.offset?.x},${n.offset?.y},${n.wrapS},${n.colorSpace}`:n.isColor?n.getHex():n.toArray?n.toArray():e==="uniforms"?ga(n):JSON.stringify(n,(c,b)=>typeof b=="object"&&b?.isTexture?ga(b):b)))}return a.onBeforeCompile&&!/^onBeforeCompile\\(\\s*\\/?/.test(String(a.onBeforeCompile))&&d.push(String(a.onBeforeCompile)),d.join("|")}var We=a=>!a.isSkinnedMesh&&!a.isInstancedMesh&&!a.isBatchedMesh&&!a.morphTargetInfluences?.length&&!Array.isArray(a.material)&&a.children.every(d=>!d.isLight),Te=a=>a.matrixWorld.elements.join(),ua=new Map;function Je(){for(let a of ha())ua.has(a)||ua.set(a,{at:Te(a),moved:!1})}function Fe(){for(let[a,d]of ua)!d.moved&&Te(a)!==d.at&&(d.moved=!0)}function kb(a){let d=new Map;for(let e of ha())if(We(e)){let n=`${yb(e.geometry)}#${Le(e.material)}#${e.castShadow}${e.receiveShadow}${e.renderOrder}${e.layers.mask}`;d.set(n,[...d.get(n)??[],e])}return[...d.values()].filter(e=>e.length>=a).sort((e,n)=>n.length-e.length)}var Za=a=>new Set(a).size,$a=(a,d)=>{let e=Object.getPrototypeOf(a);for(;e&&!Object.hasOwn(e,d);)e=Object.getPrototypeOf(e);return e?.constructor},_a=a=>{for(let d of[a?.index,...Object.values(a?.attributes??{})]){let e=d&&$a(d,"setUsage");if(e&&d.array)return e}for(let d of ha())if(d.geometry!==a&&d.geometry.index)return $a(d.geometry.index,"setUsage")};function Ye(a,d){let e=Object.getPrototypeOf(a);for(;!Object.hasOwn(Object.getPrototypeOf(e),"traverseVisible");)e=Object.getPrototypeOf(e);let n=new e.constructor(d,a.material);return Object.assign(n,{frustumCulled:!1,castShadow:a.castShadow,receiveShadow:a.receiveShadow,renderOrder:a.renderOrder,matrixAutoUpdate:!1,name:`ferret ${sa(a)}`}),n.layers.mask=a.layers.mask,n}function wb(a){let d=new Float32Array(a.length*16);a.forEach((n,c)=>{n.updateWorldMatrix(!0,!1),n.matrixWorld.toArray(d,c*16)});let e=new(_a(a[0].geometry))(d,16);return e.isInstancedBufferAttribute=!0,e.meshPerAttribute=1,Object.assign(Ye(a[0],a[0].geometry),{isInstancedMesh:!0,instanceMatrix:e,instanceColor:null,morphTexture:null,previousInstanceMatrix:null,count:a.length,boundingBox:null,boundingSphere:null,computeBoundingSphere(){let n=this.geometry;n.boundingSphere||n.computeBoundingSphere(),this.boundingSphere=n.boundingSphere.clone(),this.boundingSphere.radius=1e6}})}function jb(a){let d=a[0].geometry,e=Object.keys(d.attributes),n=new($a(d,"setAttribute")),c=_a(d),b=a.reduce((m,o)=>m+o.geometry.attributes.position.count,0),t=new Uint32Array(a.reduce((m,o)=>m+(o.geometry.index?.count??o.geometry.attributes.position.count),0)),r={};for(let m of e)r[m]=new Float32Array(b*d.attributes[m].itemSize);let i=0,y=0,k=a[0].position.clone(),f=a[0].matrixWorld.clone();for(let m of a){m.updateWorldMatrix(!0,!1);let o=m.geometry.attributes,x=o.position.count;f.copy(m.matrixWorld).invert().transpose();for(let E of e)for(let T=0;T<x;T++){let F=o[E],X=F.itemSize;if(E==="position")k.fromBufferAttribute(F,T).applyMatrix4(m.matrixWorld),k.toArray(r[E],(i+T)*3);else if(E==="normal"||E==="tangent")k.fromBufferAttribute(F,T).transformDirection(E==="normal"?f:m.matrixWorld),k.toArray(r[E],(i+T)*X),X===4&&(r[E][(i+T)*4+3]=F.getW(T));else for(let W=0;W<X;W++)r[E][(i+T)*X+W]=F.getComponent(T,W)}if(m.geometry.index)for(let E=0;E<m.geometry.index.count;E++)t[y++]=i+m.geometry.index.getX(E);else for(let E=0;E<x;E++)t[y++]=i+E;i+=x}for(let m of e)n.setAttribute(m,new c(r[m],d.attributes[m].itemSize));return n.setIndex(new c(t,1)),n}var Se=(a,d,e)=>({begin(){for(let n of d)n.ferretMask=n.layers.mask,n.layers.mask=0;for(let n of e)a.add(n)},end(){for(let n of d)n.layers.mask=n.ferretMask,delete n.ferretMask;for(let n of e)a.remove(n)}});function Ke(){let a=[],{scene:d,renderer:e}=K;if(!d)return a;let n=kb(6),c=new Set;if(n.length&&!e.isWebGPURenderer){let f=n.slice(0,40);f.flat().forEach(o=>c.add(o));let m=null;a.push({id:"instancing",kind:"cure",title:"Draw repeated objects with one InstancedMesh each",what:f.slice(0,8).map(o=>({name:sa(o[0]),objects:o.length,geometries:Za(o.map(x=>x.geometry)),materials:Za(o.map(x=>x.material)),moving:o.filter(x=>ua.get(x)?.moved).length})),objects:f.flat().length,into:f.length,settle:3,begin(){m??=f.map(wb),this.x=Se(d,f.flat(),m),this.x.begin()},end(){this.x.end()},done(){m?.forEach(o=>o.dispatchEvent({type:"dispose"}))}})}if(!e.isWebGPURenderer){let f=new Map;for(let o of ha())if(We(o)&&!c.has(o)&&!ua.get(o)?.moved&&!o.material.transparent&&Object.values(o.geometry.attributes).every(x=>x.array||x.data)&&o.geometry.attributes.position.count<6e4&&o.matrixWorld.determinant()>0&&o.geometry.drawRange.count===1/0){let x=`${Le(o.material)}#${Object.entries(o.geometry.attributes).map(([E,T])=>E+T.itemSize+T.normalized)}#${o.castShadow}${o.receiveShadow}${o.renderOrder}${o.layers.mask}`;f.set(x,[...f.get(x)??[],o])}let m=[...f.values()].filter(o=>o.length>3).sort((o,x)=>x.length-o.length).slice(0,30);if(m.length){let o=null;a.push({id:"merging",kind:"cure",title:"Join standing objects that share a material",what:m.slice(0,8).map(x=>({name:sa(x[0]),objects:x.length,materials:Za(x.map(E=>E.material))})),objects:m.flat().length,into:m.length,settle:3,begin(){o??=m.map(x=>Ye(x[0],jb(x))),this.x=Se(d,m.flat(),o),this.x.begin()},end(){this.x.end()},done(){o?.forEach(x=>x.geometry.dispose())}})}}let b=new Map;for(let f of ha())for(let m of[].concat(f.material)){let o=f.isInstancedMesh?"instanced":f.isSkinnedMesh?"skinned":f.isBatchedMesh?"batched":"plain",x=b.get(m)??new Map;x.set(o,[...x.get(o)??[],f]),b.set(m,x)}let t=[...b].filter(([f,m])=>m.size>1&&!f.isShaderMaterial);if(t.length){let f=null;a.push({id:"own-material",kind:"cure",title:"Give instanced, skinned and plain objects a material of their own",what:t.slice(0,6).map(([m,o])=>({name:m.name||m.type,uses:[...o].map(([x,E])=>`${E.length} ${x}`).join(", ")})),objects:t.length,settle:3,begin(){f??=t.flatMap(([m,o])=>[...o].slice(1).flatMap(([,x])=>{let E=m.clone();return E.onBeforeCompile=m.onBeforeCompile,E.customProgramCacheKey=m.customProgramCacheKey,x.map(T=>({o:T,old:T.material,own:Array.isArray(T.material)?T.material.map(F=>F===m?E:F):E}))}));for(let m of f)m.o.material=m.own},end(){for(let m of f)m.o.material=m.old},done(){for(let m of f??[])[].concat(m.own).forEach(o=>o!==m.old&&![].concat(m.old).includes(o)&&o.dispose())}})}let r=[];d.traverseVisible(f=>{f.isLight&&r.push(f)});let i=e.shadowMap,y=r.filter(f=>f.castShadow);if(i?.enabled&&i.autoUpdate&&y.length){let f=ha().filter(o=>o.castShadow),m=f.filter(o=>ua.get(o)?.moved||o.isSkinnedMesh);a.push({id:"still-shadows",kind:"cure",title:"Redraw shadows only when something moves",assume:m.length?"moving":"still",what:[{lights:y.length,sizes:y.map(o=>`${o.shadow.mapSize.x}x${o.shadow.mapSize.y}`).join(", "),casters:f.length,moving:m.length,movers:m.slice(0,5).map(sa).join(", ")}],settle:2,begin(){i.autoUpdate=!1},end(){i.autoUpdate=!0}})}let k=r.filter(f=>f.isPointLight||f.isSpotLight);return k.length>1&&a.push({id:"small-lights",kind:"cost",title:`${k.length} point and spot lights`,what:[{lights:k.length}],settle:4,begin(){k.forEach(f=>{f.visible=!1})},end(){k.forEach(f=>{f.visible=!0})}}),a}function Xe(a,d=8){let e=new Map;for(let n of ha()){let c=n.geometry,b=(c.index?.count??0)/3;if(b<3e3||!c.attributes.position.array||c.attributes.position.isInterleavedBufferAttribute&&!c.attributes.position.data||c.drawRange.count!==1/0||c.groups.length>1)continue;let t=e.get(c)??{g:c,n:b,copies:0,name:sa(n)};t.copies+=n.isInstancedMesh?n.count:1,e.set(c,t)}return[...e.values()].sort((n,c)=>c.n*c.copies-n.n*n.copies).slice(0,d).map(({g:n,n:c,copies:b,name:t})=>{let r=n.index,i=n.attributes.position,y=i.count,k=null,f=m=>{if(!k){k=new Float32Array(y*3);for(let x=0;x<y;x++)k[x*3]=i.getX(x),k[x*3+1]=i.getY(x),k[x*3+2]=i.getZ(x)}let[o]=a.simplify(new Uint32Array(r.array),k,3,Math.floor(c*m)*3,1);return new(_a(n))(y>65535?o:new Uint16Array(o),1)};return{name:t,triangles:c,copies:b,use(m){return n.index=m===1?r:f(m),n.index.count/3}}})}function Ve(a){let d=new Map,e=K.renderer?.properties;if(!e)return d;for(let n of ha())for(let c of[].concat(n.material))for(let b in c){let t=c[b];if(t?.isTexture){let r=e.get(t)?.__webglTexture;if(r&&!d.has(a(r))){let i=t.image?.currentSrc||t.image?.src||"";d.set(a(r),`${t.name||(i.startsWith("blob:")||i.startsWith("data:")?"":i.split("/").pop())||`${b} of ${c.name||sa(n)}`}`)}}}return d}var qe=()=>{let a=0,d=0;return K.scene?.traverse(e=>{a++,e.isMesh&&d++}),K.version?{version:K.version,objects:a,meshes:d,pixelRatio:K.renderer?.getPixelRatio?.()??0}:null};function la(a,d,e,n){let c=e>>1,b=n>>1,t=16,r=Math.ceil(c/t),i=new Float32Array(r*Math.ceil(b/t)),y=new Uint16Array(i.length),k=0;for(let o=0;o<b;o++)for(let x=0;x<c;x++){let E=(o*2*e+x*2)*4,T=E+e*4,F=0;for(let W=0;W<3;W++){let h=Math.abs(a[E+W]+a[E+4+W]+a[T+W]+a[T+4+W]-d[E+W]-d[E+4+W]-d[T+W]-d[T+4+W])/4;h>F&&(F=h)}F>12&&k++;let X=Math.floor(o/t)*r+Math.floor(x/t);i[X]+=F,y[X]++}let f=0,m=0;for(let o=0;o<i.length;o++)y[o]>60&&i[o]/y[o]>f&&(f=i[o]/y[o],m=o);return{changed:k/(c*b||1),worst:f,x:(m%r+.5)*t*2,y:(Math.floor(m/r)+.5)*t*2}}var ya=(a,d={changed:0,worst:0})=>a.worst<=Math.max(6,d.worst*1.3+2)&&a.changed<=d.changed+.0015;var La=(function(){var a="b9H79Tebbbe;veC9Geueu9Geub9Gbb9Gsuuuuuuuuuuuu99uueu9Gvuuuuub9Gruuuuuuub9Gouuuuuue999Gvuuuuueu9Gzuuuuuuuuuuu99uuuub9Gquuuuuuu99uueu9GPuuuuuuuuuuu99uueu9Gquuuuuuuu99ueu9Gruuuuuu99eu9Gwuuuuuu99ueu9Giuuue999GDuuuuuuuuueu9Gkuuuuuuuu99uub9Gluuuueu9Gluuuub9Giuuueui3EdilvorlwDiqkrxmPszdHObAAbeAlve9Weiiviebeoweuecj:Gdkr:Sdmo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bbz9TW79O9V9Wt9F79P9T9W29P9M95bw8E9TW79O9V9Wt9F79P9T9W29P9M959x9Pt9OcttV9P9I91tW7bD8A9TW79O9V9Wt9F79P9T9W29P9M959x9Pt9O9v9W9K9HtWbqQ9TW79O9V9Wt9F79P9T9W29P9M959t29V9W9W95bkX9TW79O9V9Wt9F79P9T9W29P9M959qV919UWbmQ9TW79O9V9Wt9F79P9T9W29P9M959q9V9P9Ut7bPX9TW79O9V9Wt9F79P9T9W29P9M959t9J9H2WbsP9TW79O9V9Wt9FVW9TW79Obza9TW79O9V9Wt9F9V9Wt9P9T9P96W9wWVtW94SWt9J9O9sW9T9H9WbA59TW79O9V9Wt9F9NW9UWV9HtW9q9V79Pt9P9V9U9sW9T9H9WbCl79IV9RbXDwebcekdKYq:p:1dElbzOk:Q:tekYue99iuQ99eui99Due99xue9:w998Jjjjjbcj;sb9Rgs8Kjjjjbcbhzasc:Cefcbc;Kbz:xjjjb8AdnabaeSmbabaeadcdtz:wjjjb8AkdnamcdGTmbalcrfci4cbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egecdtfaHBdbasaecefBd;8ecbhlcbhednadTmbabheadhOinaHaeydbci4fcb86bbaeclfheaOcufgOmbkcbhlabheadhOinaHaeydbgAci4fgCaCRbbgCceaAcrGgAtV86bbaCcu7aA4ceGalfhlaeclfheaOcufgOmbkcualcdtalcFFFFi0Ehekaecbyd;y:L:cjbHjjjjbbhzasc:Cefasyd;8egecdtfazBdbasaecefBd;8ealcd4alfhOcehHinaHgecethHaeaO6mbkcbhXcuaecdtgOaecFFFFi0Ecbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egAcdtfaHBdbasaAcefBd;8eaHcFeaOz:xjjjbhQdnadTmbaecufhLcbhKindndnaQabaKcdtfgYydbgAc:v;t;h;Ev2aLGgOcdtfgCydbgHcuSmbceheinazaHcdtfydbaASmdaOaefhHaecefheaQaHaLGgOcdtfgCydbgHcu9hmbkkazaXcdtfaABdbaCaXBdbaXhHaXcefhXkaYaHBdbaKcefgKad9hmbkkaQcbyd;C:L:cjbH:bjjjbbasasyd;8ecufBd;8ekcbh8AcualcefgecdtaecFFFFi0Ecbyd;y:L:cjbHjjjjbbhKasc:Cefasyd;8egecdtfaKBdbasaKBdNeasaecefBd;8ecuadcitadcFFFFe0Ecbyd;y:L:cjbHjjjjbbhEasc:Cefasyd;8egecdtfaEBdbasaEBd:yeasaecefBd;8eascNefabadalcbz:cjjjbcualcdtgealcFFFFi0Eg3cbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egOcdtfaHBdbasaOcefBd;8ea3cbyd;y:L:cjbHjjjjbbhXasc:Cefasyd;8egOcdtfaXBdbasaOcefBd;8eaHaXaialavazasc:Cefz:djjjbalcbyd;y:L:cjbHjjjjbbh5asc:Cefasyd;8egOcdtfa5BdbasaOcefBd;8ea3cbyd;y:L:cjbHjjjjbbhOasc:Cefasyd;8egAcdtfaOBdbasaAcefBd;8ea3cbyd;y:L:cjbHjjjjbbhAasc:Cefasyd;8egCcdtfaABdbasaCcefBd;8eaOcFeaez:xjjjbh8EaAcFeaez:xjjjbh8FdnalTmbindnaKa8AgAcefg8AcdtfydbgCaKaAcdtgefydbgOSmbaCaO9RhYaEaOcitfhaa8Faefhha8EaefhLcbhCindndnaaaCcitfydbgQaA9hmbaLaABdbahaABdbxekdnaKaQcdtggfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheinaeydbaASmdaecwfheaOcufgOmbkka8FagfgeaAaQaeydbcuSEBdbaLaQaAaLydbcuSEBdbkaCcefgCaY9hmbkka8Aal9hmbkaHhOaXhAa8EhQa8FhCcbheindndnaeaOydbgL9hmbdnaeaAydbgL9hmbaQydbhLdnaCydbgYcu9hmbaLcu9hmba5aefcb86bbxikdnaYcuSmbaLcuSmbaeaYSmbaHaYcdtfydbaHaLcdtfydb9hmba5aefcd86bbxika5aefhadnaeaYSmbaeaLSmbaace86bbxikaacv86bbxdkdnaeaXaLcdtgYfydb9hmbdnaCydbgacuSmbaeaaSmbaQydbggcuSmbaeagSmba8FaYfydbghcuSmbahaLSmba8EaYfydbgYcuSmbaYaLSmbaHaacdtfydbgLaHaYcdtfydb9hmbaLaHagcdtfydbgYSmbaYaHahcdtfydb9hmba5aefcd86bbxika5aefcv86bbxdka5aefcv86bbxeka5aefa5aLfRbb86bbkaOclfhOaAclfhAaQclfhQaCclfhCalaecefge9hmbkdnamcaGTmbcbh8Jindndna5a8Jfg8KRbbg8Lc9:fPlbeebekdndndnaHa8Jcdtfydbgea8J9hmbcbhYcbh8MaqTmednazTmbcbh8Ma8JheinaqazaecdtgefydbfRbbce4a8MVceGh8MaXaefydbgea8J9hmbxikkcbh8Ma8JheinaqaefRbbce4a8MVceGh8MaXaecdtfydbgea8J9hmbxdkka5aefRbbhexeka8JheindnaKaecdtg8AfgeclfydbgOaeydbgeSmbaOae9RhgaEaecitfhhaHa8AfhacbhLinahaLcitfydbgQhednindnaKaecdtgCfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheaaydbhAdninaHaeydbcdtfydbaASmeaecwfheaOcufgOTmdxbkkcbhexdkaXaCfydbgeaQ9hmbkcehekaYaeVhYaLcefgLag9hmbkkaXa8Afydbgea8J9hmbka8LclciaYceGEa8MEheka8Kae86bbka8Jcefg8Jal9hmbkkdnaqTmbdndnazTmbazheaHhOalhAindnaqaeydbfRbbceGTmba5aOydbfcv86bbkaeclfheaOclfhOaAcufgAmbxdkkaqheaHhOalhAindnaeRbbceGTmba5aOydbfcv86bbkaecefheaOclfhOaAcufgAmbkkaHhealhAa5hOindna5aeydbfRbbcv9hmbaOcv86bbkaeclfheaOcefhOaAcufgAmbkkamceGTmba5healhOindndnaeRbbcufPlbeebekaecv86bbkaecefheaOcufgOmbkkcbh8Ncualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbh8Kasc:Cefasyd;8egecdtfa8KBdbasaecefBd;8eascbBd:qeas9cb83i1ea8Kaialavazasc1efz:ejjjbhydndnaDmbcbh8PcbhaxekcbhaawhecbhOindnaeIdbJbbbb9ETmbasaacdtfaOBdbaacefhakaeclfheaDaOcefgO9hmbkcuaaal2gecdtaecFFFFi0Ecbyd;y:L:cjbHjjjjbbh8Pasc:Cefasyd;8egecdtfa8PBdbasaecefBd;8ealTmbdnaambcbhaxekarcd4hgdnazTmbaacdthhcbhLa8PhYinaoazaLcdtfydbag2cdtfhQasheaYhOaahAinaOaQaeydbcdtgCfIdbawaCfIdbNUdbaeclfheaOclfhOaAcufgAmbkaYahfhYaLcefgLal9hmbxdkkaacdthhcbhLa8PhYinaoaLag2cdtfhQasheaYhOaahAinaOaQaeydbcdtgCfIdbawaCfIdbNUdbaeclfheaOclfhOaAcufgAmbkaYahfhYaLcefgLal9hmbkkcualc8S2gOalc;D;O;f8U0EgCcbyd;y:L:cjbHjjjjbbheasc:Cefasyd;8egAcdtfaeBdbasaAcefBd;8eaecbaOz:xjjjbhIcbh8RcbhgdnaaTmbcbh8NaCcbyd;y:L:cjbHjjjjbbhgasc:Cefasyd;8egecdtfagBdbasaecefBd;8eagcbaOz:xjjjb8Acuaaal2gecltgOaecFFFFb0Ecbyd;y:L:cjbHjjjjbbh8Rasc:Cefasyd;8egecdtfa8RBdbasaecefBd;8ea8RcbaOz:xjjjb8AamcjjjjdGTmbcualcltgealcFFFFb0Ecbyd;y:L:cjbHjjjjbbh8Nasc:Cefasyd;8egOcdtfa8NBdbasaOcefBd;8ea8Ncbaez:xjjjb8AkdnadTmbcbhQabhOina8KaOclfydbgLcx2fgeIdba8KaOydbgYcx2fgAIdbg8S:tgRa8KaOcwfydbghcx2fgCIdlaAIdlg8U:tg8VNaeIdla8U:tg8WaCIdba8S:tg8XN:tg8Ya8YNa8WaCIdwaAIdwg8Z:tg80NaeIdwa8Z:tg8Wa8VN:tg81a81Na8Wa8XNaRa80N:tg80a80NMMg8V:rhBa8Yh8Xa80h8Wa81hRdna8VJbbbb9EgATmba8YaB:vh8Xa80aB:vh8Wa81aB:vhRkaIaHaYcdtfydbgCc8S2fgeaRaB:rg8VaRNNg83aeIdbMUdbaea8Wa8Va8WNgUNg85aeIdlMUdlaea8Xa8Va8XNg86Ng87aeIdwMUdwaeaRaUNgUaeIdxMUdxaea86aRNg88aeIdzMUdzaea8Wa86Ng89aeIdCMUdCaeaRa8Va8Xa8ZNaRa8SNa8Ua8WNMM:mg8:Ng86NgRaeIdKMUdKaea8Wa86Ng8WaeId3MUd3aea8Xa86Ng8XaeIdaMUdaaea86a8:Ng86aeId8KMUd8Kaea8VaeIdyMUdyaIaHaLcdtfydbgLc8S2fgea83aeIdbMUdbaea85aeIdlMUdlaea87aeIdwMUdwaeaUaeIdxMUdxaea88aeIdzMUdzaea89aeIdCMUdCaeaRaeIdKMUdKaea8WaeId3MUd3aea8XaeIdaMUdaaea86aeId8KMUd8Kaea8VaeIdyMUdyaIaHahcdtfydbgYc8S2fgea83aeIdbMUdbaea85aeIdlMUdlaea87aeIdwMUdwaeaUaeIdxMUdxaea88aeIdzMUdzaea89aeIdCMUdCaeaRaeIdKMUdKaea8WaeId3MUd3aea8XaeIdaMUdaaea86aeId8KMUd8Kaea8VaeIdyMUdydna8NTmbdnaATmba8YaB:vh8Ya80aB:vh80a81aB:vh81ka8NaCcltfgeaBJbbbZNgRa80Ng8VaeIdlMUdlaeaRa8YNg8WaeIdwMUdwaeaRa81Ng8XaeIdbMUdbaeaRa8S:ma81Na8Ua80N:ta8Za8YN:tNgRaeIdxMUdxa8NaLcltfgea8VaeIdlMUdlaea8WaeIdwMUdwaea8XaeIdbMUdbaeaRaeIdxMUdxa8NaYcltfgea8VaeIdlMUdlaea8WaeIdwMUdwaea8XaeIdbMUdbaeaRaeIdxMUdxkaOcxfhOaQcifgQad6mbkkdnalTmbJq;x8J88J;n;m;m89J:v:;;w8ZamczGEamc;abGEh80cbhOaHhCazhQaIhea8KhAindnaOaCydb9hmbaOhLdnazTmbaQydbhLka80hRdnaqTmbJbbjZa80aqaLfRbbclGEhRkaecxfgLaLIdbJbbbbMUdbaeczfgLaLIdbJbbbbMUdbaecCfgLaLIdbJbbbbMUdbaeaRaecyfgLIdbg8YNgRaeIdbMUdbaeclfgYaRaYIdbMUdbaecwfgYaRaYIdbMUdbaecKfgYaYIdbaAIdbg8WaRN:tUdbaAcwfIdbh8Vaec3fgYaYIdbaRaAclfIdbg8XN:tUdbaecafgYaYIdbaRa8VN:tUdbaec8KfgYIdbh81aLa8YaRMUdbaYa81aRa8Va8VNa8Wa8WNa8Xa8XNMMNMUdbkaCclfhCaQclfhQaec8SfheaAcxfhAalaOcefgO9hmbkkdnadTmbcbh8AabhLinaba8AcdtfhYcbheindna5aLaefydbgCfRbbgOTmba5aYaec:G:G:cjbfydbcdtfydbgQfRbbcFeGgATmbdnaOclSghmbaOci6mbaAclSmbaAcd0mekdnaOcd0mba8EaCcdtfydbaQ9hmekdnaAcd0mba8FaQcdtfydbaC9hmekdndnahmbaAcl9hmekaOciSmeaAciSmekJbbbZJbbbZJbbacaAcdSEaOcdSEhUdna8KaYaec:K:G:cjbfydbcdtfydbcx2fgOIdwa8KaCcx2fgAIdwg86:tg8Sa8KaQcx2fghIdwa86:tg8Xa8XNahIdbaAIdbg8U:tg80a80NahIdlaAIdlg8Z:tg8Va8VNMMg81Na8Xa8Sa8XNaOIdba8U:tg83a80Na8VaOIdla8Z:tg85NMMg8WN:tg8Ya8YNa83a81Na80a8WN:tgRaRNa85a81Na8Va8WN:tg8Wa8WNMMgBJbbbb9ETmba8YaB:rgB:vh8Ya8WaB:vh8WaRaB:vhRkaUa81:rNgBa8Ya86NaRa8UNa8Za8WNMM:mg81Ng87a81Nh88a80a85Na8Va83N:tg81a81Na8Va8SNa8Xa85N:tg8Va8VNa8Xa83Na80a8SN:tg8Xa8XNMMg83:rh80a8Ya87Nh85a8Wa87Nh89aRa87Nh87a8WaBa8YNg8SNh8:a8SaRNhZaRaBa8WNgnNhca8Ya8SNh8Ya8WanNh8WaRaBaRNNh8Sdna83Jbbbb9ETmba81a80:vh81a8Xa80:vh8Xa8Va80:vh8VkaIaHaCcdtfydbc8S2fgOaOIdba8Sa8VaUa80:rNgRa8VNNMg80MUdbaOa8Wa8XaRa8XNg8SNMg83aOIdlMUdlaOa8Ya81aRa81Ng8WNMg8YaOIdwMUdwaOaca8Va8SNMg8SaOIdxMUdxaOaZa8Wa8VNMgUaOIdzMUdzaOa8:a8Xa8WNMg8WaOIdCMUdCaOa87a8VaRa81a86Na8Va8UNa8Za8XNMMg86:mNgRNMg8VaOIdKMUdKaOa89a8XaRNMg8XaOId3MUd3aOa85a81aRNMg81aOIdaMUdaaOa88a86aRN:tgRaOId8KMUd8KaOaBaOIdyMUdyaIaHaQcdtfydbc8S2fgOa80aOIdbMUdbaOa83aOIdlMUdlaOa8YaOIdwMUdwaOa8SaOIdxMUdxaOaUaOIdzMUdzaOa8WaOIdCMUdCaOa8VaOIdKMUdKaOa8XaOId3MUd3aOa81aOIdaMUdaaOaRaOId8KMUd8KaOaBaOIdyMUdykaeclfgecx9hmbkaLcxfhLa8Acifg8Aad6mbkkdnamcjeGTmbalTmbcbh9cindnaKa9cgecdtgOfydbghaKaecefg9ccdtfydbg8M9pmba8Kaecx2fhDaIaHaOfydbgCc8S2fh8AindnaHaEahcitfgeydbgLcdtfydbg8JaC0mbaeydlh8LcuhAaLheindnaKaecdtgYfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheindnaHaeydbcdtfydbaC9hmbaAcu9hhQaLhAaQmbaeclfydbhAkaecwfheaOcufgOmbkkaXaYfydbgeaL9hmbkaAaLSmbaAcuSmba8KaLcx2fgeIdbaDIdbg81:tgRa8Ka8Lcx2fgOIdlaDIdlg80:tg8XNaeIdla80:tg8VaOIdba81:tg8YN:tg86a8KaAcx2fgAIdba81:tg8Za8VNaAIdla80:tg83aRN:tg8SNa8VaOIdwaDIdwgB:tg8UNaeIdwaB:tg8Wa8XN:tg85a83a8WNaAIdwaB:tg87a8VN:tgUNa8Wa8YNaRa8UN:tg88a87aRNa8Za8WN:tg89NMMa86a86Na85a85Na88a88NMM:rJ:A:z9z:;Na8Sa8SNaUaUNa89a89NMM:rN9Gmbdna8Ua8Wa8WNaRaRNa8Va8VNMMg8SNa8Wa8Ua8WNa8YaRNa8Va8XNMMg86N:tg8Ua8UNa8Ya8SNaRa86N:tg8Ya8YNa8Xa8SNa8Va86N:tg86a86NMMg8XJbbbb9ETmba8Ua8X:rg8X:vh8Ua86a8X:vh86a8Ya8X:vh8Yka8S:rg8Xa8UaBNa8Ya81Na80a86NMM:mgUNg85aUNhUa8Ua85Nh88a86a85Nh89a8Ya85Nh8:a86a8Xa8UNg85NhZa85a8YNhna8Ya8Xa86NgcNhJa8Ua85Nh8Ua86acNh86a8Ya8Xa8YNNh85dna87a8SNa8Wa87a8WNa8ZaRNa8Va83NMMg8YN:tg8Wa8WNa8Za8SNaRa8YN:tgRaRNa83a8SNa8Va8YN:tg8Va8VNMMg8YJbbbb9ETmba8Wa8Y:rg8Y:vh8Wa8Va8Y:vh8VaRa8Y:vhRka8Aa8AIdba85aRa8XaRNNMg8SMUdba8Aa86a8Va8Xa8VNg8ZNMg86a8AIdlMUdla8Aa8Ua8Wa8Xa8WNg8YNMg8Ua8AIdwMUdwa8AaJaRa8ZNMg8Za8AIdxMUdxa8Aana8YaRNMg83a8AIdzMUdza8AaZa8Va8YNMg85a8AIdCMUdCa8Aa8:aRa8Xa8WaBNaRa81Na80a8VNMMg81:mNg8YNMgRa8AIdKMUdKa8Aa89a8Va8YNMg8Va8AId3MUd3a8Aa88a8Wa8YNMg8Wa8AIdaMUdaa8AaUa81a8YN:tg8Ya8AId8KMUd8Ka8Aa8Xa8XMg8Xa8AIdyMUdyaIa8Jc8S2fgea8SaeIdbMUdbaea86aeIdlMUdlaea8UaeIdwMUdwaea8ZaeIdxMUdxaea83aeIdzMUdzaea85aeIdCMUdCaeaRaeIdKMUdKaea8VaeId3MUd3aea8WaeIdaMUdaaea8YaeId8KMUd8Kaea8XaeIdyMUdykahcefgha8M9hmbkka9cal9hmbkkdnadTmbaaTmbcbhYinJbbbbh80a8KabaYcdtfgeclfydbgLcx2fgOIdwa8Kaeydbghcx2fgAIdwg8Z:tg8Va8VNaOIdbaAIdbg83:tg8Wa8WNaOIdlaAIdlg85:tg8Xa8XNMMg8Sa8Kaecwfydbg8Acx2fgeIdwa8Z:tg8YNa8Va8YNa8WaeIdba83:tg81Na8XaeIdla85:tgBNMMgRa8VN:tJbbbbJbbjZa8Sa8Ya8YNa81a81NaBaBNMMg8UNaRaRN:tg86:va86Jbbbb9BEg86Nh88a8Ua8VNaRa8YN:ta86Nh89a8SaBNaRa8XN:ta86Nh8:a8Ua8XNaRaBN:ta86NhZa8Sa81NaRa8WN:ta86Nhna8Ua8WNaRa81N:ta86Nhca8WaBNa8Xa81N:tgRaRNa8Xa8YNa8VaBN:tgRaRNa8Va81Na8Wa8YN:tgRaRNMM:rJbbbZNhRa8Pahaa2g8JcdtfhOa8Pa8Aaa2g8McdtfhAa8PaLaa2gDcdtfhCa8Z:mhJa85:mh9ea83:mhTascjdfheaahQJbbbbhBJbbbbh86Jbbbbh8SJbbbbh8UJbbbbh8ZJbbbbh83Jbbbbh85Jbbbbh87JbbbbhUinaecwfaRa89aCIdbaOIdbg8Y:tg8XNa88aAIdba8Y:tg81NMg8VNUdbaeclfaRaZa8XNa8:a81NMg8WNUdbaeaRaca8XNana81NMg8XNUdbaecxfaRaJa8VNa9ea8WNa8YaTa8XNMMMg8YNUdbaRa8Va8WNNa8ZMh8ZaRa8Va8XNNa8UMh8UaRa8Wa8XNNa8SMh8SaRa8Ya8YNNaUMhUaRa8Va8YNNa87Mh87aRa8Wa8YNNa85Mh85aRa8Xa8YNNa83Mh83aRa8Va8VNNa86Mh86aRa8Wa8WNNaBMhBaRa8Xa8XNNa80Mh80aOclfhOaCclfhCaAclfhAaeczfheaQcufgQmbkagahc8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdyagaLc8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdyaga8Ac8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdya8Ra8JcltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8RaDcltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8Ra8McltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbkaYcifgYad6mbkkcbhAdndnamcwGgSmbJbbbbh86cbh9hcbh9icbh6xekcbh9ha3cbyd;y:L:cjbHjjjjbbh6asc:Cefasyd;8egecdtfa6BdbasaecefBd;8ecua6alabadaHz:fjjjbgCcltaCcjjjjiGEcbyd;y:L:cjbHjjjjbbh9iasc:Cefasyd;8egecdtfa9iBdbasaecefBd;8ea9iaCa6a8Kalz:gjjjbJFFuuh86aCTmba9iheaChOinaeIdbgRa86a86aR9EEh86aeclfheaOcufgOmbkaCh9hkdnalTmbaKclfheaKydbhCa5hOalhQcbhAincbaeydbgLaC9RaORbbcpeGEaAfhAaOcefhOaeclfheaLhCaQcufgQmbkaAce4hAkcuadaA9Rcifg9kcx2a9kc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbh0asc:Cefasyd;8egecdtfa0BdbasaecefBd;8ecua9kcdta9kcFFFFi0Ecbyd;y:L:cjbHjjjjbbh9masc:Cefasyd;8egecdtfa9mBdbasaecefBd;8ea3cbyd;y:L:cjbHjjjjbbh9nasc:Cefasyd;8egecdtfa9nBdbasaecefBd;8ealcbyd;y:L:cjbHjjjjbbh9oasc:Cefasyd;8egecdtfa9oBdbasaecefBd;8eaxaxNayJbbjZamclGEg9pa9pN:vh87JbbbbhUdnadak9nmbdna9kci6mbamcjdGh9qaaclth9ra0cwfh9sJbbbbh85JbbbbhUinascNefabadalaHz:cjjjbabh8Acbh3cbh9tinaba9tcdtfh8McbheindnaHa8AaefydbgAcdtghfydbgCaHa8Maec:W:G:cjbfydbcdtfydbgOcdtg8JfydbgQSmba5aOfRbbgYco2a5aAfRbbgLfRb;a:G:cjbg8LaLco2aYfgDRb;a:G:cjbg9cVcFeGTmbdnaQaC9nmbaDRb;W:G:cjbcFeGmekdnaLcufcFeGce0mbaYTmba8EahfydbaO9hmekdnaLTmbaYcufcFeGce0mba8Fa8JfydbaA9hmeka0a3cx2fgCaOaAa9ccFeGgQEBdlaCaAaOaQEBdbaCaQa8LGcb9hBdwa3cefh3kaeclfgecx9hmbkdna9tcifg9tad9pmba8Acxfh8Aa3cifa9k9nmekka3TmdcbhDinaIaHa0aDcx2fghydbgLcdtgCfydbg8Jc8S2fgeIdwa8KahydlgYcx2fgOIdwg8WNaeIdzaOIdbg8XNaeIdaMgRaRMMa8WNaeIdlaOIdlg8YNaeIdCa8WNaeId3MgRaRMMa8YNaeIdba8XNaeIdxa8YNaeIdKMgRaRMMa8XNaeId8KMMM:lhRJbbbbJbbjZaeIdyg8V:va8VJbbbb9BEh8Vdndnahydwg8MmbJFFuuhBxekJbbbbJbbjZaIaHaYcdtfydbc8S2fgeIdyg81:va81Jbbbb9BEaeIdwa8KaLcx2fgOIdwg81NaeIdzaOIdbg80NaeIdaMgBaBMMa81NaeIdlaOIdlgBNaeIdCa81NaeId3Mg81a81MMaBNaeIdba80NaeIdxaBNaeIdKMg81a81MMa80NaeId8KMMM:lNhBka8VaRNh80dnaaTmbagaLc8S2fgAIdwa8WNaAIdza8XNaAIdaMgRaRMMa8WNaAIdla8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8PaYaa2gQcdtfhOa8RaLaa2g8AcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEh8Sdndna8MmbJbbbbhRxekagaYc8S2fgAIdwa8KaLcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Pa8AcdtfhOa8RaQcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEhRka80a8SMh80aBaRMhBdndndna5aLfRbbc9:fPibeedkdna8Fa8Ea8EaCfydbaYSEaXaCfydbgQcdtfydbgCcu9hmbaXaYcdtfydbhCkagaQc8S2fgAIdwa8KaCcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8PaCaa2g8AcdtfhOa8RaQaa2g8JcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEh8Sdndna8MmbJbbbbhRxekagaCc8S2fgAIdwa8KaQcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Pa8JcdtfhOa8Ra8AcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEhRka80a8SMh80aBaRMhBxdkaXaCfydbgCaLSmbaHaYcdtfydbh8Aindndna8EaCcdtgQfydbgecuSmbaHaecdtfydba8ASmekdna8FaQfydbgecuSmbaHaecdtfydba8ASmekaYhekagaCc8S2fgAIdwa8Kaecx2fgOIdwg8WNaAIdzaOIdbg8XNaAIdaMgRaRMMa8WNaAIdlaOIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Paeaa2cdtfhOa8RaCaa2cltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbka80aR:lgRa81aRa819DEaRa9qEMh80aXaQfydbgCaL9hmbkkdna5aYfRbbgeciSmbaecl9hmeka8MTmbaXaYcdtfydbgCaYSmbindndna8EaCcdtgQfydbgecuSmbaHaecdtfydba8JSmekdna8FaQfydbgecuSmbaHaecdtfydba8JSmekaLhekagaCc8S2fgAIdwa8Kaecx2fgOIdwg8WNaAIdzaOIdbg8XNaAIdaMgRaRMMa8WNaAIdlaOIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Paeaa2cdtfhOa8RaCaa2cltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaBaR:lgRa81aRa819DEaRa9qEMhBaXaQfydbgCaY9hmbkkahaBa80aBa809DgeEUdwahaLaYaea8Mcb9hGgeEBdlahaYaLaeEBdbaDcefgDa39hmbkascjdfcbcj;qbz:xjjjb8Aa9shea3hOinascjdfaeydbcA4cF8FGgAcFAaAcFA6EcdtfgAaAydbcefBdbaecxfheaOcufgOmbkcbhecbhOinascjdfaefgAydbhCaAaOBdbaCaOfhOaeclfgecj;qb9hmbkcbhea9shOinascjdfaOydbcA4cF8FGgAcFAaAcFA6EcdtfgAaAydbgAcefBdba9maAcdtfaeBdbaOcxfhOa3aecefge9hmbkadak9RgAci9Uh9udnalTmbcbhea9nhOinaOaeBdbaOclfhOalaecefge9hmbkkcbh9va9ocbalz:xjjjbh9caAcO9Uh9wa9uce4h9tcbh8Lcbh8Mdnina0a9ma8Mcdtfydbcx2fg8JIdwgRa879Emea8La9u9pmeJFFuuh8Vdna9ta39pmba0a9ma9tcdtfydbcx2fIdwJbb;aZNh8VkdnaRa8V9ETmbaRaU9ETmba8La9w0mdkdna9caHa8JydlgDcdtg9xfg8AydbgAfg9yRbba9caHa8Jydbghcdtg9zfydbgefg9ARbbVmba5ahfRbbh9BdndnaKaecdtfgOclfydbgCaOydbgOSmbaCaO9RhCa8KaAcx2fhLa8Kaecx2fhYaEaOcitfheindna9naeydbcdtfydbgOaASmba9naeclfydbcdtfydbgQaASmbaOaQSmba8KaQcx2fgQIdba8KaOcx2fgOIdbg8W:tgRaYIdlaOIdlg8X:tg80NaQIdla8X:tg8VaYIdba8W:tgBN:tg8YaRaLIdla8X:tg8SNa8VaLIdba8W:tg8UN:tg8XNa8VaYIdwaOIdwg81:tg8ZNaQIdwa81:tg8Wa80N:tg80a8VaLIdwa81:tg83Na8Wa8SN:tg8VNa8WaBNaRa8ZN:tg81a8Wa8UNaRa83N:tgRNMMa8Ya8YNa80a80Na81a81NMMa8Xa8XNa8Va8VNaRaRNMMN:rJbbj8:N9FmikaecwfheaCcufgCmbkkdndna9Bc99fcFeGce0mba9na9zfaDBdbaXa9zfydbgeahSmeina8AydbhAdndna8EaecdtgOfydbgecuSmbaHaecdtfydbaASmekdna8FaOfydbgecuSmbaHaecdtfydbaASmekaDheka9naOfaeBdbaXaOfydbgeah9hmbxdkkdndna9BcFeGcdSmbaDhexekdna8Fa8Ea8Ea9zfydbaDSEaXa9zfydbghcdtfydbgecu9hmbaXa9xfydbheka9na9zfaDBdbka9nahcdtfaeBdbka9Ace86bba9yce86bba8JIdwgRaUaUaR9DEhUa9vcefh9vcecda9BcFeGceSEa8Lfh8Lxeka9tcefh9tka8Mcefg8Ma39hmbkka9vTmddnalTmbcbhLcbhhindna9nahcdtgefydbgAahSmbaHaAcdtfydbh8AdnahaHaefydb9hg8JmbaIa8Ac8S2fgeaIahc8S2fgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxaeaOIdzaeIdzMUdzaeaOIdCaeIdCMUdCaeaOIdKaeIdKMUdKaeaOId3aeId3MUd3aeaOIdaaeIdaMUdaaeaOId8KaeId8KMUd8KaeaOIdyaeIdyMUdya8NTmba8Na8Acltfgea8NahcltfgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxkaaTmbagaAc8S2fgeagahc8S2g8MfgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxaeaOIdzaeIdzMUdzaeaOIdCaeIdCMUdCaeaOIdKaeIdKMUdKaeaOId3aeId3MUd3aeaOIdaaeIdaMUdaaeaOId8KaeId8KMUd8KaeaOIdyaeIdyMUdya9raA2hYa8RhOaahCinaOaYfgeaOaLfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8JmbJbbbbJbbjZaIa8MfgeIdygR:vaRJbbbb9BEaeIdwa8Ka8Acx2fgOIdwgRNaeIdzaOIdbg8VNaeIdaMg8Wa8WMMaRNaeIdlaOIdlg8WNaeIdCaRNaeId3MgRaRMMa8WNaeIdba8VNaeIdxa8WNaeIdKMgRaRMMa8VNaeId8KMMM:lNgRa85a85aR9DEh85kaLa9rfhLahcefghal9hmbkcbhOa8EheindnaeydbgAcuSmbdnaOa9naAcdtgCfydbgA9hmbcuhAa8EaCfydbgCcuSmba9naCcdtfydbhAkaeaABdbkaeclfhealaOcefgO9hmbkcbhOa8FheindnaeydbgAcuSmbdnaOa9naAcdtgCfydbgA9hmbcuhAa8FaCfydbgCcuSmba9naCcdtfydbhAkaeaABdbkaeclfhealaOcefgO9hmbkka85aUaaEh85cbhOabhecbhAindnaHa9naeydbcdtfydbgLcdtfydbgCaHa9naeclfydbcdtfydbgYcdtfydbgQSmbaCaHa9naecwfydbcdtfydbg8AcdtfydbghSmbaQahSmbabaOcdtfgCaLBdbaCcwfa8ABdbaCclfaYBdbaOcifhOkaecxfheaAcifgAad6mbkdndnaSmbaOhdxekdnaOak0mbaOhdxekdna86a859FmbaOhdxekJFFuuh86cbhdabhecbhAindna9ia6aeydbgCcdtfydbcdtfIdbgRa859ETmbaeclf8Pdbh9CabadcdtfgQaCBdbaQclfa9C83dbaRa86a86aR9EEh86adcifhdkaecxfheaAcifgAaO6mbkkadak0mbxdkkascNefabadalaHz:cjjjbkdndnadak0mbadhYxekdnaSmbadhYxekdna86a879FmbadhYxekcehQina86Jbb;aZNgRa87aRa879DEh8WJbbbbhRdna9hTmba9ihea9hhOinaeIdbg8VaRa8Va8W9FEaRa8VaR9EEhRaeclfheaOcufgOmbkkJFFuuh86cbhYabhecbhOindna9ia6aeydbgAcdtfydbcdtfIdbg8Va8W9ETmbaeclf8Pdbh9CabaYcdtfgCaABdbaCclfa9C83dba8Va86a86a8V9EEh86aYcifhYkaecxfheaOcifgOad6mbkdnaQaYad9hVceGmbadhYxdkaRaUaUaR9DEhUaYak9nmecbhQaYhda86a879FmbkkdnamcjjjjdGTmba9ocbalz:xjjjbh8AdnaYTmbabheaYhOina8AaeydbgAfce86bba8AaHaAcdtfydbfce86bbaeclfheaOcufgOmbkkascNefabaYalaHz:cjjjbdndnalTmbcbhCindna8AaCfRbbTmbdna5aCfRbbPlbeebekdnaHaCcdtgLfydbgeaCSmba8KaCcx2fgOa8Kaecx2fgeydwBdwaOae8Pdb83dbxekaIaCc8S2fgQIdygnanJL:3;rUNgRMh87aQIdwgxaRMh8SaQIdlg9DaRMh8UaQIdbg9EaRMh81aQIdag9FaRa8KaCcx2fg8JIdwg88N:th8ZaQId3g9GaRa8JIdlg89N:th83aQIdKg9Ha8JIdbg8:aRN:th80JbbbbhZaQIdCg9IJbbbbMh85aQIdzg9JJbbbbMhBaQIdxg9KJbbbbMh86dndnaaTmbaChAinJbbbba87agaAc8S2fgOIdygR:vaRJbbbb9BEhRa8RaAaa2cltfheaOIdaa87Na8ZMh8ZaOId3a87Na83Mh83aOIdKa87Na80Mh80aOIdCa87Na85Mh85aOIdza87NaBMhBaOIdxa87Na86Mh86aOIdwa87Na8SMh8SaOIdla87Na8UMh8UaOIdba87Na81Mh81aahOina8ZaecwfIdbg8VaecxfIdbg8YNaRN:th8Za83aeclfIdbg8Wa8YNaRN:th83a85a8Wa8VNaRN:th85a81aeIdbg8Xa8XNaRN:th81a80a8Xa8YNaRN:th80aBa8Xa8VNaRN:thBa86a8Xa8WNaRN:th86a8Sa8Va8VNaRN:th8Sa8Ua8Wa8WNaRN:th8UaeczfheaOcufgOmbkaXaAcdtfydbgAaC9hmbka8NTmba8NaCcltfgeIdxhTaeIdwhcaeIdlhJaeIdbhRxekJbbbbhTJbbbbhcJbbbbhJJbbbbhRkaBa81:vg8Wa80Na8Z:ta85aBa86a81:vg8VN:tg8Za8Ua86a8VN:tg8Y:vg8Xa8Va80Na83:tg8UN:th83acaRa8WN:taJaRa8VN:tg86a8XN:tg85a8SaBa8WN:ta8Za8XN:tgB:vg8S:mh8Za86a8Y:vgc:mhJdnJbbbbaRaRa81:vg9eN:ta86acN:ta85a8SN:tg86:la87J:983:g81NgR9ETmba8Za83NaJa8UNa9ea80NaT:tMMa86:vhZka81:laR9ETmba8Y:laR9ETmbaB:laR9ETmba9e:maZNa8W:ma8ZaZNa83aB:vMgBNa8V:maJaZNa8X:maBNa8Ua8Y:vMMg85Na80:ma81:vMMMh87aKaLfgeclfydbgOaeydbge9RhhaEaecitfhLJbbbbhRdnaOaeSg8MmbJbbbbhRaLheahhAina8Kaeclfydbcx2fgOIdwa88:tg8Va8VNaOIdba8::tg8Va8VNaOIdla89:tg8Va8VNMMg8Va8Kaeydbcx2fgOIdwa88:tg8Wa8WNaOIdba8::tg8Wa8WNaOIdla89:tg8Wa8WNMMg8WaRaRa8W9DEgRaRa8V9DEhRaecwfheaAcufgAmbkaR:rgRaRNhRkaBa88:tg8Va8VNa87a8::tg8Va8VNa85a89:tg8Va8VNMMaR9EmbaQId8KhZdna8Mmbina8KaLclfydbcx2fgeIdba8KaLydbcx2fgOIdbg8W:tgRa89aOIdlg8X:tg80NaeIdla8X:tg8Va8:a8W:tg86N:tg8YaRa85a8X:tg8SNa8Va87a8W:tg8UN:tg8XNa8Va88aOIdwg81:tg8ZNaeIdwa81:tg8Wa80N:tg80a8VaBa81:tg83Na8Wa8SN:tg8VNa8Wa86NaRa8ZN:tg81a8Wa8UNaRa83N:tgRNMMa8Ya8YNa80a80Na81a81NMMa8Xa8XNa8Va8VNaRaRNMMN:rJbbj8:N9FmdaLcwfhLahcufghmbkkJbbbbJbbjZan:vanJbbbb9BEgRaxaBNa9Ja87Na9FMg8Va8VMMaBNa9Da85Na9IaBNa9GMg8Va8VMMa85Na9Ea87Na9Ka85Na9HMg8Va8VMMa87NaZMMM:lNaRaxa88Na9Ja8:Na9FMg8Va8VMMa88Na9Da89Na9Ia88Na9GMg8Va8VMMa89Na9Ea8:Na9Ka89Na9HMg8Va8VMMa8:NaZMMM:lNJbb;aZNJ:983:g81M9Emba8JaBUdwa8Ja85Udla8Ja87UdbkaCcefgCal9hmbkdnaambcbhaxdkcbhQindna8AaQfRbbTmbaHaQcdtgefydbaQ9hmba5aQfhhaXaefh8Ja8KaQcx2fhAa8PaQaa2cdtfh8McbhEincuhCdnahRbbc99fcFeGce0mbaQhCa8JydbgeaQSmba8PaEcdtgOfhLa8MaOfIdbhRaQhCinaChOcuhCdnaLaeaa2cdtfIdbaR9CmbaOcuSmbaOhCagaec8S2fIdyagaOc8S2fIdy9ETmbaehCkaXaecdtfydbgeaQ9hmbkka8PaEcdtfhLa8RaEcltfhKaQheinaLaeaa2cdtfJbbbbJbbjZagaeaCaCcuSEgOc8S2fIdygR:vaRJbbbb9BEaKaOaa2cltfgOIdwaAIdwNaOIdbaAIdbNaOIdlaAIdlNMMaOIdxMNUdbaXaecdtfydbgeaQ9hmbkaEcefgEaa9hmbkkaQcefgQal9hmbxdkkaambcbhakaiavaoarawaaala8Ka8Pazasayasc1efa5a8Aaqz:hjjjbkdnamcjjjjlGTmbazmbaYTmbabhecbhLina5aeydbgAfRbbc3thQaecwfgXydbhHcjjjj94hCdna8EaAcdtgEfydbaeclfgKydbgOSmbcjjjj94cba8FaOcdtfydbaASEhCkaeaQaCVaAVBdba5aOfRbbc3thacjjjj94hCcjjjj94hQdna8EaOcdtfydbaHSmbcjjjj94cba8FaHcdtfydbaOSEhQkaKaaaQVaOVBdba5aHfRbbc3thOdna8EaHcdtfydbaASmbcjjjj94cba8FaEfydbaHSEhCkaXaOaCVaHVBdbaecxfheaLcifgLaY6mbkkdnazTmbaYTmbaYheinabazabydbcdtfydbBdbabclfhbaecufgembkkdnaPTmbaPa9paU:rNUdbkdnasyd;8egHTmbaHcdtasc:Ceffc98fheinaeydbcbyd;C:L:cjbH:bjjjbbaec98fheaHcufgHmbkkascj;sbf8KjjjjbaYk;Yieouabydlhvabydbclfcbaicdtz:xjjjbhoadci9UhrdnadTmbdnalTmbaehwadhDinaoalawydbcdtfydbcdtfgqaqydbcefBdbawclfhwaDcufgDmbxdkkaehwadhDinaoawydbcdtfgqaqydbcefBdbawclfhwaDcufgDmbkkdnaiTmbcbhDaohwinawydbhqawaDBdbawclfhwaqaDfhDaicufgimbkkdnadci6mbinaecwfydbhwaeclfydbhDaeydbhidnalTmbalawcdtfydbhwalaDcdtfydbhDalaicdtfydbhikavaoaicdtfgqydbcitfaDBdbavaqydbcitfawBdlaqaqydbcefBdbavaoaDcdtfgqydbcitfawBdbavaqydbcitfaiBdlaqaqydbcefBdbavaoawcdtfgwydbcitfaiBdbavawydbcitfaDBdlawawydbcefBdbaecxfhearcufgrmbkkabydbcbBdbk:todDue99aicd4aifhrcehwinawgDcethwaDar6mbkcuaDcdtgraDcFFFFi0Ecbyd;y:L:cjbHjjjjbbhwaoaoyd9GgqcefBd9GaoaqcdtfawBdbawcFearz:xjjjbhkdnaiTmbalcd4hlaDcufhxcbhminamhDdnavTmbavamcdtfydbhDkcbadaDal2cdtfgDydlgwawcjjjj94SEgwcH4aw7c:F:b:DD2cbaDydbgwawcjjjj94SEgwcH4aw7c;D;O:B8J27cbaDydwgDaDcjjjj94SEgDcH4aD7c:3F;N8N27axGhwamcdthPdndndnavTmbakawcdtfgrydbgDcuSmeadavaPfydbal2cdtfgsIdbhzcehqinaqhrdnadavaDcdtfydbal2cdtfgqIdbaz9CmbaqIdlasIdl9CmbaqIdwasIdw9BmlkarcefhqakawarfaxGgwcdtfgrydbgDcu9hmbxdkkakawcdtfgrydbgDcuSmbadamal2cdtfgsIdbhzcehqinaqhrdnadaDal2cdtfgqIdbaz9CmbaqIdlasIdl9CmbaqIdwasIdw9BmikarcefhqakawarfaxGgwcdtfgrydbgDcu9hmbkkaramBdbamhDkabaPfaDBdbamcefgmai9hmbkkakcbyd;C:L:cjbH:bjjjbbaoaoyd9GcufBd9GdnaeTmbaiTmbcbhDaehwinawaDBdbawclfhwaiaDcefgD9hmbkcbhDaehwindnaDabydbgrSmbawaearcdtfgrydbBdbaraDBdbkabclfhbawclfhwaiaDcefgD9hmbkkk;:odvuv998Jjjjjbca9Rgocbyd1:G:cjbBdKaocb8Pdj:G:cjb83izaocbydN:G:cjbBdwaocb8Pd:m:G:cjb83ibdnadTmbaicd4hrdnabmbdnalTmbcbhwinaealawcdtfydbar2cdtfhDcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkawcefgwad9hmbxikkarcdthwcbhDincbhiinaoczfaifgqaeaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkaeawfheaDcefgDad9hmbxdkkdnalTmbcbhwinabawcx2fgiaealawcdtfydbar2cdtfgDIdbUdbaiaDIdlUdlaiaDIdwUdwcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkawcefgwad9hmbxdkkarcdthlcbhwaehDinabawcx2fgiaeawar2cdtfgqIdbUdbaiaqIdlUdlaiaqIdwUdwcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkaDalfhDawcefgwad9hmbkkJbbbbaoIdbaoIdzgx:tgkakJbbbb9DEgkaoIdlaoIdCgm:tgPaPak9DEgkaoIdwaoIdKgP:tgsasak9DEhsdnabTmbadTmbJbbbbJbbjZas:vasJbbbb9BEhkinabakabIdbax:tNUdbabclfgoakaoIdbam:tNUdbabcwfgoakaoIdbaP:tNUdbabcxfhbadcufgdmbkkdnavTmbavaPUdwavamUdlavaxUdbkask:WlewudnaeTmbcbhvabhoinaoavBdbaoclfhoaeavcefgv9hmbkkdnaiTmbcbhrinadarcdtfhwcbhDinalawaDcdtgvyd:G:G:cjbcdtfydbcdtfydbhodnalawavfydbcdtfydbgqabaqcdtfgkydbgvSmbinakabavgqcdtfgxydbgvBdbaxhkaqav9hmbkkdnaoabaocdtfgkydbgvSmbinakabavgocdtfgxydbgvBdbaxhkaoav9hmbkkdnaqaoSmbabaqaoaqao0Ecdtfaqaoaqao6EBdbkaDcefgDci9hmbkarcifgrai6mbkkdnaembcbskcbhxindnalaxcdtgvfydbax9hmbaxhodnaxabavfgDydbgvSmbaDhqinaqabavgocdtfgkydbgvBdbakhqaoav9hmbkkaDaoBdbkaxcefgxae9hmbkcbhkabhvcbhoindndnaoalydbgq9hmbdnaoavydbgq9hmbavakBdbakcefhkxdkavabaqcdtfydbBdbxekavabaqcdtfydbBdbkalclfhlavclfhvaeaocefgo9hmbkakk;jiilud99euabcbaecltz:xjjjbhvdnalTmbadhoaihralhwinarcwfIdbhDarclfIdbhqavaoydbcltfgkarIdbakIdbMUdbakaqakIdlMUdlakaDakIdwMUdwakakIdxJbbjZMUdxaoclfhoarcxfhrawcufgwmbkkdnaeTmbavhkaehrinakcxfgoIdbhDaocbBdbakakIdbJbbbbJbbjZaD:vaDJbbbb9BEgDNUdbakclfgoaDaoIdbNUdbakcwfgoaDaoIdbNUdbakczfhkarcufgrmbkkdnalTmbinavadydbcltfgkaicwfIdbakIdw:tgDaDNaiIdbakIdb:tgDaDNaiclfIdbakIdl:tgDaDNMMgDakIdxgqaqaD9DEUdxadclfhdaicxfhialcufglmbkkdnaeTmbavcxfhkinabakIdbUdbakczfhkabclfhbaecufgembkkk:moerudnaoTmbaecd4hzdnavTmbaicd4hHavcdthOcbhAindnaPaAfRbbTmbaAhednaDTmbaDaAcdtfydbhekdnasTmbasaefRbbceGmekdnamaAfRbbcvSmbabaeaz2cdtfgiaraAcx2fgCIdbakNaxIdbMUdbaiaCIdlakNaxIdlMUdlaiaCIdwakNaxIdwMUdwkadaeaH2cdtfhXaqheawhiavhCinaXaeydbcdtgQfaiIdbalaQfIdb:vUdbaeclfheaiclfhiaCcufgCmbkkawaOfhwaAcefgAao9hmbxdkkdnasmbcbheaDhiindnaPaefRbbTmbaehCdnaDTmbaiydbhCkamaefRbbcvSmbabaCaz2cdtfgCarIdbakNaxIdbMUdbaCarclfIdbakNaxIdlMUdlaCarcwfIdbakNaxIdwMUdwkaiclfhiarcxfhraoaecefge9hmbxdkkdnaDTmbindnaPRbbTmbasaDydbgefRbbceGmbamRbbcvSmbabaeaz2cdtfgearIdbakNaxIdbMUdbaearclfIdbakNaxIdlMUdlaearcwfIdbakNaxIdwMUdwkaPcefhPaDclfhDamcefhmarcxfhraocufgombxdkkazcdthicbheindnaPaefRbbTmbasaefRbbceGmbamaefRbbcvSmbabarIdbakNaxIdbMUdbabclfarclfIdbakNaxIdlMUdbabcwfarcwfIdbakNaxIdwMUdbkarcxfhrabaifhbaoaecefge9hmbkkk8MbabaeadaialavcbcbcbcbcbaoarawaDz:bjjjbk8MbabaeadaialavaoarawaDaqakaxamaPz:bjjjbkRbababaeadaialavaoarawaDaqakaxcjjjjdVamz:bjjjbk:vgoque99due99duq998Jjjjjbc;Wb9Rgq8Kjjjjbcbhkaqcxfcbc;Kbz:xjjjb8Aaqcualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbgxBdxaqceBd2axaialavcbcbz:ejjjb8AaqcualcdtalcFFFFi0Egmcbyd;y:L:cjbHjjjjbbgiBdzaqcdBd2dndnJFF959eJbbjZawJbbjZawJbbjZ9DE:vawJ9VO:d869DEgw:lJbbb9p9DTmbaw:OhPxekcjjjj94hPkadci9Uhsarco9UhzdndnaombaPcd9imekdnalTmbaPcuf:YhwdnaoTmbcbhvaihHaxhOindndnaoavfRbbceGTmbavcjjjjlVhAxekdndnaOclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcqthAdndnaOcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXVhAdndnaOIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXcCtVhAkaHaABdbaHclfhHaOcxfhOalavcefgv9hmbxdkkaxhvaihOalhHindndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcCthAdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqtaAVhAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaOaAaXVBdbavcxfhvaOclfhOaHcufgHmbkkadTmbcbhkaehvcbhOinakaiavclfydbcdtfydbgHaiavcwfydbcdtfydbgA9haiavydbcdtfydbgXaH9haXaA9hGGfhkavcxfhvaOcifgOad6mbkkarci9UhQdndnaz:Z:rJbbbZMgw:lJbbb9p9DTmbaw:Ohvxekcjjjj94hvkaQ:ZhLcbhKc:bwhzdninakaQ9pmeazaP9Rcd9imeavazcufgOavaO9iEaPcefavaP9kEhYdnalTmbaYcuf:YhwdnaoTmbcbhOaihHaxhvindndnaoaOfRbbceGTmbaOcjjjjlVhAxekdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcqthAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXVhAdndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXcCtVhAkaHaABdbaHclfhHavcxfhvalaOcefgO9hmbxdkkaxhvaihOalhHindndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcCthAdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqtaAVhAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaOaAaXVBdbavcxfhvaOclfhOaHcufgHmbkkcbhOdnadTmbaehvcbhHinaOaiavclfydbcdtfydbgAaiavcwfydbcdtfydbgX9haiavydbcdtfydbgraA9haraX9hGGfhOavcxfhvaHcifgHad6mbkkdnas:ZgCaL:taY:Ygwaz:Y:tg8ANak:ZgEaO:Zg3:tNaEaL:tawaP:Y:tg5Na3aC:tNMg8EJbbbb9BmbaCaE:ta5a8Aa3aL:tNNNa8E:vawMhwkdndnaOaQ0mbaOhkaYhPxekaOhsaYhzkdndnaKcl0mbdnawJbbbZMgw:lJbbb9p9DTmbaw:Ohvxdkcjjjj94hvxekaPazfcd9ThvkaKcefgKcs9hmbkkdndndnakmbJbbjZhwcbhOcdhvaDmexdkalcd4alfhHcehOinaOgvcethOavaH6mbkaqcuavcdtavcFFFFi0Ecbyd;y:L:cjbHjjjjbbgYBdCaqciBd2aqamcbyd;y:L:cjbHjjjjbbgzBdKaqclBd2dnalTmbaPcuf:YhwdnaoTmbcbhOaihAaxhHindndnaoaOfRbbceGTmbaOcjjjjlVhXxekdndnaHclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqthXdndnaHcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaXarVhXdndnaHIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaXarcCtVhXkaAaXBdbaAclfhAaHcxfhHalaOcefgO9hmbxdkkaxhOaihHalhAindndnaOIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcCthXdndnaOclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkarcqtaXVhXdndnaOcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaHaXarVBdbaOcxfhOaHclfhHaAcufgAmbkkaqcuaYavazaialz:mjjjbgXc8S2gvaXc;D;O;f8U0Ecbyd;y:L:cjbHjjjjbbgiBd3aqcvBd2aicbavz:xjjjbhOdnadTmbcbhraehiinaxaiclfydbgocx2fgvIdbaxaiydbgPcx2fgHIdbg3:tgCaxaicwfydbgYcx2fgAIdlaHIdlg8A:tgwNavIdla8A:tgEaAIdba3:tg8EN:tgLaLNaEaAIdwaHIdwg5:tg8FNavIdwa5:tgEawN:tgwawNaEa8ENaCa8FN:tgCaCNMMg8E:rhEJbbnnJbbjZazaPcdtfydbgvazaocdtfydbgASavazaYcdtfydbgoSGgHEh8Fdna8EJbbbb9ETmbaLaE:vhLaCaE:vhCawaE:vhwkaOavc8S2fgvavIdbawa8FaE:rNgEawNNg8FMUdbavaCaEaCNgaNghavIdlMUdlavaLaEaLNg8ENggavIdwMUdwavawaaNgaavIdxMUdxava8EawNg8JavIdzMUdzavaCa8ENg8EavIdCMUdCavawaEaLa5Nawa3Na8AaCNMM:mg8ANg3NgwavIdKMUdKavaCa3NgCavId3MUd3avaLa3NgLavIdaMUdaava3a8ANg3avId8KMUd8KavaEavIdyMUdydnaHmbaOaAc8S2fgva8FavIdbMUdbavahavIdlMUdlavagavIdwMUdwavaaavIdxMUdxava8JavIdzMUdzava8EavIdCMUdCavawavIdKMUdKavaCavId3MUd3avaLavIdaMUdaava3avId8KMUd8KavaEavIdyMUdyaOaoc8S2fgva8FavIdbMUdbavahavIdlMUdlavagavIdwMUdwavaaavIdxMUdxava8JavIdzMUdzava8EavIdCMUdCavawavIdKMUdKavaCavId3MUd3avaLavIdaMUdaava3avId8KMUd8KavaEavIdyMUdykaicxfhiarcifgrad6mbkkcbhAaqcuaXcdtgvaXcFFFFi0Egicbyd;y:L:cjbHjjjjbbgHBdaaqcoBd2aqaicbyd;y:L:cjbHjjjjbbgiBd8KaqcrBd2aHcFeavz:xjjjbhPdnalTmbazhHinJbbbbJbbjZaOaHydbgrc8S2fgvIdygw:vawJbbbb9BEavIdwaxcwfIdbgwNavIdzaxIdbgCNavIdaMgLaLMMawNavIdlaxclfIdbgLNavIdCawNavId3MgwawMMaLNavIdbaCNavIdxaLNavIdKMgwawMMaCNavId8KMMM:lNhwdndnaParcdtgvfgrydbcuSmbaiavfIdbaw9ETmekaraABdbaiavfawUdbkaHclfhHaxcxfhxalaAcefgA9hmbkkdndnaXmbJbbbbhwxekJbbbbhwinaiIdbgCawawaC9DEhwaiclfhiaXcufgXmbkaw:rhwkakcd4akfhOcehiinaigvcethiavaO6mbkcbhOaqcuavcdtgiavcFFFFi0Ecbyd;y:L:cjbHjjjjbbgHBdyaHcFeaiz:xjjjbhXdnadTmbavcufhrcbhkcbhxindnazaeaxcdtfgvydbcdtfydbgiazavclfydbcdtfydbgOSmbaiazavcwfydbcdtfydbgvSmbaOavSmbaPavcdtfydbhAdndnaPaOcdtfydbgvaPaicdtfydbgi9pmbavaA9pmbaAhlaihoavhAxekdnaAai9pmbaAav9pmbaihlavhoxekavhlaAhoaihAkabakcx2fgvaABdbavcwfaoBdbavclfalBdbdnaXaoc:3F;N8N2alc:F:b:DD27aAc;D;O:B8J27arGgOcdtfgvydbgicuSmbcehHinaHhvdnabaicx2fgiydbaA9hmbaiydlal9hmbaiydwaoSmikavcefhHaXaOavfarGgOcdtfgvydbgicu9hmbkkavakBdbakcefhkkaxcifgxad6mbkakci2hOkcwhvaDTmekaDawUdbkavcdthvaqcxfc98fhiinaiavfydbcbyd;C:L:cjbH:bjjjbbavc98fgvmbkaqc;Wbf8KjjjjbaOk:0iewuabcFeaecdtz:xjjjbhbdnalmbcbskaecufhvdndnaiTmbcbhocbhrindndndnabaiarcdtgwfydbgDcm4aD7c:v;t;h;Ev2gecs4ae7avGgqcdtfgkydbgxcuSmbceheinaiaxcdtgxfydbaDSmdaqaefhxaecefheabaxavGgqcdtfgkydbgxcu9hmbkkakarBdbaoheaocefhoxekadaxfydbhekadawfaeBdbarcefgral9hmbxdkkcbhocbhDindnabaDcm4aD7c:v;t;h;Ev2gecs4ae7avGgqcdtfgkydbgxcuSmbaxaDSmbceheinabaqaefavGgqcdtfgkydbgxcuSmeaecefheaxaD9hmbkkdndnaxcu9hmbakaDBdbaoheaocefhoxekadaxcdtfydbhekadaDcdtfaeBdbaDcefgDal9hmbkkaok:3ldrue9:8Jjjjjbc;Wb9Rgr8Kjjjjbcbhwarcxfcbc;Kbz:xjjjb8AdnabaeSmbabaeadcdtz:wjjjb8AkarcualcdtalcFFFFi0EgDcbyd;y:L:cjbHjjjjbbgqBdxarceBd2aqcbaialavcbarcxfz:djjjbcualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbhkarcxfaryd2gxcdtfakBdbaraxcefgmBd2akaialavcbcbz:ejjjb8AarcxfamcdtfaDcbyd;y:L:cjbHjjjjbbgiBdbaraxcdfgvBd2arcxfavcdtfcuaialaeadaqz:fjjjbgecltaecjjjjiGEcbyd;y:L:cjbHjjjjbbgqBdbaqaeaiakalz:gjjjbaxcifhkdnadTmbaoaoNhocbhwabhlcbheindnaqaialydbgvcdtfydbcdtfIdbao9ETmbalclf8PdbhPabawcdtfgDavBdbaDclfaP83dbawcifhwkalcxfhlaecifgead6mbkkdnakTmbaxcdtarcxffcwfhlinalydbcbyd;C:L:cjbH:bjjjbbalc98fhlakcufgkmbkkarc;Wbf8Kjjjjbawk;lOoDud99oue99vuv998Jjjjjbc;Wb9Rgw8KjjjjbdndnarmbcbhDxekawcxfcbc;Kbz:xjjjb8Aawcuadcx2adc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbgqBdxawceBd2aqaeadaicbcbz:ejjjb8AawcuadcdtadcFFFFi0Egkcbyd;y:L:cjbHjjjjbbgxBdzawcdBd2adcd4adfhecehiinaigmcethiamae6mbkcbhPawcuamcdtgsamcFFFFi0Ecbyd;y:L:cjbHjjjjbbgzBdCawciBd2dndnar:ZgH:rJbbbZMgO:lJbbb9p9DTmbaO:Ohixekcjjjj94hikamcufhAc:bwhCcbhXadhQcbhLinaiaCcufgeaiae9iEaPcefaiaP9kEhDdndnadTmbaDcuf:YhOaqhiaxheadhKindndnaiIdbaONJbbbZMgY:lJbbb9p9DTmbaY:Oh8Axekcjjjj94h8Aka8AcCth8AdndnaiclfIdbaONJbbbZMgY:lJbbb9p9DTmbaY:OhExekcjjjj94hEkaEcqta8AVh8AdndnaicwfIdbaONJbbbZMgY:lJbbb9p9DTmbaY:OhExekcjjjj94hEkaea8AaEVBdbaicxfhiaeclfheaKcufgKmbkazcFeasz:xjjjbh3cbh5cbh8Eindna3axa8Ecdtfydbg8Acm4a8A7c:v;t;h;Ev2gics4ai7aAGgKcdtfgEydbgecuSmbaea8ASmbcehiina3aKaifaAGgKcdtfgEydbgecuSmeaicefhiaea8A9hmbkkaEa8ABdba5aecuSfh5a8Ecefg8Ead9hmbxdkkazcFeasz:xjjjb8Acbh5kdnaQ:ZgYaH:taD:YgOaC:Y:tg8FNaX:Zgaa5:Zgh:tNaaaH:taOaP:Y:tggNahaY:tNMg8JJbbbb9BmbaYaa:taga8FahaH:tNNNa8J:vaOMhOkaPaDa5ar0geEhPaXa5aeEhXdna5arSmbaDaCaeEgCaP9Rcd9imbdndnaLcl0mbdnaOJbbbZMgO:lJbbb9p9DTmbaO:Ohixdkcjjjj94hixekaPaCfcd9Thika5aQaeEhQaLcefgLcs9hmekkdndnaXmbcihicbhDxekawakcbyd;y:L:cjbHjjjjbbg8ABdKawclBd2aPcuf:YhYdnadTmbaqhiaxheadhKindndnaiIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:OhExekcjjjj94hEkaEcCthEdndnaiclfIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:Oh3xekcjjjj94h3ka3cqtaEVhEdndnaicwfIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:Oh3xekcjjjj94h3kaeaEa3VBdbaicxfhiaeclfheaKcufgKmbkkawcuazama8Aaxadz:mjjjbgDc32giaDc;j:KM;jb0Ecbyd;y:L:cjbHjjjjbbgeBd3awcvBd2aecbaiz:xjjjbh3avcd4hxdnadTmbdnalTmbaxcdth8Ea8AhEaqhealhKadhAina3aEydbc32fgiaeIdbaiIdbMUdbaiaeclfIdbaiIdlMUdlaiaecwfIdbaiIdwMUdwaiaKIdbaiIdxMUdxaiaKclfIdbaiIdzMUdzaiaKcwfIdbaiIdCMUdCaiaiIdKJbbjZMUdKaEclfhEaecxfheaKa8EfhKaAcufgAmbxdkka8AhKaqheadhEina3aKydbc32fgiaeIdbaiIdbMUdbaiaeclfIdbaiIdlMUdlaiaecwfIdbaiIdwMUdwaiaiIdxJbbbbMUdxaiaiIdzJbbbbMUdzaiaiIdCJbbbbMUdCaiaiIdKJbbjZMUdKaKclfhKaecxfheaEcufgEmbkkdnaDTmba3hiaDheinaiaiIdbJbbbbJbbjZaicKfIdbgO:vaOJbbbb9BEgONUdbaiclfgKaOaKIdbNUdbaicwfgKaOaKIdbNUdbaicxfgKaOaKIdbNUdbaiczfgKaOaKIdbNUdbaicCfgKaOaKIdbNUdbaic3fhiaecufgembkkcbhEawcuaDcdtgCaDcFFFFi0Egicbyd;y:L:cjbHjjjjbbgeBdaawcoBd2awaicbyd;y:L:cjbHjjjjbbg8EBd8KaecFeaCz:xjjjbh5dnadTmbaoJbbjZJbbjZaY:vaPceSENgOaONhYaxcdthxalheinaYaecN:H:cjbalEgKIdwa3a8AydbgAc32fgiIdC:tgOaONaKIdbaiIdx:tgOaONaKIdlaiIdz:tgOaONMMNaqcwfIdbaiIdw:tgOaONaqIdbaiIdb:tgOaONaqclfIdbaiIdl:tgOaONMMMhOdndna5aAcdtgifgKydbcuSmba8EaifIdbaO9ETmekaKaEBdba8EaifaOUdbka8Aclfh8AaqcxfhqaeaxfheadaEcefgE9hmbkkaba5aCz:wjjjb8Acrhikaicdthiawcxfc98fheinaeaifydbcbyd;C:L:cjbH:bjjjbbaic98fgimbkkawc;Wbf8KjjjjbaDk:Pdidui99ducbhi8Jjjjjbca9Rglcbyd1:G:cjbBdKalcb8Pdj:G:cjb83izalcbydN:G:cjbBdwalcb8Pd:m:G:cjb83ibdndnaembJbbjFhvJbbjFhoJbbjFhrxekadcd4cdthwincbhdinalczfadfgDabadfIdbgvaDIdbgoaoav9EEUdbaladfgDavaDIdbgoaoav9DEUdbadclfgdcx9hmbkabawfhbaicefgiae9hmbkalIdwalIdK:thralIdlalIdC:thoalIdbalIdz:thvkJbbbbavavJbbbb9DEgvaoaoav9DEgvararav9DEk:H8Modui99lud99Aus998Jjjjjbcji9RgD8KjjjjbcbhqaDcxfcbc;Kbz:xjjjb8AaDcbBdwaD9cb83ibaDcbyd;i:L:cjbBd1eaDcb8Pd;a:L:cjb83ijeaDcbyd;u:L:cjbBd94aDcb8Pd;m:L:cjb83i9WdndnavmbJbbjFhkJbbjFhxJbbjFhmxekaocd4cdthPalhsincbhzinaDcjefazfgHasazfIdbgkaHIdbgxaxak9EEUdbaDc;WbfazfgHakaHIdbgxaxak9DEUdbazclfgzcx9hmbkasaPfhsaqcefgqav9hmbkaDId94aDId1e:thmaDIdtaDId:ee:thxaDId9WaDIdje:thkkJbbbbhOdnar:YgAJq;x8J88MaA:vJbbbbakakJbbbb9DEgkaxaxak9DEgkamamak9DENgxJbbbb9Bmbarc9:f:Yax:vhOkaDcCfhCaDcxfcxfhXcbhzinaDazfaDcjefazfIdbgkaxaDc;WbfazfIdbak:t:tJbbb:;NMUdbazclfgzcx9hmbkcbhQaDarar2gLar2gzcbyd;y:L:cjbHjjjjbbgHBdxaDceBd2aHcbazz:xjjjbgKcbcbadaialaoaraOaDawz:rjjjbcdhYaDcuaLcdtaLcFFFFi0Eg8Acbyd;y:L:cjbHjjjjbbgEBdzaDcdBd2aDcjefcbarz:xjjjb8Acbh3dnaLTmbdnarcb9kmbaKhzaEhHaLhsincbh3aHcbcuazaDcjefarz:AjjjbEBdbazarfhzaHclfhHascufgsmbxdkkaKhPcbh3cbhvindndnaKavar2faDcjefarz:AjjjbTmbcbhHaPhzarhsinazaHazRbbgqfgHcbaqE86bbazcefhzascufgsmbkaEavcdtfa3BdbaHa3fh3xekaEavcdtfcuBdbkaParfhPavcefgvaL9hmbkkdnabTmbaDcua3cotgza3cFFF8F0Ecbyd;y:L:cjbHjjjjbbgQBdCcihYaDciBd2aQcbazz:xjjjb8AaXhCkdnawceGmbaCa8Acbyd;y:L:cjbHjjjjbbg5BdbaDaYcefgzBd2aDcxfazcdtfaLcbyd;y:L:cjbHjjjjbbgzBdbaDaYcdfgYBd2azcbaLz:xjjjbh8EarcufhXdnarci9imbarc9:fhCararcef2aKfcefh8Aceh8Fina8Far2hPa8AhvcehqindnaEaqaPfcdtfydbcuSmbavhzaChHinazazRbbgscuasE86bbazcefhzaHcufgHmbkkavarfhvaqcefgqaX9hmbka8AaLfh8Aa8Fcefg8FaX9hmbkkarce9imbcbh8Acbhqcbhvina8EaqfhscbhzindnasazfgHRbbmbaHce86bba5a8AcdtfaqazfBdba8Acefh8Akarazcefgz9hmbkaqarfhqavcefgvar9hmbka8ATmbaKcefhaaKc9:fhharc9:fhgarci9ih8Jina8Ea5a8Acufg8Acdtfydbgvfcb86bbavar2hPdna8JmbaEavcdtfydbcuSmbaKaPfhHaghqindnaHcefgzRbbgscFe9hmbaHRbbmbcbhskazas86bbazhHaqcufgqmbkaharavcef2fhzaXhsindnazRbbgHcFe9hmbazcefRbbmbcbhHkazaH86bbazcufhzascufgsce9kmbkkaaaPfh8Kavavar9Ug8Lar29Rh8FcbhCindnaCceScuaCEa8Ffgzce9imbazaX9ombcuaCciSaCcdSEa8LfgHce9imbaHaX9ombaEaHar2azfg8McdtfydbcuSmba8Jmbaaa8Mar2fhzcbhqa8KhsaghvinazazRbbgHcbaHaHcFeSEasRbbEgP86bbascefhsazcefhzaPaH7aqVhqavcufgvmbkaqcFeGTmba8Ea8MfgzRbbmbazce86bba5a8Acdtfa8MBdba8Acefh8AkaCcefgCcl9hmbka8AmbkkdnaQTmbaKaEaQadaialaoaraOaDawz:rjjjba3TmbJbbjZaO:vhkawcjjjjlGhPdnawcdGTmbJbbnnaOaON:vh8NakJbbbZNhyaQhzinazczfgsIdbg8PazcCfIdbgx:vhmazcxfgqIdbgIax:vhAazcwfgvIdbg8Rax:vh8SakazydbgHcFrG:ZNhRakaHcq4cFrG:ZNh8UakaHcC4cFrG:ZNh8VdnaxJ:p;c;188Ng8WazcKfIdbMg8X:laxJ:983:g81Ngx9ETmba8Wazc3fIdbMazc8KfIdbg8Ya8Ya8X:vg8YN:tg8Z:lax9ETmba8WazcafIdbMazcyfIdbg8Wa8Wa8X:vg80N:tazc8SfIdba8Wa8YN:tg8Wa8Wa8Z:vg8WN:tg81:lax9ETmba8PJ:p;c;188NazcUfIdb:ta80a8RJ:p;c;188Nazc8WfIdb:tg8PN:ta8WaIJ:p;c;188Nazc80fIdb:ta8Ya8PN:tgIN:ta81:vgxam:tg8Ra8RNa8Pa8X:va8YaIa8Z:va8WaxN:tg8XN:ta80axN:tg8Wa8S:tg8Ya8YNa8XaA:tg8Ya8YNMMa8N9DTmbaxaRaxaR9EEgxakaRMgmaxam9DEhma8Xa8Ua8Xa8U9EEgxaka8UMgAaxaA9DEhAa8Wa8Va8Wa8V9EEgxaka8VMg8Saxa8S9DEh8SkdnaPTmbayaRMhmaya8UMhAaya8VMh8SkasamUdbaqaAUdbava8SUdbazc;abfhza3cufg3mbxdkkdnaPTmbakJbbbZNhxaQhzinazczfaxakazydbgHcFrG:ZNMUdbazcxfaxakaHcq4cFrG:ZNMUdbazcwfaxakaHcC4cFrG:ZNMUdbazc;abfhza3cufg3mbxdkkaQcCfhzinazc98fgHaHIdbazIdbgk:vUdbazc94fgHaHIdbak:vUdbazctfgHaHIdbak:vUdbazc;abfhza3cufg3mbkkcbhsdndnarcd9imbarcufh3aEarcdtfhadnabmbaKcefg8Mararcefgz2fh8JaKazfhba8MaLfh8Ecbhscbh8Kina8Kar2h8La8Mheabh8Aa8Eh8Fa8Jh5cbhXindnaEaXa8LfgqcdtgzfgHclfydbaHydbGaaazfgzydbGazclfydbGcuSmbclcbaKaqar2fgzarfRbbEazRbbcb9hVczcbazaLfgzRbbEVc;abcbazarfRbbEVhPaehza8AhHa8Fhqa5hva3hQindnaPclcbaHRbbEazRbbcb9hVczcbaqRbbEVc;abcbavRbbEVgPcetVgCTmbaCcFeSmbasaCRb;W;p:cjbfhskazcefhzaHcefhHaqcefhqavcefhvaQcufgQmbkkaearfhea8Aarfh8Aa8Farfh8Fa5arfh5aXcefgXa39hmbka8MaLfh8MabaLfhba8EaLfh8Ea8JaLfh8Ja8Kcefg8Ka39hmbxdkkJbbjZaO:vgkakJk;x8J88NNh8RawcdGh8EaDIdwhkaDIdlhxaDIdbhmcbhscbhPinaPar2h8KcbhvindnaEava8KfgqcdtgzfgHclfydbaHydbGaaazfgzydbGazclfydbGcuSmbcbh8AclcbaKaqar2fgYarfRbbEaYRbbcb9hVczcbaYaLfg8JRbbEVc;abcba8JarfRbbEVh8Lindna8LclcbaYa8Ag8Mcefg8AfgzarfRbbEazRbbcb9hVczcba8Ja8AfgzRbbEVc;abcbazarfRbbEVg8LcetVgCTmbaCcFeSmbcbhqdndndnaCRb;W;n:cjbcufPdebdka8ETmeaCcC2gz8Ve;W:L:cjbcltaz8Ve;Y:L:cjbcsGVh8FaKa8Mfh5cxhzaDcjefhHinaHaQaEa8Faz4gqce4ceGavfaqcd4ceGaPfar2fgXcdtfydbcotfa5aqceGfaXar2fRbbcotfcnfBdbaHclfhHazc98fgzc989hmbkaDydjegzIdyaDyd:megHIdyMaDyd:eegqIdyaDyd1egXIdyMMg8XaqIdwaXIdwMJbbbZNgANazIdUaHIdUMaqIdUaXIdUMMg8WMg8Sa8SMazIdaaHIdaMaqIdaaXIdaMMg8YaqIdzaXIdzMJbbbZNg8SNMa8SNazId8SaHId8SMaqId8SaXId8SMMgRa8SNazId80aHId80MaqId80aXId80MMg8UMg8Sa8SMazId3aHId3MaqId3aXId3MMg8VaqIdxaXIdxMJbbbZNg8SNMa8SNazId8KaHId8KMaqId8KaXId8KMMg8Za8SNazId8WaHId8WMaqId8WaXId8WMMg80Mg8Sa8SMazIdKaHIdKMaqIdKaXIdKMMgyaANMaANazId88aHId88MaqId88aXId88MMg8PMMM:lgIa8RazIdCaHIdCMaqIdCaXIdCMMN9Ea8XazIdwaHIdwMJbbbZNgANa8WMg8Sa8SMa8YazIdzaHIdzMJbbbZNg8SNMa8SNaRa8SNa8UMg8Sa8SMa8VazIdxaHIdxMJbbbZNg8SNMa8SNa8Za8SNa80Mg8Sa8SMayaANMaANa8PMMM:laIJ;d;1UZN9DGhqxekaKa8Mfh8FcbhzcrhHindnaCaz4ceGTmba8FazceGfazce4ceGavfazcd4aPfar2fgqar2fRbbgXcFeSmbaQaEaqcdtfydbcotfaXcotfc9efRbbaH4ceGTmbcbhqxdkaHcufhHcehqazcefgzcw9hmbkkaCcC2aqcq2fgH8Ve;W:L:cjbgzTmbaHc;Y:L:cjbfhqaKa8MfhCabasc8K2fhHindnasae9pmbaHaQaEazcD4ceGavfazcq4ceGaPfar2fgXcdtfydbcotfaCazcw4ceGfaXar2fRbbcotfgXc9ifIdbamMUdbaHclfaXc9mfIdbaxMUdbaHcwfaXc9qfIdbakMUdbaHcxfamaQaEazcv4ceGavfazco4ceGaPfar2fgXcdtfydbcotfaCazcl4ceGfaXar2fRbbcotfgXc9ifIdbMUdbaHczfaxaXc9mfIdbMUdbaHcCfakaXc9qfIdbMUdbaHcKfamaQaEazce4ceGavfazcd4ceGaPfar2fgXcdtfydbcotfaCazceGfaXar2fRbbcotfgzc9ifIdbMUdbaHc3faxazc9mfIdbMUdbaHcafakazc9qfIdbMUdbkaHc8KfhHascefhsaq8Vebhzaqcdfhqazmbkka8Aa39hmbkkavcefgva39hmbkaPcefgPa39hmbkaDyd2gYTmekaYcdtaDcxffc98fhzinazydbcbyd;C:L:cjbH:bjjjbbazc98fhzaYcufgYmbkkaDcjif8Kjjjjbask;Kxmiue99due99euz99eui99eud99dud99oudnalTmbaocd4hkaqcdGhxarc99fhqarcethmawawMhPcbhsindndnawavaiascdtfgoclfydbak2cdtfgzIdwgHavaoydbak2cdtfgOIdwgA:tgCaCNazIdbgXaOIdbgQ:tgLaLNazIdlgKaOIdlgY:tg8Aa8ANMMgEavaocwfydbak2cdtfgoIdwg3aA:tg5a5NaoIdbg8EaQ:tg8Fa8FNaoIdlgaaY:tghahNMMggaEag9EEgEa3aH:tgHaHNa8EaX:tgHaHNaaaK:tgHaHNMMgHaEaH9EE:rNgHaHMgH:lJbbb9p9DTmbaH:Ohoxekcjjjj94hokdnaLahNa8Aa8FN:tgHaHNa8Aa5NaCahN:tgXaXNaCa8FNaLa5N:tgKaKNMMg3Jbbbb9BmbJbbjZhEdnaoceaoce9kEgoamaoam9iEg8Jcd9imbJbbjZa8J:Z:vhEkarcb9imbaAaDIdw:th8KaYaDIdl:th8LaQaDIdb:th8Ma8Jcba8Jcb9kEh8NdnadTmbaHJbbjZa3:rgA:vgQNg3aAa8Jcefa8Jcdf2:Y:vgANh8EaKaQNgKaANhyaXaQNgXaXaANNh8PcbhIina8Jcba8Jcb9kEcefh8RaEaI:ZNgQaCNa8KMhgaQa8ANa8LMh8SaQaLNa8MMhRcbhzindndnaPaEaz:ZNgQahNa8SMgYNgH:lJbbb9p9DTmbaH:OhOxekcjjjj94hOkaOce91goaqaoaq6Eh8UdndnaPaQa5NagMgHNga:lJbbb9p9DTmbaa:Oh8Vxekcjjjj94h8Vka8Ua8Vce91goaqaoaq6Eg8Wcefar2fcefgoar2h8XdndnaPaQa8FNaRMgQNga:lJbbb9p9DTmbaa:Oh8Yxekcjjjj94h8Ykadaeaocdtfydbcotfaba8Yce91goaqaoaq6Eg8Zfa8XfcefRbbcotfgocnfa8Ucqta8ZcCtVa8WVBdbaoc9efg8Ua8URbbcea8YceGaOcetcdGVa8VcdtclGVtV86bbaoc9ifgOaQaANaOIdbMUdbaoc9mfgOaYaANaOIdbMUdbaoc9qfgOaHaANaOIdbMUdbaoc9ufgOaAaOIdbMUdbdnaxTmbaoc9yfgOa8PaOIdbMUdbaoc9CfgOaKayNaOIdbMUdbaoc9GfgOa3a8ENaOIdbMUdbaoc9KfgOaXayNaOIdbMUdbaoc9OfgOaXa8ENaOIdbMUdbaoc2fgOaKa8ENaOIdbMUdbaoc9WfgOaXaAa3aHNaXaQNaKaYNMMgY:mNgQNaOIdbMUdbaoctfgOaKaQNaOIdbMUdbaoc94fgOa3aQNaOIdbMUdbaoc98fgoaoIdbaYaQN:tUdbka8Razcefgz9hmbka8Jcufh8JaIa8NShoaIcefhIaoTmbxdkkcbh8Vina8Jcba8Jcb9kEcefh8UaEa8V:ZNgAaCNa8KMhYaAa8ANa8LMhHaAaLNa8MMhXcbhoindndnaPaEao:ZNgAahNaHMNgQ:lJbbb9p9DTmbaQ:Ohzxekcjjjj94hzkazce91gzaqazaq6EhzdndnaPaAa5NaYMNgQ:lJbbb9p9DTmbaQ:OhOxekcjjjj94hOkazaOce91gOaqaOaq6Ecefar2fcefar2hzdndnaPaAa8FNaXMNgA:lJbbb9p9DTmbaA:OhOxekcjjjj94hOkabaOce91gOaqaOaq6Efazfcefce86bba8Uaocefgo9hmbka8Jcufh8Ja8Va8NShoa8Vcefh8VaoTmbkkascifgsal6mbkkk:Nvezu8Jjjjjbcjd9Rgb8Kjjjjbcbheabcbcjdz:xjjjbhdc:W:H:cjbhbinabRbbgicC2glabcqf8Veb87e;4:L:cjbalabcdfgv8Peb83e;W:L:cjbaiabcefRbb86b;W;n:cjbadaifce86bbalavabcxfceaetc:F:d;avGEgi8Peb83e;6:L:cjbalai8Vew87e:c:M:cjbabcQfhbaecefgecK9hmbkcbhoinc;Y:L:cjbhrcbhvindnadavfgwRbbce9hmbavcC2c;W:L:cjbfhDcbhbcehqavc;W;n:cjbfhkinabcitc:G:H:cjbfhlcbhbcbheinaeavab4ceGalabfRbbtVheabcefgbcw9hmbkdnadaecFeGgxfgmRbbmbaxcC2c;W:L:cjbfhPcbhbcehsindnaDabcq2gif8VebgbTmbaraifheaPaifhiinaialabcl4csGfRbbcltalabcw4csGfRbbcwtValabcsGfRbbV87ebaicdfhiae8VebhbaecdfheabmbkkcehbasceGhecbhsaembkamce86bbaxakRbb86b;W;n:cjbkcehbaqceGhlcbhqalmbkawcd86bbkarcCfhravcefgvcjd9hmbkaocefgoci9hmbkcbhic;W:L:cjbhvincuhlavhbinalcefhlab8Vebheabcdfhbaembkaial86b;W;p:cjbavcCfhvaicefgicjd9hmbkadcjdf8Kjjjjbk9DeeuabcFeaicdtz:xjjjbhlcbhbdnadTmbindnalaeydbcdtfgiydbcu9hmbaiabBdbabcefhbkaeclfheadcufgdmbkkabk;Bidqui998Jjjjjbc;Wb9Rgl8Kjjjjbalcxfcbc;Kbz:xjjjb8Aadcd4adfhvcehoinaogrcethoarav6mbkalcuarcdtgoarcFFFFi0Ecbyd;y:L:cjbHjjjjbbgvBdxavcFeaoz:xjjjbhwdnadTmbaicd4hDarcufhqcbhkindndnawcbaeakaD2cdtfgrydlgiaicjjjj94SEgocH4ao7c:F:b:DD2cbarydbgxaxcjjjj94SEgocH4ao7c;D;O:B8J27cbarydwgmamcjjjj94SEgrcH4ar7c:3F;N8N27aqGgvcdtfgrydbgocuSmbam::hPai::hsax::hzcehiinaihrdnaeaoaD2cdtfgiIdbaz9CmbaiIdlas9CmbaiIdwaP9BmikarcefhiawavarfaqGgvcdtfgrydbgocu9hmbkkarakBdbakhokabakcdtfaoBdbakcefgkad9hmbkkalydxcbyd;C:L:cjbH:bjjjbbalc;Wbf8Kjjjjbk9teiucbcbyd;G:L:cjbgeabcifc98GfgbBd;G:L:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;LeeeudndnaeabVciGTmbabhixekdndnadcz9pmbabhixekabhiinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaeczfheaiczfhiadc9Wfgdcs0mbkkadcl6mbinaiaeydbBdbaeclfheaiclfhiadc98fgdci0mbkkdnadTmbinaiaeRbb86bbaicefhiaecefheadcufgdmbkkabk;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabk9teiucbcbyd;G:L:cjbgeabcrfc94GfgbBd;G:L:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikTeeucbabcbyd;G:L:cjbge9Rcifc98GaefgbBd;G:L:cjbdnabZbcztge9nmbabae9RcFFifcz4nb8Akk6eiucbhidnadTmbdninabRbbglaeRbbgv9hmeaecefheabcefhbadcufgdmbxdkkalav9Rhikaikk;0vdbcj:Gdk;yvFFuuFFuuFFuuFFuFFFuFFFuFbbbbbbbbebbbdbbbbbbbebbbebbbdbbbbbbbbbbbeeeeeebebbeebbebbebbbeeebbbbebbbbbbbbbbbbbbbbbbbeeeeeeebebbbeeebbeebbbbbebbbbbebebbbbbbbbbbbbbbbdiorbelvlbodveribbbbbbbbbbbbbbbbbbbbbbebbbbbbbbbbbbbbbbbbbbbibbbbbbbbbbbbbbbbbbbbbobbbbbbbbbbbbbbbbbbbbbrbaebbbbbbbbbbbbbbbbbbsd8We8YbbbbbbbhiaebbbbbbQe8Ke9cebbbbbbbbbbbbbbbbLb8KebbbbbbbbbbbbbbbbbbKbbbbbbbbbbbbbbbbbbbbbYeJbilbbbbbbbbbbbbbbbbEe80e8WlbbbbbbzlAbbbbbbb5eJdnibbbbbbai8Kbbbbbbb8Ee9ce8Ylcibbbb8Yebbbbbbbb8FdOlAdbbbbbb80e8Ylbbbbbb88eTi8KiJv8Jlbbbbbbbbbbbb89e9td8Kv9qibbbbndlvaibbbbZd8Li8KvbbbbbbJdTibbbbbb9Pe81b9GvoiBvbbbbbbbbbbbb9Re9JbvoWibbbbvibbbbbbbb9VeWi9Gvbbbbbb8WvBbbbbbbb9:b9ceBvbbbbbbbbbbbbbbbbubWibbbbbbbbbbbbbbbbbb;Wd9hvSrbbbbbbWl9NvbbbbbbFbbbbbbbbbbbbbbbbbbbbbFFuuFFuuFFuuFFuFFFuFFFuFbc;y:Ldkxebbbdbbb;W:Obb",d=new Uint8Array([32,0,65,2,1,106,34,33,3,128,11,4,13,64,6,253,10,7,15,116,127,5,8,12,40,16,19,54,20,9,27,255,113,17,42,67,24,23,146,148,18,14,22,45,70,69,56,114,101,21,25,63,75,136,108,28,118,29,73,115]);if(typeof WebAssembly!="object")return{supported:!1};var e,n=WebAssembly.instantiate(c(a),{}).then(function(h){e=h.instance,e.exports.__wasm_call_ctors()});function c(h){for(var s=new Uint8Array(h.length),l=0;l<h.length;++l){var j=h.charCodeAt(l);s[l]=j>96?j-97:j>64?j-39:j+4}for(var I=0,l=0;l<h.length;++l)s[I++]=s[l]<60?d[s[l]]:(s[l]-60)*64+s[++l];return s.buffer.slice(0,I)}function b(h){if(!h)throw new Error("Assertion failed")}function t(h){return new Uint8Array(h.buffer,h.byteOffset,h.byteLength)}function r(h,s,l,j){var I=e.exports.sbrk,M=I(l*4),U=I(l*j*4),A=new Uint8Array(e.exports.memory.buffer);A.set(t(s),U),h(M,U,l,j*4),A=new Uint8Array(e.exports.memory.buffer);var B=new Uint32Array(l);return new Uint8Array(B.buffer).set(A.subarray(M,M+l*4)),I(M-I(0)),B}function i(h,s,l){var j=e.exports.sbrk,I=j(s.length*4),M=j(l*4),U=new Uint8Array(e.exports.memory.buffer),A=t(s);U.set(A,I);var B=h(M,I,s.length,l);U=new Uint8Array(e.exports.memory.buffer);var v=new Uint32Array(l);new Uint8Array(v.buffer).set(U.subarray(M,M+l*4)),j(I-j(0));for(var g=0;g<s.length;++g)s[g]=v[s[g]];return[v,B]}function y(h){for(var s=0,l=0;l<h.length;++l){var j=h[l];s=s<j?j:s}return s}function k(h,s,l,j,I,M,U,A,B){var v=e.exports.sbrk,g=v(4),N=v(l*4),p=v(I*M),w=v(l*4),R=new Uint8Array(e.exports.memory.buffer);R.set(t(j),p),R.set(t(s),w);var u=h(N,w,l,p,I,M,U,A,B,g);R=new Uint8Array(e.exports.memory.buffer);var O=new Uint32Array(u);t(O).set(R.subarray(N,N+u*4));var S=new Float32Array(1);return t(S).set(R.subarray(g,g+4)),v(g-v(0)),[O,S[0]]}function f(h,s,l,j,I,M,U,A,B,v,g,N,p){var w=e.exports.sbrk,R=w(4),u=w(l*4),O=w(I*M),S=w(I*A),L=w(B.length*4),J=w(l*4),q=v?w(I):0,$=new Uint8Array(e.exports.memory.buffer);$.set(t(j),O),$.set(t(U),S),$.set(t(B),L),$.set(t(s),J),v&&$.set(t(v),q);var ka=h(u,J,l,O,I,M,S,A,L,B.length,q,g,N,p,R);$=new Uint8Array(e.exports.memory.buffer);var de=new Uint32Array(ka);t(de).set($.subarray(u,u+ka*4));var te=new Float32Array(1);return t(te).set($.subarray(R,R+4)),w(R-w(0)),[de,te[0]]}function m(h,s,l,j,I,M,U,A,B,v,g,N,p){var w=e.exports.sbrk,R=w(4),u=w(I*M),O=w(I*A),S=w(B.length*4),L=w(l*4),J=v?w(I):0,q=new Uint8Array(e.exports.memory.buffer);q.set(t(j),u),q.set(t(U),O),q.set(t(B),S),q.set(t(s),L),v&&q.set(t(v),J);var $=h(L,l,u,I,M,O,A,S,B.length,J,g,N,p,R);q=new Uint8Array(e.exports.memory.buffer),t(s).set(q.subarray(L,L+$*4)),t(j).set(q.subarray(u,u+I*M)),t(U).set(q.subarray(O,O+I*A));var ka=new Float32Array(1);return t(ka).set(q.subarray(R,R+4)),w(R-w(0)),[$,ka[0]]}function o(h,s,l,j){var I=e.exports.sbrk,M=I(l*j),U=new Uint8Array(e.exports.memory.buffer);U.set(t(s),M);var A=h(M,l,j);return I(M-I(0)),A}function x(h,s,l,j,I,M,U,A){var B=e.exports.sbrk,v=B(A*4),g=B(l*j),N=I?B(l*M):0,p=new Uint8Array(e.exports.memory.buffer);p.set(t(s),g),I&&p.set(t(I),N);var w=h(v,g,l,j,N,M,U,A);p=new Uint8Array(e.exports.memory.buffer);var R=new Uint32Array(w);return t(R).set(p.subarray(v,v+w*4)),B(v-B(0)),R}function E(h,s,l,j,I,M,U,A,B){var v=e.exports.sbrk,g=v(4),N=v(l*4),p=v(I*M),w=v(l*4),R=U?v(I):0,u=new Uint8Array(e.exports.memory.buffer);u.set(t(j),p),u.set(t(s),w),U&&u.set(t(U),R);var O=h(N,w,l,p,I,M,R,A,B,g);u=new Uint8Array(e.exports.memory.buffer);var S=new Uint32Array(O);t(S).set(u.subarray(N,N+O*4));var L=new Float32Array(1);return t(L).set(u.subarray(g,g+4)),v(g-v(0)),[S,L[0]]}function T(h,s,l,j,I,M,U){var A=e.exports.sbrk,B=A(l*4),v=A(I*M),g=A(l*4),N=new Uint8Array(e.exports.memory.buffer);N.set(t(j),v),N.set(t(s),g);var p=h(B,g,l,v,I,M,U);N=new Uint8Array(e.exports.memory.buffer);var w=new Uint32Array(p);return t(w).set(N.subarray(B,B+p*4)),A(B-A(0)),w}function F(h,s,l,j,I,M){var U=e.exports.sbrk,A=U(l.byteLength),B=U(s.byteLength),v=new Uint8Array(e.exports.memory.buffer);v.set(t(l),A),v.set(t(s),B);var g=l.byteLength/j,N=h(0,0,B,s.length,A,g,j,I,M),p=U(N*9*4),w=h(p,N,B,s.length,A,g,j,I,M);b(w<=N),v=new Uint8Array(e.exports.memory.buffer);var R=new Float32Array(w*9);return t(R).set(v.subarray(p,p+R.byteLength)),U(A-U(0)),R}var X={LockBorder:1,Sparse:2,ErrorAbsolute:4,Prune:8,Regularize:16,Permissive:32,RegularizeLight:64,PreserveFolds:128,ErrorClamped:256,_InternalDebug:1<<30},W={Shell:1,Solve:2,Thicken:0,_InternalDebug:1<<30};return{ready:n,supported:!0,compactMesh:function(h){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0);var s=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),l=i(e.exports.meshopt_optimizeVertexFetchRemap,s,y(h)+1);if(h!==s)for(var j=0;j<s.length;++j)h[j]=s[j];return l},generatePositionRemap:function(h,s){return b(h instanceof Float32Array),b(h.length%s==0),b(s>=3),r(e.exports.meshopt_generatePositionRemap,h,h.length/s,s)},simplify:function(h,s,l,j,I,M){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0),b(s instanceof Float32Array),b(s.length%l==0),b(l>=3),b(j>=0&&j<=h.length),b(j%3==0),b(I>=0);for(var U=0,A=0;A<(M?M.length:0);++A)b(M[A]in X),U|=X[M[A]];var B=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),v=k(e.exports.meshopt_simplify,B,h.length,s,s.length/l,l*4,j,I,U);return v[0]=h instanceof Uint32Array?v[0]:new h.constructor(v[0]),v},simplifyWithAttributes:function(h,s,l,j,I,M,U,A,B,v){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0),b(s instanceof Float32Array),b(s.length%l==0),b(l>=3),b(j instanceof Float32Array),b(j.length==I*(s.length/l)),b(I>=0),b(U==null||U instanceof Uint8Array),b(U==null||U.length==s.length/l),b(A>=0&&A<=h.length),b(A%3==0),b(B>=0),b(Array.isArray(M)),b(I>=M.length),b(M.length<=32);for(var g=0;g<M.length;++g)b(M[g]>=0);for(var N=0,g=0;g<(v?v.length:0);++g)b(v[g]in X),N|=X[v[g]];var p=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),w=f(e.exports.meshopt_simplifyWithAttributes,p,h.length,s,s.length/l,l*4,j,I*4,new Float32Array(M),U,A,B,N);return w[0]=h instanceof Uint32Array?w[0]:new h.constructor(w[0]),w},simplifyWithUpdate:function(h,s,l,j,I,M,U,A,B,v){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0),b(s instanceof Float32Array),b(s.length%l==0),b(l>=3),b(j instanceof Float32Array),b(j.length==I*(s.length/l)),b(I>=0),b(U==null||U instanceof Uint8Array),b(U==null||U.length==s.length/l),b(A>=0&&A<=h.length),b(A%3==0),b(B>=0),b(Array.isArray(M)),b(I>=M.length),b(M.length<=32);for(var g=0;g<M.length;++g)b(M[g]>=0);for(var N=0,g=0;g<(v?v.length:0);++g)b(v[g]in X),N|=X[v[g]];var p=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),w=m(e.exports.meshopt_simplifyWithUpdate,p,h.length,s,s.length/l,l*4,j,I*4,new Float32Array(M),U,A,B,N);if(h!==p)for(var g=0;g<w[0];++g)h[g]=p[g];return w},getScale:function(h,s){return b(h instanceof Float32Array),b(h.length%s==0),b(s>=3),o(e.exports.meshopt_simplifyScale,h,h.length/s,s*4)},simplifyPoints:function(h,s,l,j,I,M){return b(h instanceof Float32Array),b(h.length%s==0),b(s>=3),b(l>=0&&l<=h.length/s),j?(b(j instanceof Float32Array),b(j.length%I==0),b(I>=3),b(h.length/s==j.length/I),x(e.exports.meshopt_simplifyPoints,h,h.length/s,s*4,j,I*4,M||0,l)):x(e.exports.meshopt_simplifyPoints,h,h.length/s,s*4,void 0,0,0,l)},simplifySloppy:function(h,s,l,j,I,M){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0),b(s instanceof Float32Array),b(s.length%l==0),b(l>=3),b(j==null||j instanceof Uint8Array),b(j==null||j.length==s.length/l),b(I>=0&&I<=h.length),b(I%3==0),b(M>=0);var U=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),A=E(e.exports.meshopt_simplifySloppy,U,h.length,s,s.length/l,l*4,j,I,M);return A[0]=h instanceof Uint32Array?A[0]:new h.constructor(A[0]),A},simplifyPrune:function(h,s,l,j){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0),b(s instanceof Float32Array),b(s.length%l==0),b(l>=3),b(j>=0);var I=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),M=T(e.exports.meshopt_simplifyPrune,I,h.length,s,s.length/l,l*4,j);return M=h instanceof Uint32Array?M:new h.constructor(M),M},remesh:function(h,s,l,j,I){b(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),b(h.length%3==0),b(s instanceof Float32Array),b(s.length%l==0),b(l>=3),b(j>=4&&j<=256);for(var M=0,U=0;U<(I?I.length:0);++U)b(I[U]in W),M|=W[I[U]];var A=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h);return F(e.exports.meshopt_remesh,A,s,l*4,j,M)}}})();var ae=!1,Pe=null,ee=()=>{let a=Ia(),d=Pa(),e=c=>c.width*c.height;return[a?.drew&&{kind:"WebGL",w:a.gl.drawingBufferWidth,h:a.gl.drawingBufferHeight,read(){return Xa(a,this.w,this.h)},c:a},d?.drew&&{kind:"canvas 2D",w:d.ctx.canvas.width,h:d.ctx.canvas.height,read:()=>pe(d)},fa&&{kind:"WebGPU",w:fa.width,h:fa.height,read:Ee}].filter(Boolean).sort((c,b)=>e({width:b.w,height:b.h})-e({width:c.w,height:c.h}))[0]};Y.end.push(()=>{if(ae){let a=ee();Pe=a&&{w:a.w,h:a.h,kind:a.kind,data:a.read()},ae=!1}});var xa=a=>{let d=[...a].sort((n,c)=>n-c),e=d.length>>1;return d.length?d.length%2?d[e]:(d[e-1]+d[e])/2:0};async function Ge({seconds:a=60}={}){let d=D.now(),e=()=>a*1e3-(D.now()-d),n=!0,c=async(g=null)=>{z.trial=g,Ea(),V.broke=null;try{let N=(await Oa(n))[1];if(V.broke)throw V.broke;return N}finally{z.trial=null}},b={},t=async(g=null)=>(ae=!0,await c(g),Pe),r=async()=>{z.list=[];let g=await c(),N=z.list.filter(p=>p.label!=="ferret probe");return z.list=null,{list:N,ms:g,now:{...H}}};Y.redraw=null;let i=He();K.calls.length=0;let y=await r();if(!y.list.length&&i&&(Y.redraw=i,y=await r(),y.list.length||(Y.redraw=null)),y.list.length||(n=!1,y=await r()),!y.list.length)return{nothing:!0};for(let g=0;g<3;g++)await c();let k=await t(),f={changed:0,worst:0};if(!k)return{nothing:!0};let m=async()=>{f.changed=f.worst=0,k=await t();for(let g=0;g<3;g++){let N=la(k.data,(await t()).data,k.w,k.h);f.changed=Math.max(f.changed,N.changed),f.worst=Math.max(f.worst,N.worst)}};await m(),f.worst>3&&n&&i&&!Y.redraw&&(Y.redraw=i,await c(),y=await r(),y.list.length?await m():(Y.redraw=null,y=await r()));let o=f.worst>8,x=xa([await c(),await c(),await c(),await c(),await c()]),E=x>80?4:x>25?6:x>8?12:30;async function T(g){let N=[],p=async L=>{for(let J=0;J<L;J++)await c(g.during)},w=await c(b),R=null;for(let L=0;L<E;L++){g.begin&&(g.begin(),await p(g.settle??2));let J=g.begin?xa([await c(g.during??b),await c(g.during??b),await c(g.during??b)]):await c(g.during);if(L===0&&g.kind==="cure"&&(R=await t(g.during),R={w:R.w,h:R.h,data:R.data}),g.begin){g.end();for(let $=0;$<(g.settle??2);$++)await c()}let q=g.begin?xa([await c(b),await c(b),await c(b)]):await c(b);N.push((w+q)/2-J),w=q}let u=xa(N),O=1.4826*xa(N.map(L=>Math.abs(L-u)))/Math.sqrt(N.length),S={id:g.id,kind:g.kind,title:g.title,what:g.what,assume:g.assume,objects:g.objects,into:g.into,gain:u,error:2.5*O,sure:Math.abs(u)>2.5*O&&Math.abs(u)>x*.02};if(R){let L=await t(),J=L.w===R.w&&L.h===R.h?la(L.data,R.data,L.w,L.h):{changed:1,worst:255};S.picture={...J,same:!o&&ya(J,f)}}return S}let F=[],X=[],W=async g=>{if(e()<0)return X.push(`${g.title}: no time left`),null;try{let N=await T(g);return F.push(N),N}catch(N){try{g.end?.()}catch{}return X.push(`${g.title}: ${N.message}`),null}finally{g.done?.()}};V.trying=!0;let h=g=>g.label?g.label.replace(/[\\s_.-]*\\d+$/,"")||g.label:g.key,{list:s}=y,l=k.kind==="canvas 2D",j=Ia(),I=(g,N)=>g.reduce((p,w)=>p+N(w),0),M=(g,N,p,w)=>W({id:g,kind:"cost",title:N,what:w,during:{skip:p}});if(await M("drawing","Everything that is drawn",()=>!0),l){for(let u of new Set(s.map(O=>O.kind)))await M(`2d-${u}`,`Drawing: ${u}`,O=>O.kind===u,[{draws:s.filter(O=>O.kind===u).length}]);let g=u=>{let O=new Map;for(let S of u)O.set(S.from,(O.get(S.from)??0)+1);return[...O].sort((S,L)=>L[1]-S[1]).slice(0,4).map(([S,L])=>({at:S,draws:L}))},N=s.filter(u=>u.glow),p=s.filter(u=>u.filter),w=s.filter(u=>u.hidden),R=s.filter(u=>u.waste>4);N.length&&await W({id:"glow",kind:"cost",title:"Glow and soft shadows (shadowBlur)",what:g(N),during:{glow:!0}}),p.length&&await W({id:"filter",kind:"cost",title:"Canvas filters",what:g(p),during:{filter:!0}}),w.length&&await W({id:"hidden",kind:"cure",title:"Skip what lies outside the canvas",objects:w.length,what:g(w),during:{hidden:!0}}),R.length&&(await W({id:"fit",kind:"cure",title:"Use pictures in the size they are shown",objects:R.length,what:[...new Map(R.map(u=>[u.source+u.size,{name:u.source,size:u.size,shown:u.shown,at:u.from}])).values()].slice(0,6),during:{fit:!0}}),je())}else{j?.drew&&await W({id:"pixels",kind:"cost",title:"Filling pixels",during:{pixel:!0}});let g=s.filter(u=>u.shadow);g.length&&await M("shadows","Shadow pass",u=>u.shadow,[{draws:g.length,triangles:I(g,u=>u.tris)}]);let N=new Map;for(let u of s)u.shadow||N.set(u.pass,[...N.get(u.pass)??[],u]);if(N.size>1)for(let[u,O]of[...N].slice(0,14))await M(`pass-${u}`,O[0].passLabel||`${O.length===1&&O[0].tris<=2?"Full-screen effect":"Pass"}${O[0].w?` ${O[0].w}x${O[0].h}`:""}${O[0].target?"":" to the screen"}`,S=>S.pass===u,[{draws:O.length,triangles:I(O,S=>S.tris)}]);let p=new Map;for(let u of s){let O=p.get(h(u))??{key:h(u),name:u.label?h(u):"",draws:0,triangles:0,shadowDraws:0};O.draws++,O.triangles+=u.tris,u.shadow&&O.shadowDraws++,p.set(O.key,O)}let w=[...p.values()],R=[...new Set([...[...w].sort((u,O)=>O.triangles-u.triangles).slice(0,5),...[...w].sort((u,O)=>O.draws-u.draws).slice(0,4)])];if(w.length>1)for(let u of R)await M(`object-${u.key}`,u.name||`Shader and geometry ${u.key}`,O=>h(O)===u.key,[{draws:u.draws,shadowDraws:u.shadowDraws,triangles:u.triangles}]);if(j?.two&&j.drew){let u=[];await c({ask:u});for(let S=0;S<4;S++)await c();let O=new Map;for(let[S,L,J]of u.filter(Boolean))S.getQueryParameter(L,34919)&&!S.getQueryParameter(L,34918)&&O.set(J.i,J),S.deleteQuery(L);if(O.size&&u.length>=s.length){let S=[...O.values()],L=new Map;for(let J of S)J.shadow||L.set(h(J),(L.get(h(J))??0)+1);await W({id:"hidden",kind:"cure",title:"Skip objects that never reach the picture",objects:S.length,what:[{draws:S.length,of:s.length,inShadowPass:S.filter(J=>J.shadow).length,triangles:I(S,J=>J.tris),names:[...L].sort((J,q)=>q[1]-J[1]).slice(0,6).map(([J,q])=>`${J}${q>1?` x${q}`:""}`)}],during:{skip:J=>O.has(J.i)}})}}if(K.scene)for(let u of Ke())await W(u)}let U=[],A=[];if(!l&&j?.two&&j.drew&&!o){let g=Ve(Z),N=new Set(s.flatMap(w=>w.textures)),p=[...j.textures.values()].filter(w=>N.has(w.id)&&w.target===3553&&w.mips&&Math.min(w.w,w.h)>=256&&ra(w)>5e5).sort((w,R)=>ra(R)-ra(w)).slice(0,24);for(let w of p){let R=0;for(;R<3&&Math.min(w.w,w.h)>>R+1>=64&&e()>0;){Va(j,w.id,R+1),await c();let u=await t();Va(j,w.id,0),await c();let O=la((await t()).data,u.data,u.w,u.h);if(!ya(O,f))break;R++}U.push({id:w.id,name:g.get(w.id)??"",from:w.from,w:w.w,h:w.h,bytes:ra(w),level:R})}}if(!l&&K.scene&&La.supported&&!o){await La.ready;let g=Xe(La);for(let p of g)try{let w=1;for(let R of[.5,.25,.1]){if(e()<0)break;p.use(R),await c(),await c();let u=await t();p.use(1),await c();let O=la((await t()).data,u.data,u.w,u.h);if(!ya(O,f))break;w=R}A.push({name:p.name,triangles:p.triangles,copies:p.copies,share:w}),p.share=w}catch(w){p.use(1),X.push(`${p.name}: ${w.message}`)}let N=g.filter(p=>p.share<1);N.length&&await W({id:"lighter",kind:"cure",title:"Lighter versions of heavy models",objects:N.length,what:N.map(p=>({name:p.name,triangles:p.triangles,enough:Math.round(p.triangles*p.share),copies:p.copies})),settle:3,begin(){N.forEach(p=>p.use(p.share))},end(){N.forEach(p=>p.use(1))}})}V.trying=!1;let B=!!Y.redraw;Y.redraw=null;let v=await r();return{kind:k.kind,w:k.w,h:k.h,hold:n,still:B,restless:o,base:x,noise:f,draws:s.length,triangles:I(s,g=>g.tris),programs:y.now.programs,uniforms:y.now.uniforms,passes:new Set(s.map(g=>g.pass)).size,trials:F,textures:U,models:A,failed:X,restored:v.list.length===s.length}}var be=globalThis.__ferretConfig;if(be&&globalThis.top===globalThis){let{mode:a}=be,d=a==="step";he(be),d&&(ie(),Mb()),ye(),Ie(),Ue(),De();let e=0;if(!d){let c=()=>{!e&&H.draws?e=D.now():e||D.raf(c)};D.raf(c)}Object.defineProperty(globalThis,"__ferret",{value:{async play(c){let b=[];for(let t=0;t<c;t++){await ge(),Ea(),K.calls.length=0;let[r,i]=await Oa();Fe(),b.push([+r.toFixed(3),+i.toFixed(3),H.draws,Math.round(H.triangles),H.uploads,H.stalls,H.programs,H.uniforms])}return b},busy:()=>Ra(),start(){z.playing=!0,Je(),P.hitches.length=0},survey:Ge,look:(c,b)=>{(document.pointerLockElement??document.querySelector("canvas")??document.body).dispatchEvent(new MouseEvent("mousemove",{bubbles:!0,movementX:c,movementY:b,view:window}))},async settle(){for(let c of document.getAnimations?.()??[])try{c.pause(),c.currentTime=0}catch{}await new Promise(c=>D.raf(()=>D.raf(c)))},live:()=>({first:e,frames:V.live,draws:H.draws}),facts(){let c=ee(),b=Ia(),t=b?.gl.getExtension("WEBGL_debug_renderer_info"),r=[...na.values()].filter(f=>!Ne(f.gl)).map(ke),i=[...r,Re()],y=f=>i.reduce((m,o)=>m+o[f],0),k=b?[...b.textures.values()].filter(f=>f.filled&&f.w*f.h>65536&&f.uses<=2&&Object.keys(f.faces).length).map(f=>({w:f.w,h:f.h,bytes:ra(f),from:f.from})):[];return{kind:c?.kind??"",w:c?.w??0,h:c?.h??0,dpr:devicePixelRatio,card:t?b.gl.getParameter(t.UNMASKED_RENDERER_WEBGL):Qa||Me(),three:qe(),textures:y("textures"),textureBytes:y("textureBytes"),others:y("others"),otherBytes:y("otherBytes"),idle:k,stalls:[...P.stalls].map(([f,m])=>({from:f,...m})).sort((f,m)=>m.ms-f.ms).slice(0,5),hitches:P.hitches,shaders:P.shaders,shaderMs:P.shaderMs,errors:V.errors,iframe:!c&&document.querySelector("iframe")?.src||"",frames:V.count}}},enumerable:!1})}globalThis.__ferretCompare&&(globalThis.__ferretDiff={difference:la,same:ya});function Mb(){let a=null,d=()=>document.dispatchEvent(new Event("pointerlockchange"));Object.defineProperty(Document.prototype,"pointerLockElement",{configurable:!0,get:()=>a}),Element.prototype.requestPointerLock=function(){return a=this,d(),Promise.resolve()},Document.prototype.exitPointerLock=function(){a=null,d()}}})();\n';

// src/run.mjs
var sleep = (ms2) => new Promise((r) => setTimeout(r, ms2)), PHONE = { width: 412, height: 915, scale: 2.625, mobile: !0, cpu: 4 }, KEYS = { Space: [" ", 32], Enter: ["Enter", 13], Escape: ["Escape", 27], Tab: ["Tab", 9], ShiftLeft: ["Shift", 16], ControlLeft: ["Control", 17], AltLeft: ["Alt", 18], ArrowLeft: ["ArrowLeft", 37], ArrowUp: ["ArrowUp", 38], ArrowRight: ["ArrowRight", 39], ArrowDown: ["ArrowDown", 40] }, key = (code) => {
  let k = KEYS[code] ?? (/^Key[A-Z]$/.test(code) ? [code[3].toLowerCase(), code.charCodeAt(3)] : /^Digit\d$/.test(code) ? [code[5], code.charCodeAt(5)] : null);
  if (!k) throw new Error(`Unknown key ${code} in the route. Use names like KeyW, Digit1, ArrowUp, Space, Enter.`);
  return { code, key: k[0], windowsVirtualKeyCode: k[1], ...k[0].length === 1 ? { text: k[0] } : {} };
};
function readRoute(file) {
  if (!file) return { seconds: 8, steps: [] };
  let r;
  try {
    r = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file}: ${e.message}`);
  }
  let steps = [];
  for (let s of r.steps ?? []) {
    if (!(s.at >= 0)) throw new Error(`${file}: every step needs "at" in seconds: ${JSON.stringify(s)}`);
    if (s.hold)
      for (let k of [].concat(s.hold))
        key(k), steps.push({ at: s.at, down: k }, { at: s.at + (s.for ?? 0.1), up: k });
    else if (s.click || s.move || s.look || s.run || s.press || s.action)
      s.press && key(s.press), steps.push(s);
    else throw new Error(`${file}: a step is one of hold, press, click, move, look, run, action (Godot): ${JSON.stringify(s)}`);
  }
  steps.sort((a, b) => a.at - b.at);
  let seconds = r.seconds ?? Math.max(8, (steps.at(-1)?.at ?? 0) + 2);
  if (!(seconds > 0 && seconds <= 120)) throw new Error(`${file}: "seconds" must be between 1 and 120`);
  return { seconds, steps, ready: r.ready ?? "" };
}
async function act(tab, s) {
  let mouse = (type, [x, y], o = {}) => tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", ...o });
  s.down && await tab.send("Input.dispatchKeyEvent", { type: "keyDown", ...key(s.down) }), s.up && await tab.send("Input.dispatchKeyEvent", { type: "keyUp", ...key(s.up), text: void 0 }), s.press && (await tab.send("Input.dispatchKeyEvent", { type: "keyDown", ...key(s.press) }), await tab.send("Input.dispatchKeyEvent", { type: "keyUp", ...key(s.press), text: void 0 })), s.move && await mouse("mouseMoved", s.move, { button: "none" }), s.click && (await mouse("mouseMoved", s.click, { button: "none" }), await mouse("mousePressed", s.click, { clickCount: 1 }), await mouse("mouseReleased", s.click, { clickCount: 1 })), s.look && await tab.run(`__ferret.look(${+s.look[0]}, ${+s.look[1]})`), s.run && await tab.run(`(async () => { ${s.run} })()`);
}
async function open(browser, { url, mode = "step", epoch, view = {}, route, record = null, replay = null }) {
  let tab = await browser.tab(), net = /* @__PURE__ */ new Map(), errors = [], missing = /* @__PURE__ */ new Set(), started = 0, lastNet = Date.now();
  tab.on("Network.requestWillBeSent", (p) => {
    p.request.url.startsWith("data:") || p.request.url.startsWith("blob:") || p.type === "EventSource" || p.type === "Ping" || (started++, lastNet = Date.now(), net.set(p.requestId, { url: p.request.url, type: p.type, at: p.timestamp, since: Date.now() }));
  }), tab.on("Network.responseReceived", (p) => {
    let r = net.get(p.requestId);
    r && Object.assign(r, { status: p.response.status, mime: p.response.mimeType, encoding: Object.entries(p.response.headers).find(([k]) => k.toLowerCase() === "content-encoding")?.[1] ?? "" });
  }), tab.on("Network.dataReceived", (p) => {
    let r = net.get(p.requestId);
    r && (r.size = (r.size ?? 0) + p.dataLength);
  });
  let over = (p) => {
    let r = net.get(p.requestId);
    r && (r.done = !0, r.end = p.timestamp, r.bytes = p.encodedDataLength ?? 0, lastNet = Date.now());
  };
  tab.on("Network.loadingFinished", over), tab.on("Network.loadingFailed", over), tab.on("Runtime.exceptionThrown", (p) => {
    errors.length < 10 && errors.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).split(`
`).slice(0, 2).join(" "));
  }), tab.on("Page.javascriptDialogOpening", () => tab.send("Page.handleJavaScriptDialog", { accept: !0 }).catch(() => {
  })), tab.on("Fetch.requestPaused", async (p, session) => {
    let address = p.request.url, id = p.requestId, go = () => tab.send("Fetch.continueRequest", { requestId: id }, session).catch(() => {
    });
    try {
      if (replay) {
        let f = replay.files.get(`${p.request.method} ${address}`) ?? replay.files.get(`${p.request.method} ${address.split("?")[0]}`);
        return f ? await tab.send("Fetch.fulfillRequest", { requestId: id, responseCode: f.status, responseHeaders: f.headers, body: await replay.body(f.name) }, session) : (missing.add(address), go());
      }
      let status = p.responseStatusCode, type = p.responseHeaders?.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
      if (!status || status >= 300 && status < 400 || type.includes("event-stream")) return go();
      let r = await tab.send("Fetch.getResponseBody", { requestId: id }, session);
      record.add(p.request.method, address, status, p.responseHeaders, Buffer.from(r.body, r.base64Encoded ? "base64" : "utf8")), go();
    } catch {
      go();
    }
  });
  let catchAll = (session) => record || replay ? tab.send("Fetch.enable", { patterns: [{ urlPattern: "http*", requestStage: replay ? "Request" : "Response" }] }, session).catch(() => {
  }) : null;
  tab.on("Target.attachedToTarget", async (p) => {
    tab.adopt(p.sessionId), p.targetInfo.type === "worker" && await catchAll(p.sessionId), tab.send("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {
    });
  });
  let v = { width: 1280, height: 720, scale: 1, ...view };
  await Promise.all([
    tab.send("Page.enable"),
    tab.send("Runtime.enable"),
    tab.send("Network.enable", { maxTotalBufferSize: 1e6, maxResourceBufferSize: 5e5 }),
    tab.send("Network.setBypassServiceWorker", { bypass: !0 }),
    tab.send("Target.setAutoAttach", { autoAttach: !0, waitForDebuggerOnStart: !0, flatten: !0 }),
    tab.send("Emulation.setDeviceMetricsOverride", { width: v.width, height: v.height, deviceScaleFactor: v.scale, mobile: !!v.mobile }),
    tab.send("Emulation.setFocusEmulationEnabled", { enabled: !0 }),
    v.mobile && tab.send("Emulation.setTouchEmulationEnabled", { enabled: !0, maxTouchPoints: 5 }),
    v.cpu > 1 && tab.send("Emulation.setCPUThrottlingRate", { rate: v.cpu }),
    catchAll(),
    tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `globalThis.__ferretConfig=${JSON.stringify({ mode, epoch })};
${ferret_page_default}
delete globalThis.__ferretConfig;
//# sourceURL=ferret://page` })
  ]);
  let t0 = Date.now(), nav = await tab.send("Page.navigate", { url });
  if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`);
  let pending = () => [...net.values()].filter((r) => !r.done && Date.now() - r.since < 15e3).length, quiet = () => pending() === 0 && Date.now() - lastNet > 40, alive = async () => {
    for (let i = 0; i < 200; i++) {
      if (await tab.run('!!globalThis.__ferret && document.readyState !== "loading"').catch(() => !1)) return;
      await sleep(50);
    }
    throw new Error("The page never finished opening");
  }, run2 = { tab, net, errors, missing, loadFrames: 0 };
  run2.ready = async () => {
    await alive();
    let good = 0, seen = started, told = !route.ready;
    for (let end = Date.now() + 12e4; ; ) {
      if (Date.now() > end) throw new Error(run2.loadFrames && !told ? `The "ready" condition of the route never came true: ${route.ready}` : 'The game drew nothing for two minutes. If it needs a click to start, put the click into the route and a "ready" condition that is true before it.');
      if (!quiet()) {
        await sleep(10);
        continue;
      }
      if (mode === "live") {
        let l = await tab.run("({ d: __ferret.live().draws, n: __ferret.live().frames.length, t: " + (route.ready ? `!!(${route.ready})` : "true") + " })");
        if (l.d && l.t && Date.now() - lastNet > 500 && (l.n >= 10 || run2.took() > 4e4)) return;
        await sleep(50);
        continue;
      }
      let [f] = await tab.run("__ferret.play(1)");
      if (run2.loadFrames++, told || (told = await tab.run(`!!(${route.ready})`).catch(() => !1)), started !== seen)
        good = 0, seen = started;
      else if (told && f[2]) good++;
      else if (told && run2.loadFrames > 900 && !route.ready) break;
      if (good >= 30) break;
    }
    await tab.run("__ferret.start()");
  }, run2.took = () => Date.now() - t0;
  let total = Math.round(route.seconds * 60), at = 0, step = 0;
  return run2.length = total, run2.play = async (to = total) => {
    let out = [];
    for (; at < to; ) {
      for (; step < route.steps.length && Math.round(route.steps[step].at * 60) <= at; ) await act(tab, route.steps[step++]);
      let n = Math.min(step < route.steps.length ? Math.round(route.steps[step].at * 60) : 1 / 0, to, at + 60) - at;
      out.push(...await tab.run(`__ferret.play(${n})`)), at += n;
    }
    return out;
  }, run2.playLive = async () => {
    let t = Date.now();
    for (let s of route.steps) {
      let wait = s.at * 1e3 - (Date.now() - t);
      wait > 0 && await sleep(wait), await act(tab, s);
    }
    await sleep(Math.max(0, route.seconds * 1e3 - (Date.now() - t)));
  }, run2.picture = async () => {
    await tab.run("__ferret.settle()");
    let shot = tab.send("Page.captureScreenshot", { format: "png" }).then((r) => r.data);
    return shot.catch(() => {
    }), Promise.race([shot, sleep(2e4).then(() => {
      throw new Error("The browser gave no picture");
    })]);
  }, run2.facts = () => tab.run("__ferret.facts()"), run2.heap = async () => (await tab.send("HeapProfiler.collectGarbage"), (await tab.send("Runtime.getHeapUsage")).usedSize), run2.close = () => tab.close(), run2;
}

// src/store.mjs
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm as rm2, writeFile, access } from "node:fs/promises";
import { dirname, join as join3 } from "node:path";
var HOME = ".ferret";
async function home() {
  return await mkdir(HOME, { recursive: !0 }), await writeFile(join3(HOME, ".gitignore"), `*
`), HOME;
}
var has = (f) => access(join3(HOME, f)).then(() => !0, () => !1), load = async (f, none) => {
  try {
    return JSON.parse(await readFile(join3(HOME, f), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return none;
    throw new Error(`${join3(HOME, f)}: ${e.message}`);
  }
}, save = async (f, data) => (await home(), await mkdir(dirname(join3(HOME, f)), { recursive: !0 }), await writeFile(join3(HOME, f), typeof data == "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1)), join3(HOME, f)), drop = (...names) => Promise.all(names.map((n) => rm2(join3(HOME, n), { recursive: !0, force: !0 }))), copy = async (a, b) => {
  await rm2(join3(HOME, b), { recursive: !0, force: !0 }), await cp(join3(HOME, a), join3(HOME, b), { recursive: !0 });
};
function recorder(url) {
  let files = /* @__PURE__ */ new Map(), bodies = /* @__PURE__ */ new Map();
  return {
    files,
    bodies,
    add(method, address, status, headers, body) {
      let name = createHash("sha256").update(body).digest("hex").slice(0, 24);
      bodies.set(name, body), files.set(`${method} ${address}`, { status, name, headers: headers.filter((h) => !/^(content-encoding|content-length|transfer-encoding|connection|keep-alive|set-cookie|strict-transport-security|alt-svc)$/i.test(h.name)) });
    },
    async save(dir) {
      let to = join3(await home(), dir);
      await rm2(to, { recursive: !0, force: !0 }), await mkdir(join3(to, "files"), { recursive: !0 });
      for (let [n, b] of bodies) await writeFile(join3(to, "files", n), b);
      await writeFile(join3(to, "index.json"), JSON.stringify({ url, files: [...files] }));
    }
  };
}
async function recording(dir) {
  let index = await load(`${dir}/index.json`);
  if (!index) return null;
  let files = new Map(index.files), cache = /* @__PURE__ */ new Map();
  return { url: index.url, files, async body(name) {
    let b = cache.get(name);
    return b || cache.set(name, b = (await readFile(join3(HOME, dir, "files", name))).toString("base64")), b;
  } };
}

// src/profile.mjs
import { readFile as readFile2 } from "node:fs/promises";
import { fileURLToPath } from "node:url";
var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function decodeMap(map) {
  let lines = [], src = 0, line = 0, col = 0;
  for (let l of map.mappings.split(";")) {
    let row = [], out = 0;
    for (let seg of l.split(",")) {
      if (!seg) continue;
      let n = [], v = 0, s = 0;
      for (let ch of seg) {
        let d = B64.indexOf(ch);
        v += (d & 31) << s, d & 32 ? s += 5 : (n.push(v & 1 ? -(v >> 1) : v >> 1), v = 0, s = 0);
      }
      out += n[0], n.length > 1 && (src += n[1], line += n[2], col += n[3], row.push([out, src, line]));
    }
    lines.push(row);
  }
  return (l, c) => {
    let row = lines[l];
    if (!row?.length) return null;
    let hit = row[0];
    for (let s of row) {
      if (s[0] > c) break;
      hit = s;
    }
    return { file: map.sources[hit[1]], line: hit[2] + 1 };
  };
}
async function mapFor(url, text) {
  let m = text?.match(/\/\/[#@] sourceMappingURL=(\S+)\s*$/);
  if (!m) return null;
  try {
    let where = new URL(m[1], url), raw = where.protocol === "data:" ? Buffer.from(m[1].slice(m[1].indexOf(",") + 1), m[1].includes(";base64") ? "base64" : "utf8").toString() : where.protocol === "file:" ? await readFile2(fileURLToPath(where), "utf8") : await (await fetch(where, { signal: AbortSignal.timeout(5e3) })).text();
    return decodeMap(JSON.parse(raw));
  } catch {
    return null;
  }
}
var LIBRARY = /node_modules|\/(deps|vendor|libs?)\/|three(\.core|\.module|\.webgpu)?(\.min)?\.js|phaser|pixi|babylon|playcanvas|cannon|rapier|ammo|matter/i, short = (u) => {
  try {
    let p = new URL(u, "http://x/");
    return decodeURIComponent(p.pathname).replace(/^\//, "") || "page";
  } catch {
    return u;
  }
}, PARTS = [["kimpact (physics)", /(^|\/)(kimpact|crashsmith)\/|rapier|gen3d/i], ["ruckus (people, police)", /(^|\/)ruckus\//i], ["cobblecat (map)", /(^|\/)(cobblecat|streetsmith)\/|(^|\/)(city|mood)\.js$/i], ["ferret (sectors)", /(^|\/)ferret\/(web\/)?[a-z]+\.js$/i], ["three.js (drawing)", /(^|\/)three([./]|$)|(^|\/)three\.\w+(\.min)?\.js/i]], partOf = (file) => PARTS.find(([, r]) => r.test(file))?.[0];
async function functions(nodes, weights, textOf) {
  let byId = new Map(nodes.map((n) => [n.id, n])), up = /* @__PURE__ */ new Map(), maps = /* @__PURE__ */ new Map();
  for (let n of nodes) for (let c of n.children ?? []) up.set(typeof c == "object" ? c.id : c, n.id);
  let ours = (n) => n.callFrame.url.startsWith("ferret:") || !n.callFrame.url || n.callFrame.url.startsWith("native"), here = process.cwd().replace(/\\/g, "/").replace(/^\//, "") + "/", place = async (f) => {
    maps.has(f.url) || maps.set(f.url, await mapFor(f.url, textOf(f.url)));
    let at = maps.get(f.url)?.(f.lineNumber, f.columnNumber);
    return at ? { file: at.file.replace(/^(\.\.\/)+/, "").replace(/^webpack:\/\/\/?/, "").replace(here, ""), line: at.line } : { file: short(f.url), line: f.lineNumber + 1 };
  }, out = /* @__PURE__ */ new Map(), parts = /* @__PURE__ */ new Map(), files = /* @__PURE__ */ new Map(), garbage = 0;
  for (let n of nodes) {
    let f = n.callFrame, k = `${f.url}:${f.lineNumber}:${f.columnNumber}`;
    !ours(n) && !files.has(k) && files.set(k, f.url.startsWith("wasm:") ? "" : (await place(f)).file);
  }
  for (let [id, w] of weights) {
    let n = byId.get(id);
    if (!n) continue;
    if (n.callFrame.functionName === "(garbage collector)") {
      garbage += w;
      continue;
    }
    for (; n && ours(n); ) n = byId.get(up.get(n.id));
    if (!n) continue;
    let part = null;
    for (let m = n; m; m = byId.get(up.get(m.id))) {
      if (ours(m)) continue;
      let f = m.callFrame, p = partOf(files.get(`${f.url}:${f.lineNumber}:${f.columnNumber}`));
      if (p && (!part || part.startsWith("three")) && (part = p), part && !part.startsWith("three")) break;
    }
    part ??= "the game itself", parts.set(part, (parts.get(part) ?? 0) + w);
    let seen = /* @__PURE__ */ new Set(), self2 = !0;
    for (let m = n; m; m = byId.get(up.get(m.id))) {
      if (ours(m)) continue;
      let f = m.callFrame, k = `${f.url}:${f.lineNumber}:${f.columnNumber}`;
      if (seen.has(k)) {
        self2 = !1;
        continue;
      }
      seen.add(k);
      let r = out.get(k) ?? { name: f.functionName || "(unnamed)", f, self: 0, total: 0 };
      r.total += w, self2 && (r.self += w), out.set(k, r), self2 = !1;
    }
  }
  let list = [...out.values()].sort((a, b) => b.self - a.self), keep2 = /* @__PURE__ */ new Set([...list.slice(0, 30), ...[...list].sort((a, b) => b.total - a.total).slice(0, 30)]), done = [];
  for (let r of keep2) {
    let p = await place(r.f);
    done.push({ name: r.name, self: r.self, total: r.total, at: `${p.file}:${p.line}`, library: LIBRARY.test(p.file) });
  }
  return { list: done, garbage, parts: [...parts].map(([name, time]) => ({ name, time })).sort((a, b) => b.time - a.time) };
}
var cpuWeights = (p) => {
  let w = /* @__PURE__ */ new Map();
  return p.samples.forEach((id, i) => w.set(id, (w.get(id) ?? 0) + (p.timeDeltas[i + 1] ?? 0) / 1e3)), w;
};
function heapNodes(head) {
  let nodes = [], w = /* @__PURE__ */ new Map(), walk = (n) => {
    nodes.push(n), n.selfSize && w.set(n.id, n.selfSize), n.children.forEach(walk);
  };
  return walk(head), { nodes, weights: w };
}

// src/words.mjs
var ms = (v) => `${Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)} ms`, mb = (v) => v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB` : `${Math.round(v / 1e3)} kB`, num = (v) => Math.round(v).toString().replace(/\B(?=(\d{3})+$)/g, " "), pct = (v) => `${Math.round(v * 100)}%`, median = (a) => {
  let s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : 0;
}, mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1), share = (a, p) => {
  let s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
}, software = (card) => /swiftshader|llvmpipe|basic render|software/i.test(card);

// src/hunt.mjs
async function hunt(browser, game, say) {
  let { url, view, route, epoch, spots: wanted, seconds } = game, result = { url, when: (/* @__PURE__ */ new Date()).toISOString(), view, route: route.seconds };
  say("1/3  Playing normally: loading and real frame rate");
  let run2 = await open(browser, { url, mode: "live", view, route, epoch });
  try {
    await run2.ready();
    let ready = run2.took(), before = (await run2.tab.run("__ferret.live()")).frames.length;
    await run2.playLive();
    let { first, frames: frames2 } = await run2.tab.run("__ferret.live()"), part = frames2.slice(before + 1), gaps = part.slice(1).map((f, i) => f[0] - part[i][0]).filter((g) => g > 0), files = [...run2.net.values()].filter((r) => r.done && r.status < 400), from2 = Math.min(...files.map((f) => f.at));
    result.lost = [...run2.net.values()].filter((r) => r.status >= 400 && !/favicon\.ico/.test(r.url)).map((r) => r.url), result.live = { firstPicture: first, ready, fps: gaps.length > 5 ? 1e3 / median(gaps) : part.length / route.seconds, low: gaps.length > 5 ? 1e3 / share(gaps, 0.99) : 0, stutters: gaps.filter((g) => g > Math.max(50, median(gaps) * 2.5)).length, seconds: route.seconds, errors: run2.errors }, result.load = { bytes: files.reduce((s, f) => s + f.bytes, 0), files: files.length, biggest: files.sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((f) => ({ url: f.url, bytes: f.bytes, from: (f.at - from2) * 1e3, took: (f.end - f.at) * 1e3 })) };
  } finally {
    await run2.close();
  }
  say("2/3  Playing the same route frame by frame: scripts, memory, recording the files");
  let record = recorder(url), frames, facts;
  run2 = await open(browser, { url, view, route, epoch, record });
  try {
    await run2.ready();
    let { tab } = run2, half = Math.floor(run2.length / 2), marks = [], mark = async () => {
      let f = await run2.facts();
      marks.push({ heap: await run2.heap(), graphics: f.textureBytes + f.otherBytes, things: f.textures + f.others, files: run2.net.size });
    };
    await tab.send("Profiler.enable"), await tab.send("Profiler.setSamplingInterval", { interval: 250 }), frames = await run2.play(Math.min(30, run2.length)), await mark(), await tab.send("HeapProfiler.startSampling", { samplingInterval: 32768, includeObjectsCollectedByMajorGC: !0, includeObjectsCollectedByMinorGC: !0 }), await tab.send("Profiler.start");
    let a = frames.length;
    frames.push(...await run2.play(half)), await mark(), frames.push(...await run2.play());
    let cpu = (await tab.send("Profiler.stop")).profile, heap = (await tab.send("HeapProfiler.stopSampling")).profile;
    await mark();
    let n = frames.length - a, text = (u) => {
      let f = record.files.get(`GET ${u}`);
      return f ? record.bodies.get(f.name).toString("utf8") : null;
    }, scripts = await functions(cpu.nodes, cpuWeights(cpu), text), h = heapNodes(heap.head), made = await functions(h.nodes, h.weights, text);
    result.scripts = { perFrame: mean(frames.slice(a).map((f) => f[0])), garbage: scripts.garbage / n, parts: scripts.parts.map((p) => ({ ...p, time: p.time / n })), functions: scripts.list.map((f) => ({ ...f, self: f.self / n, total: f.total / n })), allocated: [...h.weights.values()].reduce((x, y) => x + y, 0) / n, makers: made.list.map((f) => ({ ...f, self: f.self / n, total: f.total / n })).sort((x, y) => y.self - x.self).slice(0, 6) }, facts = await run2.facts();
    let steps = [half - 30, run2.length - half].map((f) => f / 60), growing = (k) => {
      let [p, q, r] = marks.map((m) => m[k]), a2 = (q - p) / steps[0], b = (r - q) / steps[1];
      return a2 > 0 && b > a2 / 3 && r - p > (k === "things" ? 10 : 1e5) ? b : 0;
    }, much = (v) => v > 1e5 ? v : 0;
    result.memory = { heap: marks.at(-1).heap, heapPerSecond: much(growing("heap")), graphicsPerSecond: growing("graphics"), thingsPerSecond: growing("things"), loading: marks.at(-1).files > marks[0].files }, result.facts = facts, result.errors = run2.errors;
    let plain = /\.(m?js|json|css|svg|wasm|glb|gltf|bin|obj|fbx|txt|html?)(\?|$)/i;
    result.load.packed = [...record.files].map(([k, f]) => {
      let body = record.bodies.get(f.name), live = [...run2.net.values()].find((r) => k === `GET ${r.url}`);
      return plain.test(k) && !live?.encoding && body.length > 6e4 ? { url: k.slice(4), bytes: body.length, gzip: gzipSync(body).length } : null;
    }).filter((f) => f && f.gzip < f.bytes * 0.85).sort((x, y) => y.bytes - y.gzip - (x.bytes - x.gzip)).slice(0, 6);
  } finally {
    await run2.close();
  }
  let total = frames.map((f) => f[1]), smooth = total.map((_, i) => median(total.slice(Math.max(0, i - 4), i + 5)));
  result.frames = { median: median(total), slow: share(total, 0.99), worst: Math.max(...total), draws: median(frames.map((f) => f[2])), triangles: median(frames.map((f) => f[3])), programs: median(frames.map((f) => f[6])), uniforms: median(frames.map((f) => f[7])), stalls: mean(frames.map((f) => f[5])) }, await record.save("now"), await copy("now", "before"), await has("first/index.json") || await copy("now", "first"), say("3/3  Trying things in the running game");
  let spots = /* @__PURE__ */ new Set([smooth.indexOf(Math.max(...smooth.slice(Math.min(30, frames.length >> 2))))]);
  for (let at of [0.15, 0.85, 0.5, 0.33, 0.67]) {
    if (spots.size >= wanted) break;
    let f = Math.round(at * frames.length);
    [...spots].every((s) => Math.abs(s - f) > frames.length * 0.1) && spots.add(f);
  }
  run2 = await open(browser, { url, view, route, epoch, replay: await recording("before") });
  let seen = [];
  try {
    await run2.ready();
    for (let at of [...spots].sort((a, b) => a - b)) {
      await run2.play(at), await run2.picture().then((p) => save(`spots/${at}.png`, Buffer.from(p, "base64"))).catch(() => {
      });
      let s = await run2.tab.run(`__ferret.survey({ seconds: ${seconds} })`);
      say(`     at ${(at / 60).toFixed(1)} s: ${s.nothing ? "nothing was drawn" : `${s.trials.length} trials`}`), s.nothing || seen.push({ at: at / 60, ...s });
    }
  } finally {
    await run2.close();
  }
  return result.spots = seen.map(({ trials, textures, models, ...s }) => s), Object.assign(result, together(seen)), result;
}
function together(seen) {
  let trials = /* @__PURE__ */ new Map(), textures = /* @__PURE__ */ new Map(), models = /* @__PURE__ */ new Map();
  for (let s of seen) {
    for (let t of s.trials) {
      let k = `${t.id.replace(/^(object|pass)-.*/, "$1")}|${t.title}`, r = trials.get(k) ?? { ...t, gains: [], same: !0, spots: 0 };
      r.gains.push({ at: s.at, gain: t.gain, error: t.error, sure: t.sure, share: t.gain / s.base }), r.spots++, (t.picture && !t.picture.same || t.assume === "moving") && (r.same = !1), (t.objects ?? 0) > (r.objects ?? 0) && (r.what = t.what, r.objects = t.objects, r.into = t.into), trials.set(k, r);
    }
    for (let t of s.textures) {
      let r = textures.get(t.id) ?? { ...t };
      r.level = Math.min(r.level, t.level), t.name && (r.name = t.name), textures.set(t.id, r);
    }
    for (let m of s.models) {
      let k = `${m.name}|${m.triangles}`, r = models.get(k) ?? { ...m };
      r.share = Math.max(r.share, m.share), models.set(k, r);
    }
  }
  return { trials: [...trials.values()].map(({ gain, error, sure, picture, ...t }) => ({ ...t, gain: mean(t.gains.map((g) => g.gain)) * t.spots / seen.length, share: mean(t.gains.map((g) => g.share)) * t.spots / seen.length, sure: t.gains.some((g) => g.sure) })).sort((a, b) => b.gain - a.gain), textures: [...textures.values()].filter((t) => t.level).sort((a, b) => b.bytes - a.bytes), models: [...models.values()].filter((m) => m.share < 1) };
}

// src/check.mjs
async function once(browser, game, extra, pictures) {
  let run2 = await open(browser, { ...game, ...extra });
  try {
    await run2.ready();
    let frames = [], shots = [], stops = pictures ? [0.1, 0.4, 0.7, 1] : [1];
    for (let s of stops)
      frames.push(...await run2.play(Math.round(run2.length * s))), pictures && shots.push(await run2.picture());
    let facts = await run2.facts(), t = frames.map((f) => f[1]);
    return { mean: mean(t), median: median(t), slow: share(t, 0.99), script: mean(frames.map((f) => f[0])), draws: mean(frames.map((f) => f[2])), triangles: mean(frames.map((f) => f[3])), graphics: facts.textureBytes + facts.otherBytes, heap: await run2.heap(), errors: run2.errors, missing: [...run2.missing].filter((u) => !/favicon\.ico/.test(u)).length, shots, facts, frames: t };
  } finally {
    await run2.close();
  }
}
async function comparePictures(browser, pairs) {
  let tab = await browser.tab();
  try {
    await tab.send("Page.enable"), await tab.run(`globalThis.__ferretCompare = true; ${ferret_page_default}; 0`);
    let out = [];
    for (let [a, b, sheet] of pairs) out.push(await tab.run(`(async () => {
      const load = async s => { const i = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), c = new OffscreenCanvas(i.width, i.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); return { i, w: i.width, h: i.height, d: g.getImageData(0, 0, i.width, i.height).data } }
      const [a, b] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})])
      const r = a.w === b.w && a.h === b.h ? __ferretDiff.difference(a.d, b.d, a.w, a.h) : { changed: 1, worst: 255, x: 0, y: 0 }
      if (!${!!sheet}) return r
      const k = Math.min(1, 800 / a.w), w = Math.round(a.w * k), h = Math.round(a.h * k), c = new OffscreenCanvas(w * 2 + 8, h), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, h); g.drawImage(a.i, 0, 0, w, h); g.drawImage(b.i, w + 8, 0, w, h)
      if (r.worst > 6) { g.strokeStyle = '#ff2d55'; g.lineWidth = 3; for (const o of [0, w + 8]) g.strokeRect(o + r.x * k - 30, r.y * k - 30, 60, 60) }
      const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); r.sheet = btoa(s); return r
    })()`));
    return out;
  } finally {
    await tab.close();
  }
}
async function check(browser, game, say, { from: from2 = "before" } = {}) {
  let old = await recording(from2);
  if (!old) throw new Error("There is nothing to compare with yet. Run hunt first, then change the game.");
  let A3 = [], B3 = [], record = recorder(game.url), before = { url: old.url, replay: old };
  say("Before and after take turns:");
  let a = async (p) => {
    A3.push(await once(browser, game, before, p)), say(`  before  ${ms(A3.at(-1).mean)} per frame`);
  }, after = { record }, b = async (p) => {
    if (B3.push(await once(browser, game, after, p)), after.record) {
      await record.save("after");
      let r = await recording("after");
      after = { url: r.url, replay: r };
    }
    say(`  after   ${ms(B3.at(-1).mean)} per frame`);
  };
  await a(!0), await b(!0), await b(!1), await a(!0);
  for (let i = 0; i < 2; i++) {
    let s = stats(A3, B3)("mean");
    if (Math.abs(s.change) > s.noise * 1.5 || s.noise < 0.03) break;
    await a(!1), await b(!1);
  }
  let download = { before: await (async (files) => {
    let m = /* @__PURE__ */ new Set(), n = 0;
    for (let f of files.values()) m.has(f.name) || (m.add(f.name), n += Buffer.from(await old.body(f.name), "base64").length);
    return n;
  })(old.files), after: [...record.bodies.values()].reduce((s, x) => s + x.length, 0) };
  return download.change = download.after / download.before - 1, judge(browser, A3, B3, download);
}
var stats = (A3, B3) => (k) => {
  let x = A3.map((r) => r[k]), y = B3.map((r) => r[k]), p = median(x), q = median(y), noise = Math.max((Math.max(...x) - Math.min(...x)) / p, (Math.max(...y) - Math.min(...y)) / q, 0.01) || 0.01;
  return { before: p, after: q, change: p ? q / p - 1 : 0, noise };
};
async function judge(browser, A3, B3, download = null) {
  let stat3 = stats(A3, B3), time = stat3("mean"), slow = stat3("slow"), script = stat3("script"), clear2 = (s, least = 0.03) => Math.abs(s.change) > Math.max(least, s.noise) ? Math.sign(s.change) : 0, exact = { draws: stat3("draws"), triangles: stat3("triangles"), graphics: stat3("graphics") }, calm = await comparePictures(browser, A3[0].shots.map((s, i) => [s, A3[1].shots[i]])), pics = await comparePictures(browser, A3[0].shots.map((s, i) => [s, B3[0].shots[i], !0])), sheets = [], picture = "same";
  for (let [i, p] of pics.entries()) {
    let n = calm[i];
    p.same = p.worst <= Math.max(6, n.worst * 1.3 + 2) && p.changed <= n.changed + 15e-4, sheets.push(await save(`check/${i + 1}.jpg`, Buffer.from(p.sheet, "base64"))), delete p.sheet, p.same || (picture = "changed");
  }
  let restless = calm.some((n) => n.worst > 12), faster = clear2(time) < 0, slower = clear2(time) > 0 || clear2(slow, 0.15) > 0 && !(clear2(time) < 0), lighter2 = [exact.graphics.change, download?.change ?? 0].some((c) => c < -0.03), heavier = [exact.graphics.change, download?.change ?? 0].some((c) => c > 0.1), broken = B3[0].errors.filter((e) => !A3[0].errors.includes(e));
  return { verdict: broken.length || slower && !lighter2 ? "UNDO" : slower || heavier && faster ? "TRADE" : !faster && !lighter2 ? "UNDO" : picture === "changed" ? "LOOK" : "KEEP", time, slow, script, exact, download, picture, pictures: pics, restless, broken, sheets, missing: A3[0].missing, card: B3[0].facts.card, runs: A3.length + B3.length };
}
function explain(c) {
  let out = [], row = (n, s, f) => out.push(`- ${n}: ${f(s.before)} -> ${f(s.after)} (${s.change > 0 ? "+" : ""}${pct(s.change)}${s.noise !== void 0 && Math.abs(s.change) <= Math.max(0.03, s.noise) ? ", within noise" : ""})`), why = { KEEP: "It helps and the picture is the same.", LOOK: "It helps, but the picture changed. Look at the pictures below before keeping it.", TRADE: "One thing got better and another got worse. Decide by the numbers.", UNDO: c.broken.length ? "The game now reports errors." : c.time.change > c.time.noise ? "It got slower." : "No gain that could be measured. Undo it, simpler code is worth more." };
  out.push(`${c.verdict}. ${why[c.verdict]}`), row("Work per frame", c.time, ms), row("Slowest 1% of frames", c.slow, ms), c.script.before && row("Scripts", c.script, ms), row("Draws", c.exact.draws, num), row("Triangles", c.exact.triangles, num), row("Graphics memory", c.exact.graphics, mb), c.download && row("Files", c.download, mb), out.push(`- Picture: ${c.picture === "same" ? "the same at 4 places" : `changed at ${c.pictures.map((p, i) => p.same ? 0 : i + 1).filter(Boolean).join(", ")} of 4`}. Before left, after right: ${c.sheets.join(", ")}`), c.restless && out.push("- Even two runs of the old version look different here, so the picture check is weak. Look at the pictures yourself.");
  for (let e of c.broken) out.push(`- New error: ${e}`);
  return c.missing && out.push(`- ${c.missing} files of the old version were not in the recording and came from the network.`), software(c.card) && out.push("- Measured without a real graphics card: drawing counts for too much here."), out.join(`
`);
}

// src/report.mjs
var range = (t) => {
  let g = t.gains.map((x) => x.gain);
  return g.length > 1 && Math.max(...g) - Math.min(...g) > Math.abs(t.gain) * 0.4 ? `, ${ms(Math.min(...g))} to ${ms(Math.max(...g))} by spot` : "";
}, cut = (s, n = 90) => s.length > n ? `\u2026${s.slice(-n)}` : s;
function detail(t) {
  let w = t.what ?? [];
  return t.id === "instancing" || t.id === "merging" ? [`${num(t.objects)} objects become ${t.into} draws`, ...w.map((g) => `${g.name}: ${g.objects} objects${g.geometries > 1 ? `, ${g.geometries} identical copies of the geometry` : ""}${g.materials > 1 ? `, ${g.materials} identical copies of the material` : ""}${g.moving ? `, ${g.moving} of them move` : ""}`)] : t.id === "own-material" ? w.map((m) => `${m.name}: used by ${m.uses} objects`) : t.id === "still-shadows" ? w.map((g) => `${g.lights} light${g.lights > 1 ? "s" : ""} with shadow maps ${g.sizes}, ${g.casters} casters, ${g.moving ? `${g.moving} moved on the route (${g.movers}). Shadows can only rest while nothing moves` : "none moved on the route"}`) : t.id === "hidden" && w[0]?.of ? [`${w[0].draws} of ${w[0].of} draws${w[0].inShadowPass ? `, ${w[0].inShadowPass} of them in the shadow pass` : ""}, ${num(w[0].triangles)} triangles`, ...w[0].names.length ? [`Mostly: ${w[0].names.join(", ")}`] : []] : t.id === "lighter" ? w.map((m) => `${m.name}: ${num(m.triangles)} triangles, ${num(m.enough)} look the same${m.copies > 1 ? `, used ${m.copies} times` : ""}`) : t.id === "fit" ? w.map((p) => `${cut(p.name || "picture")} is ${p.size}, shown as ${p.shown} (${cut(p.at, 70)})`) : w.map((d) => [d.draws && `${num(d.draws)} draws`, d.shadowDraws && `${num(d.shadowDraws)} of them for shadows`, d.triangles && `${num(d.triangles)} triangles`, d.at && `from ${cut(d.at, 100)}`].filter(Boolean).join(", ")).filter(Boolean);
}
function report(r) {
  let out = [], line = (s = "") => out.push(s), item = (s, more = []) => {
    line(`- ${s}`), more.forEach((m2) => line(`    ${m2}`));
  }, f = r.facts, slow = software(f.card);
  line(`GAME  ${r.url}  ${f.kind} ${f.w}x${f.h}${f.three ? `, three.js r${f.three.version}` : ""}${r.view.cpu > 1 ? `, phone view with a ${r.view.cpu} times slower processor` : ""}`), line(`Graphics card: ${f.card || "unknown"}${slow ? ". This is no real card: drawing is far too slow here, so judge pixels and effects on a real one. Counts, pictures and script times hold." : ""}`), (r.errors.length || r.live.errors.length) && item(`The game reports errors: ${cut([...r.errors, ...r.live.errors][0], 200)}`), line(), line("WHAT THE PLAYER GETS"), item(`${r.live.fps.toFixed(0)} frames per second, slowest 1%: ${r.live.low.toFixed(0)}, ${r.live.stutters} stutters in ${r.live.seconds} s`), item(`Work per frame: ${ms(r.frames.median)}, slowest 1%: ${ms(r.frames.slow)}. For 60 frames per second it must stay under 16.7 ms`), item(`${num(r.frames.draws)} draws, ${num(r.frames.triangles)} triangles, ${num(r.frames.programs)} shader changes, ${mb(f.textureBytes + f.otherBytes)} graphics memory (textures ${mb(f.textureBytes)}), ${mb(r.memory.heap)} script memory`), item(`Load: ${mb(r.load.bytes)} in ${r.load.files} files, first picture after ${(r.live.firstPicture / 1e3).toFixed(1)} s on this computer. Download alone takes ${(r.load.bytes * 8 / 2e7).toFixed(1)} s at 20 Mbit/s`);
  let cures = r.trials.filter((t) => t.kind === "cure" && t.same && t.sure && t.gain > 0), changed = r.trials.filter((t) => t.kind === "cure" && !t.same && t.sure && t.gain > 0), useless = r.trials.filter((t) => t.kind === "cure" && !(t.sure && t.gain > 0));
  line(), line("CURES THAT WORKED (tried in the running game, picture unchanged)"), cures.length || line("- none");
  for (let t of cures) item(`${t.title}: saves ${ms(t.gain)} of every frame (${pct(t.share)}${range(t)})`, detail(t));
  if (r.textures.length) {
    let saved = r.textures.reduce((s, t) => s + t.bytes * (1 - 1 / 4 ** t.level), 0);
    item(`Smaller textures: ${mb(saved)} less graphics memory`, r.textures.slice(0, 10).map((t) => `${t.name || `texture made at ${cut(t.from, 70)}`}: ${t.w}x${t.h}, ${t.w >> t.level}x${t.h >> t.level} looks the same`));
  }
  if ((r.textures.length || cures.some((t) => t.id === "lighter")) && line(`  Judged at ${f.w}x${f.h} on this route. On a bigger screen or closer up, more detail may be needed.`), f.idle.length && item(`${f.idle.length} ${f.idle.length > 1 ? "textures were" : "texture was"} loaded but never shown on this route: ${mb(f.idle.reduce((s, t) => s + t.bytes, 0))}`, f.idle.slice(0, 5).map((t) => `${t.w}x${t.h} from ${cut(t.from, 90)}`)), changed.length) {
    line(), line("FASTER, BUT THE PICTURE CHANGED OR COULD NOT BE JUDGED");
    for (let t of changed) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)})`, detail(t));
  }
  if (useless.length) {
    line(), line("NOT WORTH IT (tried, no clear gain)");
    for (let t of useless) item(`${t.title}${t.objects ? ` (${num(t.objects)})` : ""}`);
  }
  line(), line("WHERE THE TIME GOES (time saved when this part is left out; parts overlap)"), item(`The game's own scripts, with the drawing calls they make: ${ms(r.scripts.perFrame)} per frame`);
  let costs = r.trials.filter((t) => t.kind === "cost" && t.sure && t.gain > 0 && (t.share > 0.03 || t.id === "drawing")).slice(0, 14);
  for (let t of costs) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)}${range(t)})${detail(t).length === 1 ? `, ${detail(t)[0]}` : ""}`, detail(t).length > 1 ? detail(t) : []);
  line(), line("SCRIPTS (per frame; own time includes browser calls made directly)"), r.scripts.parts?.length > 2 && item(`By part: ${r.scripts.parts.filter((p) => p.time > 0.02).map((p) => `${p.name} ${ms(p.time)}`).join(", ")}`);
  let own = r.scripts.functions.filter((x) => x.self > 0.02).sort((a, b) => b.self - a.self).slice(0, 8), game = r.scripts.functions.filter((x) => !x.library && x.total > 0.05).sort((a, b) => b.total - a.total).slice(0, 8);
  for (let x of own) item(`${x.name}  ${cut(x.at)}: own ${ms(x.self)}, with everything it calls ${ms(x.total)}${x.library ? " (library)" : ""}`);
  let rest = game.filter((x) => !own.includes(x));
  rest.length && line(`- Also long with everything they call: ${rest.map((x) => `${x.name} ${cut(x.at, 60)} ${ms(x.total)}`).join("; ")}`), (r.scripts.allocated > 2e4 || r.scripts.garbage > 0.2) && item(`${mb(r.scripts.allocated)} of new objects per frame, clearing them takes ${ms(r.scripts.garbage)}`, r.scripts.makers.slice(0, 4).map((x) => `${x.name}  ${cut(x.at)}: ${mb(x.self)}`));
  let waits = f.stalls.filter((s) => s.ms / f.frames > 0.05);
  waits.length && item("Scripts wait for the graphics card", waits.map((s) => `${s.name} ${num(s.n)} times, ${ms(s.ms)} in total: ${cut(s.from, 100)}`));
  let h = f.hitches.filter((x) => x.ms > 4), m = r.memory;
  if (h.length || m.heapPerSecond || m.graphicsPerSecond || m.thingsPerSecond) {
    line(), line("STUTTERS AND MEMORY");
    let by = /* @__PURE__ */ new Map();
    for (let x of h) {
      let k = `${x.what}|${x.from}`, s = by.get(k) ?? { ...x, n: 0, sum: 0, top: 0 };
      s.n++, s.sum += x.ms, s.top = Math.max(s.top, x.ms), by.set(k, s);
    }
    for (let s of [...by.values()].sort((a, b) => b.sum - a.sum).slice(0, 5)) item(`${s.what} during play${s.size ? ` (${s.size})` : ""}: ${s.n} times, up to ${ms(s.top)}, ${cut(s.from, 100)}`);
    m.heapPerSecond && item(`Script memory kept growing after cleaning: ${mb(m.heapPerSecond)} per second`), (m.graphicsPerSecond || m.thingsPerSecond) && item(`Graphics memory kept growing: ${mb(m.graphicsPerSecond)} and ${m.thingsPerSecond.toFixed(1)} textures or buffers per second. ${m.loading ? "The game was still loading files during this time, so stand still for a while on the route before you call it a leak" : "Something is made again and again and never freed"}`);
  }
  line(), line("LOADING"), r.lost.length && item(`Not found: ${r.lost.slice(0, 5).map((u) => cut(u)).join(", ")}`);
  for (let x of r.load.biggest.slice(0, 5)) item(`${cut(x.url)}: ${mb(x.bytes)}`);
  r.load.packed?.length && item(`Sent without compression. With gzip on the host: ${r.load.packed.map((p) => `${cut(p.url, 50)} ${mb(p.bytes)} to ${mb(p.gzip)}`).join("; ")}`), f.shaderMs > 100 && item(`Building ${f.shaders} shaders took ${ms(f.shaderMs)}`);
  let bad = r.spots.filter((s) => s.restless);
  bad.length && (line(), line(`Note: at ${bad.map((s) => `${s.at.toFixed(1)} s`).join(", ")} the picture changes by itself from frame to frame, so cures could not be judged by their picture there. Times still count.`));
  let failed = [...new Set(r.spots.flatMap((s) => s.failed))];
  return failed.length && line(`Could not be tried: ${failed.slice(0, 6).join("; ")}`), out.join(`
`);
}

// src/godot.mjs
import { spawn as spawn2, execFileSync as execFileSync2 } from "node:child_process";
import { constants, existsSync as existsSync2 } from "node:fs";
import { cp as cp2, mkdir as mkdir2, readdir, readFile as readFile3, rm as rm3, stat as stat2, writeFile as writeFile2 } from "node:fs/promises";
import { homedir } from "node:os";
import { join as join4, resolve } from "node:path";

// text:ferret-godot
var ferret_godot_default = `# ferret in a Godot 4 game. Runs the project's main scene, measures it and tries cures while it runs.
# Started from outside with --script, so nothing is added to the project.
extends SceneTree

var job := {}
var out := {"frames": [], "trials": [], "failed": [], "pictures": []}
var last := 0
var pairs := 5
var base := 0.0
var noise := {"small": 0.0, "mean": 0.0}

func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	job = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	seed(20011)
	var scene: String = job.get("scene", "")
	if scene == "": scene = ProjectSettings.get_setting("application/run/main_scene", "")
	if scene == "" or change_scene_to_file(scene) != OK:
		out["error"] = "The project has no main scene that can be opened"
		finish()
		return
	work()

func finish() -> void:
	var f := FileAccess.open(job["out"], FileAccess.WRITE)
	f.store_string(JSON.stringify(out))
	f.close()
	quit()

func work() -> void:
	for i in 20: await process_frame
	out["engine"] = Engine.get_version_info()["string"]
	out["card"] = RenderingServer.get_video_adapter_name()
	out["renderer"] = RenderingServer.get_current_rendering_method()
	var size := root.get_texture().get_size()
	out["w"] = size.x
	out["h"] = size.y
	var total := int(job["seconds"] * 60)
	var stops := []
	for p in job["stops"]: stops.append(int(total * p))
	out["start"] = marks()
	last = Time.get_ticks_usec()
	for i in total:
		act(i)
		await process_frame
		var now := Time.get_ticks_usec()
		out["frames"].append([(now - last) / 1000.0, Performance.get_monitor(Performance.TIME_PROCESS) * 1000.0, Performance.get_monitor(Performance.TIME_PHYSICS_PROCESS) * 1000.0, Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME)])
		if i == total / 2: out["middle"] = marks()
		if i + 1 in stops:
			await RenderingServer.frame_post_draw
			var file: String = job["dir"].path_join("%s-%d.png" % [job["name"], out["pictures"].size() + 1])
			root.get_texture().get_image().save_png(file)
			out["pictures"].append(file)
		last = Time.get_ticks_usec()
	out["end"] = marks()
	if job["try"]: await tries()
	finish()

func marks() -> Dictionary:
	return {"nodes": Performance.get_monitor(Performance.OBJECT_NODE_COUNT), "orphans": Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT), "objects": Performance.get_monitor(Performance.OBJECT_COUNT), "memory": Performance.get_monitor(Performance.MEMORY_STATIC), "graphics": Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED), "textures": Performance.get_monitor(Performance.RENDER_TEXTURE_MEM_USED)}

# ---- what the player does

func act(frame: int) -> void:
	for s in job["steps"]:
		if int(round(s["at"] * 60)) != frame: continue
		for k in ["down", "up", "press"]:
			if s.has(k):
				if k != "up": key(s[k], true)
				if k != "down": key(s[k], false)
		if s.has("action"): Input.action_press(s["action"])
		if s.has("release"): Input.action_release(s["release"])
		if s.has("look"):
			var m := InputEventMouseMotion.new()
			m.relative = Vector2(s["look"][0], s["look"][1])
			m.position = root.get_visible_rect().size / 2
			Input.parse_input_event(m)
		if s.has("click"):
			for on in [true, false]:
				var b := InputEventMouseButton.new()
				b.button_index = MOUSE_BUTTON_LEFT
				b.pressed = on
				b.position = Vector2(s["click"][0], s["click"][1])
				b.global_position = b.position
				Input.parse_input_event(b)

func key(code: String, on: bool) -> void:
	var e := InputEventKey.new()
	var n := code.trim_prefix("Key").trim_prefix("Digit").trim_prefix("Arrow").replace("ShiftLeft", "Shift").replace("ControlLeft", "Ctrl")
	e.keycode = OS.find_keycode_from_string(n)
	e.physical_keycode = e.keycode
	e.pressed = on
	Input.parse_input_event(e)

# ---- trials: the game stands still, a part is changed, the same picture is drawn again

func frames(n: int) -> float:
	var t := []
	for i in n:
		var a := Time.get_ticks_usec()
		await process_frame
		t.append((Time.get_ticks_usec() - a) / 1000.0)
	return middle(t)

func middle(t: Array) -> float:
	if t.is_empty(): return 0.0
	var s := t.duplicate()
	s.sort()
	return s[s.size() / 2] if s.size() % 2 else (s[s.size() / 2 - 1] + s[s.size() / 2]) / 2.0

func picture() -> Image:
	await RenderingServer.frame_post_draw
	var i := root.get_texture().get_image()
	i.convert(Image.FORMAT_RGB8)
	return i

# Largest difference of a patch of about 30 pixels, and the mean difference of the whole picture.
func difference(a: Image, b: Image) -> Dictionary:
	if a.get_size() != b.get_size(): return {"small": 255.0, "mean": 255.0}
	var x: Image = a.duplicate()
	var y: Image = b.duplicate()
	while x.get_width() > 48:
		x.resize(x.get_width() / 2, x.get_height() / 2, Image.INTERPOLATE_BILINEAR)
		y.resize(y.get_width() / 2, y.get_height() / 2, Image.INTERPOLATE_BILINEAR)
	return {"small": x.compute_image_metrics(y, false)["max"], "mean": a.compute_image_metrics(b, false)["mean"]}

func attempt(t: Dictionary) -> void:
	var gains := []
	var pic: Image = null
	await frames(2)
	var before := await frames(4)
	for i in pairs:
		t["begin"].call()
		await frames(3)
		var x := await frames(4)
		if i == 0 and t["kind"] == "cure": pic = await picture()
		t["end"].call()
		await frames(3)
		var after := await frames(4)
		gains.append((before + after) / 2.0 - x)
		before = after
	var gain := middle(gains)
	var off := []
	for g in gains: off.append(absf(g - gain))
	var error := 2.5 * 1.4826 * middle(off) / sqrt(gains.size())
	var r := {"id": t["id"], "kind": t["kind"], "title": t["title"], "what": t.get("what", []), "gain": gain, "error": error, "share": gain / base, "sure": absf(gain) > error and absf(gain) > base * 0.02}
	if pic:
		var d := difference(await picture(), pic)
		r["same"] = d["small"] <= maxf(6.0, noise["small"] * 1.3 + 2.0) and d["mean"] <= noise["mean"] + 0.4
		r["difference"] = d
	out["trials"].append(r)

func all(kind: String) -> Array:
	return root.find_children("*", kind, true, false)

func cost(id: String, title: String, begin: Callable, end: Callable, what := []) -> void:
	await attempt({"id": id, "kind": "cost", "title": title, "begin": begin, "end": end, "what": what})

func hide_all(id: String, title: String, nodes: Array, what := []) -> void:
	var seen := nodes.filter(func(n): return n.visible)
	if seen.is_empty(): return
	await cost(id, title, func(): seen.map(func(n): n.visible = false), func(): seen.map(func(n): n.visible = true), what)

func triangles(m: Mesh) -> int:
	var n := 0
	for i in m.get_surface_count():
		var a := m.surface_get_arrays(i)
		n += (a[Mesh.ARRAY_INDEX].size() if a[Mesh.ARRAY_INDEX] else a[Mesh.ARRAY_VERTEX].size()) / 3
	return n

func tries() -> void:
	var was := paused
	paused = true
	await frames(5)
	base = await frames(12)
	pairs = 3 if base > 80 else 5 if base > 25 else 9
	var a := await picture()
	for i in 3:
		await frames(1)
		var d := difference(a, await picture())
		noise = {"small": maxf(noise["small"], d["small"]), "mean": maxf(noise["mean"], d["mean"])}
	out["base"] = base
	out["noise"] = noise

	# Meshes that repeat, and heavy ones
	var groups := {}
	for n in all("MeshInstance3D"):
		if not n.is_visible_in_tree() or n.mesh == null or n.skin != null: continue
		var look := [n.mesh.get_rid().get_id(), n.material_override, n.material_overlay, n.cast_shadow, n.layers, n.transparency]
		for i in n.get_surface_override_material_count(): look.append(n.get_surface_override_material(i))
		var k := str(look.map(func(x): return x.get_instance_id() if x is Object else x))
		if not groups.has(k): groups[k] = []
		groups[k].append(n)
	var lists := groups.values()
	lists.sort_custom(func(x, y): return x.size() > y.size())
	var kinds := {}
	for l in lists:
		var name: String = str(l[0].name).rstrip("0123456789@_")
		if name == "": name = l[0].mesh.resource_path.get_file() if l[0].mesh.resource_path else "MeshInstance3D"
		if not kinds.has(name): kinds[name] = {"nodes": [], "triangles": 0}
		kinds[name]["nodes"].append_array(l)
		kinds[name]["triangles"] += triangles(l[0].mesh) * l.size()
	var names := kinds.keys()
	names.sort_custom(func(x, y): return kinds[x]["triangles"] > kinds[y]["triangles"])
	var top := names.slice(0, 5)
	names.sort_custom(func(x, y): return kinds[x]["nodes"].size() > kinds[y]["nodes"].size())
	for n in names.slice(0, 3): if not n in top: top.append(n)
	for n in top: await hide_all("object", n, kinds[n]["nodes"], [{"objects": kinds[n]["nodes"].size(), "triangles": kinds[n]["triangles"]}])

	var again := lists.filter(func(l): return l.size() >= 10)
	if again.size():
		var fresh := []
		for l in again.slice(0, 40):
			var mm := MultiMesh.new()
			mm.transform_format = MultiMesh.TRANSFORM_3D
			mm.mesh = l[0].mesh
			mm.instance_count = l.size()
			for i in l.size(): mm.set_instance_transform(i, l[i].global_transform)
			var node := MultiMeshInstance3D.new()
			node.multimesh = mm
			node.cast_shadow = l[0].cast_shadow
			node.layers = l[0].layers
			node.transparency = l[0].transparency
			node.material_override = l[0].material_override if l[0].material_override else l[0].get_surface_override_material(0) if l[0].get_surface_override_material_count() == 1 else null
			node.visible = false
			root.add_child(node)
			fresh.append([node, l, l.map(func(n): return n.layers)])
		var on := func():
			for f in fresh:
				f[0].visible = true
				for n in f[1]: n.layers = 0
		var off := func():
			for f in fresh:
				f[0].visible = false
				for i in f[1].size(): f[1][i].layers = f[2][i]
		await attempt({"id": "multimesh", "kind": "cure", "title": "Draw repeated meshes with one MultiMesh each", "begin": on, "end": off, "what": fresh.slice(0, 6).map(func(f): return {"name": str(f[1][0].name), "objects": f[1].size()})})
		for f in fresh: f[0].queue_free()

	# Heavy meshes without levels of detail
	var plain := []
	for l in lists:
		var m: Mesh = l[0].mesh
		if not m is ArrayMesh and not m is PrimitiveMesh or m.get_blend_shape_count() if m is ArrayMesh else false: continue
		var n := triangles(m)
		if n < 3000 or plain.size() >= 12: continue
		var has := false
		for i in m.get_surface_count(): has = has or RenderingServer.mesh_get_surface(m.get_rid(), i).get("lods", []).size() > 0
		if has: continue
		var im := ImporterMesh.new()
		for i in m.get_surface_count(): im.add_surface(Mesh.PRIMITIVE_TRIANGLES, m.surface_get_arrays(i), [], {}, m.surface_get_material(i))
		im.generate_lods(60, 25, [])
		if im.get_surface_lod_count(0) > 0: plain.append({"nodes": l, "mesh": m, "lod": im.get_mesh(), "triangles": n})
	if plain.size():
		await attempt({"id": "lods", "kind": "cure", "title": "Levels of detail for heavy meshes", "begin": func(): for p in plain: for n in p["nodes"]: n.mesh = p["lod"], "end": func(): for p in plain: for n in p["nodes"]: n.mesh = p["mesh"], "what": plain.map(func(p): return {"name": str(p["nodes"][0].name), "triangles": p["triangles"], "objects": p["nodes"].size(), "file": p["mesh"].resource_path})})

	# Light, shadow and effects
	var lights := all("Light3D").filter(func(l): return l.is_visible_in_tree())
	var casting := lights.filter(func(l): return l.shadow_enabled)
	if casting.size(): await cost("shadows", "Shadows of %d light%s" % [casting.size(), "" if casting.size() == 1 else "s"], func(): for l in casting: l.shadow_enabled = false, func(): for l in casting: l.shadow_enabled = true)
	var small := lights.filter(func(l): return not l is DirectionalLight3D)
	if small.size() > 1: await hide_all("lights", "%d point and spot lights" % small.size(), small)
	for w in all("WorldEnvironment"):
		var e: Environment = w.environment
		if e == null: continue
		for p in ["ssao_enabled", "ssil_enabled", "ssr_enabled", "sdfgi_enabled", "glow_enabled", "fog_enabled", "volumetric_fog_enabled"]:
			if e.get(p): await cost("effect", "Effect: " + p.trim_suffix("_enabled"), func(): e.set(p, false), func(): e.set(p, true))
	for p in [["msaa_3d", 0], ["use_taa", false]]:
		var v = root.get(p[0])
		if v != p[1]: await cost("effect", "Smoothing: " + p[0], func(): root.set(p[0], p[1]), func(): root.set(p[0], v))
	if root.get_camera_3d():
		var s := root.scaling_3d_scale
		await cost("pixels", "Three quarters of the 3D pixels", func(): root.scaling_3d_scale = s * 0.5, func(): root.scaling_3d_scale = s)
	for k in [["GPUParticles3D", "3D particles"], ["CPUParticles3D", "3D particles on the processor"], ["GPUParticles2D", "2D particles"], ["CPUParticles2D", "2D particles on the processor"], ["Light2D", "2D lights"], ["TileMapLayer", "Tile maps"], ["Sprite2D", "Sprites"], ["Control", "User interface"]]:
		var l := all(k[0]).filter(func(n): return n.is_visible_in_tree())
		if k[0] == "Control": l = l.filter(func(n): return not n.get_parent() is Control)
		if l.size(): await hide_all("kind", "%s (%d)" % [k[1], l.size()], l)

	# Scripts: the game runs on and one script at a time rests
	paused = was
	await frames(5)
	base = await frames(12)
	var scripts := {}
	for n in root.find_children("*", "", true, false):
		var s: Script = n.get_script()
		if s and (n.is_processing() or n.is_physics_processing()):
			if not scripts.has(s): scripts[s] = []
			scripts[s].append(n)
	var order := scripts.keys()
	order.sort_custom(func(x, y): return scripts[x].size() > scripts[y].size())
	for s in order.slice(0, 16):
		var state: Array = scripts[s].map(func(n): return [n, n.is_processing(), n.is_physics_processing()])
		var rest := func(): for n in state: if is_instance_valid(n[0]): n[0].set_process(false); n[0].set_physics_process(false)
		var wake := func(): for n in state: if is_instance_valid(n[0]): n[0].set_process(n[1]); n[0].set_physics_process(n[2])
		await cost("script", s.resource_path if s.resource_path else "script inside the scene", rest, wake, [{"objects": state.size()}])
`;

// src/godot.mjs
function find() {
  let given = process.env.FERRET_GODOT;
  if (given) {
    if (existsSync2(given)) return given;
    throw new Error(`No Godot at ${given}`);
  }
  let hit = (process.platform === "darwin" ? ["/Applications/Godot.app/Contents/MacOS/Godot", join4(homedir(), "Applications/Godot.app/Contents/MacOS/Godot")] : []).find((p) => existsSync2(p));
  if (hit) return hit;
  for (let n of ["godot4", "godot"]) try {
    return execFileSync2(process.platform === "win32" ? "where" : "which", [n], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split(/\r?\n/)[0];
  } catch {
  }
  throw new Error("Godot 4 was not found. Give its path in FERRET_GODOT.");
}
var SKIP = /* @__PURE__ */ new Set([".git", HOME, ".import"]);
async function keep(project, dir) {
  let to = resolve(await home(), dir);
  await rm3(to, { recursive: !0, force: !0 }), await mkdir2(to, { recursive: !0 });
  for (let f of await readdir(project)) SKIP.has(f) || await cp2(join4(project, f), join4(to, f), { recursive: !0, mode: constants.COPYFILE_FICLONE });
}
async function run(project, game, { name, tries = !1 }) {
  let dir = resolve(await home(), "godot");
  await mkdir2(dir, { recursive: !0 });
  let script = join4(dir, "ferret.gd"), job = join4(dir, `${name}.json`), out = join4(dir, `${name}-out.json`);
  await writeFile2(script, ferret_godot_default), await rm3(out, { force: !0 });
  let steps = game.route.steps.map((s) => ({ ...s })), more = [];
  for (let s of steps) s.action && more.push({ at: s.at + (s.for ?? 0.1), release: s.action });
  await writeFile2(job, JSON.stringify({ out, dir, name, seconds: game.route.seconds, steps: [...steps, ...more], stops: [0.1, 0.4, 0.7, 1], try: tries, scene: game.scene ?? "" }));
  let exe = find(), said = [];
  existsSync2(join4(project, ".godot")) || await new Promise((r2) => spawn2(exe, ["--headless", "--path", project, "--import"], { stdio: "ignore" }).on("exit", r2).on("error", r2));
  let child = spawn2(exe, ["--path", project, "--script", script, "--fixed-fps", "60", "--disable-vsync", "--resolution", `${game.view.width}x${game.view.height}`, "--", job], { stdio: ["ignore", "pipe", "pipe"] });
  for (let s of [child.stdout, child.stderr]) s.on("data", (d) => {
    said.length < 400 && said.push(d.toString());
  });
  let code = await new Promise((r2, no) => {
    let t2 = setTimeout(() => child.kill("SIGKILL"), 9e5);
    child.on("exit", (c) => {
      clearTimeout(t2), r2(c);
    }), child.on("error", no);
  }), errors = [...new Set(said.join("").split(`
`).filter((l) => /^(SCRIPT ERROR|ERROR):/.test(l) && !/status < 0|ObjectDB|resources? still in use|RID/.test(l)))].slice(0, 8), r = await readFile3(out, "utf8").then(JSON.parse, () => null);
  if (!r) throw new Error(`Godot stopped without a result (${code}). ${errors.join(" ") || said.join("").slice(-400)}`);
  if (r.error) throw new Error(r.error);
  let t = r.frames.map((f) => f[0]), col = (i) => median(r.frames.map((f) => f[i])), secs = game.route.seconds / 2, grow2 = (k) => {
    let a = (r.middle[k] - r.start[k]) / secs, b = (r.end[k] - r.middle[k]) / secs;
    return a > 0 && b > a / 3 ? b : 0;
  };
  return { ...r, errors, mean: mean(t), median: median(t), slow: share(t, 0.99), process: col(1), physics: col(2), draws: col(3), primitives: col(4), grow: { nodes: grow2("nodes"), orphans: grow2("orphans"), memory: grow2("memory"), graphics: grow2("graphics") } };
}
async function huntGodot(game, say) {
  say("1/2  Keeping a copy of this version"), await keep(game.target, "godot-before"), await has("godot-first/project.godot") || await keep(game.target, "godot-first"), say("2/2  Playing the route, then trying things in the running game");
  let r = await run(game.target, game, { name: "hunt", tries: !0 });
  return await save("hunt.json", r), r;
}
function reportGodot(r, game) {
  let out = [], item = (s, more = []) => {
    out.push(`- ${s}`), more.forEach((m) => out.push(`    ${m}`));
  }, line = (w) => [w.name, w.objects && `${num(w.objects)} objects`, w.triangles && `${num(w.triangles)} triangles`, w.file].filter(Boolean).join(", ");
  out.push(`GAME  ${game.target}  Godot ${r.engine}, ${r.renderer}, ${r.w}x${r.h}`, `Graphics card: ${r.card}${software(r.card) ? ". This is no real card: drawing is far too slow here, so judge pixels and effects on a real one." : ""}`);
  for (let e of r.errors) item(`The game reports: ${e.slice(0, 220)}`);
  out.push("", "WHAT THE PLAYER GETS"), item(`${ms(r.median)} per frame, slowest 1%: ${ms(r.slow)}. For 60 frames per second it must stay under 16.7 ms`), item(`Physics ${ms(r.physics)}, ${num(r.draws)} draws, ${num(r.primitives)} triangles, ${mb(r.end.graphics)} graphics memory (textures ${mb(r.end.textures)}), ${num(r.end.nodes)} nodes`);
  let good = r.trials.filter((t) => t.kind === "cure" && t.same && t.sure && t.gain > 0).sort((a, b) => b.gain - a.gain), changed = r.trials.filter((t) => t.kind === "cure" && !t.same && t.sure && t.gain > 0), none = r.trials.filter((t) => t.kind === "cure" && !(t.sure && t.gain > 0));
  out.push("", "CURES THAT WORKED (tried in the running game, picture unchanged)"), good.length || item("none");
  for (let t of good) item(`${t.title}: saves ${ms(t.gain)} of every frame (${pct(t.share)})`, t.what.map(line));
  if (changed.length) {
    out.push("", "FASTER, BUT THE PICTURE CHANGED");
    for (let t of changed) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)})`, t.what.map(line));
  }
  if (none.length) {
    out.push("", "NOT WORTH IT (tried, no clear gain)");
    for (let t of none) item(t.title);
  }
  out.push("", "WHERE THE TIME GOES (time saved when this part is left out; parts overlap)");
  let costs = r.trials.filter((t) => t.kind === "cost" && t.sure && t.gain > 0).sort((a, b) => b.gain - a.gain);
  costs.length || item("nothing stands out");
  for (let t of costs) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)})${t.what[0] ? `, ${line(t.what[0])}` : ""}`);
  let g = r.grow;
  return (g.nodes > 0.5 || g.orphans > 0.5 || g.graphics > 5e4) && (out.push("", "MEMORY"), g.nodes > 0.5 && item(`${g.nodes.toFixed(1)} nodes more every second`), g.orphans > 0.5 && item(`${g.orphans.toFixed(1)} nodes per second are taken out of the scene and never freed`), g.graphics > 5e4 && item(`Graphics memory grows by ${mb(g.graphics)} per second`)), out.join(`
`);
}
async function checkGodot(game, say, from2) {
  let old = resolve(HOME, `godot-${from2}`);
  if (!existsSync2(join4(old, "project.godot"))) throw new Error("There is nothing to compare with yet. Run hunt first, then change the game.");
  await stat2(old);
  let A3 = [], B3 = [], a = async (n) => {
    A3.push(await run(old, game, { name: `before${n}` })), say(`  before  ${ms(A3.at(-1).mean)} per frame`);
  }, b = async (n) => {
    B3.push(await run(game.target, game, { name: `after${n}` })), say(`  after   ${ms(B3.at(-1).mean)} per frame`);
  };
  say("Before and after take turns:"), await a(1), await b(1), await b(2), await a(2), await keep(game.target, "godot-after");
  let one = async (r) => ({ mean: r.mean, slow: r.slow, script: 0, draws: r.draws, triangles: r.primitives, graphics: r.end.graphics, errors: r.errors, facts: { card: r.card }, missing: 0, shots: await Promise.all(r.pictures.map((p) => readFile3(p, "base64"))) });
  return Promise.all([A3, B3].map((l) => Promise.all(l.map(one))));
}
var keepGodot = async () => {
  await rm3(join4(HOME, "godot-before"), { recursive: !0, force: !0 }), await cp2(join4(HOME, "godot-after"), join4(HOME, "godot-before"), { recursive: !0, mode: constants.COPYFILE_FICLONE });
};

// src/logs.mjs
import { readFile as readFile4 } from "node:fs/promises";
var COLUMNS = ["msbetweenpresents", "frametime", "cpuframetime", "betweenpresents", "msbetweendisplaychange", "frame time (ms)", "frametimes"];
async function read(file) {
  let rows = (await readFile4(file, "utf8")).split(/\r?\n/).filter((l) => l && !l.startsWith("//")).map((l) => l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, "")));
  for (let [i, r] of rows.slice(0, 20).entries()) {
    let at = COLUMNS.map((c) => r.findIndex((h) => h.toLowerCase() === c)).find((k) => k >= 0);
    if (at === void 0) continue;
    let v = rows.slice(i + 1).map((x) => Number(x[at])).filter((x) => x > 0);
    if (median(v) > 1e3 && (v = v.map((x) => x / 1e3)), v.length > 50) return v;
  }
  throw new Error(`${file}: no column with frame times found (looked for MsBetweenPresents, FrameTime, frametime)`);
}
var sum = (v) => ({ mean: mean(v), median: median(v), slow: share(v, 0.99), n: v.length, stutters: v.filter((x) => x > Math.max(33, median(v) * 2.5)).length });
async function frameLogs(a, b) {
  if (!a) throw new Error("Give one log, or two to compare: frames before.csv after.csv");
  let x = sum(await read(a)), y = b ? sum(await read(b)) : null, line = (n, k, f) => `- ${n}: ${f(x[k])}${y ? ` -> ${f(y[k])} (${pct(y[k] / (x[k] || 1) - 1)})` : ""}`;
  return [line("Average frame", "mean", ms), line("Middle frame", "median", ms), line("Slowest 1%", "slow", ms), line("Frames per second", "median", (v) => (1e3 / v).toFixed(0)).replace(/ \(-?\d+%\)$/, ""), line("Stutters", "stutters", (v) => `${v}`).replace(/ \(.*\)$/, ""), `- Frames in the log: ${x.n}${y ? ` and ${y.n}` : ""}`, ...y ? ["One log of each version is not proof. Record the same route two or three times each."] : []].join(`
`);
}

// src/cut.mjs
import { existsSync as existsSync3, readFileSync as readFileSync2 } from "node:fs";
import { mkdir as mkdir3, readFile as readFile5, rm as rm4, writeFile as writeFile3 } from "node:fs/promises";
import { basename, dirname as dirname2, join as join5 } from "node:path";

// node_modules/property-graph/dist/index.mjs
var EventDispatcher = class {
  _listeners = {};
  addEventListener(type, listener) {
    let listeners = this._listeners;
    return listeners[type] === void 0 && (listeners[type] = []), listeners[type].indexOf(listener) === -1 && listeners[type].push(listener), this;
  }
  removeEventListener(type, listener) {
    let listenerArray = this._listeners[type];
    if (listenerArray !== void 0) {
      let index = listenerArray.indexOf(listener);
      index !== -1 && listenerArray.splice(index, 1);
    }
    return this;
  }
  dispatchEvent(event) {
    let listenerArray = this._listeners[event.type];
    if (listenerArray !== void 0) {
      let array = listenerArray.slice(0);
      for (let i = 0, l = array.length; i < l; i++) array[i].call(this, event);
    }
    return this;
  }
  dispose() {
    for (let key3 in this._listeners) delete this._listeners[key3];
  }
}, GraphEdge = class {
  _disposed = !1;
  _name;
  _parent;
  _child;
  _attributes;
  constructor(_name, _parent, _child, _attributes = {}) {
    if (this._name = _name, this._parent = _parent, this._child = _child, this._attributes = _attributes, !_parent.isOnGraph(_child)) throw new Error("Cannot connect disconnected graphs.");
  }
  /** Name (attribute name from parent {@link GraphNode}). */
  getName() {
    return this._name;
  }
  /** Owner node. */
  getParent() {
    return this._parent;
  }
  /** Resource node. */
  getChild() {
    return this._child;
  }
  /**
  * Sets the child node.
  *
  * @internal Only {@link Graph} implementations may safely call this method directly. Use
  * 	{@link Property.swap} or {@link Graph.swapChild} instead.
  */
  setChild(child) {
    return this._child = child, this;
  }
  /** Attributes of the graph node relationship. */
  getAttributes() {
    return this._attributes;
  }
  /** Destroys a (currently intact) edge, updating both the graph and the owner. */
  dispose() {
    this._disposed || (this._parent._destroyRef(this), this._disposed = !0);
  }
  /** Whether this link has been destroyed. */
  isDisposed() {
    return this._disposed;
  }
}, Graph = class extends EventDispatcher {
  _emptySet = /* @__PURE__ */ new Set();
  _edges = /* @__PURE__ */ new Set();
  _parentEdges = /* @__PURE__ */ new Map();
  _childEdges = /* @__PURE__ */ new Map();
  /** Returns a list of all parent->child edges on this graph. */
  listEdges() {
    return Array.from(this._edges);
  }
  /** Returns a list of all edges on the graph having the given node as their child. */
  listParentEdges(node) {
    return Array.from(this._childEdges.get(node) || this._emptySet);
  }
  /** Returns a list of parent nodes for the given child node. */
  listParents(node) {
    let parentSet = /* @__PURE__ */ new Set();
    for (let edge of this.listParentEdges(node)) parentSet.add(edge.getParent());
    return Array.from(parentSet);
  }
  /** Returns a list of all edges on the graph having the given node as their parent. */
  listChildEdges(node) {
    return Array.from(this._parentEdges.get(node) || this._emptySet);
  }
  /** Returns a list of child nodes for the given parent node. */
  listChildren(node) {
    let childSet = /* @__PURE__ */ new Set();
    for (let edge of this.listChildEdges(node)) childSet.add(edge.getChild());
    return Array.from(childSet);
  }
  disconnectParents(node, filter) {
    for (let edge of this.listParentEdges(node)) (!filter || filter(edge.getParent())) && edge.dispose();
    return this;
  }
  /**********************************************************************************************
  * Internal.
  */
  /**
  * Creates a {@link GraphEdge} connecting two {@link GraphNode} instances. Edge is returned
  * for the caller to store.
  * @param a Owner
  * @param b Resource
  * @hidden
  * @internal
  */
  _createEdge(name, a, b, attributes) {
    let edge = new GraphEdge(name, a, b, attributes);
    this._edges.add(edge);
    let parent = edge.getParent();
    this._parentEdges.has(parent) || this._parentEdges.set(parent, /* @__PURE__ */ new Set()), this._parentEdges.get(parent).add(edge);
    let child = edge.getChild();
    return this._childEdges.has(child) || this._childEdges.set(child, /* @__PURE__ */ new Set()), this._childEdges.get(child).add(edge), edge;
  }
  /**
  * Detaches a {@link GraphEdge} from the {@link Graph}. Before calling this
  * method, ensure that the GraphEdge has first been detached from any
  * associated {@link GraphNode} attributes.
  * @hidden
  * @internal
  */
  _destroyEdge(edge) {
    return this._edges.delete(edge), this._parentEdges.get(edge.getParent()).delete(edge), this._childEdges.get(edge.getChild()).delete(edge), this;
  }
}, RefList = class {
  list = [];
  constructor(refs) {
    if (refs) for (let ref of refs) this.list.push(ref);
  }
  add(ref) {
    this.list.push(ref);
  }
  remove(ref) {
    let index = this.list.indexOf(ref);
    index >= 0 && this.list.splice(index, 1);
  }
  removeChild(child) {
    let refs = [];
    for (let ref of this.list) ref.getChild() === child && refs.push(ref);
    for (let ref of refs) this.remove(ref);
    return refs;
  }
  listRefsByChild(child) {
    let refs = [];
    for (let ref of this.list) ref.getChild() === child && refs.push(ref);
    return refs;
  }
  values() {
    return this.list;
  }
}, RefSet = class {
  set = /* @__PURE__ */ new Set();
  map = /* @__PURE__ */ new Map();
  constructor(refs) {
    if (refs) for (let ref of refs) this.add(ref);
  }
  add(ref) {
    let child = ref.getChild();
    this.removeChild(child), this.set.add(ref), this.map.set(child, ref);
  }
  remove(ref) {
    this.set.delete(ref), this.map.delete(ref.getChild());
  }
  removeChild(child) {
    let ref = this.map.get(child) || null;
    return ref && this.remove(ref), ref;
  }
  getRefByChild(child) {
    return this.map.get(child) || null;
  }
  values() {
    return Array.from(this.set);
  }
}, RefMap = class {
  map = {};
  constructor(map) {
    map && Object.assign(this.map, map);
  }
  set(key3, child) {
    this.map[key3] = child;
  }
  delete(key3) {
    delete this.map[key3];
  }
  get(key3) {
    return this.map[key3] || null;
  }
  keys() {
    return Object.keys(this.map);
  }
  values() {
    return Object.values(this.map);
  }
}, $attributes = /* @__PURE__ */ Symbol("attributes"), $immutableKeys = /* @__PURE__ */ Symbol("immutableKeys"), GraphNode = class GraphNode2 extends EventDispatcher {
  _disposed = !1;
  /**
  * Internal graph used to search and maintain references.
  * @hidden
  */
  graph;
  /**
  * Attributes (literal values and GraphNode references) associated with this instance. For each
  * GraphNode reference, the attributes stores a {@link GraphEdge}. List and Map references are
  * stored as arrays and dictionaries of edges.
  * @internal
  */
  [$attributes];
  /**
  * Attributes included with `getDefaultAttributes` are considered immutable, and cannot be
  * modifed by `.setRef()`, `.copy()`, or other GraphNode methods. Both the edges and the
  * properties will be disposed with the parent GraphNode.
  *
  * Currently, only single-edge references (getRef/setRef) are supported as immutables.
  *
  * @internal
  */
  [$immutableKeys];
  constructor(graph) {
    super(), this.graph = graph, this[$immutableKeys] = /* @__PURE__ */ new Set(), this[$attributes] = this._createAttributes();
  }
  /**
  * Returns default attributes for the graph node. Subclasses having any attributes (either
  * literal values or references to other graph nodes) must override this method. Literal
  * attributes should be given their default values, if any. References should generally be
  * initialized as empty (Ref → null, RefList → [], RefMap → {}) and then modified by setters.
  *
  * Any single-edge references (setRef) returned by this method will be considered immutable,
  * to be owned by and disposed with the parent node. Multi-edge references (addRef, removeRef,
  * setRefMap) cannot be returned as default attributes.
  */
  getDefaults() {
    return {};
  }
  /**
  * Constructs and returns an object used to store a graph nodes attributes. Compared to the
  * default Attributes interface, this has two distinctions:
  *
  * 1. Slots for GraphNode<T> objects are replaced with slots for GraphEdge<this, GraphNode<T>>
  * 2. GraphNode<T> objects provided as defaults are considered immutable
  *
  * @internal
  */
  _createAttributes() {
    let defaultAttributes = this.getDefaults(), attributes = {};
    for (let key3 in defaultAttributes) {
      let value = defaultAttributes[key3];
      if (value instanceof GraphNode2) {
        let ref = this.graph._createEdge(key3, this, value);
        this[$immutableKeys].add(key3), attributes[key3] = ref;
      } else attributes[key3] = value;
    }
    return attributes;
  }
  /** @internal Returns true if two nodes are on the same {@link Graph}. */
  isOnGraph(other) {
    return this.graph === other.graph;
  }
  /** Returns true if the node has been permanently removed from the graph. */
  isDisposed() {
    return this._disposed;
  }
  /**
  * Removes both inbound references to and outbound references from this object. At the end
  * of the process the object holds no references, and nothing holds references to it. A
  * disposed object is not reusable.
  */
  dispose() {
    this._disposed || (this.graph.listChildEdges(this).forEach((edge) => edge.dispose()), this.graph.disconnectParents(this), this._disposed = !0, this.dispatchEvent({ type: "dispose" }));
  }
  /**
  * Removes all inbound references to this object. At the end of the process the object is
  * considered 'detached': it may hold references to child resources, but nothing holds
  * references to it. A detached object may be re-attached.
  */
  detach() {
    return this.graph.disconnectParents(this), this;
  }
  /**
  * Transfers this object's references from the old node to the new one. The old node is fully
  * detached from this parent at the end of the process.
  *
  * @hidden
  */
  swap(prevValue, nextValue) {
    for (let attribute in this[$attributes]) {
      let value = this[$attributes][attribute];
      if (value instanceof GraphEdge) {
        let ref = value;
        ref.getChild() === prevValue && this.setRef(attribute, nextValue, ref.getAttributes());
      } else if (value instanceof RefList) for (let ref of value.listRefsByChild(prevValue)) {
        let refAttributes = ref.getAttributes();
        this.removeRef(attribute, prevValue), this.addRef(attribute, nextValue, refAttributes);
      }
      else if (value instanceof RefSet) {
        let ref = value.getRefByChild(prevValue);
        if (ref) {
          let refAttributes = ref.getAttributes();
          this.removeRef(attribute, prevValue), this.addRef(attribute, nextValue, refAttributes);
        }
      } else if (value instanceof RefMap) for (let key3 of value.keys()) {
        let ref = value.get(key3);
        ref.getChild() === prevValue && this.setRefMap(attribute, key3, nextValue, ref.getAttributes());
      }
    }
    return this;
  }
  /**********************************************************************************************
  * Literal attributes.
  */
  /** @hidden */
  get(attribute) {
    return this[$attributes][attribute];
  }
  /** @hidden */
  set(attribute, value) {
    return this[$attributes][attribute] = value, this.dispatchEvent({
      type: "change",
      attribute
    });
  }
  /**********************************************************************************************
  * Ref: 1:1 graph node references.
  */
  /** @hidden */
  getRef(attribute) {
    let ref = this[$attributes][attribute];
    return ref ? ref.getChild() : null;
  }
  /** @hidden */
  setRef(attribute, value, attributes) {
    if (this[$immutableKeys].has(attribute)) throw new Error(`Cannot overwrite immutable attribute, "${attribute}".`);
    let prevRef = this[$attributes][attribute];
    if (prevRef && prevRef.dispose(), !value) return this;
    let ref = this.graph._createEdge(attribute, this, value, attributes);
    return this[$attributes][attribute] = ref, this.dispatchEvent({
      type: "change",
      attribute
    });
  }
  /**********************************************************************************************
  * RefList: 1:many graph node references.
  */
  /** @hidden */
  listRefs(attribute) {
    return this.assertRefList(attribute).values().map((ref) => ref.getChild());
  }
  /** @hidden */
  addRef(attribute, value, attributes) {
    let ref = this.graph._createEdge(attribute, this, value, attributes);
    return this.assertRefList(attribute).add(ref), this.dispatchEvent({
      type: "change",
      attribute
    });
  }
  /** @hidden */
  removeRef(attribute, value) {
    let refs = this.assertRefList(attribute);
    if (refs instanceof RefList) for (let ref of refs.listRefsByChild(value)) ref.dispose();
    else {
      let ref = refs.getRefByChild(value);
      ref && ref.dispose();
    }
    return this;
  }
  /** @hidden */
  assertRefList(attribute) {
    let refs = this[$attributes][attribute];
    if (refs instanceof RefList || refs instanceof RefSet) return refs;
    throw new Error(`Expected RefList or RefSet for attribute "${attribute}"`);
  }
  /**********************************************************************************************
  * RefMap: Named 1:many (map) graph node references.
  */
  /** @hidden */
  listRefMapKeys(attribute) {
    return this.assertRefMap(attribute).keys();
  }
  /** @hidden */
  listRefMapValues(attribute) {
    return this.assertRefMap(attribute).values().map((ref) => ref.getChild());
  }
  /** @hidden */
  getRefMap(attribute, key3) {
    let ref = this.assertRefMap(attribute).get(key3);
    return ref ? ref.getChild() : null;
  }
  /** @hidden */
  setRefMap(attribute, key3, value, metadata) {
    let refMap = this.assertRefMap(attribute), prevRef = refMap.get(key3);
    if (prevRef && prevRef.dispose(), !value) return this;
    metadata = Object.assign(metadata || {}, { key: key3 });
    let ref = this.graph._createEdge(attribute, this, value, {
      ...metadata,
      key: key3
    });
    return refMap.set(key3, ref), this.dispatchEvent({
      type: "change",
      attribute,
      key: key3
    });
  }
  /** @hidden */
  assertRefMap(attribute) {
    let map = this[$attributes][attribute];
    if (map instanceof RefMap) return map;
    throw new Error(`Expected RefMap for attribute "${attribute}"`);
  }
  /**********************************************************************************************
  * Events.
  */
  /**
  * Dispatches an event on the GraphNode, and on the associated
  * Graph. Event types on the graph are prefixed, `"node:[type]"`.
  */
  dispatchEvent(event) {
    return super.dispatchEvent({
      ...event,
      target: this
    }), this.graph.dispatchEvent({
      ...event,
      target: this,
      type: `node:${event.type}`
    }), this;
  }
  /**********************************************************************************************
  * Internal.
  */
  /** @hidden */
  _destroyRef(ref) {
    let attribute = ref.getName();
    if (this[$attributes][attribute] === ref)
      this[$attributes][attribute] = null, this[$immutableKeys].has(attribute) && ref.getChild().dispose();
    else if (this[$attributes][attribute] instanceof RefList) this[$attributes][attribute].remove(ref);
    else if (this[$attributes][attribute] instanceof RefSet) this[$attributes][attribute].remove(ref);
    else if (this[$attributes][attribute] instanceof RefMap) {
      let refMap = this[$attributes][attribute];
      for (let key3 of refMap.keys()) refMap.get(key3) === ref && refMap.delete(key3);
    } else return;
    this.graph._destroyEdge(ref), this.dispatchEvent({
      type: "change",
      attribute
    });
  }
};

// node_modules/@gltf-transform/core/dist/index.js
var VERSION = "v4.5.1", GLB_BUFFER = "@glb.bin", PropertyType = /* @__PURE__ */ (function(PropertyType2) {
  return PropertyType2.ACCESSOR = "Accessor", PropertyType2.ANIMATION = "Animation", PropertyType2.ANIMATION_CHANNEL = "AnimationChannel", PropertyType2.ANIMATION_SAMPLER = "AnimationSampler", PropertyType2.BUFFER = "Buffer", PropertyType2.CAMERA = "Camera", PropertyType2.MATERIAL = "Material", PropertyType2.MESH = "Mesh", PropertyType2.PRIMITIVE = "Primitive", PropertyType2.PRIMITIVE_TARGET = "PrimitiveTarget", PropertyType2.NODE = "Node", PropertyType2.ROOT = "Root", PropertyType2.SCENE = "Scene", PropertyType2.SKIN = "Skin", PropertyType2.TEXTURE = "Texture", PropertyType2.TEXTURE_INFO = "TextureInfo", PropertyType2;
})({});
var BufferViewUsage$1 = /* @__PURE__ */ (function(BufferViewUsage2) {
  return BufferViewUsage2.ARRAY_BUFFER = "ARRAY_BUFFER", BufferViewUsage2.ELEMENT_ARRAY_BUFFER = "ELEMENT_ARRAY_BUFFER", BufferViewUsage2.INVERSE_BIND_MATRICES = "INVERSE_BIND_MATRICES", BufferViewUsage2.OTHER = "OTHER", BufferViewUsage2.SPARSE = "SPARSE", BufferViewUsage2;
})({}), TextureChannel = /* @__PURE__ */ (function(TextureChannel2) {
  return TextureChannel2[TextureChannel2.R = 4096] = "R", TextureChannel2[TextureChannel2.G = 256] = "G", TextureChannel2[TextureChannel2.B = 16] = "B", TextureChannel2[TextureChannel2.A = 1] = "A", TextureChannel2;
})({});
var UnsupportedArray = class extends Float32Array {
  constructor() {
    throw super(), new Error("Unsupported typed array instantiation.");
  }
}, ComponentTypeToTypedArray = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5131: typeof Float16Array < "u" ? Float16Array : UnsupportedArray,
  5126: Float32Array,
  5130: Float64Array
}, BufferUtils = class {
  /** Creates a byte array from a Data URI. */
  static createBufferFromDataURI(dataURI) {
    if (typeof Buffer > "u") {
      let byteString = atob(dataURI.split(",")[1]), ia = new Uint8Array(byteString.length);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      return ia;
    } else {
      let data = dataURI.split(",")[1], isBase64 = dataURI.indexOf("base64") >= 0;
      return Buffer.from(data, isBase64 ? "base64" : "utf8");
    }
  }
  /** Encodes text to a byte array. */
  static encodeText(text) {
    return new TextEncoder().encode(text);
  }
  /** Decodes a byte array to text. */
  static decodeText(array) {
    return new TextDecoder().decode(array);
  }
  /**
  * Concatenates N byte arrays.
  */
  static concat(arrays) {
    let totalByteLength = 0;
    for (let array of arrays) totalByteLength += array.byteLength;
    let result = new Uint8Array(totalByteLength), byteOffset = 0;
    for (let array of arrays)
      result.set(array, byteOffset), byteOffset += array.byteLength;
    return result;
  }
  /**
  * Pads a Uint8Array to the next 4-byte boundary.
  *
  * Reference: [glTF → Data Alignment](https://github.com/KhronosGroup/glTF/tree/master/specification/2.0#data-alignment)
  */
  static pad(srcArray, paddingByte = 0) {
    let paddedLength = this.padNumber(srcArray.byteLength);
    if (paddedLength === srcArray.byteLength) return srcArray;
    let dstArray = new Uint8Array(paddedLength);
    if (dstArray.set(srcArray), paddingByte !== 0) for (let i = srcArray.byteLength; i < paddedLength; i++) dstArray[i] = paddingByte;
    return dstArray;
  }
  /** Pads a number to 4-byte boundaries. */
  static padNumber(v) {
    return Math.ceil(v / 4) * 4;
  }
  /** Returns true if given byte array instances are equal. */
  static equals(a, b) {
    if (a === b) return !0;
    if (a.byteLength !== b.byteLength) return !1;
    let i = a.byteLength;
    for (; i--; ) if (a[i] !== b[i]) return !1;
    return !0;
  }
  /**
  * Returns a Uint8Array view of a typed array, with the same underlying ArrayBuffer.
  *
  * A shorthand for:
  *
  * ```js
  * const buffer = new Uint8Array(
  * 	array.buffer,
  * 	array.byteOffset + byteOffset,
  * 	Math.min(array.byteLength, byteLength)
  * );
  * ```
  *
  */
  static toView(a, byteOffset = 0, byteLength = 1 / 0) {
    return new Uint8Array(a.buffer, a.byteOffset + byteOffset, Math.min(a.byteLength, byteLength));
  }
  static assertView(view) {
    if (view && !ArrayBuffer.isView(view)) throw new Error(`Method requires Uint8Array parameter; received "${typeof view}".`);
    return view;
  }
};
var JPEGImageUtils = class {
  match(array) {
    return array.length >= 3 && array[0] === 255 && array[1] === 216 && array[2] === 255;
  }
  getSize(array) {
    let view = new DataView(array.buffer, array.byteOffset + 4), i, next;
    for (; view.byteLength; ) {
      if (i = view.getUint16(0, !1), validateJPEGBuffer(view, i), next = view.getUint8(i + 1), next === 192 || next === 193 || next === 194) return [view.getUint16(i + 7, !1), view.getUint16(i + 5, !1)];
      view = new DataView(array.buffer, view.byteOffset + i + 2);
    }
    throw new TypeError("Invalid JPG, no size found");
  }
  getChannels(_buffer) {
    return 3;
  }
}, PNGImageUtils = class PNGImageUtils2 {
  static PNG_FRIED_CHUNK_NAME = "CgBI";
  match(array) {
    return array.length >= 8 && array[0] === 137 && array[1] === 80 && array[2] === 78 && array[3] === 71 && array[4] === 13 && array[5] === 10 && array[6] === 26 && array[7] === 10;
  }
  getSize(array) {
    let view = new DataView(array.buffer, array.byteOffset);
    return BufferUtils.decodeText(array.slice(12, 16)) === PNGImageUtils2.PNG_FRIED_CHUNK_NAME ? [view.getUint32(32, !1), view.getUint32(36, !1)] : [view.getUint32(16, !1), view.getUint32(20, !1)];
  }
  getChannels(_buffer) {
    return 4;
  }
}, ImageUtils = class {
  static impls = {
    "image/jpeg": new JPEGImageUtils(),
    "image/png": new PNGImageUtils()
  };
  /** Registers support for a new image format; useful for certain extensions. */
  static registerFormat(mimeType, impl) {
    this.impls[mimeType] = impl;
  }
  /**
  * Returns detected MIME type of the given image buffer. Note that for image
  * formats with support provided by extensions, the extension must be
  * registered with an I/O class before it can be detected by ImageUtils.
  */
  static getMimeType(buffer) {
    for (let mimeType in this.impls) if (this.impls[mimeType].match(buffer)) return mimeType;
    return null;
  }
  /** Returns the dimensions of the image. */
  static getSize(buffer, mimeType) {
    return this.impls[mimeType] ? this.impls[mimeType].getSize(buffer) : null;
  }
  /**
  * Returns a conservative estimate of the number of channels in the image. For some image
  * formats, the method may return 4 indicating the possibility of an alpha channel, without
  * the ability to guarantee that an alpha channel is present.
  */
  static getChannels(buffer, mimeType) {
    return this.impls[mimeType] ? this.impls[mimeType].getChannels(buffer) : null;
  }
  /** Returns a conservative estimate of the GPU memory required by this image. */
  static getVRAMByteLength(buffer, mimeType) {
    if (!this.impls[mimeType]) return null;
    if (this.impls[mimeType].getVRAMByteLength) return this.impls[mimeType].getVRAMByteLength(buffer);
    let uncompressedBytes = 0, channels = 4, resolution = this.getSize(buffer, mimeType);
    if (!resolution) return null;
    for (; resolution[0] > 1 || resolution[1] > 1; )
      uncompressedBytes += resolution[0] * resolution[1] * channels, resolution[0] = Math.max(Math.floor(resolution[0] / 2), 1), resolution[1] = Math.max(Math.floor(resolution[1] / 2), 1);
    return uncompressedBytes += 4, uncompressedBytes;
  }
  /** Returns the preferred file extension for the given MIME type. */
  static mimeTypeToExtension(mimeType) {
    return mimeType === "image/jpeg" ? "jpg" : mimeType.split("/").pop();
  }
  /** Returns the MIME type for the given file extension. */
  static extensionToMimeType(extension) {
    return extension === "jpg" ? "image/jpeg" : extension ? `image/${extension}` : "";
  }
};
function validateJPEGBuffer(view, i) {
  if (i > view.byteLength) throw new TypeError("Corrupt JPG, exceeded buffer limits");
  if (view.getUint8(i) !== 255) throw new TypeError("Invalid JPG, marker table corrupted");
  return view;
}
var FileUtils = class {
  /**
  * Extracts the basename from a file path, e.g. "folder/model.glb" -> "model".
  * See: {@link HTTPUtils.basename}
  */
  static basename(uri) {
    let fileName = uri.split(/[\\/]/).pop();
    return fileName.substring(0, fileName.lastIndexOf("."));
  }
  /**
  * Extracts the extension from a file path, e.g. "folder/model.glb" -> "glb".
  * See: {@link HTTPUtils.extension}
  */
  static extension(uri) {
    if (uri.startsWith("data:image/")) {
      let mimeType = uri.match(/data:(image\/\w+)/)[1];
      return ImageUtils.mimeTypeToExtension(mimeType);
    } else {
      if (uri.startsWith("data:model/gltf+json")) return "gltf";
      if (uri.startsWith("data:model/gltf-binary")) return "glb";
      if (uri.startsWith("data:application/")) return "bin";
    }
    return uri.split(/[\\/]/).pop().split(/[.]/).pop();
  }
}, ARRAY_TYPE = typeof Float32Array < "u" ? Float32Array : Array;
Math.PI / 180;
180 / Math.PI;
function create() {
  var out = new ARRAY_TYPE(3);
  return ARRAY_TYPE != Float32Array && (out[0] = 0, out[1] = 0, out[2] = 0), out;
}
function length(a) {
  var x = a[0], y = a[1], z = a[2];
  return Math.sqrt(x * x + y * y + z * z);
}
function transformMat4(out, a, m) {
  var x = a[0], y = a[1], z = a[2], w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return w = w || 1, out[0] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, out[1] = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, out[2] = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w, out;
}
(function() {
  var vec = create();
  return function(a, stride, offset, count, fn, arg) {
    var i, l;
    for (stride || (stride = 3), offset || (offset = 0), count ? l = Math.min(count * stride + offset, a.length) : l = a.length, i = offset; i < l; i += stride)
      vec[0] = a[i], vec[1] = a[i + 1], vec[2] = a[i + 2], fn(vec, vec, arg), a[i] = vec[0], a[i + 1] = vec[1], a[i + 2] = vec[2];
    return a;
  };
})();
function getBounds(node) {
  let resultBounds = createBounds(), parents = node.propertyType === "Node" ? [node] : node.listChildren();
  for (let parent of parents) parent.traverse((node2) => {
    let mesh = node2.getMesh();
    if (!mesh) return;
    let meshBounds = getMeshBounds(mesh, node2.getWorldMatrix());
    meshBounds.min.every(isFinite) && meshBounds.max.every(isFinite) && (expandBounds(meshBounds.min, resultBounds), expandBounds(meshBounds.max, resultBounds));
  });
  return resultBounds;
}
function getMeshBounds(mesh, worldMatrix) {
  let meshBounds = createBounds();
  for (let prim of mesh.listPrimitives()) {
    let position = prim.getAttribute("POSITION"), indices = prim.getIndices();
    if (!position) continue;
    let localPos = [
      0,
      0,
      0
    ], worldPos = [
      0,
      0,
      0
    ];
    for (let i = 0, il = indices ? indices.getCount() : position.getCount(); i < il; i++) {
      let index = indices ? indices.getScalar(i) : i;
      localPos = position.getElement(index, localPos), worldPos = transformMat4(worldPos, localPos, worldMatrix), expandBounds(worldPos, meshBounds);
    }
  }
  return meshBounds;
}
function expandBounds(point2, target) {
  for (let i = 0; i < 3; i++)
    target.min[i] = Math.min(point2[i], target.min[i]), target.max[i] = Math.max(point2[i], target.max[i]);
}
function createBounds() {
  return {
    min: [
      1 / 0,
      1 / 0,
      1 / 0
    ],
    max: [
      -1 / 0,
      -1 / 0,
      -1 / 0
    ]
  };
}
var NULL_DOMAIN = "https://null.example", HTTPUtils = class {
  static DEFAULT_INIT = {};
  static PROTOCOL_REGEXP = /^[a-zA-Z]+:\/\//;
  static dirname(path) {
    let index = path.lastIndexOf("/");
    return index === -1 ? "./" : path.substring(0, index + 1);
  }
  /**
  * Extracts the basename from a URL, e.g. "folder/model.glb" -> "model".
  * See: {@link FileUtils.basename}
  */
  static basename(uri) {
    return FileUtils.basename(new URL(uri, NULL_DOMAIN).pathname);
  }
  /**
  * Extracts the extension from a URL, e.g. "folder/model.glb" -> "glb".
  * See: {@link FileUtils.extension}
  */
  static extension(uri) {
    return FileUtils.extension(new URL(uri, NULL_DOMAIN).pathname);
  }
  static resolve(base, path) {
    if (!this.isRelativePath(path)) return path;
    let stack = base.split("/"), parts = path.split("/");
    stack.pop();
    for (let i = 0; i < parts.length; i++)
      parts[i] !== "." && (parts[i] === ".." ? stack.pop() : stack.push(parts[i]));
    return stack.join("/");
  }
  /**
  * Returns true for URLs containing a protocol, and false for both
  * absolute and relative paths.
  */
  static isAbsoluteURL(path) {
    return this.PROTOCOL_REGEXP.test(path);
  }
  /**
  * Returns true for paths that are declared relative to some unknown base
  * path. For example, "foo/bar/" is relative both "/foo/bar/" is not.
  */
  static isRelativePath(path) {
    return !/^(?:[a-zA-Z]+:)?\//.test(path);
  }
};
function isObject(o) {
  return Object.prototype.toString.call(o) === "[object Object]";
}
function isPlainObject(o) {
  if (isObject(o) === !1) return !1;
  let ctor = o.constructor;
  if (ctor === void 0) return !0;
  let prot = ctor.prototype;
  return !(isObject(prot) === !1 || Object.hasOwn(prot, "isPrototypeOf") === !1);
}
var Verbosity = /* @__PURE__ */ (function(Verbosity2) {
  return Verbosity2[Verbosity2.SILENT = 4] = "SILENT", Verbosity2[Verbosity2.ERROR = 3] = "ERROR", Verbosity2[Verbosity2.WARN = 2] = "WARN", Verbosity2[Verbosity2.INFO = 1] = "INFO", Verbosity2[Verbosity2.DEBUG = 0] = "DEBUG", Verbosity2;
})({}), Logger = class Logger2 {
  verbosity;
  /** Logger verbosity thresholds. */
  static Verbosity = Verbosity;
  /** Default logger instance. */
  static DEFAULT_INSTANCE = new Logger2(1);
  /** Constructs a new Logger instance. */
  constructor(verbosity) {
    this.verbosity = verbosity;
  }
  /** Logs an event at level {@link Logger.Verbosity.DEBUG}. */
  debug(text) {
    this.verbosity <= 0 && console.debug(text);
  }
  /** Logs an event at level {@link Logger.Verbosity.INFO}. */
  info(text) {
    this.verbosity <= 1 && console.info(text);
  }
  /** Logs an event at level {@link Logger.Verbosity.WARN}. */
  warn(text) {
    this.verbosity <= 2 && console.warn(text);
  }
  /** Logs an event at level {@link Logger.Verbosity.ERROR}. */
  error(text) {
    this.verbosity <= 3 && console.error(text);
  }
};
function determinant(a) {
  var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7], a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15], b0 = a00 * a11 - a01 * a10, b1 = a00 * a12 - a02 * a10, b2 = a01 * a12 - a02 * a11, b3 = a20 * a31 - a21 * a30, b4 = a20 * a32 - a22 * a30, b5 = a21 * a32 - a22 * a31, b6 = a00 * b5 - a01 * b4 + a02 * b3, b7 = a10 * b5 - a11 * b4 + a12 * b3, b8 = a20 * b2 - a21 * b1 + a22 * b0, b9 = a30 * b2 - a31 * b1 + a32 * b0;
  return a13 * b6 - a03 * b7 + a33 * b8 - a23 * b9;
}
function multiply(out, a, b) {
  var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7], a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15], b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
  return out[0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30, out[1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31, out[2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32, out[3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33, b0 = b[4], b1 = b[5], b2 = b[6], b3 = b[7], out[4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30, out[5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31, out[6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32, out[7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33, b0 = b[8], b1 = b[9], b2 = b[10], b3 = b[11], out[8] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30, out[9] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31, out[10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32, out[11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33, b0 = b[12], b1 = b[13], b2 = b[14], b3 = b[15], out[12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30, out[13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31, out[14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32, out[15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33, out;
}
function getScaling(out, mat) {
  var m11 = mat[0], m12 = mat[1], m13 = mat[2], m21 = mat[4], m22 = mat[5], m23 = mat[6], m31 = mat[8], m32 = mat[9], m33 = mat[10];
  return out[0] = Math.sqrt(m11 * m11 + m12 * m12 + m13 * m13), out[1] = Math.sqrt(m21 * m21 + m22 * m22 + m23 * m23), out[2] = Math.sqrt(m31 * m31 + m32 * m32 + m33 * m33), out;
}
function getRotation(out, mat) {
  var scaling = new ARRAY_TYPE(3);
  getScaling(scaling, mat);
  var is1 = 1 / scaling[0], is2 = 1 / scaling[1], is3 = 1 / scaling[2], sm11 = mat[0] * is1, sm12 = mat[1] * is2, sm13 = mat[2] * is3, sm21 = mat[4] * is1, sm22 = mat[5] * is2, sm23 = mat[6] * is3, sm31 = mat[8] * is1, sm32 = mat[9] * is2, sm33 = mat[10] * is3, trace = sm11 + sm22 + sm33, S = 0;
  return trace > 0 ? (S = Math.sqrt(trace + 1) * 2, out[3] = 0.25 * S, out[0] = (sm23 - sm32) / S, out[1] = (sm31 - sm13) / S, out[2] = (sm12 - sm21) / S) : sm11 > sm22 && sm11 > sm33 ? (S = Math.sqrt(1 + sm11 - sm22 - sm33) * 2, out[3] = (sm23 - sm32) / S, out[0] = 0.25 * S, out[1] = (sm12 + sm21) / S, out[2] = (sm31 + sm13) / S) : sm22 > sm33 ? (S = Math.sqrt(1 + sm22 - sm11 - sm33) * 2, out[3] = (sm31 - sm13) / S, out[0] = (sm12 + sm21) / S, out[1] = 0.25 * S, out[2] = (sm23 + sm32) / S) : (S = Math.sqrt(1 + sm33 - sm11 - sm22) * 2, out[3] = (sm12 - sm21) / S, out[0] = (sm31 + sm13) / S, out[1] = (sm23 + sm32) / S, out[2] = 0.25 * S), out;
}
var MathUtils = class MathUtils2 {
  static identity(v) {
    return v;
  }
  static eq(a, b, tolerance = 1e-5) {
    if (a.length !== b.length) return !1;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > tolerance) return !1;
    return !0;
  }
  static clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }
  static decodeNormalizedInt(i, componentType) {
    switch (componentType) {
      case 5126:
        return i;
      case 5123:
        return i / 65535;
      case 5121:
        return i / 255;
      case 5122:
        return Math.max(i / 32767, -1);
      case 5120:
        return Math.max(i / 127, -1);
      default:
        throw new Error("Invalid component type.");
    }
  }
  static encodeNormalizedInt(f, componentType) {
    switch (componentType) {
      case 5126:
        return f;
      case 5123:
        return Math.round(MathUtils2.clamp(f, 0, 1) * 65535);
      case 5121:
        return Math.round(MathUtils2.clamp(f, 0, 1) * 255);
      case 5122:
        return Math.round(MathUtils2.clamp(f, -1, 1) * 32767);
      case 5120:
        return Math.round(MathUtils2.clamp(f, -1, 1) * 127);
      default:
        throw new Error("Invalid component type.");
    }
  }
  /**
  * Decompose a mat4 to TRS properties.
  *
  * Equivalent to the Matrix4 decompose() method in three.js, and intentionally not using the
  * gl-matrix version. See: https://github.com/toji/gl-matrix/issues/408
  *
  * @param srcMat Matrix element, to be decomposed to TRS properties.
  * @param dstTranslation Translation element, to be overwritten.
  * @param dstRotation Rotation element, to be overwritten.
  * @param dstScale Scale element, to be overwritten.
  */
  static decompose(srcMat, dstTranslation, dstRotation, dstScale) {
    let sx = length([
      srcMat[0],
      srcMat[1],
      srcMat[2]
    ]), sy = length([
      srcMat[4],
      srcMat[5],
      srcMat[6]
    ]), sz = length([
      srcMat[8],
      srcMat[9],
      srcMat[10]
    ]);
    determinant(srcMat) < 0 && (sx = -sx), dstTranslation[0] = srcMat[12], dstTranslation[1] = srcMat[13], dstTranslation[2] = srcMat[14];
    let _m1 = srcMat.slice(), invSX = 1 / sx, invSY = 1 / sy, invSZ = 1 / sz;
    _m1[0] *= invSX, _m1[1] *= invSX, _m1[2] *= invSX, _m1[4] *= invSY, _m1[5] *= invSY, _m1[6] *= invSY, _m1[8] *= invSZ, _m1[9] *= invSZ, _m1[10] *= invSZ, getRotation(dstRotation, _m1), dstScale[0] = sx, dstScale[1] = sy, dstScale[2] = sz;
  }
  /**
  * Compose TRS properties to a mat4.
  *
  * Equivalent to the Matrix4 compose() method in three.js, and intentionally not using the
  * gl-matrix version. See: https://github.com/toji/gl-matrix/issues/408
  *
  * @param srcTranslation Translation element of matrix.
  * @param srcRotation Rotation element of matrix.
  * @param srcScale Scale element of matrix.
  * @param dstMat Matrix element, to be modified and returned.
  * @returns dstMat, overwritten to mat4 equivalent of given TRS properties.
  */
  static compose(srcTranslation, srcRotation, srcScale, dstMat) {
    let te = dstMat, x = srcRotation[0], y = srcRotation[1], z = srcRotation[2], w = srcRotation[3], x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2, sx = srcScale[0], sy = srcScale[1], sz = srcScale[2];
    return te[0] = (1 - (yy + zz)) * sx, te[1] = (xy + wz) * sx, te[2] = (xz - wy) * sx, te[3] = 0, te[4] = (xy - wz) * sy, te[5] = (1 - (xx + zz)) * sy, te[6] = (yz + wx) * sy, te[7] = 0, te[8] = (xz + wy) * sz, te[9] = (yz - wx) * sz, te[10] = (1 - (xx + yy)) * sz, te[11] = 0, te[12] = srcTranslation[0], te[13] = srcTranslation[1], te[14] = srcTranslation[2], te[15] = 1, te;
  }
};
function equalsRef(refA, refB) {
  if (!!refA != !!refB) return !1;
  let a = refA.getChild(), b = refB.getChild();
  return a === b || a.equals(b);
}
function equalsRefSet(refSetA, refSetB) {
  if (!!refSetA != !!refSetB) return !1;
  let refValuesA = refSetA.values(), refValuesB = refSetB.values();
  if (refValuesA.length !== refValuesB.length) return !1;
  for (let i = 0; i < refValuesA.length; i++) {
    let a = refValuesA[i], b = refValuesB[i];
    if (a.getChild() !== b.getChild() && !a.getChild().equals(b.getChild()))
      return !1;
  }
  return !0;
}
function equalsRefMap(refMapA, refMapB) {
  if (!!refMapA != !!refMapB) return !1;
  let keysA = refMapA.keys(), keysB = refMapB.keys();
  if (keysA.length !== keysB.length) return !1;
  for (let key3 of keysA) {
    let refA = refMapA.get(key3), refB = refMapB.get(key3);
    if (!!refA != !!refB) return !1;
    let a = refA.getChild(), b = refB.getChild();
    if (a !== b && !a.equals(b))
      return !1;
  }
  return !0;
}
function equalsArray(a, b) {
  if (a === b) return !0;
  if (!!a != !!b || !a || !b || a.length !== b.length) return !1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return !1;
  return !0;
}
function equalsObject(_a, _b) {
  if (_a === _b) return !0;
  if (!!_a != !!_b) return !1;
  if (!isPlainObject(_a) || !isPlainObject(_b)) return _a === _b;
  let a = _a, b = _b, numKeysA = 0, numKeysB = 0, key3;
  for (key3 in a) numKeysA++;
  for (key3 in b) numKeysB++;
  if (numKeysA !== numKeysB) return !1;
  for (key3 in a) {
    let valueA = a[key3], valueB = b[key3];
    if (isArray(valueA) && isArray(valueB)) {
      if (!equalsArray(valueA, valueB)) return !1;
    } else if (isPlainObject(valueA) && isPlainObject(valueB)) {
      if (!equalsObject(valueA, valueB)) return !1;
    } else if (valueA !== valueB) return !1;
  }
  return !0;
}
function isArray(value) {
  return Array.isArray(value) || ArrayBuffer.isView(value);
}
var ALPHABET = "23456789abdegjkmnpqrvwxyzABDEGJKMNPQRVWXYZ", UNIQUE_RETRIES = 999, ID_LENGTH = 6, previousIDs = /* @__PURE__ */ new Set(), generateOne = function() {
  let rtn = "";
  for (let i = 0; i < ID_LENGTH; i++) rtn += ALPHABET.charAt(Math.floor(Math.random() * 42));
  return rtn;
}, uuid = function() {
  for (let retries = 0; retries < UNIQUE_RETRIES; retries++) {
    let id = generateOne();
    if (!previousIDs.has(id))
      return previousIDs.add(id), id;
  }
  return "";
}, COPY_IDENTITY = (t) => t, EMPTY_SET = /* @__PURE__ */ new Set(), Property = class extends GraphNode {
  /** @hidden */
  constructor(graph, name = "") {
    super(graph), this[$attributes].name = name, this.init(), this.dispatchEvent({ type: "create" });
  }
  /**
  * Returns the Graph associated with this Property. For internal use.
  * @hidden
  * @experimental
  */
  getGraph() {
    return this.graph;
  }
  /**
  * Returns default attributes for the property. Empty lists and maps should be initialized
  * to empty arrays and objects. Always invoke `super.getDefaults()` and extend the result.
  */
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      name: "",
      extras: {}
    });
  }
  /** @hidden */
  set(attribute, value) {
    return Array.isArray(value) && (value = value.slice()), super.set(attribute, value);
  }
  /**********************************************************************************************
  * Name.
  */
  /**
  * Returns the name of this property. While names are not required to be unique, this is
  * encouraged, and non-unique names will be overwritten in some tools. For custom data about
  * a property, prefer to use Extras.
  */
  getName() {
    return this.get("name");
  }
  /**
  * Sets the name of this property. While names are not required to be unique, this is
  * encouraged, and non-unique names will be overwritten in some tools. For custom data about
  * a property, prefer to use Extras.
  */
  setName(name) {
    return this.set("name", name);
  }
  /**********************************************************************************************
  * Extras.
  */
  /**
  * Returns a reference to the Extras object, containing application-specific data for this
  * Property. Extras should be an Object, not a primitive value, for best portability.
  */
  getExtras() {
    return this.get("extras");
  }
  /**
  * Updates the Extras object, containing application-specific data for this Property. Extras
  * should be an Object, not a primitive value, for best portability.
  */
  setExtras(extras) {
    return this.set("extras", extras);
  }
  /**********************************************************************************************
  * Graph state.
  */
  /**
  * Makes a copy of this property, with the same resources (by reference) as the original.
  */
  clone() {
    let PropertyClass = this.constructor;
    return new PropertyClass(this.graph).copy(this, COPY_IDENTITY);
  }
  /**
  * Copies all data from another property to this one. Child properties are copied by reference,
  * unless a 'resolve' function is given to override that.
  * @param other Property to copy references from.
  * @param resolve Function to resolve each Property being transferred. Default is identity.
  */
  copy(other, resolve4 = COPY_IDENTITY) {
    for (let key3 in this[$attributes]) {
      let value = this[$attributes][key3];
      if (value instanceof GraphEdge)
        this[$immutableKeys].has(key3) || value.dispose();
      else if (value instanceof RefList || value instanceof RefSet) for (let ref of value.values()) ref.dispose();
      else if (value instanceof RefMap) for (let ref of value.values()) ref.dispose();
    }
    for (let key3 in other[$attributes]) {
      let thisValue = this[$attributes][key3], otherValue = other[$attributes][key3];
      if (otherValue instanceof GraphEdge)
        this[$immutableKeys].has(key3) ? thisValue.getChild().copy(resolve4(otherValue.getChild()), resolve4) : this.setRef(key3, resolve4(otherValue.getChild()), otherValue.getAttributes());
      else if (otherValue instanceof RefSet || otherValue instanceof RefList) for (let ref of otherValue.values()) this.addRef(key3, resolve4(ref.getChild()), ref.getAttributes());
      else if (otherValue instanceof RefMap) for (let subkey of otherValue.keys()) {
        let ref = otherValue.get(subkey);
        this.setRefMap(key3, subkey, resolve4(ref.getChild()), ref.getAttributes());
      }
      else isPlainObject(otherValue) ? this[$attributes][key3] = JSON.parse(JSON.stringify(otherValue)) : Array.isArray(otherValue) || otherValue instanceof ArrayBuffer || ArrayBuffer.isView(otherValue) ? this[$attributes][key3] = otherValue.slice() : this[$attributes][key3] = otherValue;
    }
    return this;
  }
  /**
  * Returns true if two properties are deeply equivalent, recursively comparing the attributes
  * of the properties. Optionally, a 'skip' set may be included, specifying attributes whose
  * values should not be considered in the comparison.
  *
  * Example: Two {@link Primitive Primitives} are equivalent if they have accessors and
  * materials with equivalent content — but not necessarily the same specific accessors
  * and materials.
  */
  equals(other, skip = EMPTY_SET) {
    if (this === other) return !0;
    if (this.propertyType !== other.propertyType) return !1;
    for (let key3 in this[$attributes]) {
      if (skip.has(key3)) continue;
      let a = this[$attributes][key3], b = other[$attributes][key3];
      if (a instanceof GraphEdge || b instanceof GraphEdge) {
        if (!equalsRef(a, b)) return !1;
      } else if (a instanceof RefSet || b instanceof RefSet || a instanceof RefList || b instanceof RefList) {
        if (!equalsRefSet(a, b)) return !1;
      } else if (a instanceof RefMap || b instanceof RefMap) {
        if (!equalsRefMap(a, b)) return !1;
      } else if (isPlainObject(a) || isPlainObject(b)) {
        if (!equalsObject(a, b)) return !1;
      } else if (isArray(a) || isArray(b)) {
        if (!equalsArray(a, b)) return !1;
      } else if (a !== b) return !1;
    }
    return !0;
  }
  detach() {
    return this.graph.disconnectParents(this, (n) => n.propertyType !== "Root"), this;
  }
  /**
  * Returns a list of all properties that hold a reference to this property. For example, a
  * material may hold references to various textures, but a texture does not hold references
  * to the materials that use it.
  *
  * It is often necessary to filter the results for a particular type: some resources, like
  * {@link Accessor}s, may be referenced by different types of properties. Most properties
  * include the {@link Root} as a parent, which is usually not of interest.
  *
  * Usage:
  *
  * ```ts
  * const materials = texture
  * 	.listParents()
  * 	.filter((p) => p instanceof Material)
  * ```
  */
  listParents() {
    return this.graph.listParents(this);
  }
}, ExtensibleProperty = class extends Property {
  getDefaults() {
    return Object.assign(super.getDefaults(), { extensions: new RefMap() });
  }
  /** Returns an {@link ExtensionProperty} attached to this Property, if any. */
  getExtension(name) {
    return this.getRefMap("extensions", name);
  }
  /**
  * Attaches the given {@link ExtensionProperty} to this Property. For a given extension, only
  * one ExtensionProperty may be attached to any one Property at a time.
  */
  setExtension(name, extensionProperty) {
    return extensionProperty && extensionProperty._validateParent(this), this.setRefMap("extensions", name, extensionProperty);
  }
  /** Lists all {@link ExtensionProperty} instances attached to this Property. */
  listExtensions() {
    return this.listRefMapValues("extensions");
  }
}, Accessor = class Accessor2 extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  /** Element type contained by the accessor (SCALAR, VEC2, ...). */
  static Type = {
    /** Scalar, having 1 value per element. */
    SCALAR: "SCALAR",
    /** 2-component vector, having 2 components per element. */
    VEC2: "VEC2",
    /** 3-component vector, having 3 components per element. */
    VEC3: "VEC3",
    /** 4-component vector, having 4 components per element. */
    VEC4: "VEC4",
    /** 2x2 matrix, having 4 components per element. */
    MAT2: "MAT2",
    /** 3x3 matrix, having 9 components per element. */
    MAT3: "MAT3",
    /** 4x3 matrix, having 16 components per element. */
    MAT4: "MAT4"
  };
  /** Data type of the values composing each element in the accessor. */
  static ComponentType = {
    /**
    * 1-byte signed integer, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Int8Array Int8Array}.
    */
    BYTE: 5120,
    /**
    * 1-byte unsigned integer, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint8Array Uint8Array}.
    */
    UNSIGNED_BYTE: 5121,
    /**
    * 2-byte signed integer, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Int16Array Int16Array}.
    */
    SHORT: 5122,
    /**
    * 2-byte unsigned integer, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint16Array Uint16Array}.
    */
    UNSIGNED_SHORT: 5123,
    /**
    * 4-byte unsigned integer, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint32Array Uint32Array}.
    */
    UNSIGNED_INT: 5125,
    /**
    * 4-byte floating point number, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Float32Array Float32Array}.
    */
    FLOAT: 5126,
    /**
    * 2-byte floating point number, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Float16Array Float16Array}.
    * Requires {@link KHRAccessorFloat16}.
    */
    FLOAT16: 5131,
    /**
    * 8-byte floating point number, stored as
    * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Float64Array Float64Array}.
    * Requires {@link KHRAccessorFloat64}.
    */
    FLOAT64: 5130
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "Accessor";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      array: null,
      type: Accessor2.Type.SCALAR,
      componentType: Accessor2.ComponentType.FLOAT,
      normalized: !1,
      sparse: !1,
      buffer: null
    });
  }
  /**********************************************************************************************
  * Static.
  */
  /** Returns size of a given element type, in components. */
  static getElementSize(type) {
    switch (type) {
      case Accessor2.Type.SCALAR:
        return 1;
      case Accessor2.Type.VEC2:
        return 2;
      case Accessor2.Type.VEC3:
        return 3;
      case Accessor2.Type.VEC4:
        return 4;
      case Accessor2.Type.MAT2:
        return 4;
      case Accessor2.Type.MAT3:
        return 9;
      case Accessor2.Type.MAT4:
        return 16;
      default:
        throw new Error("Unexpected type: " + type);
    }
  }
  /** Returns size of a given component type, in bytes. */
  static getComponentSize(componentType) {
    switch (componentType) {
      case Accessor2.ComponentType.BYTE:
      case Accessor2.ComponentType.UNSIGNED_BYTE:
        return 1;
      case Accessor2.ComponentType.SHORT:
      case Accessor2.ComponentType.UNSIGNED_SHORT:
        return 2;
      case Accessor2.ComponentType.UNSIGNED_INT:
      case Accessor2.ComponentType.FLOAT:
        return 4;
      case Accessor2.ComponentType.FLOAT16:
        return 2;
      case Accessor2.ComponentType.FLOAT64:
        return 8;
      default:
        throw new Error("Unexpected component type: " + componentType);
    }
  }
  /**********************************************************************************************
  * Min/max bounds.
  */
  /**
  * Minimum value of each component in this attribute. Unlike in a final glTF file, values
  * returned by this method will reflect the minimum accounting for {@link .normalized}
  * state.
  */
  getMinNormalized(target) {
    let normalized = this.getNormalized(), elementSize = this.getElementSize(), componentType = this.getComponentType();
    if (this.getMin(target), normalized) for (let j = 0; j < elementSize; j++) target[j] = MathUtils.decodeNormalizedInt(target[j], componentType);
    return target;
  }
  /**
  * Minimum value of each component in this attribute. Values returned by this method do not
  * reflect normalization: use {@link .getMinNormalized} in that case.
  */
  getMin(target) {
    let array = this.getArray(), count = this.getCount(), elementSize = this.getElementSize();
    for (let j = 0; j < elementSize; j++) target[j] = 1 / 0;
    for (let i = 0; i < count * elementSize; i += elementSize) for (let j = 0; j < elementSize; j++) {
      let value = array[i + j];
      Number.isFinite(value) && (target[j] = Math.min(target[j], value));
    }
    return target;
  }
  /**
  * Maximum value of each component in this attribute. Unlike in a final glTF file, values
  * returned by this method will reflect the minimum accounting for {@link .normalized}
  * state.
  */
  getMaxNormalized(target) {
    let normalized = this.getNormalized(), elementSize = this.getElementSize(), componentType = this.getComponentType();
    if (this.getMax(target), normalized) for (let j = 0; j < elementSize; j++) target[j] = MathUtils.decodeNormalizedInt(target[j], componentType);
    return target;
  }
  /**
  * Maximum value of each component in this attribute. Values returned by this method do not
  * reflect normalization: use {@link .getMinNormalized} in that case.
  */
  getMax(target) {
    let array = this.get("array"), count = this.getCount(), elementSize = this.getElementSize();
    for (let j = 0; j < elementSize; j++) target[j] = -1 / 0;
    for (let i = 0; i < count * elementSize; i += elementSize) for (let j = 0; j < elementSize; j++) {
      let value = array[i + j];
      Number.isFinite(value) && (target[j] = Math.max(target[j], value));
    }
    return target;
  }
  /**********************************************************************************************
  * Layout.
  */
  /**
  * Number of elements in the accessor. An array of length 30, containing 10 `VEC3` elements,
  * will have a count of 10.
  */
  getCount() {
    let array = this.get("array");
    return array ? array.length / this.getElementSize() : 0;
  }
  /** Type of element stored in the accessor. `VEC2`, `VEC3`, etc. */
  getType() {
    return this.get("type");
  }
  /**
  * Sets type of element stored in the accessor. `VEC2`, `VEC3`, etc. Array length must be a
  * multiple of the component size (`VEC2` = 2, `VEC3` = 3, ...) for the selected type.
  */
  setType(type) {
    return this.set("type", type);
  }
  /**
  * Number of components in each element of the accessor. For example, the element size of a
  * `VEC2` accessor is 2. This value is determined automatically based on array length and
  * accessor type, specified with {@link Accessor.setType setType()}.
  */
  getElementSize() {
    return Accessor2.getElementSize(this.get("type"));
  }
  /**
  * Size of each component (a value in the raw array), in bytes. For example, the
  * `componentSize` of data backed by a `float32` array is 4 bytes.
  */
  getComponentSize() {
    return this.get("array").BYTES_PER_ELEMENT;
  }
  /**
  * Component type (float32, uint16, etc.). This value is determined automatically, and can only
  * be modified by replacing the underlying array.
  */
  getComponentType() {
    return this.get("componentType");
  }
  /**********************************************************************************************
  * Normalization.
  */
  /**
  * Specifies whether integer data values should be normalized (true) to [0, 1] (for unsigned
  * types) or [-1, 1] (for signed types), or converted directly (false) when they are accessed.
  * This property is defined only for accessors that contain vertex attributes or animation
  * output data.
  */
  getNormalized() {
    return this.get("normalized");
  }
  /**
  * Specifies whether integer data values should be normalized (true) to [0, 1] (for unsigned
  * types) or [-1, 1] (for signed types), or converted directly (false) when they are accessed.
  * This property is defined only for accessors that contain vertex attributes or animation
  * output data.
  */
  setNormalized(normalized) {
    return this.set("normalized", normalized);
  }
  /**********************************************************************************************
  * Data access.
  */
  /**
  * Returns the scalar element value at the given index. For
  * {@link Accessor.getNormalized normalized} integer accessors, values are
  * decoded and returned in floating-point form.
  */
  getScalar(index) {
    let elementSize = this.getElementSize(), componentType = this.getComponentType(), array = this.getArray();
    return this.getNormalized() ? MathUtils.decodeNormalizedInt(array[index * elementSize], componentType) : array[index * elementSize];
  }
  /**
  * Assigns the scalar element value at the given index. For
  * {@link Accessor.getNormalized normalized} integer accessors, "value" should be
  * given in floating-point form — it will be integer-encoded before writing
  * to the underlying array.
  */
  setScalar(index, x) {
    let elementSize = this.getElementSize(), componentType = this.getComponentType(), array = this.getArray();
    return this.getNormalized() ? array[index * elementSize] = MathUtils.encodeNormalizedInt(x, componentType) : array[index * elementSize] = x, this;
  }
  /**
  * Returns the vector or matrix element value at the given index. For
  * {@link Accessor.getNormalized normalized} integer accessors, values are
  * decoded and returned in floating-point form.
  *
  * Example:
  *
  * ```javascript
  * import { add } from 'gl-matrix/add';
  *
  * const element = [];
  * const offset = [1, 1, 1];
  *
  * for (let i = 0; i < accessor.getCount(); i++) {
  * 	accessor.getElement(i, element);
  * 	add(element, element, offset);
  * 	accessor.setElement(i, element);
  * }
  * ```
  */
  getElement(index, target) {
    let normalized = this.getNormalized(), elementSize = this.getElementSize(), componentType = this.getComponentType(), array = this.getArray();
    for (let i = 0; i < elementSize; i++) normalized ? target[i] = MathUtils.decodeNormalizedInt(array[index * elementSize + i], componentType) : target[i] = array[index * elementSize + i];
    return target;
  }
  /**
  * Assigns the vector or matrix element value at the given index. For
  * {@link Accessor.getNormalized normalized} integer accessors, "value" should be
  * given in floating-point form — it will be integer-encoded before writing
  * to the underlying array.
  *
  * Example:
  *
  * ```javascript
  * import { add } from 'gl-matrix/add';
  *
  * const element = [];
  * const offset = [1, 1, 1];
  *
  * for (let i = 0; i < accessor.getCount(); i++) {
  * 	accessor.getElement(i, element);
  * 	add(element, element, offset);
  * 	accessor.setElement(i, element);
  * }
  * ```
  */
  setElement(index, value) {
    let normalized = this.getNormalized(), elementSize = this.getElementSize(), componentType = this.getComponentType(), array = this.getArray();
    for (let i = 0; i < elementSize; i++) normalized ? array[index * elementSize + i] = MathUtils.encodeNormalizedInt(value[i], componentType) : array[index * elementSize + i] = value[i];
    return this;
  }
  /**********************************************************************************************
  * Raw data storage.
  */
  /**
  * Specifies whether the accessor should be stored sparsely. When written to a glTF file, sparse
  * accessors store only values that differ from base values. When loaded in glTF Transform (or most
  * runtimes) a sparse accessor can be treated like any other accessor. Currently, glTF Transform always
  * uses zeroes for the base values when writing files.
  * @experimental
  */
  getSparse() {
    return this.get("sparse");
  }
  /**
  * Specifies whether the accessor should be stored sparsely. When written to a glTF file, sparse
  * accessors store only values that differ from base values. When loaded in glTF Transform (or most
  * runtimes) a sparse accessor can be treated like any other accessor. Currently, glTF Transform always
  * uses zeroes for the base values when writing files.
  * @experimental
  */
  setSparse(sparse) {
    return this.set("sparse", sparse);
  }
  /** Returns the {@link Buffer} into which this accessor will be organized. */
  getBuffer() {
    return this.getRef("buffer");
  }
  /** Assigns the {@link Buffer} into which this accessor will be organized. */
  setBuffer(buffer) {
    return this.setRef("buffer", buffer);
  }
  /** Returns the raw typed array underlying this accessor. */
  getArray() {
    return this.get("array");
  }
  /** Assigns the raw typed array underlying this accessor. */
  setArray(array) {
    return this.set("componentType", array ? arrayToComponentType(array) : Accessor2.ComponentType.FLOAT), this.set("array", array), this;
  }
  /** Returns the total bytelength of this accessor, exclusive of padding. */
  getByteLength() {
    let array = this.get("array");
    return array ? array.byteLength : 0;
  }
};
function arrayToComponentType(array) {
  switch (array.constructor) {
    case Float32Array:
      return Accessor.ComponentType.FLOAT;
    case Uint32Array:
      return Accessor.ComponentType.UNSIGNED_INT;
    case Uint16Array:
      return Accessor.ComponentType.UNSIGNED_SHORT;
    case Uint8Array:
      return Accessor.ComponentType.UNSIGNED_BYTE;
    case Int16Array:
      return Accessor.ComponentType.SHORT;
    case Int8Array:
      return Accessor.ComponentType.BYTE;
    case Float64Array:
      return Accessor.ComponentType.FLOAT64;
  }
  if (typeof Float16Array < "u" && array.constructor === Float16Array) return Accessor.ComponentType.FLOAT16;
  throw new Error("Unknown accessor componentType.");
}
var Animation = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Animation";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      channels: new RefSet(),
      samplers: new RefSet()
    });
  }
  /** Adds an {@link AnimationChannel} to this Animation. */
  addChannel(channel) {
    return this.addRef("channels", channel);
  }
  /** Removes an {@link AnimationChannel} from this Animation. */
  removeChannel(channel) {
    return this.removeRef("channels", channel);
  }
  /** Lists {@link AnimationChannel}s in this Animation. */
  listChannels() {
    return this.listRefs("channels");
  }
  /** Adds an {@link AnimationSampler} to this Animation. */
  addSampler(sampler) {
    return this.addRef("samplers", sampler);
  }
  /** Removes an {@link AnimationSampler} from this Animation. */
  removeSampler(sampler) {
    return this.removeRef("samplers", sampler);
  }
  /** Lists {@link AnimationSampler}s in this Animation. */
  listSamplers() {
    return this.listRefs("samplers");
  }
}, AnimationChannel = class extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  /** Name of the property to be modified by an animation channel. */
  static TargetPath = {
    /** Channel targets {@link Node.setTranslation}. */
    TRANSLATION: "translation",
    /** Channel targets {@link Node.setRotation}. */
    ROTATION: "rotation",
    /** Channel targets {@link Node.setScale}. */
    SCALE: "scale",
    /** Channel targets {@link Node.setWeights}, affecting {@link PrimitiveTarget} weights. */
    WEIGHTS: "weights"
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "AnimationChannel";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      targetPath: null,
      targetNode: null,
      sampler: null
    });
  }
  /**********************************************************************************************
  * Properties.
  */
  /**
  * Path (property) animated on the target {@link Node}. Supported values include:
  * `translation`, `rotation`, `scale`, or `weights`.
  */
  getTargetPath() {
    return this.get("targetPath");
  }
  /**
  * Path (property) animated on the target {@link Node}. Supported values include:
  * `translation`, `rotation`, `scale`, or `weights`.
  */
  setTargetPath(targetPath) {
    return this.set("targetPath", targetPath);
  }
  /** Target {@link Node} animated by the channel. */
  getTargetNode() {
    return this.getRef("targetNode");
  }
  /** Target {@link Node} animated by the channel. */
  setTargetNode(targetNode) {
    return this.setRef("targetNode", targetNode);
  }
  /**
  * Keyframe data input/output values for the channel. Must be attached to the same
  * {@link Animation}.
  */
  getSampler() {
    return this.getRef("sampler");
  }
  /**
  * Keyframe data input/output values for the channel. Must be attached to the same
  * {@link Animation}.
  */
  setSampler(sampler) {
    return this.setRef("sampler", sampler);
  }
}, AnimationSampler = class AnimationSampler2 extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  /** Interpolation method. */
  static Interpolation = {
    /** Animated values are linearly interpolated between keyframes. */
    LINEAR: "LINEAR",
    /** Animated values remain constant from one keyframe until the next keyframe. */
    STEP: "STEP",
    /** Animated values are interpolated according to given cubic spline tangents. */
    CUBICSPLINE: "CUBICSPLINE"
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "AnimationSampler";
  }
  getDefaultAttributes() {
    return Object.assign(super.getDefaults(), {
      interpolation: AnimationSampler2.Interpolation.LINEAR,
      input: null,
      output: null
    });
  }
  /**********************************************************************************************
  * Static.
  */
  /** Interpolation mode: `STEP`, `LINEAR`, or `CUBICSPLINE`. */
  getInterpolation() {
    return this.get("interpolation");
  }
  /** Interpolation mode: `STEP`, `LINEAR`, or `CUBICSPLINE`. */
  setInterpolation(interpolation) {
    return this.set("interpolation", interpolation);
  }
  /** Times for each keyframe, in seconds. */
  getInput() {
    return this.getRef("input");
  }
  /** Times for each keyframe, in seconds. */
  setInput(input) {
    return this.setRef("input", input, { usage: "OTHER" });
  }
  /**
  * Values for each keyframe. For `CUBICSPLINE` interpolation, output also contains in/out
  * tangents.
  */
  getOutput() {
    return this.getRef("output");
  }
  /**
  * Values for each keyframe. For `CUBICSPLINE` interpolation, output also contains in/out
  * tangents.
  */
  setOutput(output) {
    return this.setRef("output", output, { usage: "OTHER" });
  }
}, Buffer$1 = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Buffer";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { uri: "" });
  }
  /**
  * Returns the URI (or filename) of this buffer (e.g. 'myBuffer.bin'). URIs are strongly
  * encouraged to be relative paths, rather than absolute. Use of a protocol (like `file://`)
  * is possible for custom applications, but will limit the compatibility of the asset with most
  * tools.
  *
  * Buffers commonly use the extension `.bin`, though this is not required.
  */
  getURI() {
    return this.get("uri");
  }
  /**
  * Sets the URI (or filename) of this buffer (e.g. 'myBuffer.bin'). URIs are strongly
  * encouraged to be relative paths, rather than absolute. Use of a protocol (like `file://`)
  * is possible for custom applications, but will limit the compatibility of the asset with most
  * tools.
  *
  * Buffers commonly use the extension `.bin`, though this is not required.
  */
  setURI(uri) {
    return this.set("uri", uri);
  }
}, Camera = class Camera2 extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  static Type = {
    /** A perspective camera representing a perspective projection matrix. */
    PERSPECTIVE: "perspective",
    /** An orthographic camera representing an orthographic projection matrix. */
    ORTHOGRAPHIC: "orthographic"
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "Camera";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      type: Camera2.Type.PERSPECTIVE,
      znear: 0.1,
      zfar: 100,
      aspectRatio: null,
      yfov: Math.PI * 2 * 50 / 360,
      xmag: 1,
      ymag: 1
    });
  }
  /**********************************************************************************************
  * Common.
  */
  /** Specifies if the camera uses a perspective or orthographic projection. */
  getType() {
    return this.get("type");
  }
  /** Specifies if the camera uses a perspective or orthographic projection. */
  setType(type) {
    return this.set("type", type);
  }
  /** Floating-point distance to the near clipping plane. */
  getZNear() {
    return this.get("znear");
  }
  /** Floating-point distance to the near clipping plane. */
  setZNear(znear) {
    return this.set("znear", znear);
  }
  /**
  * Floating-point distance to the far clipping plane. When defined, zfar must be greater than
  * znear. If zfar is undefined, runtime must use infinite projection matrix.
  */
  getZFar() {
    return this.get("zfar");
  }
  /**
  * Floating-point distance to the far clipping plane. When defined, zfar must be greater than
  * znear. If zfar is undefined, runtime must use infinite projection matrix.
  */
  setZFar(zfar) {
    return this.set("zfar", zfar);
  }
  /**********************************************************************************************
  * Perspective.
  */
  /**
  * Floating-point aspect ratio of the field of view. When undefined, the aspect ratio of the
  * canvas is used.
  */
  getAspectRatio() {
    return this.get("aspectRatio");
  }
  /**
  * Floating-point aspect ratio of the field of view. When undefined, the aspect ratio of the
  * canvas is used.
  */
  setAspectRatio(aspectRatio) {
    return this.set("aspectRatio", aspectRatio);
  }
  /** Floating-point vertical field of view in radians. */
  getYFov() {
    return this.get("yfov");
  }
  /** Floating-point vertical field of view in radians. */
  setYFov(yfov) {
    return this.set("yfov", yfov);
  }
  /**********************************************************************************************
  * Orthographic.
  */
  /**
  * Floating-point horizontal magnification of the view, and half the view's width
  * in world units.
  */
  getXMag() {
    return this.get("xmag");
  }
  /**
  * Floating-point horizontal magnification of the view, and half the view's width
  * in world units.
  */
  setXMag(xmag) {
    return this.set("xmag", xmag);
  }
  /**
  * Floating-point vertical magnification of the view, and half the view's height
  * in world units.
  */
  getYMag() {
    return this.get("ymag");
  }
  /**
  * Floating-point vertical magnification of the view, and half the view's height
  * in world units.
  */
  setYMag(ymag) {
    return this.set("ymag", ymag);
  }
}, ExtensionProperty = class extends Property {
  static EXTENSION_NAME;
  /** @hidden */
  _validateParent(parent) {
    if (!this.parentTypes.includes(parent.propertyType)) throw new Error(`Parent "${parent.propertyType}" invalid for child "${this.propertyType}".`);
  }
}, TextureInfo = class TextureInfo2 extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  /** UV wrapping mode. Values correspond to WebGL enums. */
  static WrapMode = {
    /** */
    CLAMP_TO_EDGE: 33071,
    /** */
    MIRRORED_REPEAT: 33648,
    /** */
    REPEAT: 10497
  };
  /** Magnification filter. Values correspond to WebGL enums. */
  static MagFilter = {
    /** */
    NEAREST: 9728,
    /** */
    LINEAR: 9729
  };
  /** Minification filter. Values correspond to WebGL enums. */
  static MinFilter = {
    /** */
    NEAREST: 9728,
    /** */
    LINEAR: 9729,
    /** */
    NEAREST_MIPMAP_NEAREST: 9984,
    /** */
    LINEAR_MIPMAP_NEAREST: 9985,
    /** */
    NEAREST_MIPMAP_LINEAR: 9986,
    /** */
    LINEAR_MIPMAP_LINEAR: 9987
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "TextureInfo";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      texCoord: 0,
      magFilter: null,
      minFilter: null,
      wrapS: TextureInfo2.WrapMode.REPEAT,
      wrapT: TextureInfo2.WrapMode.REPEAT
    });
  }
  /**********************************************************************************************
  * Texture coordinates.
  */
  /** Returns the texture coordinate (UV set) index for the texture. */
  getTexCoord() {
    return this.get("texCoord");
  }
  /** Sets the texture coordinate (UV set) index for the texture. */
  setTexCoord(texCoord) {
    return this.set("texCoord", texCoord);
  }
  /**********************************************************************************************
  * Min/mag filter.
  */
  /** Returns the magnification filter applied to the texture. */
  getMagFilter() {
    return this.get("magFilter");
  }
  /** Sets the magnification filter applied to the texture. */
  setMagFilter(magFilter) {
    return this.set("magFilter", magFilter);
  }
  /** Sets the minification filter applied to the texture. */
  getMinFilter() {
    return this.get("minFilter");
  }
  /** Returns the minification filter applied to the texture. */
  setMinFilter(minFilter) {
    return this.set("minFilter", minFilter);
  }
  /**********************************************************************************************
  * UV wrapping.
  */
  /** Returns the S (U) wrapping mode for UVs used by the texture. */
  getWrapS() {
    return this.get("wrapS");
  }
  /** Sets the S (U) wrapping mode for UVs used by the texture. */
  setWrapS(wrapS) {
    return this.set("wrapS", wrapS);
  }
  /** Returns the T (V) wrapping mode for UVs used by the texture. */
  getWrapT() {
    return this.get("wrapT");
  }
  /** Sets the T (V) wrapping mode for UVs used by the texture. */
  setWrapT(wrapT) {
    return this.set("wrapT", wrapT);
  }
}, { R, G, B, A } = TextureChannel, Material = class Material2 extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  static AlphaMode = {
    /**
    * The alpha value is ignored and the rendered output is fully opaque
    */
    OPAQUE: "OPAQUE",
    /**
    * The rendered output is either fully opaque or fully transparent depending on the alpha
    * value and the specified alpha cutoff value
    */
    MASK: "MASK",
    /**
    * The alpha value is used to composite the source and destination areas. The rendered
    * output is combined with the background using the normal painting operation (i.e. the
    * Porter and Duff over operator)
    */
    BLEND: "BLEND"
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "Material";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      alphaMode: Material2.AlphaMode.OPAQUE,
      alphaCutoff: 0.5,
      doubleSided: !1,
      baseColorFactor: [
        1,
        1,
        1,
        1
      ],
      baseColorTexture: null,
      baseColorTextureInfo: new TextureInfo(this.graph, "baseColorTextureInfo"),
      emissiveFactor: [
        0,
        0,
        0
      ],
      emissiveTexture: null,
      emissiveTextureInfo: new TextureInfo(this.graph, "emissiveTextureInfo"),
      normalScale: 1,
      normalTexture: null,
      normalTextureInfo: new TextureInfo(this.graph, "normalTextureInfo"),
      occlusionStrength: 1,
      occlusionTexture: null,
      occlusionTextureInfo: new TextureInfo(this.graph, "occlusionTextureInfo"),
      roughnessFactor: 1,
      metallicFactor: 1,
      metallicRoughnessTexture: null,
      metallicRoughnessTextureInfo: new TextureInfo(this.graph, "metallicRoughnessTextureInfo")
    });
  }
  /**********************************************************************************************
  * Double-sided / culling.
  */
  /** Returns true when both sides of triangles should be rendered. May impact performance. */
  getDoubleSided() {
    return this.get("doubleSided");
  }
  /** Sets whether to render both sides of triangles. May impact performance. */
  setDoubleSided(doubleSided) {
    return this.set("doubleSided", doubleSided);
  }
  /**********************************************************************************************
  * Alpha.
  */
  /** Returns material alpha, equivalent to baseColorFactor[3]. */
  getAlpha() {
    return this.get("baseColorFactor")[3];
  }
  /** Sets material alpha, equivalent to baseColorFactor[3]. */
  setAlpha(alpha) {
    let baseColorFactor = this.get("baseColorFactor").slice();
    return baseColorFactor[3] = alpha, this.set("baseColorFactor", baseColorFactor);
  }
  /**
  * Returns the mode of the material's alpha channels, which are provided by `baseColorFactor`
  * and `baseColorTexture`.
  *
  * - `OPAQUE`: Alpha value is ignored and the rendered output is fully opaque.
  * - `BLEND`: Alpha value is used to determine the transparency each pixel on a surface, and
  * 	the fraction of surface vs. background color in the final result. Alpha blending creates
  *	significant edge cases in realtime renderers, and some care when structuring the model is
  * 	necessary for good results. In particular, transparent geometry should be kept in separate
  * 	meshes or primitives from opaque geometry. The `depthWrite` or `zWrite` settings in engines
  * 	should usually be disabled on transparent materials.
  * - `MASK`: Alpha value is compared against `alphaCutoff` threshold for each pixel on a
  * 	surface, and the pixel is either fully visible or fully discarded based on that cutoff.
  * 	This technique is useful for things like leafs/foliage, grass, fabric meshes, and other
  * 	surfaces where no semitransparency is needed. With a good choice of `alphaCutoff`, surfaces
  * 	that don't require semitransparency can avoid the performance penalties and visual issues
  * 	involved with `BLEND` transparency.
  *
  * Reference:
  * - [glTF → material.alphaMode](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#materialalphamode)
  */
  getAlphaMode() {
    return this.get("alphaMode");
  }
  /** Sets the mode of the material's alpha channels. See {@link Material.getAlphaMode getAlphaMode} for details. */
  setAlphaMode(alphaMode) {
    return this.set("alphaMode", alphaMode);
  }
  /** Returns the visibility threshold; applied only when `.alphaMode='MASK'`. */
  getAlphaCutoff() {
    return this.get("alphaCutoff");
  }
  /** Sets the visibility threshold; applied only when `.alphaMode='MASK'`. */
  setAlphaCutoff(alphaCutoff) {
    return this.set("alphaCutoff", alphaCutoff);
  }
  /**********************************************************************************************
  * Base color.
  */
  /**
  * Base color / albedo factor; Linear-sRGB components.
  * See {@link Material.getBaseColorTexture getBaseColorTexture}.
  */
  getBaseColorFactor() {
    return this.get("baseColorFactor");
  }
  /**
  * Base color / albedo factor; Linear-sRGB components.
  * See {@link Material.getBaseColorTexture getBaseColorTexture}.
  */
  setBaseColorFactor(baseColorFactor) {
    return this.set("baseColorFactor", baseColorFactor);
  }
  /**
  * Base color / albedo. The visible color of a non-metallic surface under constant ambient
  * light would be a linear combination (multiplication) of its vertex colors, base color
  * factor, and base color texture. Lighting, and reflections in metallic or smooth surfaces,
  * also effect the final color. The alpha (`.a`) channel of base color factors and textures
  * will have varying effects, based on the setting of {@link Material.getAlphaMode getAlphaMode}.
  *
  * Reference:
  * - [glTF → material.pbrMetallicRoughness.baseColorFactor](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#pbrmetallicroughnessbasecolorfactor)
  */
  getBaseColorTexture() {
    return this.getRef("baseColorTexture");
  }
  /**
  * Settings affecting the material's use of its base color texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getBaseColorTextureInfo() {
    return this.getRef("baseColorTexture") ? this.getRef("baseColorTextureInfo") : null;
  }
  /** Sets base color / albedo texture. See {@link Material.getBaseColorTexture getBaseColorTexture}. */
  setBaseColorTexture(texture) {
    return this.setRef("baseColorTexture", texture, {
      channels: R | G | B | A,
      isColor: !0
    });
  }
  /**********************************************************************************************
  * Emissive.
  */
  /** Emissive color; Linear-sRGB components. See {@link Material.getEmissiveTexture getEmissiveTexture}. */
  getEmissiveFactor() {
    return this.get("emissiveFactor");
  }
  /** Emissive color; Linear-sRGB components. See {@link Material.getEmissiveTexture getEmissiveTexture}. */
  setEmissiveFactor(emissiveFactor) {
    return this.set("emissiveFactor", emissiveFactor);
  }
  /**
  * Emissive texture. Emissive color is added to any base color of the material, after any
  * lighting/shadowing are applied. An emissive color does not inherently "glow", or affect
  * objects around it at all. To create that effect, most viewers must also enable a
  * post-processing effect called "bloom".
  *
  * Reference:
  * - [glTF → material.emissiveTexture](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#materialemissivetexture)
  */
  getEmissiveTexture() {
    return this.getRef("emissiveTexture");
  }
  /**
  * Settings affecting the material's use of its emissive texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getEmissiveTextureInfo() {
    return this.getRef("emissiveTexture") ? this.getRef("emissiveTextureInfo") : null;
  }
  /** Sets emissive texture. See {@link Material.getEmissiveTexture getEmissiveTexture}. */
  setEmissiveTexture(texture) {
    return this.setRef("emissiveTexture", texture, {
      channels: R | G | B,
      isColor: !0
    });
  }
  /**********************************************************************************************
  * Normal.
  */
  /** Normal (surface detail) factor; linear multiplier. Affects `.normalTexture`. */
  getNormalScale() {
    return this.get("normalScale");
  }
  /** Normal (surface detail) factor; linear multiplier. Affects `.normalTexture`. */
  setNormalScale(scale) {
    return this.set("normalScale", scale);
  }
  /**
  * Normal (surface detail) texture.
  *
  * A tangent space normal map. The texture contains RGB components. Each texel represents the
  * XYZ components of a normal vector in tangent space. Red [0 to 255] maps to X [-1 to 1].
  * Green [0 to 255] maps to Y [-1 to 1]. Blue [128 to 255] maps to Z [1/255 to 1]. The normal
  * vectors use OpenGL conventions where +X is right and +Y is up. +Z points toward the viewer.
  *
  * Reference:
  * - [glTF → material.normalTexture](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#materialnormaltexture)
  */
  getNormalTexture() {
    return this.getRef("normalTexture");
  }
  /**
  * Settings affecting the material's use of its normal texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getNormalTextureInfo() {
    return this.getRef("normalTexture") ? this.getRef("normalTextureInfo") : null;
  }
  /** Sets normal (surface detail) texture. See {@link Material.getNormalTexture getNormalTexture}. */
  setNormalTexture(texture) {
    return this.setRef("normalTexture", texture, { channels: R | G | B });
  }
  /**********************************************************************************************
  * Occlusion.
  */
  /** (Ambient) Occlusion factor; linear multiplier. Affects `.occlusionTexture`. */
  getOcclusionStrength() {
    return this.get("occlusionStrength");
  }
  /** Sets (ambient) occlusion factor; linear multiplier. Affects `.occlusionTexture`. */
  setOcclusionStrength(strength) {
    return this.set("occlusionStrength", strength);
  }
  /**
  * (Ambient) Occlusion texture, generally used for subtle 'baked' shadowing effects that are
  * independent of an object's position, such as shading in inset areas and corners. Direct
  * lighting is not affected by occlusion, so at least one indirect light source must be present
  * in the scene for occlusion effects to be visible.
  *
  * The occlusion values are sampled from the R channel. Higher values indicate areas that
  * should receive full indirect lighting and lower values indicate no indirect lighting.
  *
  * Reference:
  * - [glTF → material.occlusionTexture](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#materialocclusiontexture)
  */
  getOcclusionTexture() {
    return this.getRef("occlusionTexture");
  }
  /**
  * Settings affecting the material's use of its occlusion texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getOcclusionTextureInfo() {
    return this.getRef("occlusionTexture") ? this.getRef("occlusionTextureInfo") : null;
  }
  /** Sets (ambient) occlusion texture. See {@link Material.getOcclusionTexture getOcclusionTexture}. */
  setOcclusionTexture(texture) {
    return this.setRef("occlusionTexture", texture, { channels: R });
  }
  /**********************************************************************************************
  * Metallic / roughness.
  */
  /**
  * Roughness factor; linear multiplier. Affects roughness channel of
  * `metallicRoughnessTexture`. See {@link Material.getMetallicRoughnessTexture getMetallicRoughnessTexture}.
  */
  getRoughnessFactor() {
    return this.get("roughnessFactor");
  }
  /**
  * Sets roughness factor; linear multiplier. Affects roughness channel of
  * `metallicRoughnessTexture`. See {@link Material.getMetallicRoughnessTexture getMetallicRoughnessTexture}.
  */
  setRoughnessFactor(factor) {
    return this.set("roughnessFactor", factor);
  }
  /**
  * Metallic factor; linear multiplier. Affects roughness channel of
  * `metallicRoughnessTexture`. See {@link Material.getMetallicRoughnessTexture getMetallicRoughnessTexture}.
  */
  getMetallicFactor() {
    return this.get("metallicFactor");
  }
  /**
  * Sets metallic factor; linear multiplier. Affects roughness channel of
  * `metallicRoughnessTexture`. See {@link Material.getMetallicRoughnessTexture getMetallicRoughnessTexture}.
  */
  setMetallicFactor(factor) {
    return this.set("metallicFactor", factor);
  }
  /**
  * Metallic roughness texture. The metalness values are sampled from the B channel. The
  * roughness values are sampled from the G channel. When a material is fully metallic,
  * or nearly so, it may require image-based lighting (i.e. an environment map) or global
  * illumination to appear well-lit.
  *
  * Reference:
  * - [glTF → material.pbrMetallicRoughness.metallicRoughnessTexture](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#pbrmetallicroughnessmetallicroughnesstexture)
  */
  getMetallicRoughnessTexture() {
    return this.getRef("metallicRoughnessTexture");
  }
  /**
  * Settings affecting the material's use of its metallic/roughness texture. If no texture is
  * attached, {@link TextureInfo} is `null`.
  */
  getMetallicRoughnessTextureInfo() {
    return this.getRef("metallicRoughnessTexture") ? this.getRef("metallicRoughnessTextureInfo") : null;
  }
  /**
  * Sets metallic/roughness texture.
  * See {@link Material.getMetallicRoughnessTexture getMetallicRoughnessTexture}.
  */
  setMetallicRoughnessTexture(texture) {
    return this.setRef("metallicRoughnessTexture", texture, { channels: G | B });
  }
}, Mesh = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Mesh";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      weights: [],
      primitives: new RefSet()
    });
  }
  /** Adds a {@link Primitive} to the mesh's draw call list. */
  addPrimitive(primitive) {
    return this.addRef("primitives", primitive);
  }
  /** Removes a {@link Primitive} from the mesh's draw call list. */
  removePrimitive(primitive) {
    return this.removeRef("primitives", primitive);
  }
  /** Lists {@link Primitive} draw calls of the mesh. */
  listPrimitives() {
    return this.listRefs("primitives");
  }
  /**
  * Initial weights of each {@link PrimitiveTarget} on this mesh. Each {@link Primitive} must
  * have the same number of targets. Most engines only support 4-8 active morph targets at a
  * time.
  */
  getWeights() {
    return this.get("weights");
  }
  /**
  * Initial weights of each {@link PrimitiveTarget} on this mesh. Each {@link Primitive} must
  * have the same number of targets. Most engines only support 4-8 active morph targets at a
  * time.
  */
  setWeights(weights) {
    return this.set("weights", weights);
  }
}, Node = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Node";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      translation: [
        0,
        0,
        0
      ],
      rotation: [
        0,
        0,
        0,
        1
      ],
      scale: [
        1,
        1,
        1
      ],
      weights: [],
      camera: null,
      mesh: null,
      skin: null,
      children: new RefSet()
    });
  }
  copy(other, resolve4 = COPY_IDENTITY) {
    if (resolve4 === COPY_IDENTITY) throw new Error("Node cannot be copied.");
    return super.copy(other, resolve4);
  }
  /**********************************************************************************************
  * Local transform.
  */
  /** Returns the translation (position) of this Node in local space. */
  getTranslation() {
    return this.get("translation");
  }
  /** Returns the rotation (quaternion) of this Node in local space. */
  getRotation() {
    return this.get("rotation");
  }
  /** Returns the scale of this Node in local space. */
  getScale() {
    return this.get("scale");
  }
  /** Sets the translation (position) of this Node in local space. */
  setTranslation(translation) {
    return this.set("translation", translation);
  }
  /** Sets the rotation (quaternion) of this Node in local space. */
  setRotation(rotation) {
    return this.set("rotation", rotation);
  }
  /** Sets the scale of this Node in local space. */
  setScale(scale) {
    return this.set("scale", scale);
  }
  /** Returns the local matrix of this Node. */
  getMatrix() {
    return MathUtils.compose(this.get("translation"), this.get("rotation"), this.get("scale"), []);
  }
  /** Sets the local matrix of this Node. Matrix will be decomposed to TRS properties. */
  setMatrix(matrix) {
    let translation = this.get("translation").slice(), rotation = this.get("rotation").slice(), scale = this.get("scale").slice();
    return MathUtils.decompose(matrix, translation, rotation, scale), this.set("translation", translation).set("rotation", rotation).set("scale", scale);
  }
  /**********************************************************************************************
  * World transform.
  */
  /** Returns the translation (position) of this Node in world space. */
  getWorldTranslation() {
    let t = [
      0,
      0,
      0
    ];
    return MathUtils.decompose(this.getWorldMatrix(), t, [
      0,
      0,
      0,
      1
    ], [
      1,
      1,
      1
    ]), t;
  }
  /** Returns the rotation (quaternion) of this Node in world space. */
  getWorldRotation() {
    let r = [
      0,
      0,
      0,
      1
    ];
    return MathUtils.decompose(this.getWorldMatrix(), [
      0,
      0,
      0
    ], r, [
      1,
      1,
      1
    ]), r;
  }
  /** Returns the scale of this Node in world space. */
  getWorldScale() {
    let s = [
      1,
      1,
      1
    ];
    return MathUtils.decompose(this.getWorldMatrix(), [
      0,
      0,
      0
    ], [
      0,
      0,
      0,
      1
    ], s), s;
  }
  /** Returns the world matrix of this Node. */
  getWorldMatrix() {
    let ancestors = [];
    for (let node = this; node != null; node = node.getParentNode()) ancestors.push(node);
    let ancestor, worldMatrix = ancestors.pop().getMatrix();
    for (; ancestor = ancestors.pop(); ) multiply(worldMatrix, worldMatrix, ancestor.getMatrix());
    return worldMatrix;
  }
  /**********************************************************************************************
  * Scene hierarchy.
  */
  /**
  * Adds the given Node as a child of this Node.
  *
  * Requirements:
  *
  * 1. Nodes MAY be root children of multiple {@link Scene Scenes}
  * 2. Nodes MUST NOT be children of >1 Node
  * 3. Nodes MUST NOT be children of both Nodes and {@link Scene Scenes}
  *
  * The `addChild` method enforces these restrictions automatically, and will
  * remove the new child from previous parents where needed. This behavior
  * may change in future major releases of the library.
  */
  addChild(child) {
    let parentNode = child.getParentNode();
    parentNode && parentNode.removeChild(child);
    for (let parent of child.listParents()) parent.propertyType === "Scene" && parent.removeChild(child);
    return this.addRef("children", child);
  }
  /** Removes a Node from this Node's child Node list. */
  removeChild(child) {
    return this.removeRef("children", child);
  }
  /** Lists all child Nodes of this Node. */
  listChildren() {
    return this.listRefs("children");
  }
  /**
  * Returns the Node's unique parent Node within the scene graph. If the
  * Node has no parents, or is a direct child of the {@link Scene}
  * ("root node"), this method returns null.
  *
  * Unrelated to {@link Property.listParents}, which lists all resource
  * references from properties of any type ({@link Skin}, {@link Root}, ...).
  */
  getParentNode() {
    for (let parent of this.listParents()) if (parent.propertyType === "Node") return parent;
    return null;
  }
  /**********************************************************************************************
  * Attachments.
  */
  /** Returns the {@link Mesh}, if any, instantiated at this Node. */
  getMesh() {
    return this.getRef("mesh");
  }
  /**
  * Sets a {@link Mesh} to be instantiated at this Node. A single mesh may be instantiated by
  * multiple Nodes; reuse of this sort is strongly encouraged.
  */
  setMesh(mesh) {
    return this.setRef("mesh", mesh);
  }
  /** Returns the {@link Camera}, if any, instantiated at this Node. */
  getCamera() {
    return this.getRef("camera");
  }
  /** Sets a {@link Camera} to be instantiated at this Node. */
  setCamera(camera) {
    return this.setRef("camera", camera);
  }
  /** Returns the {@link Skin}, if any, instantiated at this Node. */
  getSkin() {
    return this.getRef("skin");
  }
  /** Sets a {@link Skin} to be instantiated at this Node. */
  setSkin(skin) {
    return this.setRef("skin", skin);
  }
  /**
  * Initial weights of each {@link PrimitiveTarget} for the mesh instance at this Node.
  * Most engines only support 4-8 active morph targets at a time.
  */
  getWeights() {
    return this.get("weights");
  }
  /**
  * Initial weights of each {@link PrimitiveTarget} for the mesh instance at this Node.
  * Most engines only support 4-8 active morph targets at a time.
  */
  setWeights(weights) {
    return this.set("weights", weights);
  }
  /**********************************************************************************************
  * Helpers.
  */
  /** Visits this {@link Node} and its descendants, top-down. */
  traverse(fn) {
    fn(this);
    for (let child of this.listChildren()) child.traverse(fn);
    return this;
  }
}, Primitive = class Primitive2 extends ExtensibleProperty {
  /**********************************************************************************************
  * Constants.
  */
  /** Type of primitives to render. All valid values correspond to WebGL enums. */
  static Mode = {
    /**
    * Each vertex defines a single point primitive.
    * Sequence: {0}, {1}, {2}, ... {i}
    */
    POINTS: 0,
    /**
    * Each consecutive pair of vertices defines a single line primitive.
    * Sequence: {0,1}, {2,3}, {4,5}, ... {i, i+1}
    */
    LINES: 1,
    /**
    * Each vertex is connected to the next, and the last vertex is connected to the first,
    * forming a closed loop of line primitives.
    * Sequence: {0,1}, {1,2}, {2,3}, ... {i, i+1}, {n–1, 0}
    *
    * @deprecated See {@link https://github.com/KhronosGroup/glTF/issues/1883 KhronosGroup/glTF#1883}.
    */
    LINE_LOOP: 2,
    /**
    * Each vertex is connected to the next, forming a contiguous series of line primitives.
    * Sequence: {0,1}, {1,2}, {2,3}, ... {i, i+1}
    */
    LINE_STRIP: 3,
    /**
    * Each consecutive set of three vertices defines a single triangle primitive.
    * Sequence: {0,1,2}, {3,4,5}, {6,7,8}, ... {i, i+1, i+2}
    */
    TRIANGLES: 4,
    /**
    * Each vertex defines one triangle primitive, using the two vertices that follow it.
    * Sequence: {0,1,2}, {1,3,2}, {2,3,4}, ... {i, i+(1+i%2), i+(2–i%2)}
    */
    TRIANGLE_STRIP: 5,
    /**
    * Each consecutive pair of vertices defines a triangle primitive sharing a common vertex at index 0.
    * Sequence: {1,2,0}, {2,3,0}, {3,4,0}, ... {i, i+1, 0}
    *
    * @deprecated See {@link https://github.com/KhronosGroup/glTF/issues/1883 KhronosGroup/glTF#1883}.
    */
    TRIANGLE_FAN: 6
  };
  /**********************************************************************************************
  * Instance.
  */
  init() {
    this.propertyType = "Primitive";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      mode: Primitive2.Mode.TRIANGLES,
      material: null,
      indices: null,
      attributes: new RefMap(),
      targets: new RefSet()
    });
  }
  /**********************************************************************************************
  * Primitive data.
  */
  /** Returns an {@link Accessor} with indices of vertices to be drawn. */
  getIndices() {
    return this.getRef("indices");
  }
  /**
  * Sets an {@link Accessor} with indices of vertices to be drawn. In `TRIANGLES` draw mode,
  * each set of three indices define a triangle. The front face has a counter-clockwise (CCW)
  * winding order.
  */
  setIndices(indices) {
    return this.setRef("indices", indices, { usage: "ELEMENT_ARRAY_BUFFER" });
  }
  /** Returns a vertex attribute as an {@link Accessor}. */
  getAttribute(semantic) {
    return this.getRefMap("attributes", semantic);
  }
  /**
  * Sets a vertex attribute to an {@link Accessor}. All attributes must have the same vertex
  * count.
  */
  setAttribute(semantic, accessor) {
    return this.setRefMap("attributes", semantic, accessor, { usage: "ARRAY_BUFFER" });
  }
  /**
  * Lists all vertex attribute {@link Accessor}s associated with the primitive, excluding any
  * attributes used for morph targets. For example, `[positionAccessor, normalAccessor,
  * uvAccessor]`. Order will be consistent with the order returned by {@link .listSemantics}().
  */
  listAttributes() {
    return this.listRefMapValues("attributes");
  }
  /**
  * Lists all vertex attribute semantics associated with the primitive, excluding any semantics
  * used for morph targets. For example, `['POSITION', 'NORMAL', 'TEXCOORD_0']`. Order will be
  * consistent with the order returned by {@link .listAttributes}().
  */
  listSemantics() {
    return this.listRefMapKeys("attributes");
  }
  /** Returns the material used to render the primitive. */
  getMaterial() {
    return this.getRef("material");
  }
  /** Sets the material used to render the primitive. */
  setMaterial(material) {
    return this.setRef("material", material);
  }
  /**********************************************************************************************
  * Mode.
  */
  /**
  * Returns the GPU draw mode (`TRIANGLES`, `LINES`, `POINTS`...) as a WebGL enum value.
  *
  * Reference:
  * - [glTF → `primitive.mode`](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#primitivemode)
  */
  getMode() {
    return this.get("mode");
  }
  /**
  * Sets the GPU draw mode (`TRIANGLES`, `LINES`, `POINTS`...) as a WebGL enum value.
  *
  * Reference:
  * - [glTF → `primitive.mode`](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#primitivemode)
  */
  setMode(mode) {
    return this.set("mode", mode);
  }
  /**********************************************************************************************
  * Morph targets.
  */
  /** Lists all morph targets associated with the primitive. */
  listTargets() {
    return this.listRefs("targets");
  }
  /**
  * Adds a morph target to the primitive. All primitives in the same mesh must have the same
  * number of targets.
  */
  addTarget(target) {
    return this.addRef("targets", target);
  }
  /**
  * Removes a morph target from the primitive. All primitives in the same mesh must have the same
  * number of targets.
  */
  removeTarget(target) {
    return this.removeRef("targets", target);
  }
}, PrimitiveTarget = class extends Property {
  init() {
    this.propertyType = "PrimitiveTarget";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { attributes: new RefMap() });
  }
  /** Returns a morph target vertex attribute as an {@link Accessor}. */
  getAttribute(semantic) {
    return this.getRefMap("attributes", semantic);
  }
  /**
  * Sets a morph target vertex attribute to an {@link Accessor}.
  */
  setAttribute(semantic, accessor) {
    return this.setRefMap("attributes", semantic, accessor, { usage: "ARRAY_BUFFER" });
  }
  /**
  * Lists all morph target vertex attribute {@link Accessor}s associated. Order will be
  * consistent with the order returned by {@link .listSemantics}().
  */
  listAttributes() {
    return this.listRefMapValues("attributes");
  }
  /**
  * Lists all morph target vertex attribute semantics associated. Order will be
  * consistent with the order returned by {@link .listAttributes}().
  */
  listSemantics() {
    return this.listRefMapKeys("attributes");
  }
}, Scene = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Scene";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { children: new RefSet() });
  }
  copy(other, resolve4 = COPY_IDENTITY) {
    if (resolve4 === COPY_IDENTITY) throw new Error("Scene cannot be copied.");
    return super.copy(other, resolve4);
  }
  /**
  * Adds a {@link Node} to the Scene.
  *
  * Requirements:
  *
  * 1. Nodes MAY be root children of multiple {@link Scene Scenes}
  * 2. Nodes MUST NOT be children of >1 Node
  * 3. Nodes MUST NOT be children of both Nodes and {@link Scene Scenes}
  *
  * The `addChild` method enforces these restrictions automatically, and will
  * remove the new child from previous parents where needed. This behavior
  * may change in future major releases of the library.
  */
  addChild(node) {
    let parentNode = node.getParentNode();
    return parentNode && parentNode.removeChild(node), this.addRef("children", node);
  }
  /** Removes a {@link Node} from the Scene. */
  removeChild(node) {
    return this.removeRef("children", node);
  }
  /**
  * Lists all direct child {@link Node Nodes} in the Scene. Indirect
  * descendants (children of children) are not returned, but may be
  * reached recursively or with {@link Scene.traverse} instead.
  */
  listChildren() {
    return this.listRefs("children");
  }
  /** Visits each {@link Node} in the Scene, including descendants, top-down. */
  traverse(fn) {
    for (let node of this.listChildren()) node.traverse(fn);
    return this;
  }
}, Skin = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Skin";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      skeleton: null,
      inverseBindMatrices: null,
      joints: new RefSet()
    });
  }
  /**
  * {@link Node} used as a skeleton root. The node must be the closest common root of the joints
  * hierarchy or a direct or indirect parent node of the closest common root.
  */
  getSkeleton() {
    return this.getRef("skeleton");
  }
  /**
  * {@link Node} used as a skeleton root. The node must be the closest common root of the joints
  * hierarchy or a direct or indirect parent node of the closest common root.
  */
  setSkeleton(skeleton) {
    return this.setRef("skeleton", skeleton);
  }
  /**
  * {@link Accessor} containing the floating-point 4x4 inverse-bind matrices. The default is
  * that each matrix is a 4x4 identity matrix, which implies that inverse-bind matrices were
  * pre-applied.
  */
  getInverseBindMatrices() {
    return this.getRef("inverseBindMatrices");
  }
  /**
  * {@link Accessor} containing the floating-point 4x4 inverse-bind matrices. The default is
  * that each matrix is a 4x4 identity matrix, which implies that inverse-bind matrices were
  * pre-applied.
  */
  setInverseBindMatrices(inverseBindMatrices) {
    return this.setRef("inverseBindMatrices", inverseBindMatrices, { usage: "INVERSE_BIND_MATRICES" });
  }
  /** Adds a joint {@link Node} to this {@link Skin}. */
  addJoint(joint) {
    return this.addRef("joints", joint);
  }
  /** Removes a joint {@link Node} from this {@link Skin}. */
  removeJoint(joint) {
    return this.removeRef("joints", joint);
  }
  /** Lists joints ({@link Node}s used as joints or bones) in this {@link Skin}. */
  listJoints() {
    return this.listRefs("joints");
  }
}, Texture = class extends ExtensibleProperty {
  init() {
    this.propertyType = "Texture";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      image: null,
      mimeType: "",
      uri: ""
    });
  }
  /**********************************************************************************************
  * MIME type / format.
  */
  /** Returns the MIME type for this texture ('image/jpeg' or 'image/png'). */
  getMimeType() {
    return this.get("mimeType") || ImageUtils.extensionToMimeType(FileUtils.extension(this.get("uri")));
  }
  /**
  * Sets the MIME type for this texture ('image/jpeg' or 'image/png'). If the texture does not
  * have a URI, a MIME type is required for correct export.
  */
  setMimeType(mimeType) {
    return this.set("mimeType", mimeType);
  }
  /**********************************************************************************************
  * URI / filename.
  */
  /** Returns the URI (e.g. 'path/to/file.png') for this texture. */
  getURI() {
    return this.get("uri");
  }
  /**
  * Sets the URI (e.g. 'path/to/file.png') for this texture. If the texture does not have a MIME
  * type, a URI is required for correct export.
  */
  setURI(uri) {
    this.set("uri", uri);
    let mimeType = ImageUtils.extensionToMimeType(FileUtils.extension(uri));
    return mimeType && this.set("mimeType", mimeType), this;
  }
  /**********************************************************************************************
  * Image data.
  */
  /** Returns the raw image data for this texture. */
  getImage() {
    return this.get("image");
  }
  /** Sets the raw image data for this texture. */
  setImage(image) {
    return this.set("image", BufferUtils.assertView(image));
  }
  /** Returns the size, in pixels, of this texture. */
  getSize() {
    let image = this.get("image");
    return image ? ImageUtils.getSize(image, this.getMimeType()) : null;
  }
}, Root = class extends ExtensibleProperty {
  _extensions = /* @__PURE__ */ new Set();
  init() {
    this.propertyType = "Root";
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      asset: {
        generator: `glTF-Transform ${VERSION}`,
        version: "2.0"
      },
      defaultScene: null,
      accessors: new RefSet(),
      animations: new RefSet(),
      buffers: new RefSet(),
      cameras: new RefSet(),
      materials: new RefSet(),
      meshes: new RefSet(),
      nodes: new RefSet(),
      scenes: new RefSet(),
      skins: new RefSet(),
      textures: new RefSet()
    });
  }
  /** @internal */
  constructor(graph) {
    super(graph), graph.addEventListener("node:create", (event) => {
      this._addChildOfRoot(event.target);
    });
  }
  clone() {
    throw new Error("Root cannot be cloned.");
  }
  copy(other, resolve4 = COPY_IDENTITY) {
    if (resolve4 === COPY_IDENTITY) throw new Error("Root cannot be copied.");
    this.set("asset", { ...other.get("asset") }), this.setName(other.getName()), this.setExtras({ ...other.getExtras() }), this.setDefaultScene(other.getDefaultScene() ? resolve4(other.getDefaultScene()) : null);
    for (let extensionName of other.listRefMapKeys("extensions")) {
      let otherExtension = other.getExtension(extensionName);
      this.setExtension(extensionName, resolve4(otherExtension));
    }
    return this;
  }
  _addChildOfRoot(child) {
    return child instanceof Scene ? this.addRef("scenes", child) : child instanceof Node ? this.addRef("nodes", child) : child instanceof Camera ? this.addRef("cameras", child) : child instanceof Skin ? this.addRef("skins", child) : child instanceof Mesh ? this.addRef("meshes", child) : child instanceof Material ? this.addRef("materials", child) : child instanceof Texture ? this.addRef("textures", child) : child instanceof Animation ? this.addRef("animations", child) : child instanceof Accessor ? this.addRef("accessors", child) : child instanceof Buffer$1 && this.addRef("buffers", child), this;
  }
  /**
  * Returns the `asset` object, which specifies the target glTF version of the asset. Additional
  * metadata can be stored in optional properties such as `generator` or `copyright`.
  *
  * Reference: [glTF → Asset](https://github.com/KhronosGroup/gltf/blob/main/specification/2.0/README.md#asset)
  */
  getAsset() {
    return this.get("asset");
  }
  /**********************************************************************************************
  * Extensions.
  */
  /** Lists all {@link Extension Extensions} enabled for this root. */
  listExtensionsUsed() {
    return Array.from(this._extensions);
  }
  /** Lists all {@link Extension Extensions} enabled and required for this root. */
  listExtensionsRequired() {
    return this.listExtensionsUsed().filter((extension) => extension.isRequired());
  }
  /** @internal */
  _enableExtension(extension) {
    return this._extensions.add(extension), this;
  }
  /** @internal */
  _disableExtension(extension) {
    return this._extensions.delete(extension), this;
  }
  /**********************************************************************************************
  * Properties.
  */
  /** Lists all {@link Scene} properties associated with this root. */
  listScenes() {
    return this.listRefs("scenes");
  }
  /** Default {@link Scene} associated with this root. */
  setDefaultScene(defaultScene) {
    return this.setRef("defaultScene", defaultScene);
  }
  /** Default {@link Scene} associated with this root. */
  getDefaultScene() {
    return this.getRef("defaultScene");
  }
  /** Lists all {@link Node} properties associated with this root. */
  listNodes() {
    return this.listRefs("nodes");
  }
  /** Lists all {@link Camera} properties associated with this root. */
  listCameras() {
    return this.listRefs("cameras");
  }
  /** Lists all {@link Skin} properties associated with this root. */
  listSkins() {
    return this.listRefs("skins");
  }
  /** Lists all {@link Mesh} properties associated with this root. */
  listMeshes() {
    return this.listRefs("meshes");
  }
  /** Lists all {@link Material} properties associated with this root. */
  listMaterials() {
    return this.listRefs("materials");
  }
  /** Lists all {@link Texture} properties associated with this root. */
  listTextures() {
    return this.listRefs("textures");
  }
  /** Lists all {@link Animation} properties associated with this root. */
  listAnimations() {
    return this.listRefs("animations");
  }
  /** Lists all {@link Accessor} properties associated with this root. */
  listAccessors() {
    return this.listRefs("accessors");
  }
  /** Lists all {@link Buffer} properties associated with this root. */
  listBuffers() {
    return this.listRefs("buffers");
  }
}, Document = class Document2 {
  _graph = new Graph();
  _root = new Root(this._graph);
  _logger = Logger.DEFAULT_INSTANCE;
  /**
  * Enables lookup of a Document from its Graph. For internal use, only.
  * @internal
  * @experimental
  */
  static _GRAPH_DOCUMENTS = /* @__PURE__ */ new WeakMap();
  /**
  * Returns the Document associated with a given Graph, if any.
  * @hidden
  * @experimental
  */
  static fromGraph(graph) {
    return Document2._GRAPH_DOCUMENTS.get(graph) || null;
  }
  /** Creates a new Document, representing an empty glTF asset. */
  constructor() {
    Document2._GRAPH_DOCUMENTS.set(this._graph, this);
  }
  /** Returns the glTF {@link Root} property. */
  getRoot() {
    return this._root;
  }
  /**
  * Returns the {@link Graph} representing connectivity of resources within this document.
  * @hidden
  */
  getGraph() {
    return this._graph;
  }
  /** Returns the {@link Logger} instance used for any operations performed on this document. */
  getLogger() {
    return this._logger;
  }
  /**
  * Overrides the {@link Logger} instance used for any operations performed on this document.
  *
  * Usage:
  *
  * ```ts
  * doc
  * 	.setLogger(new Logger(Logger.Verbosity.SILENT))
  * 	.transform(dedup(), weld());
  * ```
  */
  setLogger(logger) {
    return this._logger = logger, this;
  }
  /**
  * Clones this Document, copying all resources within it.
  * @deprecated Use 'cloneDocument(document)' from '@gltf-transform/functions'.
  * @hidden
  * @internal
  */
  clone() {
    throw new Error("Use 'cloneDocument(source)' from '@gltf-transform/functions'.");
  }
  /**
  * Merges the content of another Document into this one, without affecting the original.
  * @deprecated Use 'mergeDocuments(target, source)' from '@gltf-transform/functions'.
  * @hidden
  * @internal
  */
  merge(_other) {
    throw new Error("Use 'mergeDocuments(target, source)' from '@gltf-transform/functions'.");
  }
  /**
  * Applies a series of modifications to this document. Each transformation is asynchronous,
  * takes the {@link Document} as input, and returns nothing. Transforms are applied in the
  * order given, which may affect the final result.
  *
  * Usage:
  *
  * ```ts
  * await doc.transform(
  * 	dedup(),
  * 	prune()
  * );
  * ```
  *
  * @param transforms List of synchronous transformation functions to apply.
  */
  async transform(...transforms) {
    let stack = transforms.map((fn) => fn.name);
    for (let transform of transforms) await transform(this, { stack });
    return this;
  }
  /**********************************************************************************************
  * Extension management methods.
  */
  /**
  * Returns true if an {@link Extension} with the given name exists on the document, otherwise false.
  */
  hasExtension(extensionName) {
    return this.getRoot().listExtensionsUsed().some((ext) => ext.extensionName === extensionName);
  }
  /**
  * Creates a new {@link Extension}, for the extension type of the given constructor. If the
  * extension is already enabled for this Document, the previous Extension reference is reused.
  */
  createExtension(ctor) {
    let extensionName = ctor.EXTENSION_NAME;
    return this.getRoot().listExtensionsUsed().find((ext) => ext.extensionName === extensionName) || new ctor(this);
  }
  /**
  * Disables and removes an {@link Extension} from the Document. If no Extension exists with
  * the given name, this method has no effect.
  */
  disposeExtension(extensionName) {
    let extension = this.getRoot().listExtensionsUsed().find((ext) => ext.extensionName === extensionName);
    extension && extension.dispose();
  }
  /**********************************************************************************************
  * Property factory methods.
  */
  /** Creates a new {@link Scene} attached to this document's {@link Root}. */
  createScene(name = "") {
    return new Scene(this._graph, name);
  }
  /** Creates a new {@link Node} attached to this document's {@link Root}. */
  createNode(name = "") {
    return new Node(this._graph, name);
  }
  /** Creates a new {@link Camera} attached to this document's {@link Root}. */
  createCamera(name = "") {
    return new Camera(this._graph, name);
  }
  /** Creates a new {@link Skin} attached to this document's {@link Root}. */
  createSkin(name = "") {
    return new Skin(this._graph, name);
  }
  /** Creates a new {@link Mesh} attached to this document's {@link Root}. */
  createMesh(name = "") {
    return new Mesh(this._graph, name);
  }
  /**
  * Creates a new {@link Primitive}. Primitives must be attached to a {@link Mesh}
  * for use and export; they are not otherwise associated with a {@link Root}.
  */
  createPrimitive() {
    return new Primitive(this._graph);
  }
  /**
  * Creates a new {@link PrimitiveTarget}, or morph target. Targets must be attached to a
  * {@link Primitive} for use and export; they are not otherwise associated with a {@link Root}.
  */
  createPrimitiveTarget(name = "") {
    return new PrimitiveTarget(this._graph, name);
  }
  /** Creates a new {@link Material} attached to this document's {@link Root}. */
  createMaterial(name = "") {
    return new Material(this._graph, name);
  }
  /** Creates a new {@link Texture} attached to this document's {@link Root}. */
  createTexture(name = "") {
    return new Texture(this._graph, name);
  }
  /** Creates a new {@link Animation} attached to this document's {@link Root}. */
  createAnimation(name = "") {
    return new Animation(this._graph, name);
  }
  /**
  * Creates a new {@link AnimationChannel}. Channels must be attached to an {@link Animation}
  * for use and export; they are not otherwise associated with a {@link Root}.
  */
  createAnimationChannel(name = "") {
    return new AnimationChannel(this._graph, name);
  }
  /**
  * Creates a new {@link AnimationSampler}. Samplers must be attached to an {@link Animation}
  * for use and export; they are not otherwise associated with a {@link Root}.
  */
  createAnimationSampler(name = "") {
    return new AnimationSampler(this._graph, name);
  }
  /** Creates a new {@link Accessor} attached to this document's {@link Root}. */
  createAccessor(name = "", buffer = null) {
    return buffer || (buffer = this.getRoot().listBuffers()[0]), new Accessor(this._graph, name).setBuffer(buffer);
  }
  /** Creates a new {@link Buffer} attached to this document's {@link Root}. */
  createBuffer(name = "") {
    return new Buffer$1(this._graph, name);
  }
}, Extension = class {
  /** Official name of the extension. */
  static EXTENSION_NAME;
  /** Official name of the extension. */
  extensionName = "";
  /**
  * Before reading, extension should be called for these {@link Property} types. *Most
  * extensions don't need to implement this.*
  * @hidden
  */
  prereadTypes = [];
  /**
  * Before writing, extension should be called for these {@link Property} types. *Most
  * extensions don't need to implement this.*
  * @hidden
  */
  prewriteTypes = [];
  /** @hidden Dependency IDs needed to read this extension, to be installed before I/O. */
  readDependencies = [];
  /** @hidden Dependency IDs needed to write this extension, to be installed before I/O. */
  writeDependencies = [];
  /** @hidden */
  document;
  /** @hidden */
  required = !1;
  /** @hidden */
  properties = /* @__PURE__ */ new Set();
  /** @hidden */
  _listener;
  /** @hidden */
  constructor(document) {
    this.document = document, document.getRoot()._enableExtension(this), this._listener = (_event) => {
      let event = _event, target = event.target;
      target instanceof ExtensionProperty && target.extensionName === this.extensionName && (event.type === "node:create" && this._addExtensionProperty(target), event.type === "node:dispose" && this._removeExtensionProperty(target));
    };
    let graph = document.getGraph();
    graph.addEventListener("node:create", this._listener), graph.addEventListener("node:dispose", this._listener);
  }
  /** Disables and removes the extension from the Document. */
  dispose() {
    this.document.getRoot()._disableExtension(this);
    let graph = this.document.getGraph();
    graph.removeEventListener("node:create", this._listener), graph.removeEventListener("node:dispose", this._listener);
    for (let property of this.properties) property.dispose();
  }
  /** @hidden Performs first-time setup for the extension. Must be idempotent. */
  static register() {
  }
  /**
  * Indicates to the client whether it is OK to load the asset when this extension is not
  * recognized. Optional extensions are generally preferred, if there is not a good reason
  * to require a client to completely fail when an extension isn't known.
  */
  isRequired() {
    return this.required;
  }
  /**
  * Indicates to the client whether it is OK to load the asset when this extension is not
  * recognized. Optional extensions are generally preferred, if there is not a good reason
  * to require a client to completely fail when an extension isn't known.
  */
  setRequired(required) {
    return this.required = required, this;
  }
  /**
  * Lists all {@link ExtensionProperty} instances associated with, or created by, this
  * extension. Includes only instances that are attached to the Document's graph; detached
  * instances will be excluded.
  */
  listProperties() {
    return Array.from(this.properties);
  }
  /**********************************************************************************************
  * ExtensionProperty management.
  */
  /** @internal */
  _addExtensionProperty(property) {
    return this.properties.add(property), this;
  }
  /** @internal */
  _removeExtensionProperty(property) {
    return this.properties.delete(property), this;
  }
  /**********************************************************************************************
  * I/O implementation.
  */
  /** @hidden Installs dependencies required by the extension. */
  install(_key, _dependency) {
    return this;
  }
  /**
  * Used by the {@link PlatformIO} utilities when reading a glTF asset. This method may
  * optionally be implemented by an extension, and should then support any property type
  * declared by the Extension's {@link Extension.prereadTypes} list. The Extension will
  * be given a ReaderContext instance, and is expected to update either the context or its
  * {@link JSONDocument} with resources known to the Extension. *Most extensions don't need to
  * implement this.*
  * @hidden
  */
  preread(_readerContext, _propertyType) {
    return this;
  }
  /**
  * Used by the {@link PlatformIO} utilities when writing a glTF asset. This method may
  * optionally be implemented by an extension, and should then support any property type
  * declared by the Extension's {@link Extension.prewriteTypes} list. The Extension will
  * be given a WriterContext instance, and is expected to update either the context or its
  * {@link JSONDocument} with resources known to the Extension. *Most extensions don't need to
  * implement this.*
  * @hidden
  */
  prewrite(_writerContext, _propertyType) {
    return this;
  }
}, ReaderContext = class {
  jsonDoc;
  buffers = [];
  bufferViews = [];
  bufferViewBuffers = [];
  accessors = [];
  textures = [];
  textureInfos = /* @__PURE__ */ new Map();
  materials = [];
  meshes = [];
  cameras = [];
  nodes = [];
  skins = [];
  animations = [];
  scenes = [];
  constructor(jsonDoc) {
    this.jsonDoc = jsonDoc;
  }
  setTextureInfo(textureInfo, textureInfoDef) {
    this.textureInfos.set(textureInfo, textureInfoDef), textureInfoDef.texCoord !== void 0 && textureInfo.setTexCoord(textureInfoDef.texCoord), textureInfoDef.extras !== void 0 && textureInfo.setExtras(textureInfoDef.extras);
    let textureDef = this.jsonDoc.json.textures[textureInfoDef.index];
    if (textureDef.sampler === void 0) return;
    let samplerDef = this.jsonDoc.json.samplers[textureDef.sampler];
    samplerDef.magFilter !== void 0 && textureInfo.setMagFilter(samplerDef.magFilter), samplerDef.minFilter !== void 0 && textureInfo.setMinFilter(samplerDef.minFilter), samplerDef.wrapS !== void 0 && textureInfo.setWrapS(samplerDef.wrapS), samplerDef.wrapT !== void 0 && textureInfo.setWrapT(samplerDef.wrapT);
  }
}, DEFAULT_OPTIONS = {
  logger: Logger.DEFAULT_INSTANCE,
  extensions: [],
  dependencies: {}
}, SUPPORTED_PREREAD_TYPES = /* @__PURE__ */ new Set([
  "Buffer",
  "Texture",
  "Material",
  "Mesh",
  "Primitive",
  "Node",
  "Scene"
]), GLTFReader = class {
  static read(jsonDoc, _options = DEFAULT_OPTIONS) {
    let options = {
      ...DEFAULT_OPTIONS,
      ..._options
    }, { json } = jsonDoc, document = new Document().setLogger(options.logger);
    this.validate(jsonDoc, options);
    let context = new ReaderContext(jsonDoc), assetDef = json.asset, asset = document.getRoot().getAsset();
    assetDef.copyright && (asset.copyright = assetDef.copyright), assetDef.extras && (asset.extras = assetDef.extras), json.extras !== void 0 && document.getRoot().setExtras({ ...json.extras });
    let extensionsUsed = json.extensionsUsed || [], extensionsRequired = json.extensionsRequired || [];
    options.extensions.sort((a, b) => a.EXTENSION_NAME > b.EXTENSION_NAME ? 1 : -1);
    for (let Extension2 of options.extensions) if (extensionsUsed.includes(Extension2.EXTENSION_NAME)) {
      let extension = document.createExtension(Extension2).setRequired(extensionsRequired.includes(Extension2.EXTENSION_NAME)), unsupportedHooks = extension.prereadTypes.filter((type) => !SUPPORTED_PREREAD_TYPES.has(type));
      unsupportedHooks.length && options.logger.warn(`Preread hooks for some types (${unsupportedHooks.join()}), requested by extension ${extension.extensionName}, are unsupported. Please file an issue or a PR.`);
      for (let key3 of extension.readDependencies) extension.install(key3, options.dependencies[key3]);
    }
    let bufferDefs = json.buffers || [];
    document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Buffer")).forEach((extension) => extension.preread(context, "Buffer")), context.buffers = bufferDefs.map((bufferDef) => {
      let buffer = document.createBuffer(bufferDef.name);
      return bufferDef.extras && buffer.setExtras(bufferDef.extras), bufferDef.uri && bufferDef.uri.indexOf("__") !== 0 && buffer.setURI(bufferDef.uri), buffer;
    }), context.bufferViewBuffers = (json.bufferViews || []).map((bufferViewDef, index) => {
      if (!context.bufferViews[index]) {
        let bufferDef = jsonDoc.json.buffers[bufferViewDef.buffer], bufferData = bufferDef.uri ? jsonDoc.resources[bufferDef.uri] : jsonDoc.resources[GLB_BUFFER], byteOffset = bufferViewDef.byteOffset || 0;
        context.bufferViews[index] = BufferUtils.toView(bufferData, byteOffset, bufferViewDef.byteLength);
      }
      return context.buffers[bufferViewDef.buffer];
    });
    let accessorDefs = json.accessors || [];
    context.accessors = accessorDefs.map((accessorDef) => {
      let buffer = context.bufferViewBuffers[accessorDef.bufferView], accessor = document.createAccessor(accessorDef.name, buffer).setType(accessorDef.type);
      return accessorDef.extras && accessor.setExtras(accessorDef.extras), accessorDef.normalized !== void 0 && accessor.setNormalized(accessorDef.normalized), accessorDef.bufferView === void 0 || accessor.setArray(getAccessorArray(accessorDef, context)), accessor;
    });
    let imageDefs = json.images || [], textureDefs = json.textures || [];
    document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Texture")).forEach((extension) => extension.preread(context, "Texture")), context.textures = imageDefs.map((imageDef) => {
      let texture = document.createTexture(imageDef.name);
      if (imageDef.extras && texture.setExtras(imageDef.extras), imageDef.bufferView !== void 0) {
        let bufferViewDef = json.bufferViews[imageDef.bufferView], bufferDef = jsonDoc.json.buffers[bufferViewDef.buffer], bufferData = bufferDef.uri ? jsonDoc.resources[bufferDef.uri] : jsonDoc.resources[GLB_BUFFER], byteOffset = bufferViewDef.byteOffset || 0, byteLength = bufferViewDef.byteLength, imageData = bufferData.slice(byteOffset, byteOffset + byteLength);
        texture.setImage(imageData);
      } else imageDef.uri !== void 0 && (texture.setImage(jsonDoc.resources[imageDef.uri]), imageDef.uri.indexOf("__") !== 0 && texture.setURI(imageDef.uri));
      if (imageDef.mimeType !== void 0) texture.setMimeType(imageDef.mimeType);
      else if (imageDef.uri) {
        let extension = FileUtils.extension(imageDef.uri);
        texture.setMimeType(ImageUtils.extensionToMimeType(extension));
      }
      return texture;
    }), document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Material")).forEach((extension) => extension.preread(context, "Material")), context.materials = (json.materials || []).map((materialDef) => {
      let material = document.createMaterial(materialDef.name);
      materialDef.extras && material.setExtras(materialDef.extras), materialDef.alphaMode !== void 0 && material.setAlphaMode(materialDef.alphaMode), materialDef.alphaCutoff !== void 0 && material.setAlphaCutoff(materialDef.alphaCutoff), materialDef.doubleSided !== void 0 && material.setDoubleSided(materialDef.doubleSided);
      let pbrDef = materialDef.pbrMetallicRoughness || {};
      if (pbrDef.baseColorFactor !== void 0 && material.setBaseColorFactor(pbrDef.baseColorFactor), materialDef.emissiveFactor !== void 0 && material.setEmissiveFactor(materialDef.emissiveFactor), pbrDef.metallicFactor !== void 0 && material.setMetallicFactor(pbrDef.metallicFactor), pbrDef.roughnessFactor !== void 0 && material.setRoughnessFactor(pbrDef.roughnessFactor), pbrDef.baseColorTexture !== void 0) {
        let textureInfoDef = pbrDef.baseColorTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
        material.setBaseColorTexture(texture), context.setTextureInfo(material.getBaseColorTextureInfo(), textureInfoDef);
      }
      if (materialDef.emissiveTexture !== void 0) {
        let textureInfoDef = materialDef.emissiveTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
        material.setEmissiveTexture(texture), context.setTextureInfo(material.getEmissiveTextureInfo(), textureInfoDef);
      }
      if (materialDef.normalTexture !== void 0) {
        let textureInfoDef = materialDef.normalTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
        material.setNormalTexture(texture), context.setTextureInfo(material.getNormalTextureInfo(), textureInfoDef), materialDef.normalTexture.scale !== void 0 && material.setNormalScale(materialDef.normalTexture.scale);
      }
      if (materialDef.occlusionTexture !== void 0) {
        let textureInfoDef = materialDef.occlusionTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
        material.setOcclusionTexture(texture), context.setTextureInfo(material.getOcclusionTextureInfo(), textureInfoDef), materialDef.occlusionTexture.strength !== void 0 && material.setOcclusionStrength(materialDef.occlusionTexture.strength);
      }
      if (pbrDef.metallicRoughnessTexture !== void 0) {
        let textureInfoDef = pbrDef.metallicRoughnessTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
        material.setMetallicRoughnessTexture(texture), context.setTextureInfo(material.getMetallicRoughnessTextureInfo(), textureInfoDef);
      }
      return material;
    }), document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Mesh")).forEach((extension) => extension.preread(context, "Mesh"));
    let meshDefs = json.meshes || [];
    document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Primitive")).forEach((extension) => extension.preread(context, "Primitive")), context.meshes = meshDefs.map((meshDef) => {
      let mesh = document.createMesh(meshDef.name);
      return meshDef.extras && mesh.setExtras(meshDef.extras), meshDef.weights !== void 0 && mesh.setWeights(meshDef.weights), (meshDef.primitives || []).forEach((primitiveDef) => {
        let primitive = document.createPrimitive();
        primitiveDef.extras && primitive.setExtras(primitiveDef.extras), primitiveDef.material !== void 0 && primitive.setMaterial(context.materials[primitiveDef.material]), primitiveDef.mode !== void 0 && primitive.setMode(primitiveDef.mode);
        for (let [semantic, index] of Object.entries(primitiveDef.attributes || {})) primitive.setAttribute(semantic, context.accessors[index]);
        primitiveDef.indices !== void 0 && primitive.setIndices(context.accessors[primitiveDef.indices]);
        let targetNames = meshDef.extras && meshDef.extras.targetNames || [];
        (primitiveDef.targets || []).forEach((targetDef, targetIndex) => {
          let targetName = targetNames[targetIndex] || targetIndex.toString(), target = document.createPrimitiveTarget(targetName);
          for (let [semantic, accessorIndex] of Object.entries(targetDef)) target.setAttribute(semantic, context.accessors[accessorIndex]);
          primitive.addTarget(target);
        }), mesh.addPrimitive(primitive);
      }), mesh;
    }), context.cameras = (json.cameras || []).map((cameraDef) => {
      let camera = document.createCamera(cameraDef.name).setType(cameraDef.type);
      if (cameraDef.extras && camera.setExtras(cameraDef.extras), cameraDef.type === Camera.Type.PERSPECTIVE) {
        let perspectiveDef = cameraDef.perspective;
        camera.setYFov(perspectiveDef.yfov), camera.setZNear(perspectiveDef.znear), perspectiveDef.zfar !== void 0 && camera.setZFar(perspectiveDef.zfar), perspectiveDef.aspectRatio !== void 0 && camera.setAspectRatio(perspectiveDef.aspectRatio);
      } else {
        let orthoDef = cameraDef.orthographic;
        camera.setZNear(orthoDef.znear).setZFar(orthoDef.zfar).setXMag(orthoDef.xmag).setYMag(orthoDef.ymag);
      }
      return camera;
    });
    let nodeDefs = json.nodes || [];
    document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Node")).forEach((extension) => extension.preread(context, "Node")), context.nodes = nodeDefs.map((nodeDef) => {
      let node = document.createNode(nodeDef.name);
      if (nodeDef.extras && node.setExtras(nodeDef.extras), nodeDef.translation !== void 0 && node.setTranslation(nodeDef.translation), nodeDef.rotation !== void 0 && node.setRotation(nodeDef.rotation), nodeDef.scale !== void 0 && node.setScale(nodeDef.scale), nodeDef.matrix !== void 0) {
        let translation = [
          0,
          0,
          0
        ], rotation = [
          0,
          0,
          0,
          1
        ], scale = [
          1,
          1,
          1
        ];
        MathUtils.decompose(nodeDef.matrix, translation, rotation, scale), node.setTranslation(translation), node.setRotation(rotation), node.setScale(scale);
      }
      return nodeDef.weights !== void 0 && node.setWeights(nodeDef.weights), node;
    }), context.skins = (json.skins || []).map((skinDef) => {
      let skin = document.createSkin(skinDef.name);
      skinDef.extras && skin.setExtras(skinDef.extras), skinDef.inverseBindMatrices !== void 0 && skin.setInverseBindMatrices(context.accessors[skinDef.inverseBindMatrices]), skinDef.skeleton !== void 0 && skin.setSkeleton(context.nodes[skinDef.skeleton]);
      for (let nodeIndex of skinDef.joints) skin.addJoint(context.nodes[nodeIndex]);
      return skin;
    }), nodeDefs.map((nodeDef, nodeIndex) => {
      let node = context.nodes[nodeIndex];
      (nodeDef.children || []).forEach((childIndex) => node.addChild(context.nodes[childIndex])), nodeDef.mesh !== void 0 && node.setMesh(context.meshes[nodeDef.mesh]), nodeDef.camera !== void 0 && node.setCamera(context.cameras[nodeDef.camera]), nodeDef.skin !== void 0 && node.setSkin(context.skins[nodeDef.skin]);
    }), context.animations = (json.animations || []).map((animationDef) => {
      let animation = document.createAnimation(animationDef.name);
      animationDef.extras && animation.setExtras(animationDef.extras);
      let samplers = (animationDef.samplers || []).map((samplerDef) => {
        let sampler = document.createAnimationSampler().setInput(context.accessors[samplerDef.input]).setOutput(context.accessors[samplerDef.output]).setInterpolation(samplerDef.interpolation || AnimationSampler.Interpolation.LINEAR);
        return samplerDef.extras && sampler.setExtras(samplerDef.extras), animation.addSampler(sampler), sampler;
      });
      return (animationDef.channels || []).forEach((channelDef) => {
        let channel = document.createAnimationChannel().setSampler(samplers[channelDef.sampler]).setTargetPath(channelDef.target.path);
        channelDef.target.node !== void 0 && channel.setTargetNode(context.nodes[channelDef.target.node]), channelDef.extras && channel.setExtras(channelDef.extras), animation.addChannel(channel);
      }), animation;
    });
    let sceneDefs = json.scenes || [];
    return document.getRoot().listExtensionsUsed().filter((extension) => extension.prereadTypes.includes("Scene")).forEach((extension) => extension.preread(context, "Scene")), context.scenes = sceneDefs.map((sceneDef) => {
      let scene = document.createScene(sceneDef.name);
      return sceneDef.extras && scene.setExtras(sceneDef.extras), (sceneDef.nodes || []).map((nodeIndex) => context.nodes[nodeIndex]).forEach((node) => scene.addChild(node)), scene;
    }), json.scene !== void 0 && document.getRoot().setDefaultScene(context.scenes[json.scene]), document.getRoot().listExtensionsUsed().forEach((extension) => extension.read(context)), accessorDefs.forEach((accessorDef, index) => {
      let accessor = context.accessors[index], hasSparseValues = !!accessorDef.sparse, isZeroFilled = !accessorDef.bufferView && !accessor.getArray();
      (hasSparseValues || isZeroFilled) && accessor.setSparse(!0).setArray(getSparseArray(accessorDef, context));
    }), document;
  }
  static validate(jsonDoc, options) {
    let json = jsonDoc.json;
    if (json.asset.version !== "2.0") throw new Error(`Unsupported glTF version, "${json.asset.version}".`);
    if (json.extensionsRequired) {
      for (let extensionName of json.extensionsRequired) if (!options.extensions.find((extension) => extension.EXTENSION_NAME === extensionName)) throw new Error(`Missing required extension, "${extensionName}".`);
    }
    if (json.extensionsUsed)
      for (let extensionName of json.extensionsUsed) options.extensions.find((extension) => extension.EXTENSION_NAME === extensionName) || options.logger.warn(`Missing optional extension, "${extensionName}".`);
  }
};
function getInterleavedArray(accessorDef, context) {
  let jsonDoc = context.jsonDoc, bufferView = context.bufferViews[accessorDef.bufferView], bufferViewDef = jsonDoc.json.bufferViews[accessorDef.bufferView], TypedArray = ComponentTypeToTypedArray[accessorDef.componentType], elementSize = Accessor.getElementSize(accessorDef.type), componentSize = TypedArray.BYTES_PER_ELEMENT, accessorByteOffset = accessorDef.byteOffset || 0, array = new TypedArray(accessorDef.count * elementSize), view = new DataView(bufferView.buffer, bufferView.byteOffset, bufferView.byteLength), byteStride = bufferViewDef.byteStride;
  for (let i = 0; i < accessorDef.count; i++) for (let j = 0; j < elementSize; j++) {
    let byteOffset = accessorByteOffset + i * byteStride + j * componentSize, value;
    switch (accessorDef.componentType) {
      case Accessor.ComponentType.FLOAT:
        value = view.getFloat32(byteOffset, !0);
        break;
      case Accessor.ComponentType.UNSIGNED_INT:
        value = view.getUint32(byteOffset, !0);
        break;
      case Accessor.ComponentType.UNSIGNED_SHORT:
        value = view.getUint16(byteOffset, !0);
        break;
      case Accessor.ComponentType.UNSIGNED_BYTE:
        value = view.getUint8(byteOffset);
        break;
      case Accessor.ComponentType.SHORT:
        value = view.getInt16(byteOffset, !0);
        break;
      case Accessor.ComponentType.BYTE:
        value = view.getInt8(byteOffset);
        break;
      case Accessor.ComponentType.FLOAT16:
        value = view.getFloat16(byteOffset, !0);
        break;
      case Accessor.ComponentType.FLOAT64:
        value = view.getFloat64(byteOffset, !0);
        break;
      default:
        throw new Error(`Unexpected componentType "${accessorDef.componentType}".`);
    }
    array[i * elementSize + j] = value;
  }
  return array;
}
function getAccessorArray(accessorDef, context) {
  let jsonDoc = context.jsonDoc, bufferView = context.bufferViews[accessorDef.bufferView], bufferViewDef = jsonDoc.json.bufferViews[accessorDef.bufferView], TypedArray = ComponentTypeToTypedArray[accessorDef.componentType], elementSize = Accessor.getElementSize(accessorDef.type), componentSize = TypedArray.BYTES_PER_ELEMENT, elementStride = elementSize * componentSize;
  if (bufferViewDef.byteStride !== void 0 && bufferViewDef.byteStride !== elementStride) return getInterleavedArray(accessorDef, context);
  let byteOffset = bufferView.byteOffset + (accessorDef.byteOffset || 0), byteLength = accessorDef.count * elementSize * componentSize;
  return new TypedArray(bufferView.buffer.slice(byteOffset, byteOffset + byteLength));
}
function getSparseArray(accessorDef, context) {
  let TypedArray = ComponentTypeToTypedArray[accessorDef.componentType], elementSize = Accessor.getElementSize(accessorDef.type), array;
  accessorDef.bufferView !== void 0 ? array = getAccessorArray(accessorDef, context) : array = new TypedArray(accessorDef.count * elementSize);
  let sparseDef = accessorDef.sparse;
  if (!sparseDef) return array;
  let count = sparseDef.count, indicesDef = {
    ...accessorDef,
    ...sparseDef.indices,
    count,
    type: "SCALAR"
  }, valuesDef = {
    ...accessorDef,
    ...sparseDef.values,
    count
  }, indices = getAccessorArray(indicesDef, context), values = getAccessorArray(valuesDef, context);
  for (let i = 0; i < indicesDef.count; i++) for (let j = 0; j < elementSize; j++) array[indices[i] * elementSize + j] = values[i * elementSize + j];
  return array;
}
var BufferViewTarget = /* @__PURE__ */ (function(BufferViewTarget2) {
  return BufferViewTarget2[BufferViewTarget2.ARRAY_BUFFER = 34962] = "ARRAY_BUFFER", BufferViewTarget2[BufferViewTarget2.ELEMENT_ARRAY_BUFFER = 34963] = "ELEMENT_ARRAY_BUFFER", BufferViewTarget2;
})(BufferViewTarget || {}), WriterContext = class {
  _doc;
  jsonDoc;
  options;
  /** Explicit buffer view targets defined by glTF specification. */
  static BufferViewTarget = BufferViewTarget;
  /**
  * Implicit buffer view usage, not required by glTF specification, but nonetheless useful for
  * proper grouping of accessors into buffer views. Additional usages are defined by extensions,
  * like `EXT_mesh_gpu_instancing`.
  */
  static BufferViewUsage = BufferViewUsage$1;
  /** Maps usage type to buffer view target. Usages not mapped have undefined targets. */
  static USAGE_TO_TARGET = {
    ARRAY_BUFFER: 34962,
    ELEMENT_ARRAY_BUFFER: 34963
  };
  accessorIndexMap = /* @__PURE__ */ new Map();
  animationIndexMap = /* @__PURE__ */ new Map();
  bufferIndexMap = /* @__PURE__ */ new Map();
  cameraIndexMap = /* @__PURE__ */ new Map();
  skinIndexMap = /* @__PURE__ */ new Map();
  materialIndexMap = /* @__PURE__ */ new Map();
  meshIndexMap = /* @__PURE__ */ new Map();
  nodeIndexMap = /* @__PURE__ */ new Map();
  imageIndexMap = /* @__PURE__ */ new Map();
  textureDefIndexMap = /* @__PURE__ */ new Map();
  textureInfoDefMap = /* @__PURE__ */ new Map();
  samplerDefIndexMap = /* @__PURE__ */ new Map();
  sceneIndexMap = /* @__PURE__ */ new Map();
  imageBufferViews = [];
  otherBufferViews = /* @__PURE__ */ new Map();
  otherBufferViewsIndexMap = /* @__PURE__ */ new Map();
  extensionData = {};
  bufferURIGenerator;
  imageURIGenerator;
  logger;
  _accessorUsageMap = /* @__PURE__ */ new Map();
  accessorUsageGroupedByParent = /* @__PURE__ */ new Set(["ARRAY_BUFFER"]);
  accessorParents = /* @__PURE__ */ new Map();
  constructor(_doc, jsonDoc, options) {
    this._doc = _doc, this.jsonDoc = jsonDoc, this.options = options;
    let root = _doc.getRoot(), numBuffers = root.listBuffers().length, numImages = root.listTextures().length;
    this.bufferURIGenerator = new UniqueURIGenerator(numBuffers > 1, () => options.basename || "buffer"), this.imageURIGenerator = new UniqueURIGenerator(numImages > 1, (texture) => getSlot(_doc, texture) || options.basename || "texture"), this.logger = _doc.getLogger();
  }
  /**
  * Creates a TextureInfo definition, and any Texture or Sampler definitions it requires. If
  * possible, Texture and Sampler definitions are shared.
  */
  createTextureInfoDef(texture, textureInfo) {
    let samplerDef = {
      magFilter: textureInfo.getMagFilter() || void 0,
      minFilter: textureInfo.getMinFilter() || void 0,
      wrapS: textureInfo.getWrapS(),
      wrapT: textureInfo.getWrapT()
    }, samplerKey = JSON.stringify(samplerDef);
    this.samplerDefIndexMap.has(samplerKey) || (this.samplerDefIndexMap.set(samplerKey, this.jsonDoc.json.samplers.length), this.jsonDoc.json.samplers.push(samplerDef));
    let textureDef = {
      source: this.imageIndexMap.get(texture),
      sampler: this.samplerDefIndexMap.get(samplerKey)
    }, textureKey = JSON.stringify(textureDef);
    this.textureDefIndexMap.has(textureKey) || (this.textureDefIndexMap.set(textureKey, this.jsonDoc.json.textures.length), this.jsonDoc.json.textures.push(textureDef));
    let textureInfoDef = { index: this.textureDefIndexMap.get(textureKey) };
    return textureInfo.getTexCoord() !== 0 && (textureInfoDef.texCoord = textureInfo.getTexCoord()), Object.keys(textureInfo.getExtras()).length > 0 && (textureInfoDef.extras = textureInfo.getExtras()), this.textureInfoDefMap.set(textureInfo, textureInfoDef), textureInfoDef;
  }
  createPropertyDef(property) {
    let def = {};
    return property.getName() && (def.name = property.getName()), Object.keys(property.getExtras()).length > 0 && (def.extras = property.getExtras()), def;
  }
  createAccessorDef(accessor) {
    let accessorDef = this.createPropertyDef(accessor);
    return accessorDef.type = accessor.getType(), accessorDef.componentType = accessor.getComponentType(), accessorDef.count = accessor.getCount(), this._doc.getGraph().listParentEdges(accessor).some((edge) => edge.getName() === "attributes" && edge.getAttributes().key === "POSITION" || edge.getName() === "input") && (accessorDef.max = accessor.getMax([]).map(Math.fround), accessorDef.min = accessor.getMin([]).map(Math.fround)), accessor.getNormalized() && (accessorDef.normalized = accessor.getNormalized()), accessorDef;
  }
  createImageData(imageDef, data, texture) {
    if (this.options.format === "GLB")
      this.imageBufferViews.push(data), imageDef.bufferView = this.jsonDoc.json.bufferViews.length, this.jsonDoc.json.bufferViews.push({
        buffer: 0,
        byteOffset: -1,
        byteLength: data.byteLength
      });
    else {
      let extension = ImageUtils.mimeTypeToExtension(texture.getMimeType());
      imageDef.uri = this.imageURIGenerator.createURI(texture, extension), this.assignResourceURI(imageDef.uri, data, !1);
    }
  }
  assignResourceURI(uri, data, throwOnConflict) {
    let resources = this.jsonDoc.resources;
    if (!(uri in resources)) {
      resources[uri] = data;
      return;
    }
    if (data === resources[uri]) {
      this.logger.warn(`Duplicate resource URI, "${uri}".`);
      return;
    }
    let conflictMessage = `Resource URI "${uri}" already assigned to different data.`;
    if (!throwOnConflict) {
      this.logger.warn(conflictMessage);
      return;
    }
    throw new Error(conflictMessage);
  }
  /**
  * Returns implicit usage type of the given accessor, related to grouping accessors into
  * buffer views. Usage is a superset of buffer view target, including ARRAY_BUFFER and
  * ELEMENT_ARRAY_BUFFER, but also usages that do not match GPU buffer view targets such as
  * IBMs. Additional usages are defined by extensions, like `EXT_mesh_gpu_instancing`.
  */
  getAccessorUsage(accessor) {
    let cachedUsage = this._accessorUsageMap.get(accessor);
    if (cachedUsage) return cachedUsage;
    if (accessor.getSparse()) return "SPARSE";
    for (let edge of this._doc.getGraph().listParentEdges(accessor)) {
      let { usage } = edge.getAttributes();
      if (usage) return usage;
      edge.getParent().propertyType !== "Root" && this.logger.warn(`Missing attribute ".usage" on edge, "${edge.getName()}".`);
    }
    return "OTHER";
  }
  /**
  * Sets usage for the given accessor. Some accessor types must be grouped into
  * buffer views with like accessors. This includes the specified buffer view "targets", but
  * also implicit usage like IBMs or instanced mesh attributes. If unspecified, an accessor
  * will be grouped with other accessors of unspecified usage.
  */
  addAccessorToUsageGroup(accessor, usage) {
    let prevUsage = this._accessorUsageMap.get(accessor);
    if (prevUsage && prevUsage !== usage) throw new Error(`Accessor with usage "${prevUsage}" cannot be reused as "${usage}".`);
    return this._accessorUsageMap.set(accessor, usage), this;
  }
}, UniqueURIGenerator = class {
  multiple;
  basename;
  counter = {};
  constructor(multiple, basename2) {
    this.multiple = multiple, this.basename = basename2;
  }
  createURI(object, extension) {
    if (object.getURI()) return object.getURI();
    if (this.multiple) {
      let basename2 = this.basename(object);
      return this.counter[basename2] = this.counter[basename2] || 1, `${basename2}_${this.counter[basename2]++}.${extension}`;
    } else
      return `${this.basename(object)}.${extension}`;
  }
};
function getSlot(document, texture) {
  let edge = document.getGraph().listParentEdges(texture).find((edge2) => edge2.getParent() !== document.getRoot());
  return edge ? edge.getName().replace(/texture$/i, "") : "";
}
var { BufferViewUsage } = WriterContext, { UNSIGNED_INT, UNSIGNED_SHORT, UNSIGNED_BYTE } = Accessor.ComponentType, SUPPORTED_PREWRITE_TYPES = /* @__PURE__ */ new Set([
  "Accessor",
  "Buffer",
  "Material",
  "Mesh"
]), GLTFWriter = class {
  static write(doc, options) {
    let graph = doc.getGraph(), root = doc.getRoot(), json = {
      asset: {
        generator: `glTF-Transform ${VERSION}`,
        ...root.getAsset()
      },
      extras: { ...root.getExtras() }
    }, jsonDoc = {
      json,
      resources: {}
    }, context = new WriterContext(doc, jsonDoc, options), logger = options.logger || Logger.DEFAULT_INSTANCE, extensionsRegistered = new Set(options.extensions.map((ext) => ext.EXTENSION_NAME)), extensionsUsed = doc.getRoot().listExtensionsUsed().filter((ext) => extensionsRegistered.has(ext.extensionName)).sort((a, b) => a.extensionName > b.extensionName ? 1 : -1), extensionsRequired = doc.getRoot().listExtensionsRequired().filter((ext) => extensionsRegistered.has(ext.extensionName)).sort((a, b) => a.extensionName > b.extensionName ? 1 : -1);
    extensionsUsed.length < doc.getRoot().listExtensionsUsed().length && logger.warn("Some extensions were not registered for I/O, and will not be written.");
    for (let extension of extensionsUsed) {
      let unsupportedHooks = extension.prewriteTypes.filter((type) => !SUPPORTED_PREWRITE_TYPES.has(type));
      unsupportedHooks.length && logger.warn(`Prewrite hooks for some types (${unsupportedHooks.join()}), requested by extension ${extension.extensionName}, are unsupported. Please file an issue or a PR.`);
      for (let key3 of extension.writeDependencies) extension.install(key3, options.dependencies[key3]);
    }
    function concatAccessors(accessors, bufferIndex, bufferByteOffset, bufferViewTarget) {
      let buffers = [], byteLength = 0;
      for (let accessor of accessors) {
        let accessorDef = context.createAccessorDef(accessor);
        accessorDef.bufferView = json.bufferViews.length;
        let accessorArray = accessor.getArray(), data = BufferUtils.pad(BufferUtils.toView(accessorArray));
        accessorDef.byteOffset = byteLength, byteLength += data.byteLength, buffers.push(data), context.accessorIndexMap.set(accessor, json.accessors.length), json.accessors.push(accessorDef);
      }
      let bufferViewDef = {
        buffer: bufferIndex,
        byteOffset: bufferByteOffset,
        byteLength: BufferUtils.concat(buffers).byteLength
      };
      return bufferViewTarget && (bufferViewDef.target = bufferViewTarget), json.bufferViews.push(bufferViewDef), {
        buffers,
        byteLength
      };
    }
    function interleaveAccessors(accessors, bufferIndex, bufferByteOffset) {
      let vertexCount = accessors[0].getCount(), byteStride = 0;
      for (let accessor of accessors) {
        let accessorDef = context.createAccessorDef(accessor);
        accessorDef.bufferView = json.bufferViews.length, accessorDef.byteOffset = byteStride;
        let elementSize = accessor.getElementSize(), componentSize = accessor.getComponentSize();
        byteStride += BufferUtils.padNumber(elementSize * componentSize), context.accessorIndexMap.set(accessor, json.accessors.length), json.accessors.push(accessorDef);
      }
      let byteLength = vertexCount * byteStride, buffer = new ArrayBuffer(byteLength), view = new DataView(buffer);
      for (let i = 0; i < vertexCount; i++) {
        let vertexByteOffset = 0;
        for (let accessor of accessors) {
          let elementSize = accessor.getElementSize(), componentSize = accessor.getComponentSize(), componentType = accessor.getComponentType(), array = accessor.getArray();
          for (let j = 0; j < elementSize; j++) {
            let viewByteOffset = i * byteStride + vertexByteOffset + j * componentSize, value = array[i * elementSize + j];
            switch (componentType) {
              case Accessor.ComponentType.FLOAT:
                view.setFloat32(viewByteOffset, value, !0);
                break;
              case Accessor.ComponentType.BYTE:
                view.setInt8(viewByteOffset, value);
                break;
              case Accessor.ComponentType.SHORT:
                view.setInt16(viewByteOffset, value, !0);
                break;
              case Accessor.ComponentType.UNSIGNED_BYTE:
                view.setUint8(viewByteOffset, value);
                break;
              case Accessor.ComponentType.UNSIGNED_SHORT:
                view.setUint16(viewByteOffset, value, !0);
                break;
              case Accessor.ComponentType.UNSIGNED_INT:
                view.setUint32(viewByteOffset, value, !0);
                break;
              case Accessor.ComponentType.FLOAT16:
                view.setFloat16(viewByteOffset, value, !0);
                break;
              case Accessor.ComponentType.FLOAT64:
                view.setFloat64(viewByteOffset, value, !0);
                break;
              default:
                throw new Error("Unexpected component type: " + componentType);
            }
          }
          vertexByteOffset += BufferUtils.padNumber(elementSize * componentSize);
        }
      }
      let bufferViewDef = {
        buffer: bufferIndex,
        byteOffset: bufferByteOffset,
        byteLength,
        byteStride,
        target: WriterContext.BufferViewTarget.ARRAY_BUFFER
      };
      return json.bufferViews.push(bufferViewDef), {
        byteLength,
        buffers: [new Uint8Array(buffer)]
      };
    }
    function concatSparseAccessors(accessors, bufferIndex, bufferByteOffset) {
      let buffers = [], byteLength = 0, sparseData = /* @__PURE__ */ new Map(), maxIndex = -1 / 0, needSparseWarning = !1;
      for (let accessor of accessors) {
        let accessorDef = context.createAccessorDef(accessor);
        json.accessors.push(accessorDef), context.accessorIndexMap.set(accessor, json.accessors.length - 1);
        let indices = [], values = [], el = [], base = new Array(accessor.getElementSize()).fill(0);
        for (let i = 0, il = accessor.getCount(); i < il; i++)
          if (accessor.getElement(i, el), !MathUtils.eq(el, base, 0)) {
            maxIndex = Math.max(i, maxIndex), indices.push(i);
            for (let j = 0; j < el.length; j++) values.push(el[j]);
          }
        let count = indices.length, data = {
          accessorDef,
          count
        };
        if (sparseData.set(accessor, data), count === 0) continue;
        count > accessor.getCount() / 2 && (needSparseWarning = !0);
        let ValueArray = ComponentTypeToTypedArray[accessor.getComponentType()];
        data.indices = indices, data.values = new ValueArray(values);
      }
      if (!Number.isFinite(maxIndex)) return {
        buffers,
        byteLength
      };
      needSparseWarning && logger.warn("Some sparse accessors have >50% non-zero elements, which may increase file size.");
      let IndexArray = maxIndex < 255 ? Uint8Array : maxIndex < 65535 ? Uint16Array : Uint32Array, IndexComponentType = maxIndex < 255 ? UNSIGNED_BYTE : maxIndex < 65535 ? UNSIGNED_SHORT : UNSIGNED_INT, indicesBufferViewDef = {
        buffer: bufferIndex,
        byteOffset: bufferByteOffset + byteLength,
        byteLength: 0
      };
      for (let accessor of accessors) {
        let data = sparseData.get(accessor);
        if (data.count === 0) continue;
        data.indicesByteOffset = indicesBufferViewDef.byteLength;
        let buffer = BufferUtils.pad(BufferUtils.toView(new IndexArray(data.indices)));
        buffers.push(buffer), byteLength += buffer.byteLength, indicesBufferViewDef.byteLength += buffer.byteLength;
      }
      json.bufferViews.push(indicesBufferViewDef);
      let indicesBufferViewIndex = json.bufferViews.length - 1, valuesBufferViewDef = {
        buffer: bufferIndex,
        byteOffset: bufferByteOffset + byteLength,
        byteLength: 0
      };
      for (let accessor of accessors) {
        let data = sparseData.get(accessor);
        if (data.count === 0) continue;
        data.valuesByteOffset = valuesBufferViewDef.byteLength;
        let buffer = BufferUtils.pad(BufferUtils.toView(data.values));
        buffers.push(buffer), byteLength += buffer.byteLength, valuesBufferViewDef.byteLength += buffer.byteLength;
      }
      json.bufferViews.push(valuesBufferViewDef);
      let valuesBufferViewIndex = json.bufferViews.length - 1;
      for (let accessor of accessors) {
        let data = sparseData.get(accessor);
        data.count !== 0 && (data.accessorDef.sparse = {
          count: data.count,
          indices: {
            bufferView: indicesBufferViewIndex,
            byteOffset: data.indicesByteOffset,
            componentType: IndexComponentType
          },
          values: {
            bufferView: valuesBufferViewIndex,
            byteOffset: data.valuesByteOffset
          }
        });
      }
      return {
        buffers,
        byteLength
      };
    }
    if (json.accessors = [], json.bufferViews = [], json.samplers = [], json.textures = [], json.images = root.listTextures().map((texture, textureIndex) => {
      let imageDef = context.createPropertyDef(texture);
      texture.getMimeType() && (imageDef.mimeType = texture.getMimeType());
      let image = texture.getImage();
      return image && context.createImageData(imageDef, image, texture), context.imageIndexMap.set(texture, textureIndex), imageDef;
    }), extensionsUsed.filter((extension) => extension.prewriteTypes.includes("Accessor")).forEach((extension) => extension.prewrite(context, "Accessor")), root.listAccessors().forEach((accessor) => {
      let groupByParent = context.accessorUsageGroupedByParent, accessorParents = context.accessorParents;
      if (context.accessorIndexMap.has(accessor)) return;
      let usage = context.getAccessorUsage(accessor);
      if (context.addAccessorToUsageGroup(accessor, usage), groupByParent.has(usage)) {
        let parent = graph.listParents(accessor).find((parent2) => parent2.propertyType !== "Root");
        accessorParents.set(accessor, parent);
      }
    }), extensionsUsed.filter((extension) => extension.prewriteTypes.includes("Buffer")).forEach((extension) => extension.prewrite(context, "Buffer")), (root.listAccessors().length > 0 || context.otherBufferViews.size > 0 || root.listTextures().length > 0 && options.format === "GLB") && root.listBuffers().length === 0) throw new Error("Buffer required for Document resources, but none was found.");
    json.buffers = [], root.listBuffers().forEach((buffer, index) => {
      let bufferDef = context.createPropertyDef(buffer), groupByParent = context.accessorUsageGroupedByParent, accessors = buffer.listParents().filter((property) => property instanceof Accessor), uniqueParents = new Set(accessors.map((accessor) => context.accessorParents.get(accessor))), parentToIndex = new Map(Array.from(uniqueParents).map((parent, index2) => [parent, index2])), accessorGroups = {};
      for (let accessor of accessors) {
        if (context.accessorIndexMap.has(accessor)) continue;
        let usage = context.getAccessorUsage(accessor), key3 = usage;
        if (groupByParent.has(usage)) {
          let parent = context.accessorParents.get(accessor);
          key3 += `:${parentToIndex.get(parent)}`;
        }
        accessorGroups[key3] ||= {
          usage,
          accessors: []
        }, accessorGroups[key3].accessors.push(accessor);
      }
      let buffers = [], bufferIndex = json.buffers.length, bufferByteLength = 0;
      for (let { usage, accessors: groupAccessors } of Object.values(accessorGroups)) if (usage === BufferViewUsage.ARRAY_BUFFER && options.vertexLayout === "interleaved") {
        let result = interleaveAccessors(groupAccessors, bufferIndex, bufferByteLength);
        bufferByteLength += result.byteLength;
        for (let buffer2 of result.buffers) buffers.push(buffer2);
      } else if (usage === BufferViewUsage.ARRAY_BUFFER) for (let accessor of groupAccessors) {
        let result = interleaveAccessors([accessor], bufferIndex, bufferByteLength);
        bufferByteLength += result.byteLength;
        for (let buffer2 of result.buffers) buffers.push(buffer2);
      }
      else if (usage === BufferViewUsage.SPARSE) {
        let result = concatSparseAccessors(groupAccessors, bufferIndex, bufferByteLength);
        bufferByteLength += result.byteLength;
        for (let buffer2 of result.buffers) buffers.push(buffer2);
      } else if (usage === BufferViewUsage.ELEMENT_ARRAY_BUFFER) {
        let target = WriterContext.BufferViewTarget.ELEMENT_ARRAY_BUFFER, result = concatAccessors(groupAccessors, bufferIndex, bufferByteLength, target);
        bufferByteLength += result.byteLength;
        for (let buffer2 of result.buffers) buffers.push(buffer2);
      } else {
        let result = concatAccessors(groupAccessors, bufferIndex, bufferByteLength);
        bufferByteLength += result.byteLength;
        for (let buffer2 of result.buffers) buffers.push(buffer2);
      }
      if (context.imageBufferViews.length && index === 0) {
        for (let i = 0; i < context.imageBufferViews.length; i++)
          if (json.bufferViews[json.images[i].bufferView].byteOffset = bufferByteLength, bufferByteLength += context.imageBufferViews[i].byteLength, buffers.push(context.imageBufferViews[i]), bufferByteLength % 8) {
            let imagePadding = 8 - bufferByteLength % 8;
            bufferByteLength += imagePadding, buffers.push(new Uint8Array(imagePadding));
          }
      }
      if (context.otherBufferViews.has(buffer)) for (let data of context.otherBufferViews.get(buffer))
        json.bufferViews.push({
          buffer: bufferIndex,
          byteOffset: bufferByteLength,
          byteLength: data.byteLength
        }), context.otherBufferViewsIndexMap.set(data, json.bufferViews.length - 1), bufferByteLength += data.byteLength, buffers.push(data);
      if (bufferByteLength) {
        let uri;
        options.format === "GLB" ? uri = GLB_BUFFER : (uri = context.bufferURIGenerator.createURI(buffer, "bin"), bufferDef.uri = uri), bufferDef.byteLength = bufferByteLength, context.assignResourceURI(uri, BufferUtils.concat(buffers), !0);
      }
      json.buffers.push(bufferDef), context.bufferIndexMap.set(buffer, index);
    }), root.listAccessors().find((a) => !a.getBuffer()) && logger.warn("Skipped writing one or more Accessors: no Buffer assigned."), extensionsUsed.filter((extension) => extension.prewriteTypes.includes("Material")).forEach((extension) => extension.prewrite(context, "Material")), json.materials = root.listMaterials().map((material, index) => {
      let materialDef = context.createPropertyDef(material);
      if (material.getAlphaMode() !== Material.AlphaMode.OPAQUE && (materialDef.alphaMode = material.getAlphaMode()), material.getAlphaMode() === Material.AlphaMode.MASK && (materialDef.alphaCutoff = material.getAlphaCutoff()), material.getDoubleSided() && (materialDef.doubleSided = !0), materialDef.pbrMetallicRoughness = {}, MathUtils.eq(material.getBaseColorFactor(), [
        1,
        1,
        1,
        1
      ]) || (materialDef.pbrMetallicRoughness.baseColorFactor = material.getBaseColorFactor()), MathUtils.eq(material.getEmissiveFactor(), [
        0,
        0,
        0
      ]) || (materialDef.emissiveFactor = material.getEmissiveFactor()), material.getRoughnessFactor() !== 1 && (materialDef.pbrMetallicRoughness.roughnessFactor = material.getRoughnessFactor()), material.getMetallicFactor() !== 1 && (materialDef.pbrMetallicRoughness.metallicFactor = material.getMetallicFactor()), material.getBaseColorTexture()) {
        let texture = material.getBaseColorTexture(), textureInfo = material.getBaseColorTextureInfo();
        materialDef.pbrMetallicRoughness.baseColorTexture = context.createTextureInfoDef(texture, textureInfo);
      }
      if (material.getEmissiveTexture()) {
        let texture = material.getEmissiveTexture(), textureInfo = material.getEmissiveTextureInfo();
        materialDef.emissiveTexture = context.createTextureInfoDef(texture, textureInfo);
      }
      if (material.getNormalTexture()) {
        let texture = material.getNormalTexture(), textureInfo = material.getNormalTextureInfo(), textureInfoDef = context.createTextureInfoDef(texture, textureInfo);
        material.getNormalScale() !== 1 && (textureInfoDef.scale = material.getNormalScale()), materialDef.normalTexture = textureInfoDef;
      }
      if (material.getOcclusionTexture()) {
        let texture = material.getOcclusionTexture(), textureInfo = material.getOcclusionTextureInfo(), textureInfoDef = context.createTextureInfoDef(texture, textureInfo);
        material.getOcclusionStrength() !== 1 && (textureInfoDef.strength = material.getOcclusionStrength()), materialDef.occlusionTexture = textureInfoDef;
      }
      if (material.getMetallicRoughnessTexture()) {
        let texture = material.getMetallicRoughnessTexture(), textureInfo = material.getMetallicRoughnessTextureInfo();
        materialDef.pbrMetallicRoughness.metallicRoughnessTexture = context.createTextureInfoDef(texture, textureInfo);
      }
      return context.materialIndexMap.set(material, index), materialDef;
    }), extensionsUsed.filter((extension) => extension.prewriteTypes.includes("Mesh")).forEach((extension) => extension.prewrite(context, "Mesh")), json.meshes = root.listMeshes().map((mesh, index) => {
      let meshDef = context.createPropertyDef(mesh), targetNames = null;
      return meshDef.primitives = mesh.listPrimitives().map((primitive) => {
        let primitiveDef = { attributes: {} };
        primitiveDef.mode = primitive.getMode();
        let material = primitive.getMaterial();
        material && (primitiveDef.material = context.materialIndexMap.get(material)), Object.keys(primitive.getExtras()).length && (primitiveDef.extras = primitive.getExtras());
        let indices = primitive.getIndices();
        indices && (primitiveDef.indices = context.accessorIndexMap.get(indices));
        for (let semantic of primitive.listSemantics()) primitiveDef.attributes[semantic] = context.accessorIndexMap.get(primitive.getAttribute(semantic));
        for (let target of primitive.listTargets()) {
          let targetDef = {};
          for (let semantic of target.listSemantics()) targetDef[semantic] = context.accessorIndexMap.get(target.getAttribute(semantic));
          primitiveDef.targets = primitiveDef.targets || [], primitiveDef.targets.push(targetDef);
        }
        return primitive.listTargets().length && !targetNames && (targetNames = primitive.listTargets().map((target) => target.getName())), primitiveDef;
      }), mesh.getWeights().length && (meshDef.weights = mesh.getWeights()), targetNames && (meshDef.extras = meshDef.extras || {}, meshDef.extras.targetNames = targetNames), context.meshIndexMap.set(mesh, index), meshDef;
    }), json.cameras = root.listCameras().map((camera, index) => {
      let cameraDef = context.createPropertyDef(camera);
      if (cameraDef.type = camera.getType(), cameraDef.type === Camera.Type.PERSPECTIVE) {
        cameraDef.perspective = {
          znear: camera.getZNear(),
          zfar: camera.getZFar(),
          yfov: camera.getYFov()
        };
        let aspectRatio = camera.getAspectRatio();
        aspectRatio !== null && (cameraDef.perspective.aspectRatio = aspectRatio);
      } else cameraDef.orthographic = {
        znear: camera.getZNear(),
        zfar: camera.getZFar(),
        xmag: camera.getXMag(),
        ymag: camera.getYMag()
      };
      return context.cameraIndexMap.set(camera, index), cameraDef;
    }), json.nodes = root.listNodes().map((node, index) => {
      let nodeDef = context.createPropertyDef(node);
      return MathUtils.eq(node.getTranslation(), [
        0,
        0,
        0
      ]) || (nodeDef.translation = node.getTranslation()), MathUtils.eq(node.getRotation(), [
        0,
        0,
        0,
        1
      ]) || (nodeDef.rotation = node.getRotation()), MathUtils.eq(node.getScale(), [
        1,
        1,
        1
      ]) || (nodeDef.scale = node.getScale()), node.getWeights().length && (nodeDef.weights = node.getWeights()), context.nodeIndexMap.set(node, index), nodeDef;
    }), json.skins = root.listSkins().map((skin, index) => {
      let skinDef = context.createPropertyDef(skin), inverseBindMatrices = skin.getInverseBindMatrices();
      inverseBindMatrices && (skinDef.inverseBindMatrices = context.accessorIndexMap.get(inverseBindMatrices));
      let skeleton = skin.getSkeleton();
      return skeleton && (skinDef.skeleton = context.nodeIndexMap.get(skeleton)), skinDef.joints = skin.listJoints().map((joint) => context.nodeIndexMap.get(joint)), context.skinIndexMap.set(skin, index), skinDef;
    }), root.listNodes().forEach((node, index) => {
      let nodeDef = json.nodes[index], mesh = node.getMesh();
      mesh && (nodeDef.mesh = context.meshIndexMap.get(mesh));
      let camera = node.getCamera();
      camera && (nodeDef.camera = context.cameraIndexMap.get(camera));
      let skin = node.getSkin();
      skin && (nodeDef.skin = context.skinIndexMap.get(skin)), node.listChildren().length > 0 && (nodeDef.children = node.listChildren().map((node2) => context.nodeIndexMap.get(node2)));
    }), json.animations = root.listAnimations().map((animation, index) => {
      let animationDef = context.createPropertyDef(animation), samplerIndexMap = /* @__PURE__ */ new Map();
      return animationDef.samplers = animation.listSamplers().map((sampler, samplerIndex) => {
        let samplerDef = context.createPropertyDef(sampler);
        return samplerDef.input = context.accessorIndexMap.get(sampler.getInput()), samplerDef.output = context.accessorIndexMap.get(sampler.getOutput()), samplerDef.interpolation = sampler.getInterpolation(), samplerIndexMap.set(sampler, samplerIndex), samplerDef;
      }), animationDef.channels = animation.listChannels().map((channel) => {
        let channelDef = context.createPropertyDef(channel);
        return channelDef.sampler = samplerIndexMap.get(channel.getSampler()), channelDef.target = {
          node: context.nodeIndexMap.get(channel.getTargetNode()),
          path: channel.getTargetPath()
        }, channelDef;
      }), context.animationIndexMap.set(animation, index), animationDef;
    }), json.scenes = root.listScenes().map((scene, index) => {
      let sceneDef = context.createPropertyDef(scene);
      return sceneDef.nodes = scene.listChildren().map((node) => context.nodeIndexMap.get(node)), context.sceneIndexMap.set(scene, index), sceneDef;
    });
    let defaultScene = root.getDefaultScene();
    return defaultScene && (json.scene = root.listScenes().indexOf(defaultScene)), json.extensionsUsed = extensionsUsed.map((ext) => ext.extensionName), json.extensionsRequired = extensionsRequired.map((ext) => ext.extensionName), extensionsUsed.forEach((extension) => extension.write(context)), clean(json), jsonDoc;
  }
};
function clean(object) {
  let unused = [];
  for (let key3 in object) {
    let value = object[key3];
    (Array.isArray(value) && value.length === 0 || value === null || value === "" || value && typeof value == "object" && Object.keys(value).length === 0) && unused.push(key3);
  }
  for (let key3 of unused) delete object[key3];
}
var PlatformIO = class {
  _logger = Logger.DEFAULT_INSTANCE;
  _extensions = /* @__PURE__ */ new Set();
  _dependencies = {};
  _vertexLayout = "interleaved";
  _strictResources = !0;
  /** @hidden */
  lastReadBytes = 0;
  /** @hidden */
  lastWriteBytes = 0;
  /** Sets the {@link Logger} used by this I/O instance. Defaults to Logger.DEFAULT_INSTANCE. */
  setLogger(logger) {
    return this._logger = logger, this;
  }
  /** Registers extensions, enabling I/O class to read and write glTF assets requiring them. */
  registerExtensions(extensions) {
    for (let extension of extensions)
      this._extensions.add(extension), extension.register();
    return this;
  }
  /** Registers dependencies used (e.g. by extensions) in the I/O process. */
  registerDependencies(dependencies) {
    return Object.assign(this._dependencies, dependencies), this;
  }
  /**
  * Sets the vertex layout method used by this I/O instance. Defaults to
  * VertexLayout.INTERLEAVED.
  */
  setVertexLayout(layout) {
    return this._vertexLayout = layout, this;
  }
  /**
  * Sets whether missing external resources should throw errors (strict mode) or
  * be ignored with warnings. Missing images can be ignored, but missing buffers
  * will currently always result in an error. When strict mode is disabled and
  * missing resources are encountered, the resulting {@link Document} will be
  * created in an invalid state. Manual fixes to the Document may be necessary,
  * resolving null images in {@link Texture Textures} or removing the affected
  * Textures, before the Document can be written to output or used in transforms.
  *
  * Defaults to true (strict mode).
  */
  setStrictResources(strict) {
    return this._strictResources = strict, this;
  }
  /**********************************************************************************************
  * Public Read API.
  */
  /** Reads a {@link Document} from the given URI. */
  async read(uri) {
    return await this.readJSON(await this.readAsJSON(uri));
  }
  /** Loads a URI and returns a {@link JSONDocument} struct, without parsing. */
  async readAsJSON(uri) {
    let view = await this.readURI(uri, "view");
    this.lastReadBytes = view.byteLength;
    let jsonDoc = isGLB(view) ? this._binaryToJSON(view) : {
      json: JSON.parse(BufferUtils.decodeText(view)),
      resources: {}
    };
    return await this._readResourcesExternal(jsonDoc, this.dirname(uri)), this._readResourcesInternal(jsonDoc), jsonDoc;
  }
  /** Converts glTF-formatted JSON and a resource map to a {@link Document}. */
  async readJSON(jsonDoc) {
    return jsonDoc = this._copyJSON(jsonDoc), this._readResourcesInternal(jsonDoc), GLTFReader.read(jsonDoc, {
      extensions: Array.from(this._extensions),
      dependencies: this._dependencies,
      logger: this._logger
    });
  }
  /** Converts a GLB-formatted Uint8Array to a {@link JSONDocument}. */
  async binaryToJSON(glb) {
    let jsonDoc = this._binaryToJSON(BufferUtils.assertView(glb));
    this._readResourcesInternal(jsonDoc);
    let json = jsonDoc.json;
    if (json.buffers && json.buffers.some((bufferDef) => isExternalBuffer(jsonDoc, bufferDef))) throw new Error("Cannot resolve external buffers with binaryToJSON().");
    if (json.images && json.images.some((imageDef) => isExternalImage(jsonDoc, imageDef))) throw new Error("Cannot resolve external images with binaryToJSON().");
    return jsonDoc;
  }
  /** Converts a GLB-formatted Uint8Array to a {@link Document}. */
  async readBinary(glb) {
    return this.readJSON(await this.binaryToJSON(BufferUtils.assertView(glb)));
  }
  /**********************************************************************************************
  * Public Write API.
  */
  /** Converts a {@link Document} to glTF-formatted JSON and a resource map. */
  async writeJSON(doc, _options = {}) {
    if (_options.format === "GLB" && doc.getRoot().listBuffers().length > 1) throw new Error("GLB must have 0\u20131 buffers.");
    return GLTFWriter.write(doc, {
      format: _options.format || "GLTF",
      basename: _options.basename || "",
      logger: this._logger,
      vertexLayout: this._vertexLayout,
      dependencies: { ...this._dependencies },
      extensions: Array.from(this._extensions)
    });
  }
  /** Converts a {@link Document} to a GLB-formatted Uint8Array. */
  async writeBinary(doc) {
    let { json, resources } = await this.writeJSON(doc, { format: "GLB" }), header = new Uint32Array([
      1179937895,
      2,
      12
    ]), jsonText = JSON.stringify(json), jsonChunkData = BufferUtils.pad(BufferUtils.encodeText(jsonText), 32), jsonChunkHeader = BufferUtils.toView(new Uint32Array([jsonChunkData.byteLength, 1313821514])), jsonChunk = BufferUtils.concat([jsonChunkHeader, jsonChunkData]);
    header[header.length - 1] += jsonChunk.byteLength;
    let binBuffer = Object.values(resources)[0];
    if (!binBuffer || !binBuffer.byteLength) return BufferUtils.concat([BufferUtils.toView(header), jsonChunk]);
    let binChunkData = BufferUtils.pad(binBuffer, 0), binChunkHeader = BufferUtils.toView(new Uint32Array([binChunkData.byteLength, 5130562])), binChunk = BufferUtils.concat([binChunkHeader, binChunkData]);
    return header[header.length - 1] += binChunk.byteLength, BufferUtils.concat([
      BufferUtils.toView(header),
      jsonChunk,
      binChunk
    ]);
  }
  /**********************************************************************************************
  * Internal.
  */
  async _readResourcesExternal(jsonDoc, base) {
    let images = jsonDoc.json.images || [], buffers = jsonDoc.json.buffers || [], pendingResources = [...images, ...buffers].map(async (resource) => {
      let uri = resource.uri;
      if (!uri || uri.match(/data:/)) return Promise.resolve();
      try {
        jsonDoc.resources[uri] = await this.readURI(this.resolve(base, uri), "view"), this.lastReadBytes += jsonDoc.resources[uri].byteLength;
      } catch (error) {
        if (!this._strictResources && images.includes(resource))
          this._logger.warn(`Failed to load image URI, "${uri}". ${error}`), jsonDoc.resources[uri] = null;
        else throw error;
      }
    });
    await Promise.all(pendingResources);
  }
  _readResourcesInternal(jsonDoc) {
    function resolveResource(resource) {
      if (resource.uri) {
        if (resource.uri in jsonDoc.resources) {
          BufferUtils.assertView(jsonDoc.resources[resource.uri]);
          return;
        }
        if (resource.uri.match(/data:/)) {
          let resourceUUID = `__${uuid()}.${FileUtils.extension(resource.uri)}`;
          jsonDoc.resources[resourceUUID] = BufferUtils.createBufferFromDataURI(resource.uri), resource.uri = resourceUUID;
        }
      }
    }
    (jsonDoc.json.images || []).forEach((image) => {
      if (image.bufferView === void 0 && image.uri === void 0) throw new Error("Missing resource URI or buffer view.");
      resolveResource(image);
    }), (jsonDoc.json.buffers || []).forEach(resolveResource);
  }
  /**
  * Creates a shallow copy of glTF-formatted {@link JSONDocument}.
  *
  * Images, Buffers, and Resources objects are deep copies so that PlatformIO can safely
  * modify them during the parsing process. Other properties are shallow copies, and buffers
  * are passed by reference.
  */
  _copyJSON(jsonDoc) {
    let { images, buffers } = jsonDoc.json;
    return jsonDoc = {
      json: { ...jsonDoc.json },
      resources: { ...jsonDoc.resources }
    }, images && (jsonDoc.json.images = images.map((image) => ({ ...image }))), buffers && (jsonDoc.json.buffers = buffers.map((buffer) => ({ ...buffer }))), jsonDoc;
  }
  /** Internal version of binaryToJSON; does not warn about external resources. */
  _binaryToJSON(glb) {
    if (!isGLB(glb)) throw new Error("Invalid glTF 2.0 binary.");
    let jsonChunkHeader = new Uint32Array(glb.buffer, glb.byteOffset + 12, 2);
    if (jsonChunkHeader[1] !== 1313821514) throw new Error("Missing required GLB JSON chunk.");
    let jsonByteOffset = 20, jsonByteLength = jsonChunkHeader[0], jsonText = BufferUtils.decodeText(BufferUtils.toView(glb, jsonByteOffset, jsonByteLength)), json = JSON.parse(jsonText), binByteOffset = jsonByteOffset + jsonByteLength;
    if (glb.byteLength <= binByteOffset) return {
      json,
      resources: {}
    };
    let binChunkHeader = new Uint32Array(glb.buffer, glb.byteOffset + binByteOffset, 2);
    if (binChunkHeader[1] !== 5130562) return {
      json,
      resources: {}
    };
    let binByteLength = binChunkHeader[0], binBuffer = BufferUtils.toView(glb, binByteOffset + 8, binByteLength);
    return {
      json,
      resources: { [GLB_BUFFER]: binBuffer }
    };
  }
};
function isExternalBuffer(jsonDocument, bufferDef) {
  return bufferDef.uri !== void 0 && !(bufferDef.uri in jsonDocument.resources);
}
function isExternalImage(jsonDocument, imageDef) {
  return imageDef.uri !== void 0 && !(imageDef.uri in jsonDocument.resources) && imageDef.bufferView === void 0;
}
function isGLB(view) {
  if (view.byteLength < 3 * Uint32Array.BYTES_PER_ELEMENT) return !1;
  let header = new Uint32Array(view.buffer, view.byteOffset, 3);
  return header[0] === 1179937895 && header[1] === 2;
}
var NodeIO = class extends PlatformIO {
  _fetch;
  _fetchConfig;
  _init;
  _fetchEnabled = !1;
  /**
  * Constructs a new NodeIO service. Instances are reusable. By default, only NodeIO can only
  * read/write paths on disk. To enable HTTP requests, provide a Fetch API implementation and
  * enable {@link NodeIO.setAllowNetwork setAllowNetwork}.
  *
  * @param fetch Implementation of Fetch API.
  * @param fetchConfig Configuration object for Fetch API.
  */
  constructor(_fetch = null, _fetchConfig = HTTPUtils.DEFAULT_INIT) {
    super(), this._fetch = _fetch, this._fetchConfig = _fetchConfig, this._init = this.init();
  }
  async init() {
    return this._init ? this._init : Promise.all([import("node:fs"), import("node:path")]).then(([fs, path]) => {
      this._fs = fs.promises, this._path = path;
    });
  }
  setAllowNetwork(allow) {
    if (allow && !this._fetch) throw new Error("NodeIO requires a Fetch API implementation for HTTP requests.");
    return this._fetchEnabled = allow, this;
  }
  async readURI(uri, type) {
    if (await this.init(), HTTPUtils.isAbsoluteURL(uri)) {
      if (!this._fetchEnabled || !this._fetch) throw new Error("Network request blocked. Allow HTTP requests explicitly, if needed.");
      let response = await this._fetch(uri, this._fetchConfig);
      switch (type) {
        case "view":
          return new Uint8Array(await response.arrayBuffer());
        case "text":
          return response.text();
      }
    } else switch (type) {
      case "view":
        return this._fs.readFile(uri);
      case "text":
        return this._fs.readFile(uri, "utf8");
    }
  }
  resolve(base, path) {
    return HTTPUtils.isAbsoluteURL(base) || HTTPUtils.isAbsoluteURL(path) ? HTTPUtils.resolve(base, path) : this._path.resolve(base, decodeURIComponent(path));
  }
  dirname(uri) {
    return HTTPUtils.isAbsoluteURL(uri) ? HTTPUtils.dirname(uri) : this._path.dirname(uri);
  }
  /**********************************************************************************************
  * Public.
  */
  /** Writes a {@link Document} instance to a local path. */
  async write(uri, doc) {
    await this.init(), await (uri.match(/\.glb$/) ? this._writeGLB(uri, doc) : this._writeGLTF(uri, doc));
  }
  /**********************************************************************************************
  * Private.
  */
  /** @internal */
  async _writeGLTF(uri, doc) {
    this.lastWriteBytes = 0;
    let { json, resources } = await this.writeJSON(doc, {
      format: "GLTF",
      basename: FileUtils.basename(uri)
    }), { _fs: fs, _path: path } = this, dir = path.dirname(uri), jsonContent = JSON.stringify(json, null, 2);
    await fs.writeFile(uri, jsonContent), this.lastWriteBytes += jsonContent.length;
    for (let batch of listBatches(Object.keys(resources), 10)) await Promise.all(batch.map(async (resourceURI) => {
      if (HTTPUtils.isAbsoluteURL(resourceURI)) {
        if (HTTPUtils.extension(resourceURI) === "bin") throw new Error(`Cannot write buffer to path "${resourceURI}".`);
        return;
      }
      let resourcePath = path.join(dir, decodeURIComponent(resourceURI));
      await fs.mkdir(path.dirname(resourcePath), { recursive: !0 }), await fs.writeFile(resourcePath, resources[resourceURI]), this.lastWriteBytes += resources[resourceURI].byteLength;
    }));
  }
  /** @internal */
  async _writeGLB(uri, doc) {
    let buffer = await this.writeBinary(doc);
    await this._fs.writeFile(uri, buffer), this.lastWriteBytes = buffer.byteLength;
  }
};
function listBatches(array, batchSize) {
  let batches = [];
  for (let i = 0, il = array.length; i < il; i += batchSize) {
    let batch = [];
    for (let j = 0; j < batchSize && i + j < il; j++) batch.push(array[i + j]);
    batches.push(batch);
  }
  return batches;
}

// node_modules/ktx-parse/dist/ktx-parse.modern.js
function createDefaultContainer() {
  return {
    vkFormat: 0,
    typeSize: 1,
    pixelWidth: 0,
    pixelHeight: 0,
    pixelDepth: 0,
    layerCount: 0,
    faceCount: 1,
    levelCount: 0,
    supercompressionScheme: 0,
    levels: [],
    dataFormatDescriptor: [{
      vendorId: 0,
      descriptorType: 0,
      versionNumber: 2,
      colorModel: 0,
      colorPrimaries: 1,
      transferFunction: 2,
      flags: 0,
      texelBlockDimension: [0, 0, 0, 0],
      bytesPlane: [0, 0, 0, 0, 0, 0, 0, 0],
      samples: []
    }],
    keyValue: {},
    globalData: null
  };
}
var BufferReader = class {
  constructor(data, byteOffset, byteLength, littleEndian) {
    this._dataView = void 0, this._littleEndian = void 0, this._offset = void 0, this._dataView = new DataView(data.buffer, data.byteOffset + byteOffset, byteLength), this._littleEndian = littleEndian, this._offset = 0;
  }
  _nextUint8() {
    let value = this._dataView.getUint8(this._offset);
    return this._offset += 1, value;
  }
  _nextUint16() {
    let value = this._dataView.getUint16(this._offset, this._littleEndian);
    return this._offset += 2, value;
  }
  _nextUint32() {
    let value = this._dataView.getUint32(this._offset, this._littleEndian);
    return this._offset += 4, value;
  }
  _nextUint64() {
    let left = this._dataView.getUint32(this._offset, this._littleEndian), right = this._dataView.getUint32(this._offset + 4, this._littleEndian), value = left + 2 ** 32 * right;
    return this._offset += 8, value;
  }
  _nextInt32() {
    let value = this._dataView.getInt32(this._offset, this._littleEndian);
    return this._offset += 4, value;
  }
  _nextUint8Array(len) {
    let value = new Uint8Array(this._dataView.buffer, this._dataView.byteOffset + this._offset, len);
    return this._offset += len, value;
  }
  _skip(bytes2) {
    return this._offset += bytes2, this;
  }
  _scan(maxByteLength, term = 0) {
    let byteOffset = this._offset, byteLength = 0;
    for (; this._dataView.getUint8(this._offset) !== term && byteLength < maxByteLength; )
      byteLength++, this._offset++;
    return byteLength < maxByteLength && this._offset++, new Uint8Array(this._dataView.buffer, this._dataView.byteOffset + byteOffset, byteLength);
  }
};
var NUL = new Uint8Array([0]), KTX2_ID = [
  // '´', 'K', 'T', 'X', '2', '0', 'ª', '\r', '\n', '\x1A', '\n'
  171,
  75,
  84,
  88,
  32,
  50,
  48,
  187,
  13,
  10,
  26,
  10
];
function decodeText(buffer) {
  return new TextDecoder().decode(buffer);
}
function read2(data) {
  let id = new Uint8Array(data.buffer, data.byteOffset, KTX2_ID.length);
  if (id[0] !== KTX2_ID[0] || // '´'
  id[1] !== KTX2_ID[1] || // 'K'
  id[2] !== KTX2_ID[2] || // 'T'
  id[3] !== KTX2_ID[3] || // 'X'
  id[4] !== KTX2_ID[4] || // ' '
  id[5] !== KTX2_ID[5] || // '2'
  id[6] !== KTX2_ID[6] || // '0'
  id[7] !== KTX2_ID[7] || // 'ª'
  id[8] !== KTX2_ID[8] || // '\r'
  id[9] !== KTX2_ID[9] || // '\n'
  id[10] !== KTX2_ID[10] || // '\x1A'
  id[11] !== KTX2_ID[11])
    throw new Error("Missing KTX 2.0 identifier.");
  let container = createDefaultContainer(), headerByteLength = 17 * Uint32Array.BYTES_PER_ELEMENT, headerReader = new BufferReader(data, KTX2_ID.length, headerByteLength, !0);
  container.vkFormat = headerReader._nextUint32(), container.typeSize = headerReader._nextUint32(), container.pixelWidth = headerReader._nextUint32(), container.pixelHeight = headerReader._nextUint32(), container.pixelDepth = headerReader._nextUint32(), container.layerCount = headerReader._nextUint32(), container.faceCount = headerReader._nextUint32(), container.levelCount = headerReader._nextUint32(), container.supercompressionScheme = headerReader._nextUint32();
  let dfdByteOffset = headerReader._nextUint32(), dfdByteLength = headerReader._nextUint32(), kvdByteOffset = headerReader._nextUint32(), kvdByteLength = headerReader._nextUint32(), sgdByteOffset = headerReader._nextUint64(), sgdByteLength = headerReader._nextUint64(), levelByteLength = Math.max(container.levelCount, 1) * 3 * 8, levelReader = new BufferReader(data, KTX2_ID.length + headerByteLength, levelByteLength, !0);
  for (let i = 0, il = Math.max(container.levelCount, 1); i < il; i++)
    container.levels.push({
      levelData: new Uint8Array(data.buffer, data.byteOffset + levelReader._nextUint64(), levelReader._nextUint64()),
      uncompressedByteLength: levelReader._nextUint64()
    });
  let dfdReader = new BufferReader(data, dfdByteOffset, dfdByteLength, !0);
  dfdReader._skip(4);
  let vendorId = dfdReader._nextUint16(), descriptorType = dfdReader._nextUint16(), versionNumber = dfdReader._nextUint16(), descriptorBlockSize = dfdReader._nextUint16(), colorModel = dfdReader._nextUint8(), colorPrimaries = dfdReader._nextUint8(), transferFunction = dfdReader._nextUint8(), flags = dfdReader._nextUint8(), texelBlockDimension = [dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8()], bytesPlane = [dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8()], dfd = {
    vendorId,
    descriptorType,
    versionNumber,
    colorModel,
    colorPrimaries,
    transferFunction,
    flags,
    texelBlockDimension,
    bytesPlane,
    samples: []
  }, numSamples = (descriptorBlockSize / 4 - 6) / 4;
  for (let i = 0; i < numSamples; i++) {
    let sample = {
      bitOffset: dfdReader._nextUint16(),
      bitLength: dfdReader._nextUint8(),
      channelType: dfdReader._nextUint8(),
      samplePosition: [dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8(), dfdReader._nextUint8()],
      sampleLower: Number.NEGATIVE_INFINITY,
      sampleUpper: Number.POSITIVE_INFINITY
    };
    sample.channelType & 64 ? (sample.sampleLower = dfdReader._nextInt32(), sample.sampleUpper = dfdReader._nextInt32()) : (sample.sampleLower = dfdReader._nextUint32(), sample.sampleUpper = dfdReader._nextUint32()), dfd.samples[i] = sample;
  }
  container.dataFormatDescriptor.length = 0, container.dataFormatDescriptor.push(dfd);
  let kvdReader = new BufferReader(data, kvdByteOffset, kvdByteLength, !0);
  for (; kvdReader._offset < kvdByteLength; ) {
    let keyValueByteLength = kvdReader._nextUint32(), keyData = kvdReader._scan(keyValueByteLength), key3 = decodeText(keyData);
    if (container.keyValue[key3] = kvdReader._nextUint8Array(keyValueByteLength - keyData.byteLength - 1), key3.match(/^ktx/i)) {
      let text = decodeText(container.keyValue[key3]);
      container.keyValue[key3] = text.substring(0, text.lastIndexOf("\0"));
    }
    let kvPadding = keyValueByteLength % 4 ? 4 - keyValueByteLength % 4 : 0;
    kvdReader._skip(kvPadding);
  }
  if (sgdByteLength <= 0) return container;
  let sgdReader = new BufferReader(data, sgdByteOffset, sgdByteLength, !0), endpointCount = sgdReader._nextUint16(), selectorCount = sgdReader._nextUint16(), endpointsByteLength = sgdReader._nextUint32(), selectorsByteLength = sgdReader._nextUint32(), tablesByteLength = sgdReader._nextUint32(), extendedByteLength = sgdReader._nextUint32(), imageDescs = [];
  for (let i = 0, il = Math.max(container.levelCount, 1); i < il; i++)
    imageDescs.push({
      imageFlags: sgdReader._nextUint32(),
      rgbSliceByteOffset: sgdReader._nextUint32(),
      rgbSliceByteLength: sgdReader._nextUint32(),
      alphaSliceByteOffset: sgdReader._nextUint32(),
      alphaSliceByteLength: sgdReader._nextUint32()
    });
  let endpointsByteOffset = sgdByteOffset + sgdReader._offset, selectorsByteOffset = endpointsByteOffset + endpointsByteLength, tablesByteOffset = selectorsByteOffset + selectorsByteLength, extendedByteOffset = tablesByteOffset + tablesByteLength, endpointsData = new Uint8Array(data.buffer, data.byteOffset + endpointsByteOffset, endpointsByteLength), selectorsData = new Uint8Array(data.buffer, data.byteOffset + selectorsByteOffset, selectorsByteLength), tablesData = new Uint8Array(data.buffer, data.byteOffset + tablesByteOffset, tablesByteLength), extendedData = new Uint8Array(data.buffer, data.byteOffset + extendedByteOffset, extendedByteLength);
  return container.globalData = {
    endpointCount,
    selectorCount,
    imageDescs,
    endpointsData,
    selectorsData,
    tablesData,
    extendedData
  }, container;
}

// node_modules/@gltf-transform/extensions/dist/index.js
var EXT_MESH_GPU_INSTANCING = "EXT_mesh_gpu_instancing", EXT_MESH_FEATURES = "EXT_mesh_features", EXT_MESHOPT_COMPRESSION = "EXT_meshopt_compression", EXT_STRUCTURAL_METADATA = "EXT_structural_metadata", EXT_TEXTURE_WEBP = "EXT_texture_webp", EXT_TEXTURE_AVIF = "EXT_texture_avif", KHR_ACCESSOR_FLOAT16 = "KHR_accessor_float16", KHR_ACCESSOR_FLOAT64 = "KHR_accessor_float64", KHR_DRACO_MESH_COMPRESSION = "KHR_draco_mesh_compression", KHR_LIGHTS_PUNCTUAL = "KHR_lights_punctual", KHR_MATERIALS_ANISOTROPY = "KHR_materials_anisotropy", KHR_MATERIALS_CLEARCOAT = "KHR_materials_clearcoat", KHR_MATERIALS_DIFFUSE_TRANSMISSION = "KHR_materials_diffuse_transmission", KHR_MATERIALS_DISPERSION = "KHR_materials_dispersion", KHR_MATERIALS_EMISSIVE_STRENGTH = "KHR_materials_emissive_strength", KHR_MATERIALS_IOR = "KHR_materials_ior", KHR_MATERIALS_IRIDESCENCE = "KHR_materials_iridescence", KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS = "KHR_materials_pbrSpecularGlossiness", KHR_MATERIALS_SHEEN = "KHR_materials_sheen", KHR_MATERIALS_SPECULAR = "KHR_materials_specular", KHR_MATERIALS_TRANSMISSION = "KHR_materials_transmission", KHR_MATERIALS_UNLIT = "KHR_materials_unlit", KHR_MATERIALS_VOLUME = "KHR_materials_volume", KHR_MATERIALS_VARIANTS = "KHR_materials_variants", KHR_MESH_PRIMITIVE_RESTART = "KHR_mesh_primitive_restart", KHR_MESH_QUANTIZATION = "KHR_mesh_quantization", KHR_NODE_VISIBILITY = "KHR_node_visibility", KHR_TEXTURE_BASISU = "KHR_texture_basisu", KHR_TEXTURE_TRANSFORM = "KHR_texture_transform", KHR_XMP_JSON_LD = "KHR_xmp_json_ld", FeatureID = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_MESH_FEATURES;
  init() {
    this.extensionName = EXT_MESH_FEATURES, this.propertyType = "FeatureID", this.parentTypes = ["Features"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      nullFeatureId: null,
      label: "",
      attribute: null,
      texture: null,
      propertyTable: null
    });
  }
  getFeatureCount() {
    return this.get("featureCount");
  }
  setFeatureCount(featureCount) {
    return this.set("featureCount", featureCount);
  }
  getNullFeatureID() {
    return this.get("nullFeatureId");
  }
  setNullFeatureID(nullFeatureId) {
    return this.set("nullFeatureId", nullFeatureId);
  }
  getLabel() {
    return this.get("label");
  }
  setLabel(label) {
    return this.set("label", label);
  }
  getAttribute() {
    return this.get("attribute");
  }
  setAttribute(attribute) {
    return this.set("attribute", attribute);
  }
  getTexture() {
    return this.getRef("texture");
  }
  setTexture(texture) {
    return this.setRef("texture", texture);
  }
  getPropertyTable() {
    return this.getRef("propertyTable");
  }
  setPropertyTable(propertyTable) {
    return this.setRef("propertyTable", propertyTable);
  }
}, FeatureIDTexture = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_MESH_FEATURES;
  init() {
    this.extensionName = EXT_MESH_FEATURES, this.propertyType = "FeatureIDTexture", this.parentTypes = ["FeatureID"];
  }
  getDefaults() {
    let defaultTextureInfo = new TextureInfo(this.graph, "textureInfo");
    return defaultTextureInfo.setMinFilter(TextureInfo.MagFilter.NEAREST), defaultTextureInfo.setMagFilter(TextureInfo.MagFilter.NEAREST), Object.assign(super.getDefaults(), {
      channels: [0],
      texture: null,
      textureInfo: defaultTextureInfo
    });
  }
  getChannels() {
    return this.get("channels");
  }
  setChannels(channels) {
    return this.set("channels", channels);
  }
  getTexture() {
    return this.getRef("texture");
  }
  setTexture(texture) {
    return this.setRef("texture", texture);
  }
  getTextureInfo() {
    return this.getRef("texture") ? this.getRef("textureInfo") : null;
  }
}, Features = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_MESH_FEATURES;
  init() {
    this.extensionName = EXT_MESH_FEATURES, this.propertyType = "Features", this.parentTypes = [PropertyType.PRIMITIVE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { featureIds: new RefSet([]) });
  }
  listFeatureIDs() {
    return this.listRefs("featureIds");
  }
  addFeatureID(featureId) {
    return this.addRef("featureIds", featureId);
  }
  removeFeatureID(featureId) {
    return this.removeRef("featureIds", featureId);
  }
}, NAME$2 = EXT_MESH_FEATURES, EXTMeshFeatures = class extends Extension {
  extensionName = EXT_MESH_FEATURES;
  static EXTENSION_NAME = EXT_MESH_FEATURES;
  createFeatures() {
    return new Features(this.document.getGraph());
  }
  createFeatureID() {
    return new FeatureID(this.document.getGraph());
  }
  createFeatureIDTexture() {
    return new FeatureIDTexture(this.document.getGraph());
  }
  read(context) {
    return (context.jsonDoc.json.meshes || []).forEach((meshDef, meshIndex) => {
      (meshDef.primitives || []).forEach((primDef, primIndex) => {
        this._readPrimitive(context, meshIndex, primDef, primIndex);
      });
    }), this;
  }
  /** @hidden */
  _readPrimitive(context, meshIndex, primDef, primIndex) {
    if (!primDef.extensions || !primDef.extensions[NAME$2]) return;
    let features = this.createFeatures(), meshFeaturesDef = primDef.extensions[NAME$2];
    for (let featureIDDef of meshFeaturesDef.featureIds) {
      let featureID = _readFeatureID(this.document, this, context, featureIDDef);
      features.addFeatureID(featureID);
    }
    context.meshes[meshIndex].listPrimitives()[primIndex].setExtension(NAME$2, features);
  }
  write(context) {
    let meshDefs = context.jsonDoc.json.meshes;
    if (!meshDefs) return this;
    for (let mesh of this.document.getRoot().listMeshes()) {
      let meshDef = meshDefs[context.meshIndexMap.get(mesh)];
      mesh.listPrimitives().forEach((prim, primIndex) => {
        let primDef = meshDef.primitives[primIndex];
        this._writePrimitive(context, prim, primDef);
      });
    }
    return this;
  }
  /** @hidden */
  _writePrimitive(context, prim, primDef) {
    let meshFeatures = prim.getExtension(NAME$2);
    if (!meshFeatures) return;
    let meshFeaturesDef = { featureIds: [] };
    meshFeatures.listFeatureIDs().forEach((featureID) => {
      meshFeaturesDef.featureIds.push(_writeFeatureIDDef(this.document, context, featureID));
    }), primDef.extensions = primDef.extensions || {}, primDef.extensions[NAME$2] = meshFeaturesDef;
  }
};
function _readFeatureID(document, ext, context, featureIDDef) {
  let featureID = ext.createFeatureID().setFeatureCount(featureIDDef.featureCount);
  featureIDDef.nullFeatureId !== void 0 && featureID.setNullFeatureID(featureIDDef.nullFeatureId), featureIDDef.label !== void 0 && featureID.setLabel(featureIDDef.label), featureIDDef.attribute !== void 0 && featureID.setAttribute(featureIDDef.attribute);
  let featureIDTextureDef = featureIDDef.texture;
  if (featureIDTextureDef !== void 0) {
    let featureIDTexture = _readFeatureIDTexture(ext, context, featureIDTextureDef);
    featureID.setTexture(featureIDTexture);
  }
  if (featureIDDef.propertyTable !== void 0) {
    let propertyTables = document.getRoot().getExtension(EXT_STRUCTURAL_METADATA).listPropertyTables();
    featureID.setPropertyTable(propertyTables[featureIDDef.propertyTable]);
  }
  return featureID;
}
function _readFeatureIDTexture(ext, context, featureIDTextureDef) {
  let featureIDTexture = ext.createFeatureIDTexture(), { json } = context.jsonDoc;
  if (featureIDTextureDef.channels && featureIDTexture.setChannels(featureIDTextureDef.channels), featureIDTextureDef.index !== void 0) {
    let textureIndex = json.textures[featureIDTextureDef.index].source;
    featureIDTexture.setTexture(context.textures[textureIndex]), context.setTextureInfo(featureIDTexture.getTextureInfo(), featureIDTextureDef);
  }
  return featureIDTexture;
}
function _writeFeatureIDDef(document, context, featureID) {
  let root = document.getRoot(), featureIDDef = { featureCount: featureID.getFeatureCount() };
  if (featureID.getNullFeatureID() != null && (featureIDDef.nullFeatureId = featureID.getNullFeatureID()), featureID.getLabel() && (featureIDDef.label = featureID.getLabel()), featureID.getAttribute() != null && (featureIDDef.attribute = featureID.getAttribute()), featureID.getTexture()) {
    let featureIDTexture = featureID.getTexture(), texture = featureIDTexture.getTexture(), textureInfo = featureIDTexture.getTextureInfo();
    featureIDDef.texture = context.createTextureInfoDef(texture, textureInfo);
    let channels = featureIDTexture.getChannels();
    MathUtils.eq(channels, [0]) || (featureIDDef.texture.channels = channels);
  }
  if (featureID.getPropertyTable()) {
    let structuralMetadata = root.getExtension(EXT_STRUCTURAL_METADATA), propertyTable = featureID.getPropertyTable();
    featureIDDef.propertyTable = structuralMetadata.listPropertyTables().indexOf(propertyTable);
  }
  return featureIDDef;
}
var INSTANCE_ATTRIBUTE = "INSTANCE_ATTRIBUTE", InstancedMesh = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_MESH_GPU_INSTANCING;
  init() {
    this.extensionName = EXT_MESH_GPU_INSTANCING, this.propertyType = "InstancedMesh", this.parentTypes = [PropertyType.NODE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { attributes: new RefMap() });
  }
  /** Returns an instance attribute as an {@link Accessor}. */
  getAttribute(semantic) {
    return this.getRefMap("attributes", semantic);
  }
  /**
  * Sets an instance attribute to an {@link Accessor}. All attributes must have the same
  * instance count.
  */
  setAttribute(semantic, accessor) {
    return this.setRefMap("attributes", semantic, accessor, { usage: INSTANCE_ATTRIBUTE });
  }
  /**
  * Lists all instance attributes {@link Accessor}s associated with the InstancedMesh. Order
  * will be consistent with the order returned by {@link .listSemantics}().
  */
  listAttributes() {
    return this.listRefMapValues("attributes");
  }
  /**
  * Lists all instance attribute semantics associated with the primitive. Order will be
  * consistent with the order returned by {@link .listAttributes}().
  */
  listSemantics() {
    return this.listRefMapKeys("attributes");
  }
}, EXTMeshGPUInstancing = class extends Extension {
  static EXTENSION_NAME = EXT_MESH_GPU_INSTANCING;
  extensionName = EXT_MESH_GPU_INSTANCING;
  /** @hidden */
  prewriteTypes = [PropertyType.ACCESSOR];
  /** Creates a new InstancedMesh property for use on a {@link Node}. */
  createInstancedMesh() {
    return new InstancedMesh(this.document.getGraph());
  }
  /** @hidden */
  read(context) {
    return (context.jsonDoc.json.nodes || []).forEach((nodeDef, nodeIndex) => {
      if (!nodeDef.extensions || !nodeDef.extensions.EXT_mesh_gpu_instancing) return;
      let instancedMeshDef = nodeDef.extensions[EXT_MESH_GPU_INSTANCING], instancedMesh = this.createInstancedMesh();
      for (let semantic in instancedMeshDef.attributes) instancedMesh.setAttribute(semantic, context.accessors[instancedMeshDef.attributes[semantic]]);
      context.nodes[nodeIndex].setExtension(EXT_MESH_GPU_INSTANCING, instancedMesh);
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    context.accessorUsageGroupedByParent.add(INSTANCE_ATTRIBUTE);
    for (let prop of this.properties) for (let attribute of prop.listAttributes()) context.addAccessorToUsageGroup(attribute, INSTANCE_ATTRIBUTE);
    return this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listNodes().forEach((node) => {
      let instancedMesh = node.getExtension(EXT_MESH_GPU_INSTANCING);
      if (instancedMesh) {
        let nodeIndex = context.nodeIndexMap.get(node), nodeDef = jsonDoc.json.nodes[nodeIndex], instancedMeshDef = { attributes: {} };
        instancedMesh.listSemantics().forEach((semantic) => {
          let attribute = instancedMesh.getAttribute(semantic);
          instancedMeshDef.attributes[semantic] = context.accessorIndexMap.get(attribute);
        }), nodeDef.extensions = nodeDef.extensions || {}, nodeDef.extensions[EXT_MESH_GPU_INSTANCING] = instancedMeshDef;
      }
    }), this;
  }
}, EncoderMethod$1 = /* @__PURE__ */ (function(EncoderMethod2) {
  return EncoderMethod2.QUANTIZE = "quantize", EncoderMethod2.FILTER = "filter", EncoderMethod2;
})({});
function isFallbackBuffer(bufferDef) {
  return !bufferDef.extensions || !bufferDef.extensions.EXT_meshopt_compression ? !1 : !!bufferDef.extensions[EXT_MESHOPT_COMPRESSION].fallback;
}
var { BYTE, SHORT, FLOAT } = Accessor.ComponentType, { encodeNormalizedInt, decodeNormalizedInt } = MathUtils;
function prepareAccessor(accessor, encoder, mode, filterOptions) {
  let { filter, bits } = filterOptions, result = {
    array: accessor.getArray(),
    byteStride: accessor.getElementSize() * accessor.getComponentSize(),
    componentType: accessor.getComponentType(),
    normalized: accessor.getNormalized()
  };
  if (mode !== "ATTRIBUTES") return result;
  if (filter !== "NONE") {
    let array = accessor.getNormalized() ? decodeNormalizedIntArray(accessor) : new Float32Array(result.array);
    switch (filter) {
      case "EXPONENTIAL":
        result.byteStride = accessor.getElementSize() * 4, result.componentType = FLOAT, result.normalized = !1, result.array = encoder.encodeFilterExp(array, accessor.getCount(), result.byteStride, bits);
        break;
      case "OCTAHEDRAL":
        result.byteStride = bits > 8 ? 8 : 4, result.componentType = bits > 8 ? SHORT : BYTE, result.normalized = !0, array = accessor.getElementSize() === 3 ? padNormals(array) : array, result.array = encoder.encodeFilterOct(array, accessor.getCount(), result.byteStride, bits);
        break;
      case "QUATERNION":
        result.byteStride = 8, result.componentType = SHORT, result.normalized = !0, result.array = encoder.encodeFilterQuat(array, accessor.getCount(), result.byteStride, bits);
        break;
      default:
        throw new Error("Invalid filter.");
    }
    result.min = accessor.getMin([]), result.max = accessor.getMax([]), accessor.getNormalized() && (result.min = result.min.map((v) => decodeNormalizedInt(v, accessor.getComponentType())), result.max = result.max.map((v) => decodeNormalizedInt(v, accessor.getComponentType()))), result.normalized && (result.min = result.min.map((v) => encodeNormalizedInt(v, result.componentType)), result.max = result.max.map((v) => encodeNormalizedInt(v, result.componentType)));
  } else result.byteStride % 4 && (result.array = padArrayElements(result.array, accessor.getElementSize()), result.byteStride = result.array.byteLength / accessor.getCount());
  return result;
}
function decodeNormalizedIntArray(attribute) {
  let componentType = attribute.getComponentType(), srcArray = attribute.getArray(), dstArray = new Float32Array(srcArray.length);
  for (let i = 0; i < srcArray.length; i++) dstArray[i] = decodeNormalizedInt(srcArray[i], componentType);
  return dstArray;
}
function padArrayElements(srcArray, elementSize) {
  let elementStride = BufferUtils.padNumber(srcArray.BYTES_PER_ELEMENT * elementSize) / srcArray.BYTES_PER_ELEMENT, elementCount = srcArray.length / elementSize, dstArray = new srcArray.constructor(elementCount * elementStride);
  for (let i = 0; i * elementSize < srcArray.length; i++) for (let j = 0; j < elementSize; j++) dstArray[i * elementStride + j] = srcArray[i * elementSize + j];
  return dstArray;
}
function padNormals(srcArray) {
  let dstArray = new Float32Array(srcArray.length * 4 / 3);
  for (let i = 0, il = srcArray.length / 3; i < il; i++)
    dstArray[i * 4] = srcArray[i * 3], dstArray[i * 4 + 1] = srcArray[i * 3 + 1], dstArray[i * 4 + 2] = srcArray[i * 3 + 2];
  return dstArray;
}
function getMeshoptMode(accessor, usage) {
  return usage === WriterContext.BufferViewUsage.ELEMENT_ARRAY_BUFFER ? accessor.listParents().some((parent) => parent instanceof Primitive && parent.getMode() === Primitive.Mode.TRIANGLES) ? "TRIANGLES" : "INDICES" : "ATTRIBUTES";
}
function getMeshoptFilter(accessor, doc) {
  let refs = doc.getGraph().listParentEdges(accessor).filter((edge) => !(edge.getParent() instanceof Root));
  for (let ref of refs) {
    let refName = ref.getName(), refKey = ref.getAttributes().key || "", isDelta = ref.getParent().propertyType === PropertyType.PRIMITIVE_TARGET;
    if (refName === "indices") return { filter: "NONE" };
    if (refName === "attributes") {
      if (refKey === "POSITION") return { filter: "NONE" };
      if (refKey === "TEXCOORD_0") return { filter: "NONE" };
      if (refKey.startsWith("JOINTS_")) return { filter: "NONE" };
      if (refKey.startsWith("WEIGHTS_")) return { filter: "NONE" };
      if (refKey === "NORMAL" || refKey === "TANGENT") return isDelta ? { filter: "NONE" } : {
        filter: "OCTAHEDRAL",
        bits: 8
      };
    }
    if (refName === "output") {
      let targetPath = getTargetPath(accessor);
      return targetPath === "rotation" ? {
        filter: "QUATERNION",
        bits: 16
      } : targetPath === "translation" ? {
        filter: "EXPONENTIAL",
        bits: 12
      } : targetPath === "scale" ? {
        filter: "EXPONENTIAL",
        bits: 12
      } : { filter: "NONE" };
    }
    if (refName === "input") return { filter: "NONE" };
    if (refName === "inverseBindMatrices") return { filter: "NONE" };
  }
  return { filter: "NONE" };
}
function getTargetPath(accessor) {
  for (let sampler of accessor.listParents())
    if (sampler instanceof AnimationSampler) {
      for (let channel of sampler.listParents())
        if (channel instanceof AnimationChannel)
          return channel.getTargetPath();
    }
  return null;
}
var DEFAULT_ENCODER_OPTIONS$1 = { method: "quantize" }, EXTMeshoptCompression = class extends Extension {
  extensionName = EXT_MESHOPT_COMPRESSION;
  /** @hidden */
  prereadTypes = [PropertyType.BUFFER, PropertyType.PRIMITIVE];
  /** @hidden */
  prewriteTypes = [PropertyType.BUFFER, PropertyType.ACCESSOR];
  /** @hidden */
  readDependencies = ["meshopt.decoder"];
  /** @hidden */
  writeDependencies = ["meshopt.encoder"];
  static EXTENSION_NAME = EXT_MESHOPT_COMPRESSION;
  static EncoderMethod = EncoderMethod$1;
  _decoder = null;
  _decoderFallbackBufferMap = /* @__PURE__ */ new Map();
  _encoder = null;
  _encoderOptions = DEFAULT_ENCODER_OPTIONS$1;
  _encoderFallbackBuffer = null;
  _encoderBufferViews = {};
  _encoderBufferViewData = {};
  _encoderBufferViewAccessors = {};
  /** @hidden */
  install(key3, dependency) {
    return key3 === "meshopt.decoder" && (this._decoder = dependency), key3 === "meshopt.encoder" && (this._encoder = dependency), this;
  }
  /**
  * Configures Meshopt options for quality/compression tuning. The two methods rely on different
  * pre-processing before compression, and should be compared on the basis of (a) quality/loss
  * and (b) final asset size after _also_ applying a lossless compression such as gzip or brotli.
  *
  * - QUANTIZE: Default. Pre-process with {@link quantize quantize()} (lossy to specified
  * 	precision) before applying lossless Meshopt compression. Offers a considerable compression
  * 	ratio with or without further supercompression. Equivalent to `gltfpack -c`.
  * - FILTER: Pre-process with lossy filters to improve compression, before applying lossless
  *	Meshopt compression. While output may initially be larger than with the QUANTIZE method,
  *	this method will benefit more from supercompression (e.g. gzip or brotli). Equivalent to
  * 	`gltfpack -cc`.
  *
  * Output with the FILTER method will generally be smaller after supercompression (e.g. gzip or
  * brotli) is applied, but may be larger than QUANTIZE output without it. Decoding is very fast
  * with both methods.
  *
  * Example:
  *
  * ```ts
  * import { EXTMeshoptCompression } from '@gltf-transform/extensions';
  *
  * doc.createExtension(EXTMeshoptCompression)
  * 	.setRequired(true)
  * 	.setEncoderOptions({
  * 		method: EXTMeshoptCompression.EncoderMethod.QUANTIZE
  * 	});
  * ```
  */
  setEncoderOptions(options) {
    return this._encoderOptions = {
      ...DEFAULT_ENCODER_OPTIONS$1,
      ...options
    }, this;
  }
  /**********************************************************************************************
  * Decoding.
  */
  /** @internal Checks preconditions, decodes buffer views, and creates decoded primitives. */
  preread(context, propertyType) {
    if (!this._decoder) {
      if (!this.isRequired()) return this;
      throw new Error(`[${EXT_MESHOPT_COMPRESSION}] Please install extension dependency, "meshopt.decoder".`);
    }
    if (!this._decoder.supported) {
      if (!this.isRequired()) return this;
      throw new Error(`[${EXT_MESHOPT_COMPRESSION}]: Missing WASM support.`);
    }
    return propertyType === PropertyType.BUFFER ? this._prereadBuffers(context) : propertyType === PropertyType.PRIMITIVE && this._prereadPrimitives(context), this;
  }
  /** @internal Decode buffer views. */
  _prereadBuffers(context) {
    let jsonDoc = context.jsonDoc;
    (jsonDoc.json.bufferViews || []).forEach((viewDef, index) => {
      if (!viewDef.extensions || !viewDef.extensions.EXT_meshopt_compression) return;
      let meshoptDef = viewDef.extensions[EXT_MESHOPT_COMPRESSION], byteOffset = meshoptDef.byteOffset || 0, byteLength = meshoptDef.byteLength || 0, count = meshoptDef.count, stride = meshoptDef.byteStride, result = new Uint8Array(count * stride), bufferDef = jsonDoc.json.buffers[meshoptDef.buffer], resource = bufferDef.uri ? jsonDoc.resources[bufferDef.uri] : jsonDoc.resources[GLB_BUFFER], source = BufferUtils.toView(resource, byteOffset, byteLength);
      this._decoder.decodeGltfBuffer(result, count, stride, source, meshoptDef.mode, meshoptDef.filter), context.bufferViews[index] = result;
    });
  }
  /**
  * Mark fallback buffers and replacements.
  *
  * Note: Alignment with primitives is arbitrary; this just needs to happen
  * after Buffers have been parsed.
  * @internal
  */
  _prereadPrimitives(context) {
    let jsonDoc = context.jsonDoc;
    (jsonDoc.json.bufferViews || []).forEach((viewDef) => {
      if (!viewDef.extensions || !viewDef.extensions.EXT_meshopt_compression) return;
      let meshoptDef = viewDef.extensions[EXT_MESHOPT_COMPRESSION], buffer = context.buffers[meshoptDef.buffer], fallbackBuffer = context.buffers[viewDef.buffer], fallbackBufferDef = jsonDoc.json.buffers[viewDef.buffer];
      isFallbackBuffer(fallbackBufferDef) && this._decoderFallbackBufferMap.set(fallbackBuffer, buffer);
    });
  }
  /** @hidden Removes Fallback buffers, if extension is required. */
  read(_context) {
    if (!this.isRequired()) return this;
    for (let [fallbackBuffer, buffer] of this._decoderFallbackBufferMap) {
      for (let parent of fallbackBuffer.listParents()) parent instanceof Accessor && parent.swap(fallbackBuffer, buffer);
      fallbackBuffer.dispose();
    }
    return this;
  }
  /**********************************************************************************************
  * Encoding.
  */
  /** @internal Claims accessors that can be compressed and writes compressed buffer views. */
  prewrite(context, propertyType) {
    return propertyType === PropertyType.ACCESSOR ? this._prewriteAccessors(context) : propertyType === PropertyType.BUFFER && this._prewriteBuffers(context), this;
  }
  /** @internal Claims accessors that can be compressed. */
  _prewriteAccessors(context) {
    let json = context.jsonDoc.json, encoder = this._encoder, options = this._encoderOptions, graph = this.document.getGraph(), fallbackBuffer = this.document.createBuffer(), fallbackBufferIndex = this.document.getRoot().listBuffers().indexOf(fallbackBuffer), nextID = 1, parentToID = /* @__PURE__ */ new Map(), getParentID = (property) => {
      for (let parent of graph.listParents(property)) {
        if (parent.propertyType === PropertyType.ROOT) continue;
        let id = parentToID.get(property);
        return id === void 0 && parentToID.set(property, id = nextID++), id;
      }
      return -1;
    };
    this._encoderFallbackBuffer = fallbackBuffer, this._encoderBufferViews = {}, this._encoderBufferViewData = {}, this._encoderBufferViewAccessors = {};
    for (let accessor of this.document.getRoot().listAccessors()) {
      if (getTargetPath(accessor) === "weights" || accessor.getSparse()) continue;
      let usage = context.getAccessorUsage(accessor), parentID = context.accessorUsageGroupedByParent.has(usage) ? getParentID(accessor) : null, mode = getMeshoptMode(accessor, usage), filter = options.method === "filter" ? getMeshoptFilter(accessor, this.document) : { filter: "NONE" }, preparedAccessor = prepareAccessor(accessor, encoder, mode, filter), { array, byteStride } = preparedAccessor, buffer = accessor.getBuffer();
      if (!buffer) throw new Error(`${EXT_MESHOPT_COMPRESSION}: Missing buffer for accessor.`);
      let bufferIndex = this.document.getRoot().listBuffers().indexOf(buffer), key3 = [
        usage,
        parentID,
        mode,
        filter.filter,
        byteStride,
        bufferIndex
      ].join(":"), bufferView = this._encoderBufferViews[key3], bufferViewData = this._encoderBufferViewData[key3], bufferViewAccessors = this._encoderBufferViewAccessors[key3];
      (!bufferView || !bufferViewData) && (bufferViewAccessors = this._encoderBufferViewAccessors[key3] = [], bufferViewData = this._encoderBufferViewData[key3] = [], bufferView = this._encoderBufferViews[key3] = {
        buffer: fallbackBufferIndex,
        target: WriterContext.USAGE_TO_TARGET[usage],
        byteOffset: 0,
        byteLength: 0,
        byteStride: usage === WriterContext.BufferViewUsage.ARRAY_BUFFER ? byteStride : void 0,
        extensions: { [EXT_MESHOPT_COMPRESSION]: {
          buffer: bufferIndex,
          byteOffset: 0,
          byteLength: 0,
          mode,
          filter: filter.filter !== "NONE" ? filter.filter : void 0,
          byteStride,
          count: 0
        } }
      });
      let accessorDef = context.createAccessorDef(accessor);
      accessorDef.componentType = preparedAccessor.componentType, accessorDef.normalized = preparedAccessor.normalized, accessorDef.byteOffset = bufferView.byteLength, accessorDef.min && preparedAccessor.min && (accessorDef.min = preparedAccessor.min), accessorDef.max && preparedAccessor.max && (accessorDef.max = preparedAccessor.max), context.accessorIndexMap.set(accessor, json.accessors.length), json.accessors.push(accessorDef), bufferViewAccessors.push(accessorDef), bufferViewData.push(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)), bufferView.byteLength += array.byteLength, bufferView.extensions.EXT_meshopt_compression.count += accessor.getCount();
    }
  }
  /** @internal Writes compressed buffer views. */
  _prewriteBuffers(context) {
    let encoder = this._encoder;
    for (let key3 in this._encoderBufferViews) {
      let bufferView = this._encoderBufferViews[key3], bufferViewData = this._encoderBufferViewData[key3], buffer = this.document.getRoot().listBuffers()[bufferView.extensions[EXT_MESHOPT_COMPRESSION].buffer], otherBufferViews = context.otherBufferViews.get(buffer) || [], { count, byteStride, mode } = bufferView.extensions[EXT_MESHOPT_COMPRESSION], srcArray = BufferUtils.concat(bufferViewData), dstArray = encoder.encodeGltfBuffer(srcArray, count, byteStride, mode), compressedData = BufferUtils.pad(dstArray);
      bufferView.extensions[EXT_MESHOPT_COMPRESSION].byteLength = dstArray.byteLength, bufferViewData.length = 0, bufferViewData.push(compressedData), otherBufferViews.push(compressedData), context.otherBufferViews.set(buffer, otherBufferViews);
    }
  }
  /** @hidden Puts encoded data into glTF output. */
  write(context) {
    let fallbackBufferByteOffset = 0;
    for (let key3 in this._encoderBufferViews) {
      let bufferView = this._encoderBufferViews[key3], bufferViewData = this._encoderBufferViewData[key3][0], bufferViewIndex = context.otherBufferViewsIndexMap.get(bufferViewData), bufferViewAccessors = this._encoderBufferViewAccessors[key3];
      for (let accessorDef of bufferViewAccessors) accessorDef.bufferView = bufferViewIndex;
      let finalBufferViewDef = context.jsonDoc.json.bufferViews[bufferViewIndex], compressedByteOffset = finalBufferViewDef.byteOffset || 0;
      Object.assign(finalBufferViewDef, bufferView), finalBufferViewDef.byteOffset = fallbackBufferByteOffset;
      let bufferViewExtensionDef = finalBufferViewDef.extensions[EXT_MESHOPT_COMPRESSION];
      bufferViewExtensionDef.byteOffset = compressedByteOffset, fallbackBufferByteOffset += BufferUtils.padNumber(bufferView.byteLength);
    }
    let fallbackBuffer = this._encoderFallbackBuffer, fallbackBufferIndex = context.bufferIndexMap.get(fallbackBuffer), fallbackBufferDef = context.jsonDoc.json.buffers[fallbackBufferIndex];
    return fallbackBufferDef.byteLength = fallbackBufferByteOffset, fallbackBufferDef.extensions = { [EXT_MESHOPT_COMPRESSION]: { fallback: !0 } }, fallbackBuffer.dispose(), this;
  }
}, StructuralMetadata = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "StructuralMetadata", this.parentTypes = [PropertyType.ROOT];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      schema: null,
      schemaUri: "",
      propertyTables: new RefList(),
      propertyTextures: new RefList(),
      propertyAttributes: new RefList()
    });
  }
  getSchema() {
    return this.getRef("schema");
  }
  setSchema(schema) {
    return this.setRef("schema", schema);
  }
  getSchemaUri() {
    return this.get("schemaUri");
  }
  setSchemaUri(schemaUri) {
    return this.set("schemaUri", schemaUri);
  }
  listPropertyTables() {
    return this.listRefs("propertyTables");
  }
  addPropertyTable(propertyTable) {
    return this.addRef("propertyTables", propertyTable);
  }
  removePropertyTable(propertyTable) {
    return this.removeRef("propertyTables", propertyTable);
  }
  listPropertyTextures() {
    return this.listRefs("propertyTextures");
  }
  addPropertyTexture(propertyTexture) {
    return this.addRef("propertyTextures", propertyTexture);
  }
  removePropertyTexture(propertyTexture) {
    return this.removeRef("propertyTextures", propertyTexture);
  }
  listPropertyAttributes() {
    return this.listRefs("propertyAttributes");
  }
  addPropertyAttribute(propertyAttribute) {
    return this.addRef("propertyAttributes", propertyAttribute);
  }
  removePropertyAttribute(propertyAttribute) {
    return this.removeRef("propertyAttributes", propertyAttribute);
  }
}, Schema = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "Schema", this.parentTypes = ["StructuralMetadata"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      description: "",
      version: "",
      classes: new RefMap(),
      enums: new RefMap()
    });
  }
  getId() {
    return this.get("id");
  }
  setId(name) {
    return this.set("id", name);
  }
  getDescription() {
    return this.get("description");
  }
  setDescription(description) {
    return this.set("description", description);
  }
  getVersion() {
    return this.get("version");
  }
  setVersion(version) {
    return this.set("version", version);
  }
  setClass(key3, value) {
    return this.setRefMap("classes", key3, value);
  }
  getClass(key3) {
    return this.getRefMap("classes", key3);
  }
  listClassKeys() {
    return this.listRefMapKeys("classes");
  }
  listClassValues() {
    return this.listRefMapValues("classes");
  }
  setEnum(key3, value) {
    return this.setRefMap("enums", key3, value);
  }
  getEnum(key3) {
    return this.getRefMap("enums", key3);
  }
  listEnumKeys() {
    return this.listRefMapKeys("enums");
  }
  listEnumValues() {
    return this.listRefMapValues("enums");
  }
}, Class = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "Class", this.parentTypes = ["Schema"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      description: "",
      properties: new RefMap()
    });
  }
  getDescription() {
    return this.get("description");
  }
  setDescription(description) {
    return this.set("description", description);
  }
  setProperty(key3, value) {
    return this.setRefMap("properties", key3, value);
  }
  getProperty(key3) {
    return this.getRefMap("properties", key3);
  }
  listPropertyKeys() {
    return this.listRefMapKeys("properties");
  }
  listPropertyValues() {
    return this.listRefMapValues("properties");
  }
}, ClassProperty = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "ClassProperty", this.parentTypes = ["Class"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      description: "",
      componentType: null,
      enumType: null,
      array: null,
      count: null,
      normalized: null,
      offset: null,
      scale: null,
      max: null,
      min: null,
      required: null,
      noData: null,
      default: null
    });
  }
  getDescription() {
    return this.get("description");
  }
  setDescription(description) {
    return this.set("description", description);
  }
  getType() {
    return this.get("type");
  }
  setType(type) {
    return this.set("type", type);
  }
  getComponentType() {
    return this.get("componentType");
  }
  setComponentType(componentType) {
    return this.set("componentType", componentType);
  }
  getEnumType() {
    return this.get("enumType");
  }
  setEnumType(enumType) {
    return this.set("enumType", enumType);
  }
  getArray() {
    return this.get("array");
  }
  setArray(array) {
    return this.set("array", array);
  }
  getCount() {
    return this.get("count");
  }
  setCount(count) {
    return this.set("count", count);
  }
  getNormalized() {
    return this.get("normalized");
  }
  setNormalized(normalized) {
    return this.set("normalized", normalized);
  }
  getOffset() {
    return this.get("offset");
  }
  setOffset(offset) {
    return this.set("offset", offset);
  }
  getScale() {
    return this.get("scale");
  }
  setScale(scale) {
    return this.set("scale", scale);
  }
  getMax() {
    return this.get("max");
  }
  setMax(max) {
    return this.set("max", max);
  }
  getMin() {
    return this.get("min");
  }
  setMin(min) {
    return this.set("min", min);
  }
  getRequired() {
    return this.get("required");
  }
  setRequired(required) {
    return this.set("required", required);
  }
  getNoData() {
    return this.get("noData");
  }
  setNoData(noData) {
    return this.set("noData", noData);
  }
  getDefault() {
    return this.get("default");
  }
  setDefault(defaultValue) {
    return this.set("default", defaultValue);
  }
}, Enum = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "Enum", this.parentTypes = ["Schema"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      description: "",
      valueType: "UINT16",
      values: new RefList()
    });
  }
  getDescription() {
    return this.get("description");
  }
  setDescription(description) {
    return this.set("description", description);
  }
  getValueType() {
    return this.get("valueType");
  }
  setValueType(valueType) {
    return this.set("valueType", valueType);
  }
  listValues() {
    return this.listRefs("values");
  }
  addEnumValue(enumValue) {
    return this.addRef("values", enumValue);
  }
  removeEnumValue(enumValue) {
    return this.removeRef("values", enumValue);
  }
}, EnumValue = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "EnumValue", this.parentTypes = ["Enum"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { description: null });
  }
  getDescription() {
    return this.get("description");
  }
  setDescription(description) {
    return this.set("description", description);
  }
  getValue() {
    return this.get("value");
  }
  setValue(value) {
    return this.set("value", value);
  }
}, PropertyTable = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "PropertyTable", this.parentTypes = ["StructuralMetadata"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { properties: new RefMap() });
  }
  getClass() {
    return this.get("class");
  }
  setClass(className) {
    return this.set("class", className);
  }
  getCount() {
    return this.get("count");
  }
  setCount(count) {
    return this.set("count", count);
  }
  setProperty(key3, value) {
    return this.setRefMap("properties", key3, value);
  }
  getProperty(key3) {
    return this.getRefMap("properties", key3);
  }
  listPropertyKeys() {
    return this.listRefMapKeys("properties");
  }
  listPropertyValues() {
    return this.listRefMapValues("properties");
  }
}, PropertyTableProperty = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "PropertyTableProperty", this.parentTypes = ["PropertyTable"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      arrayOffsets: null,
      stringOffsets: null,
      arrayOffsetType: null,
      stringOffsetType: null,
      offset: null,
      scale: null,
      max: null,
      min: null
    });
  }
  getValues() {
    return this.get("values");
  }
  setValues(values) {
    return this.set("values", values);
  }
  getArrayOffsets() {
    return this.get("arrayOffsets");
  }
  setArrayOffsets(arrayOffsets) {
    return this.set("arrayOffsets", arrayOffsets);
  }
  getStringOffsets() {
    return this.get("stringOffsets");
  }
  setStringOffsets(stringOffsets) {
    return this.set("stringOffsets", stringOffsets);
  }
  getArrayOffsetType() {
    return this.get("arrayOffsetType");
  }
  setArrayOffsetType(arrayOffsetType) {
    return this.set("arrayOffsetType", arrayOffsetType);
  }
  getStringOffsetType() {
    return this.get("stringOffsetType");
  }
  setStringOffsetType(stringOffsetType) {
    return this.set("stringOffsetType", stringOffsetType);
  }
  getOffset() {
    return this.get("offset");
  }
  setOffset(offset) {
    return this.set("offset", offset);
  }
  getScale() {
    return this.get("scale");
  }
  setScale(scale) {
    return this.set("scale", scale);
  }
  getMax() {
    return this.get("max");
  }
  setMax(max) {
    return this.set("max", max);
  }
  getMin() {
    return this.get("min");
  }
  setMin(min) {
    return this.set("min", min);
  }
}, PropertyTexture = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "PropertyTexture", this.parentTypes = ["StructuralMetadata"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { properties: new RefMap() });
  }
  getClass() {
    return this.get("class");
  }
  setClass(_class) {
    return this.set("class", _class);
  }
  setProperty(key3, value) {
    return this.setRefMap("properties", key3, value);
  }
  getProperty(key3) {
    return this.getRefMap("properties", key3);
  }
  listPropertyKeys() {
    return this.listRefMapKeys("properties");
  }
  listPropertyValues() {
    return this.listRefMapValues("properties");
  }
}, PropertyTextureProperty = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "PropertyTextureProperty", this.parentTypes = ["PropertyTexture"];
  }
  getDefaults() {
    let defaultTextureInfo = new TextureInfo(this.graph, "textureInfo");
    return defaultTextureInfo.setMinFilter(TextureInfo.MagFilter.NEAREST), defaultTextureInfo.setMagFilter(TextureInfo.MagFilter.NEAREST), Object.assign(super.getDefaults(), {
      channels: [0],
      texture: null,
      textureInfo: defaultTextureInfo,
      offset: null,
      scale: null,
      max: null,
      min: null
    });
  }
  getChannels() {
    return this.get("channels");
  }
  setChannels(channels) {
    return this.set("channels", channels);
  }
  getTexture() {
    return this.getRef("texture");
  }
  setTexture(texture) {
    return this.setRef("texture", texture);
  }
  getTextureInfo() {
    return this.getRef("texture") ? this.getRef("textureInfo") : null;
  }
  getOffset() {
    return this.get("offset");
  }
  setOffset(offset) {
    return this.set("offset", offset);
  }
  getScale() {
    return this.get("scale");
  }
  setScale(scale) {
    return this.set("scale", scale);
  }
  getMax() {
    return this.get("max");
  }
  setMax(max) {
    return this.set("max", max);
  }
  getMin() {
    return this.get("min");
  }
  setMin(min) {
    return this.set("min", min);
  }
}, PropertyAttribute = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "PropertyAttribute", this.parentTypes = ["StructuralMetadata"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { properties: new RefMap() });
  }
  getClass() {
    return this.get("class");
  }
  setClass(_class) {
    return this.set("class", _class);
  }
  setProperty(key3, value) {
    return this.setRefMap("properties", key3, value);
  }
  getProperty(key3) {
    return this.getRefMap("properties", key3);
  }
  listPropertyKeys() {
    return this.listRefMapKeys("properties");
  }
  listPropertyValues() {
    return this.listRefMapValues("properties");
  }
}, PropertyAttributeProperty = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "PropertyAttributeProperty", this.parentTypes = ["PropertyAttribute"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      offset: null,
      scale: null,
      max: null,
      min: null
    });
  }
  getAttribute() {
    return this.get("attribute");
  }
  setAttribute(attribute) {
    return this.set("attribute", attribute);
  }
  getOffset() {
    return this.get("offset");
  }
  setOffset(offset) {
    return this.set("offset", offset);
  }
  getScale() {
    return this.get("scale");
  }
  setScale(scale) {
    return this.set("scale", scale);
  }
  getMax() {
    return this.get("max");
  }
  setMax(max) {
    return this.set("max", max);
  }
  getMin() {
    return this.get("min");
  }
  setMin(min) {
    return this.set("min", min);
  }
}, NodeStructuralMetadata = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "NodeStructuralMetadata", this.parentTypes = [PropertyType.NODE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      class: "",
      properties: {}
    });
  }
  getClass() {
    return this.get("class");
  }
  setClass(className) {
    return this.set("class", className);
  }
  getProperties() {
    return this.get("properties");
  }
  setProperties(properties) {
    return this.set("properties", properties);
  }
}, MeshPrimitiveStructuralMetadata = class extends ExtensionProperty {
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  init() {
    this.extensionName = EXT_STRUCTURAL_METADATA, this.propertyType = "MeshPrimitiveStructuralMetadata", this.parentTypes = [PropertyType.PRIMITIVE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      propertyTextures: new RefList(),
      propertyAttributes: new RefList()
    });
  }
  listPropertyTextures() {
    return this.listRefs("propertyTextures");
  }
  addPropertyTexture(propertyTexture) {
    return this.addRef("propertyTextures", propertyTexture);
  }
  removePropertyTexture(propertyTexture) {
    return this.removeRef("propertyTextures", propertyTexture);
  }
  listPropertyAttributes() {
    return this.listRefs("propertyAttributes");
  }
  addPropertyAttribute(propertyAttribute) {
    return this.addRef("propertyAttributes", propertyAttribute);
  }
  removePropertyAttribute(propertyAttribute) {
    return this.removeRef("propertyAttributes", propertyAttribute);
  }
}, EXTStructuralMetadata = class extends Extension {
  extensionName = EXT_STRUCTURAL_METADATA;
  static EXTENSION_NAME = EXT_STRUCTURAL_METADATA;
  /**
  * Must preparate buffer data, because property tables directly
  * reference buffer views, not accessors.
  *
  * @hidden
  */
  prewriteTypes = [PropertyType.BUFFER];
  /**
  * Must read EXT_structural_metadata before EXT_mesh_features.
  *
  * @hidden
  */
  prereadTypes = [PropertyType.SCENE];
  createStructuralMetadata() {
    return new StructuralMetadata(this.document.getGraph());
  }
  createSchema() {
    return new Schema(this.document.getGraph());
  }
  createClass() {
    return new Class(this.document.getGraph());
  }
  createClassProperty() {
    return new ClassProperty(this.document.getGraph());
  }
  createEnum() {
    return new Enum(this.document.getGraph());
  }
  createEnumValue() {
    return new EnumValue(this.document.getGraph());
  }
  createPropertyTable() {
    return new PropertyTable(this.document.getGraph());
  }
  createPropertyTableProperty() {
    return new PropertyTableProperty(this.document.getGraph());
  }
  createPropertyTexture() {
    return new PropertyTexture(this.document.getGraph());
  }
  createPropertyTextureProperty() {
    return new PropertyTextureProperty(this.document.getGraph());
  }
  createPropertyAttribute() {
    return new PropertyAttribute(this.document.getGraph());
  }
  createPropertyAttributeProperty() {
    return new PropertyAttributeProperty(this.document.getGraph());
  }
  createNodeStructuralMetadata() {
    return new NodeStructuralMetadata(this.document.getGraph());
  }
  createMeshPrimitiveStructuralMetadata() {
    return new MeshPrimitiveStructuralMetadata(this.document.getGraph());
  }
  read(_context) {
    return this;
  }
  preread(context) {
    let root = this.document.getRoot(), { json } = context.jsonDoc, structuralMetadataDef = json.extensions[EXT_STRUCTURAL_METADATA], structuralMetadata = _readStructuralMetadata(this, context, structuralMetadataDef);
    return root.setExtension(EXT_STRUCTURAL_METADATA, structuralMetadata), (json.meshes || []).forEach((meshDef, meshIndex) => {
      let primitives = context.meshes[meshIndex].listPrimitives();
      (meshDef.primitives || []).forEach((primDef, primIndex) => {
        let prim = primitives[primIndex];
        this._readPrimitive(structuralMetadata, prim, primDef);
      });
    }), (json.nodes || []).forEach((nodeDef, nodeIndex) => {
      this._readNode(context.nodes[nodeIndex], nodeDef);
    }), this;
  }
  /** @hidden */
  _readPrimitive(structuralMetadata, prim, primDef) {
    if (!primDef.extensions || !primDef.extensions.EXT_structural_metadata) return;
    let meshPrimitiveStructuralMetadata = this.createMeshPrimitiveStructuralMetadata(), meshPrimitiveStructuralMetadataDef = primDef.extensions[EXT_STRUCTURAL_METADATA], propertyTextures = structuralMetadata.listPropertyTextures(), propertyTextureIndexDefs = meshPrimitiveStructuralMetadataDef.propertyTextures || [];
    for (let propertyTextureIndexDef of propertyTextureIndexDefs) {
      let propertyTexture = propertyTextures[propertyTextureIndexDef];
      meshPrimitiveStructuralMetadata.addPropertyTexture(propertyTexture);
    }
    let propertyAttributes = structuralMetadata.listPropertyAttributes(), propertyAttributeIndexDefs = meshPrimitiveStructuralMetadataDef.propertyAttributes || [];
    for (let propertyAttributeIndexDef of propertyAttributeIndexDefs) {
      let propertyAttribute = propertyAttributes[propertyAttributeIndexDef];
      meshPrimitiveStructuralMetadata.addPropertyAttribute(propertyAttribute);
    }
    prim.setExtension(EXT_STRUCTURAL_METADATA, meshPrimitiveStructuralMetadata);
  }
  /** @hidden */
  _readNode(node, nodeDef) {
    if (!nodeDef.extensions || !nodeDef.extensions.EXT_structural_metadata) return;
    let nodeStructuralMetadataDef = nodeDef.extensions[EXT_STRUCTURAL_METADATA], nodeStructuralMetadata = this.createNodeStructuralMetadata().setClass(nodeStructuralMetadataDef.class).setProperties(nodeStructuralMetadataDef.properties);
    node.setExtension(EXT_STRUCTURAL_METADATA, nodeStructuralMetadata);
  }
  write(context) {
    let root = this.document.getRoot(), structuralMetadata = root.getExtension(EXT_STRUCTURAL_METADATA);
    if (!structuralMetadata) return this;
    let gltfDef = context.jsonDoc.json, structuralMetadataDef = _writeStructuralMetadataDef(context, structuralMetadata);
    gltfDef.extensions = gltfDef.extensions || {}, gltfDef.extensions[EXT_STRUCTURAL_METADATA] = structuralMetadataDef;
    let meshes = root.listMeshes(), meshDefs = gltfDef.meshes;
    if (meshDefs) for (let mesh of meshes) {
      let meshDef = meshDefs[context.meshIndexMap.get(mesh)];
      mesh.listPrimitives().forEach((prim, primIndex) => {
        let primDef = meshDef.primitives[primIndex];
        this._writePrimitive(structuralMetadata, prim, primDef);
      });
    }
    let nodes = root.listNodes(), nodeDefs = gltfDef.nodes;
    if (nodeDefs) for (let node of nodes) {
      let nodeIndex = context.nodeIndexMap.get(node);
      this._writeNode(node, nodeDefs[nodeIndex]);
    }
    return this;
  }
  /** @hidden */
  _writePrimitive(structuralMetadata, prim, primDef) {
    let meshPrimitiveStructuralMetadata = prim.getExtension(EXT_STRUCTURAL_METADATA);
    if (!meshPrimitiveStructuralMetadata) return;
    let globalPropertyTextures = structuralMetadata.listPropertyTextures(), globalPropertyAttributes = structuralMetadata.listPropertyAttributes(), propertyTextureDefs, propertyAttributeDefs, propertyTextures = meshPrimitiveStructuralMetadata.listPropertyTextures();
    if (propertyTextures.length > 0) {
      propertyTextureDefs = [];
      for (let propertyTexture of propertyTextures) {
        let index = globalPropertyTextures.indexOf(propertyTexture);
        if (index >= 0) propertyTextureDefs.push(index);
        else throw new Error(`${EXT_STRUCTURAL_METADATA}: Invalid property texture in mesh primitive`);
      }
    }
    let propertyAttributes = meshPrimitiveStructuralMetadata.listPropertyAttributes();
    if (propertyAttributes.length > 0) {
      propertyAttributeDefs = [];
      for (let propertyAttribute of propertyAttributes) {
        let index = globalPropertyAttributes.indexOf(propertyAttribute);
        if (index >= 0) propertyAttributeDefs.push(index);
        else throw new Error(`${EXT_STRUCTURAL_METADATA}: Invalid property attribute in mesh primitive`);
      }
    }
    let meshPrimitiveStructuralMetadataDef = {
      propertyTextures: propertyTextureDefs,
      propertyAttributes: propertyAttributeDefs
    };
    primDef.extensions = primDef.extensions || {}, primDef.extensions[EXT_STRUCTURAL_METADATA] = meshPrimitiveStructuralMetadataDef;
  }
  /** @hidden */
  _writeNode(node, nodeDef) {
    let nodeStructuralMetadata = node.getExtension("EXT_structural_metadata");
    nodeStructuralMetadata && (nodeDef.extensions = nodeDef.extensions || {}, nodeDef.extensions[EXT_STRUCTURAL_METADATA] = {
      class: nodeStructuralMetadata.getClass(),
      properties: nodeStructuralMetadata.getProperties()
    });
  }
  prewrite(context, propertyType) {
    return propertyType === PropertyType.BUFFER && this._prewriteBuffers(context), this;
  }
  /**
  * Collects all buffer views that are referred to by the property tables, and
  * store them as "otherBufferViews" of the writer context (for the main
  * buffer), to make sure that they are part of the buffer when it is
  * eventually written in Writer.ts.
  *
  * @hidden
  */
  _prewriteBuffers(context) {
    let document = this.document, structuralMetadata = document.getRoot().getExtension(EXT_STRUCTURAL_METADATA);
    context.jsonDoc.json.bufferViews ||= [];
    for (let propertyTable of structuralMetadata.listPropertyTables()) for (let propertyValue of propertyTable.listPropertyValues()) {
      let otherBufferViews = getOrCreateOtherBufferViews(document, context);
      otherBufferViews.push(propertyValue.getValues());
      let arrayOffsets = propertyValue.getArrayOffsets();
      arrayOffsets && otherBufferViews.push(arrayOffsets);
      let stringOffsets = propertyValue.getStringOffsets();
      stringOffsets && otherBufferViews.push(stringOffsets);
    }
  }
};
function _readStructuralMetadata(ext, context, structuralMetadataDef) {
  let structuralMetadata = ext.createStructuralMetadata();
  if (structuralMetadataDef.schema !== void 0) {
    let schema = _readSchema(ext, structuralMetadataDef.schema);
    structuralMetadata.setSchema(schema);
  } else if (structuralMetadataDef.schemaUri) {
    let schemaUri = structuralMetadataDef.schemaUri;
    structuralMetadata.setSchemaUri(schemaUri);
  }
  let propertyTextureDefs = structuralMetadataDef.propertyTextures || [];
  for (let propertyTextureDef of propertyTextureDefs) {
    let propertyTexture = _readPropertyTexture(ext, context, propertyTextureDef);
    structuralMetadata.addPropertyTexture(propertyTexture);
  }
  let propertyTableDefs = structuralMetadataDef.propertyTables || [];
  for (let propertyTableDef of propertyTableDefs) {
    let propertyTable = _readPropertyTable(ext, context, propertyTableDef);
    structuralMetadata.addPropertyTable(propertyTable);
  }
  let propertyAttributeDefs = structuralMetadataDef.propertyAttributes || [];
  for (let propertyAttributeDef of propertyAttributeDefs) {
    let propertyAttribute = _readPropertyAttribute(ext, propertyAttributeDef);
    structuralMetadata.addPropertyAttribute(propertyAttribute);
  }
  return structuralMetadata;
}
function _readSchema(ext, schemaDef) {
  let schema = ext.createSchema().setId(schemaDef.id);
  schemaDef.name !== void 0 && schema.setName(schemaDef.name), schemaDef.description !== void 0 && schema.setDescription(schemaDef.description), schemaDef.version !== void 0 && schema.setVersion(schemaDef.version);
  let classes = schemaDef.classes || {};
  for (let classKey of Object.keys(classes)) {
    let classDef = classes[classKey];
    schema.setClass(classKey, _readClass(ext, classDef));
  }
  let enums = schemaDef.enums || {};
  for (let enumKey of Object.keys(enums)) schema.setEnum(enumKey, _readEnum(ext, enums[enumKey]));
  return schema;
}
function _readClass(ext, classDef) {
  let classObject = ext.createClass();
  classDef.name !== void 0 && classObject.setName(classDef.name), classDef.description !== void 0 && classObject.setDescription(classDef.description);
  let properties = classDef.properties || {};
  for (let classPropertyKey of Object.keys(properties)) {
    let classProperty = _readClassProperty(ext, properties[classPropertyKey]);
    classObject.setProperty(classPropertyKey, classProperty);
  }
  return classObject;
}
function _readClassProperty(ext, classPropertyDef) {
  let classProperty = ext.createClassProperty().setType(classPropertyDef.type);
  return classPropertyDef.name !== void 0 && classProperty.setName(classPropertyDef.name), classPropertyDef.description !== void 0 && classProperty.setDescription(classPropertyDef.description), classPropertyDef.componentType !== void 0 && classProperty.setComponentType(classPropertyDef.componentType), classPropertyDef.enumType !== void 0 && classProperty.setEnumType(classPropertyDef.enumType), classPropertyDef.array !== void 0 && classProperty.setArray(classPropertyDef.array), classPropertyDef.count !== void 0 && classProperty.setCount(classPropertyDef.count), classPropertyDef.normalized !== void 0 && classProperty.setNormalized(classPropertyDef.normalized), classPropertyDef.offset !== void 0 && classProperty.setOffset(classPropertyDef.offset), classPropertyDef.scale !== void 0 && classProperty.setScale(classPropertyDef.scale), classPropertyDef.max !== void 0 && classProperty.setMax(classPropertyDef.max), classPropertyDef.min !== void 0 && classProperty.setMin(classPropertyDef.min), classPropertyDef.required !== void 0 && classProperty.setRequired(classPropertyDef.required), classPropertyDef.noData !== void 0 && classProperty.setNoData(classPropertyDef.noData), classPropertyDef.default !== void 0 && classProperty.setDefault(classPropertyDef.default), classProperty;
}
function _readEnum(ext, enumDef) {
  let enumObject = ext.createEnum();
  enumDef.name !== void 0 && enumObject.setName(enumDef.name), enumDef.description !== void 0 && enumObject.setDescription(enumDef.description), enumDef.valueType !== void 0 && enumObject.setValueType(enumDef.valueType);
  let valueDefs = enumDef.values || {};
  for (let valueDef of valueDefs) enumObject.addEnumValue(_readEnumValue(ext, valueDef));
  return enumObject;
}
function _readEnumValue(ext, enumValueDef) {
  let enumValue = ext.createEnumValue();
  return enumValueDef.name !== void 0 && enumValue.setName(enumValueDef.name), enumValueDef.description !== void 0 && enumValue.setDescription(enumValueDef.description), enumValueDef.value !== void 0 && enumValue.setValue(enumValueDef.value), enumValue;
}
function _readPropertyTexture(ext, context, propertyTextureDef) {
  let propertyTexture = ext.createPropertyTexture();
  propertyTexture.setClass(propertyTextureDef.class), propertyTextureDef.name !== void 0 && propertyTexture.setName(propertyTextureDef.name);
  let properties = propertyTextureDef.properties || {};
  for (let propertyKey of Object.keys(properties)) {
    let propertyTextureProperty = _readPropertyTextureProperty(ext, context, properties[propertyKey]);
    propertyTexture.setProperty(propertyKey, propertyTextureProperty);
  }
  return propertyTexture;
}
function _readPropertyTextureProperty(ext, context, propertyTexturePropertyDef) {
  let propertyTextureProperty = ext.createPropertyTextureProperty(), textureDefs = context.jsonDoc.json.textures || [];
  propertyTexturePropertyDef.channels && propertyTextureProperty.setChannels(propertyTexturePropertyDef.channels);
  let source = textureDefs[propertyTexturePropertyDef.index].source;
  if (source !== void 0) {
    let texture = context.textures[source];
    propertyTextureProperty.setTexture(texture);
    let textureInfo = propertyTextureProperty.getTextureInfo();
    textureInfo && context.setTextureInfo(textureInfo, propertyTexturePropertyDef);
  }
  return propertyTexturePropertyDef.offset !== void 0 && propertyTextureProperty.setOffset(propertyTexturePropertyDef.offset), propertyTexturePropertyDef.scale !== void 0 && propertyTextureProperty.setScale(propertyTexturePropertyDef.scale), propertyTexturePropertyDef.max !== void 0 && propertyTextureProperty.setMax(propertyTexturePropertyDef.max), propertyTexturePropertyDef.min !== void 0 && propertyTextureProperty.setMin(propertyTexturePropertyDef.min), propertyTextureProperty;
}
function _readPropertyTable(ext, context, propertyTableDef) {
  let propertyTable = ext.createPropertyTable().setClass(propertyTableDef.class).setCount(propertyTableDef.count);
  propertyTableDef.name !== void 0 && propertyTable.setName(propertyTableDef.name);
  let properties = propertyTableDef.properties || {};
  for (let propertyKey of Object.keys(properties)) {
    let propertyTableProperty = _readPropertyTableProperty(ext, context, properties[propertyKey]);
    propertyTable.setProperty(propertyKey, propertyTableProperty);
  }
  return propertyTable;
}
function _readPropertyTableProperty(ext, context, propertyTablePropertyDef) {
  let propertyTableProperty = ext.createPropertyTableProperty(), values = getBufferViewData(context, propertyTablePropertyDef.values);
  if (propertyTableProperty.setValues(values), propertyTablePropertyDef.arrayOffsets !== void 0) {
    let arrayOffsetsData = getBufferViewData(context, propertyTablePropertyDef.arrayOffsets);
    propertyTableProperty.setArrayOffsets(arrayOffsetsData);
  }
  if (propertyTablePropertyDef.stringOffsets !== void 0) {
    let stringOffsetsData = getBufferViewData(context, propertyTablePropertyDef.stringOffsets);
    propertyTableProperty.setStringOffsets(stringOffsetsData);
  }
  return propertyTablePropertyDef.arrayOffsetType !== void 0 && propertyTableProperty.setArrayOffsetType(propertyTablePropertyDef.arrayOffsetType), propertyTablePropertyDef.stringOffsetType !== void 0 && propertyTableProperty.setStringOffsetType(propertyTablePropertyDef.stringOffsetType), propertyTablePropertyDef.offset !== void 0 && propertyTableProperty.setOffset(propertyTablePropertyDef.offset), propertyTablePropertyDef.scale !== void 0 && propertyTableProperty.setScale(propertyTablePropertyDef.scale), propertyTablePropertyDef.max !== void 0 && propertyTableProperty.setMax(propertyTablePropertyDef.max), propertyTablePropertyDef.min !== void 0 && propertyTableProperty.setMin(propertyTablePropertyDef.min), propertyTableProperty;
}
function _readPropertyAttribute(ext, propertyAttributeDef) {
  let propertyAttribute = ext.createPropertyAttribute();
  propertyAttribute.setClass(propertyAttributeDef.class), propertyAttributeDef.name !== void 0 && propertyAttribute.setName(propertyAttributeDef.name);
  let properties = propertyAttributeDef.properties || {};
  for (let propertyKey of Object.keys(properties)) {
    let propertyAttributeProperty = _readPropertyAttributeProperty(ext, properties[propertyKey]);
    propertyAttribute.setProperty(propertyKey, propertyAttributeProperty);
  }
  return propertyAttribute;
}
function _readPropertyAttributeProperty(ext, propertyAttributePropertyDef) {
  let propertyAttributeProperty = ext.createPropertyAttributeProperty();
  return propertyAttributeProperty.setAttribute(propertyAttributePropertyDef.attribute), propertyAttributePropertyDef.offset !== void 0 && propertyAttributeProperty.setOffset(propertyAttributePropertyDef.offset), propertyAttributePropertyDef.scale !== void 0 && propertyAttributeProperty.setScale(propertyAttributePropertyDef.scale), propertyAttributePropertyDef.max !== void 0 && propertyAttributeProperty.setMax(propertyAttributePropertyDef.max), propertyAttributePropertyDef.min !== void 0 && propertyAttributeProperty.setMin(propertyAttributePropertyDef.min), propertyAttributeProperty;
}
function _writeStructuralMetadataDef(context, structuralMetadata) {
  let structuralMetadataDef = {}, schema = structuralMetadata.getSchema();
  schema && (structuralMetadataDef.schema = _writeSchemaDef(schema));
  let schemaUri = structuralMetadata.getSchemaUri();
  schemaUri && (structuralMetadataDef.schemaUri = schemaUri);
  let propertyTables = structuralMetadata.listPropertyTables();
  if (propertyTables.length > 0) {
    let propertyTableDefs = [];
    for (let propertyTable of propertyTables) {
      let propertyTableDef = _writePropertyTableDef(context, propertyTable);
      propertyTableDefs.push(propertyTableDef);
    }
    structuralMetadataDef.propertyTables = propertyTableDefs;
  }
  let propertyTextures = structuralMetadata.listPropertyTextures();
  if (propertyTextures.length > 0) {
    let propertyTextureDefs = [];
    for (let propertyTexture of propertyTextures) {
      let propertyTextureDef = _writePropertyTextureDef(context, propertyTexture);
      propertyTextureDefs.push(propertyTextureDef);
    }
    structuralMetadataDef.propertyTextures = propertyTextureDefs;
  }
  let propertyAttributes = structuralMetadata.listPropertyAttributes();
  if (propertyAttributes.length > 0) {
    let propertyAttributeDefs = [];
    for (let propertyAttribute of propertyAttributes) {
      let propertyAttributeDef = _writePropertyAttributeDef(propertyAttribute);
      propertyAttributeDefs.push(propertyAttributeDef);
    }
    structuralMetadataDef.propertyAttributes = propertyAttributeDefs;
  }
  return structuralMetadataDef;
}
function _writeSchemaDef(schema) {
  let schemaDef = { id: schema.getId() }, classKeys = schema.listClassKeys();
  if (classKeys.length > 0) {
    schemaDef.classes = {};
    for (let classKey of classKeys) {
      let classDef = _writeClassDef(schema.getClass(classKey));
      schemaDef.classes[classKey] = classDef;
    }
  }
  let enumKeys = schema.listEnumKeys();
  if (enumKeys.length > 0) {
    schemaDef.enums = {};
    for (let enumKey of enumKeys) {
      let enumDef = _writeEnumDef(schema.getEnum(enumKey));
      schemaDef.enums[enumKey] = enumDef;
    }
  }
  return schema.getName() && (schemaDef.name = schema.getName()), schema.getDescription() && (schemaDef.description = schema.getDescription()), schema.getVersion() && (schemaDef.version = schema.getVersion()), schemaDef;
}
function _writeClassDef(classObject) {
  let classDef = {}, propertyKeys = classObject.listPropertyKeys();
  if (propertyKeys.length > 0) {
    classDef.properties = {};
    for (let propertyKey of propertyKeys) {
      let propertyObject = classObject.getProperty(propertyKey);
      classDef.properties[propertyKey] = _writeClassPropertyDef(propertyObject);
    }
  }
  return classObject.getName() && (classDef.name = classObject.getName()), classObject.getDescription() && (classDef.description = classObject.getDescription()), classDef;
}
function _writeClassPropertyDef(classProperty) {
  let classPropertyDef = { type: classProperty.getType() };
  return classProperty.getArray() && (classPropertyDef.array = classProperty.getArray()), classProperty.getNormalized() && (classPropertyDef.normalized = classProperty.getNormalized()), classProperty.getRequired() && (classPropertyDef.required = classProperty.getRequired()), classProperty.getName() && (classPropertyDef.name = classProperty.getName()), classProperty.getDescription() && (classPropertyDef.description = classProperty.getDescription()), classProperty.getComponentType() != null && (classPropertyDef.componentType = classProperty.getComponentType()), classProperty.getEnumType() != null && (classPropertyDef.enumType = classProperty.getEnumType()), classProperty.getCount() != null && (classPropertyDef.count = classProperty.getCount()), classProperty.getOffset() != null && (classPropertyDef.offset = classProperty.getOffset()), classProperty.getScale() != null && (classPropertyDef.scale = classProperty.getScale()), classProperty.getMax() != null && (classPropertyDef.max = classProperty.getMax()), classProperty.getMin() != null && (classPropertyDef.min = classProperty.getMin()), classProperty.getNoData() != null && (classPropertyDef.noData = classProperty.getNoData()), classProperty.getDefault() != null && (classPropertyDef.default = classProperty.getDefault()), classPropertyDef;
}
function _writeEnumDef(enumObject) {
  let enumDef = { values: enumObject.listValues().map(_writeEnumValueDef) };
  return enumObject.getName() && (enumDef.name = enumObject.getName()), enumObject.getDescription() && (enumDef.description = enumObject.getDescription()), enumObject.getValueType() !== "UINT16" && (enumDef.valueType = enumObject.getValueType()), enumDef;
}
function _writeEnumValueDef(enumValue) {
  let enumValueDef = {
    name: enumValue.getName(),
    value: enumValue.getValue()
  };
  return enumValue.getDescription() && (enumValueDef.description = enumValue.getDescription()), enumValueDef;
}
function _writePropertyTableDef(context, propertyTable) {
  let propertyTableDef = {
    class: propertyTable.getClass(),
    count: propertyTable.getCount()
  };
  propertyTable.getName() && (propertyTableDef.name = propertyTable.getName());
  let propertyKeys = propertyTable.listPropertyKeys();
  if (propertyKeys.length > 0) {
    propertyTableDef.properties = {};
    for (let propertyKey of propertyKeys) {
      let propertyTablePropertyDef = _writePropertyTablePropertyDef(context, propertyTable.getProperty(propertyKey));
      propertyTableDef.properties[propertyKey] = propertyTablePropertyDef;
    }
  }
  return propertyTableDef;
}
function _writePropertyTablePropertyDef(context, propertyTableProperty) {
  let values = propertyTableProperty.getValues(), propertyTablePropertyDef = { values: context.otherBufferViewsIndexMap.get(values) };
  if (propertyTableProperty.getArrayOffsets()) {
    let arrayOffsets = propertyTableProperty.getArrayOffsets();
    propertyTablePropertyDef.arrayOffsets = context.otherBufferViewsIndexMap.get(arrayOffsets);
  }
  if (propertyTableProperty.getStringOffsets()) {
    let stringOffsets = propertyTableProperty.getStringOffsets();
    propertyTablePropertyDef.stringOffsets = context.otherBufferViewsIndexMap.get(stringOffsets);
  }
  return propertyTableProperty.getArrayOffsetType() != null && (propertyTablePropertyDef.arrayOffsetType = propertyTableProperty.getArrayOffsetType()), propertyTableProperty.getStringOffsetType() != null && (propertyTablePropertyDef.stringOffsetType = propertyTableProperty.getStringOffsetType()), propertyTableProperty.getOffset() != null && (propertyTablePropertyDef.offset = propertyTableProperty.getOffset()), propertyTableProperty.getScale() != null && (propertyTablePropertyDef.scale = propertyTableProperty.getScale()), propertyTableProperty.getMax() != null && (propertyTablePropertyDef.max = propertyTableProperty.getMax()), propertyTableProperty.getMin() != null && (propertyTablePropertyDef.min = propertyTableProperty.getMin()), propertyTablePropertyDef;
}
function _writePropertyAttributeDef(propertyAttribute) {
  let propertyAttributeDef = { class: propertyAttribute.getClass() };
  propertyAttribute.getName() && (propertyAttributeDef.name = propertyAttribute.getName());
  let propertyKeys = propertyAttribute.listPropertyKeys();
  if (propertyKeys.length > 0) {
    propertyAttributeDef.properties = {};
    for (let propertyKey of propertyKeys) {
      let propertyAttributePropertyDef = _writePropertyAttributePropertyDef(propertyAttribute.getProperty(propertyKey));
      propertyAttributeDef.properties[propertyKey] = propertyAttributePropertyDef;
    }
  }
  return propertyAttributeDef;
}
function _writePropertyAttributePropertyDef(propertyAttributeProperty) {
  let propertyAttributePropertyDef = { attribute: propertyAttributeProperty.getAttribute() };
  return propertyAttributeProperty.getOffset() != null && (propertyAttributePropertyDef.offset = propertyAttributeProperty.getOffset()), propertyAttributeProperty.getScale() != null && (propertyAttributePropertyDef.scale = propertyAttributeProperty.getScale()), propertyAttributeProperty.getMax() != null && (propertyAttributePropertyDef.max = propertyAttributeProperty.getMax()), propertyAttributeProperty.getMin() != null && (propertyAttributePropertyDef.min = propertyAttributeProperty.getMin()), propertyAttributePropertyDef;
}
function _writePropertyTextureDef(context, propertyTexture) {
  let propertyTextureDef = { class: propertyTexture.getClass() };
  propertyTexture.getName() && (propertyTextureDef.name = propertyTexture.getName());
  let propertyKeys = propertyTexture.listPropertyKeys();
  if (propertyKeys.length > 0) {
    propertyTextureDef.properties = {};
    for (let propertyKey of propertyKeys) {
      let propertyTexturePropertyDef = _writePropertyTexturePropertyDef(context, propertyTexture.getProperty(propertyKey));
      propertyTextureDef.properties[propertyKey] = propertyTexturePropertyDef;
    }
  }
  return propertyTextureDef;
}
function _writePropertyTexturePropertyDef(context, propertyTextureProperty) {
  let texture = propertyTextureProperty.getTexture(), textureInfo = propertyTextureProperty.getTextureInfo(), channels = propertyTextureProperty.getChannels(), textureInfoDef = context.createTextureInfoDef(texture, textureInfo);
  return MathUtils.eq(channels, [0]) || (textureInfoDef.channels = channels), propertyTextureProperty.getOffset() != null && (textureInfoDef.offset = propertyTextureProperty.getOffset()), propertyTextureProperty.getScale() != null && (textureInfoDef.scale = propertyTextureProperty.getScale()), propertyTextureProperty.getMax() != null && (textureInfoDef.max = propertyTextureProperty.getMax()), propertyTextureProperty.getMin() != null && (textureInfoDef.min = propertyTextureProperty.getMin()), textureInfoDef;
}
function getBufferViewData(context, bufferViewIndex) {
  let jsonDoc = context.jsonDoc, bufferDefs = jsonDoc.json.buffers || [], bufferViewDef = (jsonDoc.json.bufferViews || [])[bufferViewIndex], bufferDef = bufferDefs[bufferViewDef.buffer], bufferData = bufferDef.uri ? jsonDoc.resources[bufferDef.uri] : jsonDoc.resources[GLB_BUFFER], byteOffset = bufferViewDef.byteOffset || 0, byteLength = bufferViewDef.byteLength;
  return bufferData.slice(byteOffset, byteOffset + byteLength);
}
function getOrCreateOtherBufferViews(document, context) {
  let buffer = document.getRoot().listBuffers()[0], otherBufferViews = context.otherBufferViews.get(buffer);
  return otherBufferViews || (otherBufferViews = [], context.otherBufferViews.set(buffer, otherBufferViews)), otherBufferViews;
}
var AVIFImageUtils = class {
  match(array) {
    return array.length >= 12 && BufferUtils.decodeText(array.slice(4, 12)) === "ftypavif";
  }
  /**
  * Probes size of AVIF or HEIC image. Assumes a single static image, without
  * orientation or other metadata that would affect dimensions.
  */
  getSize(array) {
    if (!this.match(array)) return null;
    let view = new DataView(array.buffer, array.byteOffset, array.byteLength), box = unbox(view, 0);
    if (!box) return null;
    let offset = box.end;
    for (; box = unbox(view, offset); ) if (box.type === "meta") offset = box.start + 4;
    else if (box.type === "iprp" || box.type === "ipco") offset = box.start;
    else {
      if (box.type === "ispe") return [view.getUint32(box.start + 4), view.getUint32(box.start + 8)];
      if (box.type === "mdat") break;
      offset = box.end;
    }
    return null;
  }
  getChannels(_buffer) {
    return 4;
  }
}, EXTTextureAVIF = class extends Extension {
  extensionName = EXT_TEXTURE_AVIF;
  /** @hidden */
  prereadTypes = [PropertyType.TEXTURE];
  static EXTENSION_NAME = EXT_TEXTURE_AVIF;
  /** @hidden */
  static register() {
    ImageUtils.registerFormat("image/avif", new AVIFImageUtils());
  }
  /** @hidden */
  preread(context) {
    return (context.jsonDoc.json.textures || []).forEach((textureDef) => {
      textureDef.extensions && textureDef.extensions.EXT_texture_avif && (textureDef.source = textureDef.extensions[EXT_TEXTURE_AVIF].source);
    }), this;
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listTextures().forEach((texture) => {
      if (texture.getMimeType() === "image/avif") {
        let imageIndex = context.imageIndexMap.get(texture);
        (jsonDoc.json.textures || []).forEach((textureDef) => {
          textureDef.source === imageIndex && (textureDef.extensions = textureDef.extensions || {}, textureDef.extensions[EXT_TEXTURE_AVIF] = { source: textureDef.source }, delete textureDef.source);
        });
      }
    }), this;
  }
};
function unbox(data, offset) {
  if (data.byteLength < 4 + offset) return null;
  let size = data.getUint32(offset);
  return data.byteLength < size + offset || size < 8 ? null : {
    type: BufferUtils.decodeText(new Uint8Array(data.buffer, data.byteOffset + offset + 4, 4)),
    start: offset + 8,
    end: offset + size
  };
}
var WEBPImageUtils = class {
  match(array) {
    return array.length >= 12 && array[8] === 87 && array[9] === 69 && array[10] === 66 && array[11] === 80;
  }
  getSize(array) {
    let RIFF = BufferUtils.decodeText(array.slice(0, 4)), WEBP = BufferUtils.decodeText(array.slice(8, 12));
    if (RIFF !== "RIFF" || WEBP !== "WEBP") return null;
    let view = new DataView(array.buffer, array.byteOffset), offset = 12;
    for (; offset < view.byteLength; ) {
      let chunkId = BufferUtils.decodeText(new Uint8Array([
        view.getUint8(offset),
        view.getUint8(offset + 1),
        view.getUint8(offset + 2),
        view.getUint8(offset + 3)
      ])), chunkByteLength = view.getUint32(offset + 4, !0);
      if (chunkId === "VP8 ") return [view.getInt16(offset + 14, !0) & 16383, view.getInt16(offset + 16, !0) & 16383];
      if (chunkId === "VP8L") {
        let b0 = view.getUint8(offset + 9), b1 = view.getUint8(offset + 10), b2 = view.getUint8(offset + 11), b3 = view.getUint8(offset + 12);
        return [1 + ((b1 & 63) << 8 | b0), 1 + ((b3 & 15) << 10 | b2 << 2 | (b1 & 192) >> 6)];
      }
      offset += 8 + chunkByteLength + chunkByteLength % 2;
    }
    return null;
  }
  getChannels(_buffer) {
    return 4;
  }
}, EXTTextureWebP = class extends Extension {
  extensionName = EXT_TEXTURE_WEBP;
  /** @hidden */
  prereadTypes = [PropertyType.TEXTURE];
  static EXTENSION_NAME = EXT_TEXTURE_WEBP;
  /** @hidden */
  static register() {
    ImageUtils.registerFormat("image/webp", new WEBPImageUtils());
  }
  /** @hidden */
  preread(context) {
    return (context.jsonDoc.json.textures || []).forEach((textureDef) => {
      textureDef.extensions && textureDef.extensions.EXT_texture_webp && (textureDef.source = textureDef.extensions[EXT_TEXTURE_WEBP].source);
    }), this;
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listTextures().forEach((texture) => {
      if (texture.getMimeType() === "image/webp") {
        let imageIndex = context.imageIndexMap.get(texture);
        (jsonDoc.json.textures || []).forEach((textureDef) => {
          textureDef.source === imageIndex && (textureDef.extensions = textureDef.extensions || {}, textureDef.extensions[EXT_TEXTURE_WEBP] = { source: textureDef.source }, delete textureDef.source);
        });
      }
    }), this;
  }
}, NAME$1 = KHR_ACCESSOR_FLOAT16, KHRAccessorFloat16 = class extends Extension {
  extensionName = NAME$1;
  static EXTENSION_NAME = NAME$1;
  /** @hidden */
  read(_) {
    return this;
  }
  /** @hidden */
  write(_) {
    return this;
  }
}, NAME = KHR_ACCESSOR_FLOAT64, KHRAccessorFloat64 = class extends Extension {
  extensionName = NAME;
  static EXTENSION_NAME = NAME;
  /** @hidden */
  read(_) {
    return this;
  }
  /** @hidden */
  write(_) {
    return this;
  }
}, decoderModule, COMPONENT_ARRAY, DATA_TYPE;
function decodeGeometry(decoder, data) {
  let buffer = new decoderModule.DecoderBuffer();
  try {
    if (buffer.Init(data, data.length), decoder.GetEncodedGeometryType(buffer) !== decoderModule.TRIANGULAR_MESH) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Unknown geometry type.`);
    let dracoMesh = new decoderModule.Mesh();
    if (!decoder.DecodeBufferToMesh(buffer, dracoMesh).ok() || dracoMesh.ptr === 0) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Decoding failure.`);
    return dracoMesh;
  } finally {
    decoderModule.destroy(buffer);
  }
}
function decodeIndex(decoder, mesh) {
  let numIndices = mesh.num_faces() * 3, ptr, indices;
  if (mesh.num_points() <= 65534) {
    let byteLength = numIndices * Uint16Array.BYTES_PER_ELEMENT;
    ptr = decoderModule._malloc(byteLength), decoder.GetTrianglesUInt16Array(mesh, byteLength, ptr), indices = new Uint16Array(decoderModule.HEAPU16.buffer, ptr, numIndices).slice();
  } else {
    let byteLength = numIndices * Uint32Array.BYTES_PER_ELEMENT;
    ptr = decoderModule._malloc(byteLength), decoder.GetTrianglesUInt32Array(mesh, byteLength, ptr), indices = new Uint32Array(decoderModule.HEAPU32.buffer, ptr, numIndices).slice();
  }
  return decoderModule._free(ptr), indices;
}
function decodeAttribute(decoder, mesh, attribute, accessorDef) {
  let dataType = DATA_TYPE[accessorDef.componentType], ArrayCtor = COMPONENT_ARRAY[accessorDef.componentType], numComponents = attribute.num_components(), numValues = mesh.num_points() * numComponents, byteLength = numValues * ArrayCtor.BYTES_PER_ELEMENT, ptr = decoderModule._malloc(byteLength);
  decoder.GetAttributeDataArrayForAllPoints(mesh, attribute, dataType, byteLength, ptr);
  let array = new ArrayCtor(decoderModule.HEAPF32.buffer, ptr, numValues).slice();
  return decoderModule._free(ptr), array;
}
function initDecoderModule(_decoderModule) {
  decoderModule = _decoderModule, COMPONENT_ARRAY = {
    [Accessor.ComponentType.FLOAT]: Float32Array,
    [Accessor.ComponentType.UNSIGNED_INT]: Uint32Array,
    [Accessor.ComponentType.UNSIGNED_SHORT]: Uint16Array,
    [Accessor.ComponentType.UNSIGNED_BYTE]: Uint8Array,
    [Accessor.ComponentType.SHORT]: Int16Array,
    [Accessor.ComponentType.BYTE]: Int8Array
  }, DATA_TYPE = {
    [Accessor.ComponentType.FLOAT]: decoderModule.DT_FLOAT32,
    [Accessor.ComponentType.UNSIGNED_INT]: decoderModule.DT_UINT32,
    [Accessor.ComponentType.UNSIGNED_SHORT]: decoderModule.DT_UINT16,
    [Accessor.ComponentType.UNSIGNED_BYTE]: decoderModule.DT_UINT8,
    [Accessor.ComponentType.SHORT]: decoderModule.DT_INT16,
    [Accessor.ComponentType.BYTE]: decoderModule.DT_INT8
  };
}
var encoderModule, EncoderMethod = /* @__PURE__ */ (function(EncoderMethod2) {
  return EncoderMethod2[EncoderMethod2.EDGEBREAKER = 1] = "EDGEBREAKER", EncoderMethod2[EncoderMethod2.SEQUENTIAL = 0] = "SEQUENTIAL", EncoderMethod2;
})({}), DEFAULT_QUANTIZATION_BITS = {
  POSITION: 14,
  NORMAL: 10,
  COLOR: 8,
  TEX_COORD: 12,
  GENERIC: 12
}, DEFAULT_ENCODER_OPTIONS = {
  decodeSpeed: 5,
  encodeSpeed: 5,
  method: 1,
  quantizationBits: DEFAULT_QUANTIZATION_BITS,
  quantizationVolume: "mesh"
};
function initEncoderModule(_encoderModule) {
  encoderModule = _encoderModule;
}
function encodeGeometry(prim, _options = DEFAULT_ENCODER_OPTIONS) {
  let options = {
    ...DEFAULT_ENCODER_OPTIONS,
    ..._options
  };
  options.quantizationBits = {
    ...DEFAULT_QUANTIZATION_BITS,
    ..._options.quantizationBits
  };
  let builder = new encoderModule.MeshBuilder(), mesh = new encoderModule.Mesh(), encoder = new encoderModule.ExpertEncoder(mesh), attributeIDs = {}, dracoBuffer = new encoderModule.DracoInt8Array(), hasMorphTargets = prim.listTargets().length > 0, hasSparseAttributes = !1;
  for (let semantic of prim.listSemantics()) {
    let attribute = prim.getAttribute(semantic);
    if (attribute.getSparse()) {
      hasSparseAttributes = !0;
      continue;
    }
    let attributeEnum = getAttributeEnum(semantic), attributeID = addAttribute(builder, attribute.getComponentType(), mesh, encoderModule[attributeEnum], attribute.getCount(), attribute.getElementSize(), attribute.getArray());
    if (attributeID === -1) throw new Error(`Error compressing "${semantic}" attribute.`);
    if (attributeIDs[semantic] = attributeID, options.quantizationVolume === "mesh" || semantic !== "POSITION") encoder.SetAttributeQuantization(attributeID, options.quantizationBits[attributeEnum]);
    else if (typeof options.quantizationVolume == "object") {
      let { quantizationVolume } = options, range2 = Math.max(quantizationVolume.max[0] - quantizationVolume.min[0], quantizationVolume.max[1] - quantizationVolume.min[1], quantizationVolume.max[2] - quantizationVolume.min[2]);
      encoder.SetAttributeExplicitQuantization(attributeID, options.quantizationBits[attributeEnum], attribute.getElementSize(), quantizationVolume.min, range2);
    } else throw new Error("Invalid quantization volume state.");
  }
  let indices = prim.getIndices();
  if (!indices) throw new EncodingError("Primitive must have indices.");
  builder.AddFacesToMesh(mesh, indices.getCount() / 3, indices.getArray()), encoder.SetSpeedOptions(options.encodeSpeed, options.decodeSpeed), encoder.SetTrackEncodedProperties(!0), options.method === 0 || hasMorphTargets || hasSparseAttributes ? encoder.SetEncodingMethod(encoderModule.MESH_SEQUENTIAL_ENCODING) : encoder.SetEncodingMethod(encoderModule.MESH_EDGEBREAKER_ENCODING);
  let byteLength = encoder.EncodeToDracoBuffer(!(hasMorphTargets || hasSparseAttributes), dracoBuffer);
  if (byteLength <= 0) throw new EncodingError("Error applying Draco compression.");
  let data = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; ++i) data[i] = dracoBuffer.GetValue(i);
  let numVertices = encoder.GetNumberOfEncodedPoints(), numIndices = encoder.GetNumberOfEncodedFaces() * 3;
  return encoderModule.destroy(dracoBuffer), encoderModule.destroy(mesh), encoderModule.destroy(builder), encoderModule.destroy(encoder), {
    numVertices,
    numIndices,
    data,
    attributeIDs
  };
}
function getAttributeEnum(semantic) {
  return semantic === "POSITION" ? "POSITION" : semantic === "NORMAL" ? "NORMAL" : semantic.startsWith("COLOR_") ? "COLOR" : semantic.startsWith("TEXCOORD_") ? "TEX_COORD" : "GENERIC";
}
function addAttribute(builder, componentType, mesh, attribute, count, itemSize, array) {
  switch (componentType) {
    case Accessor.ComponentType.UNSIGNED_BYTE:
      return builder.AddUInt8Attribute(mesh, attribute, count, itemSize, array);
    case Accessor.ComponentType.BYTE:
      return builder.AddInt8Attribute(mesh, attribute, count, itemSize, array);
    case Accessor.ComponentType.UNSIGNED_SHORT:
      return builder.AddUInt16Attribute(mesh, attribute, count, itemSize, array);
    case Accessor.ComponentType.SHORT:
      return builder.AddInt16Attribute(mesh, attribute, count, itemSize, array);
    case Accessor.ComponentType.UNSIGNED_INT:
      return builder.AddUInt32Attribute(mesh, attribute, count, itemSize, array);
    case Accessor.ComponentType.FLOAT:
      return builder.AddFloatAttribute(mesh, attribute, count, itemSize, array);
    default:
      throw new Error(`Unexpected component type, "${componentType}".`);
  }
}
var EncodingError = class extends Error {
}, KHRDracoMeshCompression = class extends Extension {
  extensionName = KHR_DRACO_MESH_COMPRESSION;
  /** @hidden */
  prereadTypes = [PropertyType.PRIMITIVE];
  /** @hidden */
  prewriteTypes = [PropertyType.ACCESSOR];
  /** @hidden */
  readDependencies = ["draco3d.decoder"];
  /** @hidden */
  writeDependencies = ["draco3d.encoder"];
  static EXTENSION_NAME = KHR_DRACO_MESH_COMPRESSION;
  /**
  * Compression method. `EncoderMethod.EDGEBREAKER` usually provides a higher compression ratio,
  * while `EncoderMethod.SEQUENTIAL` better preserves original vertex order.
  */
  static EncoderMethod = EncoderMethod;
  _decoderModule = null;
  _encoderModule = null;
  _encoderOptions = {};
  /** @hidden */
  install(key3, dependency) {
    return key3 === "draco3d.decoder" && (this._decoderModule = dependency, initDecoderModule(this._decoderModule)), key3 === "draco3d.encoder" && (this._encoderModule = dependency, initEncoderModule(this._encoderModule)), this;
  }
  /**
  * Sets Draco compression options. Compression does not take effect until the Document is
  * written with an I/O class.
  *
  * Defaults:
  * ```
  * decodeSpeed?: number = 5;
  * encodeSpeed?: number = 5;
  * method?: EncoderMethod = EncoderMethod.EDGEBREAKER;
  * quantizationBits?: {[ATTRIBUTE_NAME]: bits};
  * quantizationVolume?: 'mesh' | 'scene' | bbox = 'mesh';
  * ```
  */
  setEncoderOptions(options) {
    return this._encoderOptions = options, this;
  }
  /** @hidden */
  preread(context) {
    if (!this._decoderModule) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Please install extension dependency, "draco3d.decoder".`);
    let logger = this.document.getLogger(), jsonDoc = context.jsonDoc, dracoMeshes = /* @__PURE__ */ new Map();
    try {
      let meshDefs = jsonDoc.json.meshes || [];
      for (let meshDef of meshDefs) for (let primDef of meshDef.primitives) {
        if (!primDef.extensions || !primDef.extensions.KHR_draco_mesh_compression) continue;
        let dracoDef = primDef.extensions[KHR_DRACO_MESH_COMPRESSION], [decoder, dracoMesh] = dracoMeshes.get(dracoDef.bufferView) || [];
        if (!dracoMesh || !decoder) {
          let bufferViewDef = jsonDoc.json.bufferViews[dracoDef.bufferView], bufferDef = jsonDoc.json.buffers[bufferViewDef.buffer], resource = bufferDef.uri ? jsonDoc.resources[bufferDef.uri] : jsonDoc.resources[GLB_BUFFER], byteOffset = bufferViewDef.byteOffset || 0, byteLength = bufferViewDef.byteLength, compressedData = BufferUtils.toView(resource, byteOffset, byteLength);
          decoder = new this._decoderModule.Decoder(), dracoMesh = decodeGeometry(decoder, compressedData), dracoMeshes.set(dracoDef.bufferView, [decoder, dracoMesh]), logger.debug(`[${KHR_DRACO_MESH_COMPRESSION}] Decompressed ${compressedData.byteLength} bytes.`);
        }
        for (let semantic in dracoDef.attributes) {
          let accessorDef = context.jsonDoc.json.accessors[primDef.attributes[semantic]], dracoAttribute = decoder.GetAttributeByUniqueId(dracoMesh, dracoDef.attributes[semantic]), attributeArray = decodeAttribute(decoder, dracoMesh, dracoAttribute, accessorDef);
          context.accessors[primDef.attributes[semantic]].setArray(attributeArray);
        }
        primDef.indices !== void 0 && context.accessors[primDef.indices].setArray(decodeIndex(decoder, dracoMesh));
      }
    } finally {
      for (let [decoder, dracoMesh] of Array.from(dracoMeshes.values()))
        this._decoderModule.destroy(decoder), this._decoderModule.destroy(dracoMesh);
    }
    return this;
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  prewrite(context, _propertyType) {
    if (!this._encoderModule) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Please install extension dependency, "draco3d.encoder".`);
    let logger = this.document.getLogger();
    logger.debug(`[${KHR_DRACO_MESH_COMPRESSION}] Compression options: ${JSON.stringify(this._encoderOptions)}`);
    let primitiveHashMap = listDracoPrimitives(this.document), primitiveEncodingMap = /* @__PURE__ */ new Map(), quantizationVolume = "mesh";
    this._encoderOptions.quantizationVolume === "scene" && (this.document.getRoot().listScenes().length !== 1 ? logger.warn(`[${KHR_DRACO_MESH_COMPRESSION}]: quantizationVolume=scene requires exactly 1 scene.`) : quantizationVolume = getBounds(this.document.getRoot().listScenes().pop()));
    for (let prim of Array.from(primitiveHashMap.keys())) {
      let primHash = primitiveHashMap.get(prim);
      if (!primHash) throw new Error("Unexpected primitive.");
      if (primitiveEncodingMap.has(primHash)) {
        primitiveEncodingMap.set(primHash, primitiveEncodingMap.get(primHash));
        continue;
      }
      let indices = prim.getIndices(), accessorDefs = context.jsonDoc.json.accessors, encodedPrim;
      try {
        encodedPrim = encodeGeometry(prim, {
          ...this._encoderOptions,
          quantizationVolume
        });
      } catch (e) {
        if (e instanceof EncodingError) {
          logger.warn(`[${KHR_DRACO_MESH_COMPRESSION}]: ${e.message} Skipping primitive compression.`);
          continue;
        }
        throw e;
      }
      primitiveEncodingMap.set(primHash, encodedPrim);
      let indicesDef = context.createAccessorDef(indices);
      indicesDef.count = encodedPrim.numIndices, context.accessorIndexMap.set(indices, accessorDefs.length), accessorDefs.push(indicesDef), encodedPrim.numVertices > 65534 && Accessor.getComponentSize(indicesDef.componentType) <= 2 ? indicesDef.componentType = Accessor.ComponentType.UNSIGNED_INT : encodedPrim.numVertices > 254 && Accessor.getComponentSize(indicesDef.componentType) <= 1 && (indicesDef.componentType = Accessor.ComponentType.UNSIGNED_SHORT);
      for (let semantic of prim.listSemantics()) {
        let attribute = prim.getAttribute(semantic);
        if (encodedPrim.attributeIDs[semantic] === void 0) continue;
        let attributeDef = context.createAccessorDef(attribute);
        attributeDef.count = encodedPrim.numVertices, context.accessorIndexMap.set(attribute, accessorDefs.length), accessorDefs.push(attributeDef);
      }
      let buffer = prim.getAttribute("POSITION").getBuffer() || this.document.getRoot().listBuffers()[0];
      context.otherBufferViews.has(buffer) || context.otherBufferViews.set(buffer, []), context.otherBufferViews.get(buffer).push(encodedPrim.data);
    }
    return logger.debug(`[${KHR_DRACO_MESH_COMPRESSION}] Compressed ${primitiveHashMap.size} primitives.`), context.extensionData[KHR_DRACO_MESH_COMPRESSION] = {
      primitiveHashMap,
      primitiveEncodingMap
    }, this;
  }
  /** @hidden */
  write(context) {
    let dracoContext = context.extensionData[KHR_DRACO_MESH_COMPRESSION];
    for (let mesh of this.document.getRoot().listMeshes()) {
      let meshDef = context.jsonDoc.json.meshes[context.meshIndexMap.get(mesh)];
      for (let i = 0; i < mesh.listPrimitives().length; i++) {
        let prim = mesh.listPrimitives()[i], primDef = meshDef.primitives[i], primHash = dracoContext.primitiveHashMap.get(prim);
        if (!primHash) continue;
        let encodedPrim = dracoContext.primitiveEncodingMap.get(primHash);
        encodedPrim && (primDef.extensions = primDef.extensions || {}, primDef.extensions[KHR_DRACO_MESH_COMPRESSION] = {
          bufferView: context.otherBufferViewsIndexMap.get(encodedPrim.data),
          attributes: encodedPrim.attributeIDs
        });
      }
    }
    if (!dracoContext.primitiveHashMap.size) {
      let json = context.jsonDoc.json;
      json.extensionsUsed = (json.extensionsUsed || []).filter((name) => name !== KHR_DRACO_MESH_COMPRESSION), json.extensionsRequired = (json.extensionsRequired || []).filter((name) => name !== KHR_DRACO_MESH_COMPRESSION);
    }
    return this;
  }
};
function listDracoPrimitives(doc) {
  let logger = doc.getLogger(), included = /* @__PURE__ */ new Set(), excluded = /* @__PURE__ */ new Set(), nonIndexed = 0, nonTriangles = 0;
  for (let mesh of doc.getRoot().listMeshes()) for (let prim of mesh.listPrimitives()) prim.getIndices() ? prim.getMode() !== Primitive.Mode.TRIANGLES ? (excluded.add(prim), nonTriangles++) : included.add(prim) : (excluded.add(prim), nonIndexed++);
  nonIndexed > 0 && logger.warn(`[${KHR_DRACO_MESH_COMPRESSION}] Skipping Draco compression of ${nonIndexed} non-indexed primitives.`), nonTriangles > 0 && logger.warn(`[${KHR_DRACO_MESH_COMPRESSION}] Skipping Draco compression of ${nonTriangles} non-TRIANGLES primitives.`);
  let accessors = doc.getRoot().listAccessors(), accessorIndices = /* @__PURE__ */ new Map();
  for (let i = 0; i < accessors.length; i++) accessorIndices.set(accessors[i], i);
  let includedAccessors = /* @__PURE__ */ new Map(), includedHashKeys = /* @__PURE__ */ new Set(), primToHashKey = /* @__PURE__ */ new Map();
  for (let prim of Array.from(included)) {
    let hashKey = createHashKey(prim, accessorIndices);
    if (includedHashKeys.has(hashKey)) {
      primToHashKey.set(prim, hashKey);
      continue;
    }
    if (includedAccessors.has(prim.getIndices())) {
      let indices = prim.getIndices(), dstIndices = indices.clone();
      accessorIndices.set(dstIndices, doc.getRoot().listAccessors().length - 1), prim.swap(indices, dstIndices);
    }
    for (let attribute of prim.listAttributes()) if (includedAccessors.has(attribute)) {
      let dstAttribute = attribute.clone();
      accessorIndices.set(dstAttribute, doc.getRoot().listAccessors().length - 1), prim.swap(attribute, dstAttribute);
    }
    hashKey = createHashKey(prim, accessorIndices), includedHashKeys.add(hashKey), primToHashKey.set(prim, hashKey), includedAccessors.set(prim.getIndices(), hashKey);
    for (let attribute of prim.listAttributes()) includedAccessors.set(attribute, hashKey);
  }
  for (let accessor of Array.from(includedAccessors.keys())) {
    let parentTypes = new Set(accessor.listParents().map((prop) => prop.propertyType));
    if (parentTypes.size !== 2 || !parentTypes.has(PropertyType.PRIMITIVE) || !parentTypes.has(PropertyType.ROOT)) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Compressed accessors must only be used as indices or vertex attributes.`);
  }
  for (let prim of Array.from(included)) {
    let hashKey = primToHashKey.get(prim), indices = prim.getIndices();
    if (includedAccessors.get(indices) !== hashKey || prim.listAttributes().some((attr) => includedAccessors.get(attr) !== hashKey)) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Draco primitives must share all, or no, accessors.`);
  }
  for (let prim of Array.from(excluded)) {
    let indices = prim.getIndices();
    if (includedAccessors.has(indices) || prim.listAttributes().some((attr) => includedAccessors.has(attr))) throw new Error(`[${KHR_DRACO_MESH_COMPRESSION}] Accessor cannot be shared by compressed and uncompressed primitives.`);
  }
  return primToHashKey;
}
function createHashKey(prim, indexMap) {
  let hashElements = [], indices = prim.getIndices();
  hashElements.push(indexMap.get(indices));
  for (let attribute of prim.listAttributes()) hashElements.push(indexMap.get(attribute));
  return hashElements.sort().join("|");
}
var Light = class Light2 extends ExtensionProperty {
  static EXTENSION_NAME = KHR_LIGHTS_PUNCTUAL;
  /**********************************************************************************************
  * CONSTANTS.
  */
  static Type = {
    POINT: "point",
    SPOT: "spot",
    DIRECTIONAL: "directional"
  };
  /**********************************************************************************************
  * INSTANCE.
  */
  init() {
    this.extensionName = KHR_LIGHTS_PUNCTUAL, this.propertyType = "Light", this.parentTypes = [PropertyType.NODE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      color: [
        1,
        1,
        1
      ],
      intensity: 1,
      type: Light2.Type.POINT,
      range: null,
      innerConeAngle: 0,
      outerConeAngle: Math.PI / 4
    });
  }
  /**********************************************************************************************
  * COLOR.
  */
  /** Light color; Linear-sRGB components. */
  getColor() {
    return this.get("color");
  }
  /** Light color; Linear-sRGB components. */
  setColor(color) {
    return this.set("color", color);
  }
  /**********************************************************************************************
  * INTENSITY.
  */
  /**
  * Brightness of light. Units depend on the type of light: point and spot lights use luminous
  * intensity in candela (lm/sr) while directional lights use illuminance in lux (lm/m2).
  */
  getIntensity() {
    return this.get("intensity");
  }
  /**
  * Brightness of light. Units depend on the type of light: point and spot lights use luminous
  * intensity in candela (lm/sr) while directional lights use illuminance in lux (lm/m2).
  */
  setIntensity(intensity) {
    return this.set("intensity", intensity);
  }
  /**********************************************************************************************
  * TYPE.
  */
  /** Type. */
  getType() {
    return this.get("type");
  }
  /** Type. */
  setType(type) {
    return this.set("type", type);
  }
  /**********************************************************************************************
  * RANGE.
  */
  /**
  * Hint defining a distance cutoff at which the light's intensity may be considered to have
  * reached zero. Supported only for point and spot lights. Must be > 0. When undefined, range
  * is assumed to be infinite.
  */
  getRange() {
    return this.get("range");
  }
  /**
  * Hint defining a distance cutoff at which the light's intensity may be considered to have
  * reached zero. Supported only for point and spot lights. Must be > 0. When undefined, range
  * is assumed to be infinite.
  */
  setRange(range2) {
    return this.set("range", range2);
  }
  /**********************************************************************************************
  * SPOT LIGHT PROPERTIES
  */
  /**
  * Angle, in radians, from centre of spotlight where falloff begins. Must be >= 0 and
  * < outerConeAngle.
  */
  getInnerConeAngle() {
    return this.get("innerConeAngle");
  }
  /**
  * Angle, in radians, from centre of spotlight where falloff begins. Must be >= 0 and
  * < outerConeAngle.
  */
  setInnerConeAngle(angle) {
    return this.set("innerConeAngle", angle);
  }
  /**
  * Angle, in radians, from centre of spotlight where falloff ends. Must be > innerConeAngle and
  * <= PI / 2.0.
  */
  getOuterConeAngle() {
    return this.get("outerConeAngle");
  }
  /**
  * Angle, in radians, from centre of spotlight where falloff ends. Must be > innerConeAngle and
  * <= PI / 2.0.
  */
  setOuterConeAngle(angle) {
    return this.set("outerConeAngle", angle);
  }
}, KHRLightsPunctual = class extends Extension {
  extensionName = KHR_LIGHTS_PUNCTUAL;
  static EXTENSION_NAME = KHR_LIGHTS_PUNCTUAL;
  /** Creates a new punctual Light property for use on a {@link Node}. */
  createLight(name = "") {
    return new Light(this.document.getGraph(), name);
  }
  /** @hidden */
  read(context) {
    let jsonDoc = context.jsonDoc;
    if (!jsonDoc.json.extensions || !jsonDoc.json.extensions.KHR_lights_punctual) return this;
    let lights = (jsonDoc.json.extensions.KHR_lights_punctual.lights || []).map((lightDef) => {
      let light = this.createLight().setName(lightDef.name || "").setType(lightDef.type);
      return lightDef.extras && light.setExtras(lightDef.extras), lightDef.color !== void 0 && light.setColor(lightDef.color), lightDef.intensity !== void 0 && light.setIntensity(lightDef.intensity), lightDef.range !== void 0 && light.setRange(lightDef.range), lightDef.spot?.innerConeAngle !== void 0 && light.setInnerConeAngle(lightDef.spot.innerConeAngle), lightDef.spot?.outerConeAngle !== void 0 && light.setOuterConeAngle(lightDef.spot.outerConeAngle), light;
    });
    return jsonDoc.json.nodes.forEach((nodeDef, nodeIndex) => {
      if (!nodeDef.extensions || !nodeDef.extensions.KHR_lights_punctual) return;
      let lightNodeDef = nodeDef.extensions[KHR_LIGHTS_PUNCTUAL];
      context.nodes[nodeIndex].setExtension(KHR_LIGHTS_PUNCTUAL, lights[lightNodeDef.light]);
    }), this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    if (this.properties.size === 0) return this;
    let lightDefs = [], lightIndexMap = /* @__PURE__ */ new Map();
    for (let property of this.properties) {
      let light = property, lightDef = context.createPropertyDef(property);
      lightDef.type = light.getType(), MathUtils.eq(light.getColor(), [
        1,
        1,
        1
      ]) || (lightDef.color = light.getColor()), light.getIntensity() !== 1 && (lightDef.intensity = light.getIntensity()), light.getRange() != null && (lightDef.range = light.getRange()), light.getName() && (lightDef.name = light.getName()), light.getType() === Light.Type.SPOT && (lightDef.spot = {
        innerConeAngle: light.getInnerConeAngle(),
        outerConeAngle: light.getOuterConeAngle()
      }), lightDefs.push(lightDef), lightIndexMap.set(light, lightDefs.length - 1);
    }
    return this.document.getRoot().listNodes().forEach((node) => {
      let light = node.getExtension(KHR_LIGHTS_PUNCTUAL);
      if (light) {
        let nodeIndex = context.nodeIndexMap.get(node), nodeDef = jsonDoc.json.nodes[nodeIndex];
        nodeDef.extensions = nodeDef.extensions || {}, nodeDef.extensions[KHR_LIGHTS_PUNCTUAL] = { light: lightIndexMap.get(light) };
      }
    }), jsonDoc.json.extensions = jsonDoc.json.extensions || {}, jsonDoc.json.extensions[KHR_LIGHTS_PUNCTUAL] = { lights: lightDefs }, this;
  }
}, { R: R$7, G: G$7, B: B$5 } = TextureChannel, Anisotropy = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_ANISOTROPY;
  init() {
    this.extensionName = KHR_MATERIALS_ANISOTROPY, this.propertyType = "Anisotropy", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      anisotropyStrength: 0,
      anisotropyRotation: 0,
      anisotropyTexture: null,
      anisotropyTextureInfo: new TextureInfo(this.graph, "anisotropyTextureInfo")
    });
  }
  /**********************************************************************************************
  * Anisotropy strength.
  */
  /** Anisotropy strength. */
  getAnisotropyStrength() {
    return this.get("anisotropyStrength");
  }
  /** Anisotropy strength. */
  setAnisotropyStrength(strength) {
    return this.set("anisotropyStrength", strength);
  }
  /**********************************************************************************************
  * Anisotropy rotation.
  */
  /** Anisotropy rotation; linear multiplier. */
  getAnisotropyRotation() {
    return this.get("anisotropyRotation");
  }
  /** Anisotropy rotation; linear multiplier. */
  setAnisotropyRotation(rotation) {
    return this.set("anisotropyRotation", rotation);
  }
  /**********************************************************************************************
  * Anisotropy texture.
  */
  /**
  * Anisotropy texture. Red and green channels represent the anisotropy
  * direction in [-1, 1] tangent, bitangent space, to be rotated by
  * anisotropyRotation. The blue channel contains strength as [0, 1] to be
  * multiplied by anisotropyStrength.
  */
  getAnisotropyTexture() {
    return this.getRef("anisotropyTexture");
  }
  /**
  * Settings affecting the material's use of its anisotropy texture. If no
  * texture is attached, {@link TextureInfo} is `null`.
  */
  getAnisotropyTextureInfo() {
    return this.getRef("anisotropyTexture") ? this.getRef("anisotropyTextureInfo") : null;
  }
  /** Anisotropy texture. See {@link Anisotropy.getAnisotropyTexture getAnisotropyTexture}. */
  setAnisotropyTexture(texture) {
    return this.setRef("anisotropyTexture", texture, { channels: R$7 | G$7 | B$5 });
  }
}, KHRMaterialsAnisotropy = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_ANISOTROPY;
  extensionName = KHR_MATERIALS_ANISOTROPY;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Anisotropy property for use on a {@link Material}. */
  createAnisotropy() {
    return new Anisotropy(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_anisotropy) {
        let anisotropy = this.createAnisotropy();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_ANISOTROPY, anisotropy);
        let anisotropyDef = materialDef.extensions[KHR_MATERIALS_ANISOTROPY];
        if (anisotropyDef.extras && anisotropy.setExtras(anisotropyDef.extras), anisotropyDef.anisotropyStrength !== void 0 && anisotropy.setAnisotropyStrength(anisotropyDef.anisotropyStrength), anisotropyDef.anisotropyRotation !== void 0 && anisotropy.setAnisotropyRotation(anisotropyDef.anisotropyRotation), anisotropyDef.anisotropyTexture !== void 0) {
          let textureInfoDef = anisotropyDef.anisotropyTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          anisotropy.setAnisotropyTexture(texture), context.setTextureInfo(anisotropy.getAnisotropyTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let anisotropy = material.getExtension(KHR_MATERIALS_ANISOTROPY);
      if (anisotropy) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], anisotropyDef = context.createPropertyDef(anisotropy);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_ANISOTROPY] = anisotropyDef, anisotropy.getAnisotropyStrength() > 0 && (anisotropyDef.anisotropyStrength = anisotropy.getAnisotropyStrength()), anisotropy.getAnisotropyRotation() !== 0 && (anisotropyDef.anisotropyRotation = anisotropy.getAnisotropyRotation()), anisotropy.getAnisotropyTexture()) {
          let texture = anisotropy.getAnisotropyTexture(), textureInfo = anisotropy.getAnisotropyTextureInfo();
          anisotropyDef.anisotropyTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, { R: R$6, G: G$6, B: B$4 } = TextureChannel, Clearcoat = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_CLEARCOAT;
  init() {
    this.extensionName = KHR_MATERIALS_CLEARCOAT, this.propertyType = "Clearcoat", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      clearcoatFactor: 0,
      clearcoatTexture: null,
      clearcoatTextureInfo: new TextureInfo(this.graph, "clearcoatTextureInfo"),
      clearcoatRoughnessFactor: 0,
      clearcoatRoughnessTexture: null,
      clearcoatRoughnessTextureInfo: new TextureInfo(this.graph, "clearcoatRoughnessTextureInfo"),
      clearcoatNormalScale: 1,
      clearcoatNormalTexture: null,
      clearcoatNormalTextureInfo: new TextureInfo(this.graph, "clearcoatNormalTextureInfo")
    });
  }
  /**********************************************************************************************
  * Clearcoat.
  */
  /** Clearcoat; linear multiplier. See {@link Clearcoat.getClearcoatTexture getClearcoatTexture}. */
  getClearcoatFactor() {
    return this.get("clearcoatFactor");
  }
  /** Clearcoat; linear multiplier. See {@link Clearcoat.getClearcoatTexture getClearcoatTexture}. */
  setClearcoatFactor(factor) {
    return this.set("clearcoatFactor", factor);
  }
  /**
  * Clearcoat texture; linear multiplier. The `r` channel of this texture specifies an amount
  * [0-1] of coating over the surface of the material, which may have its own roughness and
  * normal map properties.
  */
  getClearcoatTexture() {
    return this.getRef("clearcoatTexture");
  }
  /**
  * Settings affecting the material's use of its clearcoat texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getClearcoatTextureInfo() {
    return this.getRef("clearcoatTexture") ? this.getRef("clearcoatTextureInfo") : null;
  }
  /** Sets clearcoat texture. See {@link Clearcoat.getClearcoatTexture getClearcoatTexture}. */
  setClearcoatTexture(texture) {
    return this.setRef("clearcoatTexture", texture, { channels: R$6 });
  }
  /**********************************************************************************************
  * Clearcoat roughness.
  */
  /**
  * Clearcoat roughness; linear multiplier.
  * See {@link Clearcoat.getClearcoatRoughnessTexture getClearcoatRoughnessTexture}.
  */
  getClearcoatRoughnessFactor() {
    return this.get("clearcoatRoughnessFactor");
  }
  /**
  * Clearcoat roughness; linear multiplier.
  * See {@link Clearcoat.getClearcoatRoughnessTexture getClearcoatRoughnessTexture}.
  */
  setClearcoatRoughnessFactor(factor) {
    return this.set("clearcoatRoughnessFactor", factor);
  }
  /**
  * Clearcoat roughness texture; linear multiplier. The `g` channel of this texture specifies
  * roughness, independent of the base layer's roughness.
  */
  getClearcoatRoughnessTexture() {
    return this.getRef("clearcoatRoughnessTexture");
  }
  /**
  * Settings affecting the material's use of its clearcoat roughness texture. If no texture is
  * attached, {@link TextureInfo} is `null`.
  */
  getClearcoatRoughnessTextureInfo() {
    return this.getRef("clearcoatRoughnessTexture") ? this.getRef("clearcoatRoughnessTextureInfo") : null;
  }
  /**
  * Sets clearcoat roughness texture.
  * See {@link Clearcoat.getClearcoatRoughnessTexture getClearcoatRoughnessTexture}.
  */
  setClearcoatRoughnessTexture(texture) {
    return this.setRef("clearcoatRoughnessTexture", texture, { channels: G$6 });
  }
  /**********************************************************************************************
  * Clearcoat normals.
  */
  /** Clearcoat normal scale. See {@link Clearcoat.getClearcoatNormalTexture getClearcoatNormalTexture}. */
  getClearcoatNormalScale() {
    return this.get("clearcoatNormalScale");
  }
  /** Clearcoat normal scale. See {@link Clearcoat.getClearcoatNormalTexture getClearcoatNormalTexture}. */
  setClearcoatNormalScale(scale) {
    return this.set("clearcoatNormalScale", scale);
  }
  /**
  * Clearcoat normal map. Independent of the material base layer normal map.
  */
  getClearcoatNormalTexture() {
    return this.getRef("clearcoatNormalTexture");
  }
  /**
  * Settings affecting the material's use of its clearcoat normal texture. If no texture is
  * attached, {@link TextureInfo} is `null`.
  */
  getClearcoatNormalTextureInfo() {
    return this.getRef("clearcoatNormalTexture") ? this.getRef("clearcoatNormalTextureInfo") : null;
  }
  /** Sets clearcoat normal texture. See {@link Clearcoat.getClearcoatNormalTexture getClearcoatNormalTexture}. */
  setClearcoatNormalTexture(texture) {
    return this.setRef("clearcoatNormalTexture", texture, { channels: R$6 | G$6 | B$4 });
  }
}, KHRMaterialsClearcoat = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_CLEARCOAT;
  extensionName = KHR_MATERIALS_CLEARCOAT;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Clearcoat property for use on a {@link Material}. */
  createClearcoat() {
    return new Clearcoat(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_clearcoat) {
        let clearcoat = this.createClearcoat();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_CLEARCOAT, clearcoat);
        let clearcoatDef = materialDef.extensions[KHR_MATERIALS_CLEARCOAT];
        if (clearcoatDef.extras && clearcoat.setExtras(clearcoatDef.extras), clearcoatDef.clearcoatFactor !== void 0 && clearcoat.setClearcoatFactor(clearcoatDef.clearcoatFactor), clearcoatDef.clearcoatRoughnessFactor !== void 0 && clearcoat.setClearcoatRoughnessFactor(clearcoatDef.clearcoatRoughnessFactor), clearcoatDef.clearcoatTexture !== void 0) {
          let textureInfoDef = clearcoatDef.clearcoatTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          clearcoat.setClearcoatTexture(texture), context.setTextureInfo(clearcoat.getClearcoatTextureInfo(), textureInfoDef);
        }
        if (clearcoatDef.clearcoatRoughnessTexture !== void 0) {
          let textureInfoDef = clearcoatDef.clearcoatRoughnessTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          clearcoat.setClearcoatRoughnessTexture(texture), context.setTextureInfo(clearcoat.getClearcoatRoughnessTextureInfo(), textureInfoDef);
        }
        if (clearcoatDef.clearcoatNormalTexture !== void 0) {
          let textureInfoDef = clearcoatDef.clearcoatNormalTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          clearcoat.setClearcoatNormalTexture(texture), context.setTextureInfo(clearcoat.getClearcoatNormalTextureInfo(), textureInfoDef), textureInfoDef.scale !== void 0 && clearcoat.setClearcoatNormalScale(textureInfoDef.scale);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let clearcoat = material.getExtension(KHR_MATERIALS_CLEARCOAT);
      if (clearcoat) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], clearcoatDef = context.createPropertyDef(clearcoat);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_CLEARCOAT] = clearcoatDef, clearcoatDef.clearcoatFactor = clearcoat.getClearcoatFactor(), clearcoatDef.clearcoatRoughnessFactor = clearcoat.getClearcoatRoughnessFactor(), clearcoat.getClearcoatTexture()) {
          let texture = clearcoat.getClearcoatTexture(), textureInfo = clearcoat.getClearcoatTextureInfo();
          clearcoatDef.clearcoatTexture = context.createTextureInfoDef(texture, textureInfo);
        }
        if (clearcoat.getClearcoatRoughnessTexture()) {
          let texture = clearcoat.getClearcoatRoughnessTexture(), textureInfo = clearcoat.getClearcoatRoughnessTextureInfo();
          clearcoatDef.clearcoatRoughnessTexture = context.createTextureInfoDef(texture, textureInfo);
        }
        if (clearcoat.getClearcoatNormalTexture()) {
          let texture = clearcoat.getClearcoatNormalTexture(), textureInfo = clearcoat.getClearcoatNormalTextureInfo();
          clearcoatDef.clearcoatNormalTexture = context.createTextureInfoDef(texture, textureInfo), clearcoat.getClearcoatNormalScale() !== 1 && (clearcoatDef.clearcoatNormalTexture.scale = clearcoat.getClearcoatNormalScale());
        }
      }
    }), this;
  }
}, { R: R$5, G: G$5, B: B$3, A: A$3 } = TextureChannel, DiffuseTransmission = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_DIFFUSE_TRANSMISSION;
  init() {
    this.extensionName = KHR_MATERIALS_DIFFUSE_TRANSMISSION, this.propertyType = "DiffuseTransmission", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      diffuseTransmissionFactor: 0,
      diffuseTransmissionTexture: null,
      diffuseTransmissionTextureInfo: new TextureInfo(this.graph, "diffuseTransmissionTextureInfo"),
      diffuseTransmissionColorFactor: [
        1,
        1,
        1
      ],
      diffuseTransmissionColorTexture: null,
      diffuseTransmissionColorTextureInfo: new TextureInfo(this.graph, "diffuseTransmissionColorTextureInfo")
    });
  }
  /**********************************************************************************************
  * Diffuse transmission.
  */
  /**
  * Percentage of reflected, non-specularly reflected light that is transmitted through the
  * surface via the Lambertian diffuse transmission, i.e., the strength of the diffuse
  * transmission effect.
  */
  getDiffuseTransmissionFactor() {
    return this.get("diffuseTransmissionFactor");
  }
  /**
  * Percentage of reflected, non-specularly reflected light that is transmitted through the
  * surface via the Lambertian diffuse transmission, i.e., the strength of the diffuse
  * transmission effect.
  */
  setDiffuseTransmissionFactor(factor) {
    return this.set("diffuseTransmissionFactor", factor);
  }
  /**
  * Texture that defines the strength of the diffuse transmission effect, stored in the alpha (A)
  * channel. Will be multiplied by the diffuseTransmissionFactor.
  */
  getDiffuseTransmissionTexture() {
    return this.getRef("diffuseTransmissionTexture");
  }
  /**
  * Settings affecting the material's use of its diffuse transmission texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getDiffuseTransmissionTextureInfo() {
    return this.getRef("diffuseTransmissionTexture") ? this.getRef("diffuseTransmissionTextureInfo") : null;
  }
  /**
  * Texture that defines the strength of the diffuse transmission effect, stored in the alpha (A)
  * channel. Will be multiplied by the diffuseTransmissionFactor.
  */
  setDiffuseTransmissionTexture(texture) {
    return this.setRef("diffuseTransmissionTexture", texture, { channels: A$3 });
  }
  /**********************************************************************************************
  * Diffuse transmission color.
  */
  /** Color of the transmitted light; Linear-sRGB components. */
  getDiffuseTransmissionColorFactor() {
    return this.get("diffuseTransmissionColorFactor");
  }
  /** Color of the transmitted light; Linear-sRGB components. */
  setDiffuseTransmissionColorFactor(factor) {
    return this.set("diffuseTransmissionColorFactor", factor);
  }
  /**
  * Texture that defines the color of the transmitted light, stored in the RGB channels and
  * encoded in sRGB. This texture will be multiplied by diffuseTransmissionColorFactor.
  */
  getDiffuseTransmissionColorTexture() {
    return this.getRef("diffuseTransmissionColorTexture");
  }
  /**
  * Settings affecting the material's use of its diffuse transmission color texture. If no
  * texture is attached, {@link TextureInfo} is `null`.
  */
  getDiffuseTransmissionColorTextureInfo() {
    return this.getRef("diffuseTransmissionColorTexture") ? this.getRef("diffuseTransmissionColorTextureInfo") : null;
  }
  /**
  * Texture that defines the color of the transmitted light, stored in the RGB channels and
  * encoded in sRGB. This texture will be multiplied by diffuseTransmissionColorFactor.
  */
  setDiffuseTransmissionColorTexture(texture) {
    return this.setRef("diffuseTransmissionColorTexture", texture, { channels: R$5 | G$5 | B$3 });
  }
}, KHRMaterialsDiffuseTransmission = class extends Extension {
  extensionName = KHR_MATERIALS_DIFFUSE_TRANSMISSION;
  static EXTENSION_NAME = KHR_MATERIALS_DIFFUSE_TRANSMISSION;
  /** Creates a new DiffuseTransmission property for use on a {@link Material}. */
  createDiffuseTransmission() {
    return new DiffuseTransmission(this.document.getGraph());
  }
  /** @hidden */
  read(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_diffuse_transmission) {
        let transmission = this.createDiffuseTransmission();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_DIFFUSE_TRANSMISSION, transmission);
        let transmissionDef = materialDef.extensions[KHR_MATERIALS_DIFFUSE_TRANSMISSION];
        if (transmissionDef.extras && transmission.setExtras(transmissionDef.extras), transmissionDef.diffuseTransmissionFactor !== void 0 && transmission.setDiffuseTransmissionFactor(transmissionDef.diffuseTransmissionFactor), transmissionDef.diffuseTransmissionColorFactor !== void 0 && transmission.setDiffuseTransmissionColorFactor(transmissionDef.diffuseTransmissionColorFactor), transmissionDef.diffuseTransmissionTexture !== void 0) {
          let textureInfoDef = transmissionDef.diffuseTransmissionTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          transmission.setDiffuseTransmissionTexture(texture), context.setTextureInfo(transmission.getDiffuseTransmissionTextureInfo(), textureInfoDef);
        }
        if (transmissionDef.diffuseTransmissionColorTexture !== void 0) {
          let textureInfoDef = transmissionDef.diffuseTransmissionColorTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          transmission.setDiffuseTransmissionColorTexture(texture), context.setTextureInfo(transmission.getDiffuseTransmissionColorTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    for (let material of this.document.getRoot().listMaterials()) {
      let transmission = material.getExtension(KHR_MATERIALS_DIFFUSE_TRANSMISSION);
      if (!transmission) continue;
      let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], transmissionDef = context.createPropertyDef(transmission);
      if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_DIFFUSE_TRANSMISSION] = transmissionDef, transmissionDef.diffuseTransmissionFactor = transmission.getDiffuseTransmissionFactor(), transmissionDef.diffuseTransmissionColorFactor = transmission.getDiffuseTransmissionColorFactor(), transmission.getDiffuseTransmissionTexture()) {
        let texture = transmission.getDiffuseTransmissionTexture(), textureInfo = transmission.getDiffuseTransmissionTextureInfo();
        transmissionDef.diffuseTransmissionTexture = context.createTextureInfoDef(texture, textureInfo);
      }
      if (transmission.getDiffuseTransmissionColorTexture()) {
        let texture = transmission.getDiffuseTransmissionColorTexture(), textureInfo = transmission.getDiffuseTransmissionColorTextureInfo();
        transmissionDef.diffuseTransmissionColorTexture = context.createTextureInfoDef(texture, textureInfo);
      }
    }
    return this;
  }
}, Dispersion = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_DISPERSION;
  init() {
    this.extensionName = KHR_MATERIALS_DISPERSION, this.propertyType = "Dispersion", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { dispersion: 0 });
  }
  /**********************************************************************************************
  * Dispersion.
  */
  /** Dispersion. */
  getDispersion() {
    return this.get("dispersion");
  }
  /** Dispersion. */
  setDispersion(dispersion) {
    return this.set("dispersion", dispersion);
  }
}, KHRMaterialsDispersion = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_DISPERSION;
  extensionName = KHR_MATERIALS_DISPERSION;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Dispersion property for use on a {@link Material}. */
  createDispersion() {
    return new Dispersion(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    return (context.jsonDoc.json.materials || []).forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_dispersion) {
        let dispersion = this.createDispersion();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_DISPERSION, dispersion);
        let dispersionDef = materialDef.extensions[KHR_MATERIALS_DISPERSION];
        dispersionDef.extras && dispersion.setExtras(dispersionDef.extras), dispersionDef.dispersion !== void 0 && dispersion.setDispersion(dispersionDef.dispersion);
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let dispersion = material.getExtension(KHR_MATERIALS_DISPERSION);
      if (dispersion) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], dispersionDef = context.createPropertyDef(dispersion);
        materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_DISPERSION] = dispersionDef, dispersionDef.dispersion = dispersion.getDispersion();
      }
    }), this;
  }
}, EmissiveStrength = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_EMISSIVE_STRENGTH;
  init() {
    this.extensionName = KHR_MATERIALS_EMISSIVE_STRENGTH, this.propertyType = "EmissiveStrength", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { emissiveStrength: 1 });
  }
  /**********************************************************************************************
  * EmissiveStrength.
  */
  /** EmissiveStrength. */
  getEmissiveStrength() {
    return this.get("emissiveStrength");
  }
  /** EmissiveStrength. */
  setEmissiveStrength(strength) {
    return this.set("emissiveStrength", strength);
  }
}, KHRMaterialsEmissiveStrength = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_EMISSIVE_STRENGTH;
  extensionName = KHR_MATERIALS_EMISSIVE_STRENGTH;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new EmissiveStrength property for use on a {@link Material}. */
  createEmissiveStrength() {
    return new EmissiveStrength(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    return (context.jsonDoc.json.materials || []).forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_emissive_strength) {
        let emissiveStrength = this.createEmissiveStrength();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_EMISSIVE_STRENGTH, emissiveStrength);
        let emissiveStrengthDef = materialDef.extensions[KHR_MATERIALS_EMISSIVE_STRENGTH];
        emissiveStrengthDef.extras && emissiveStrength.setExtras(emissiveStrengthDef.extras), emissiveStrengthDef.emissiveStrength !== void 0 && emissiveStrength.setEmissiveStrength(emissiveStrengthDef.emissiveStrength);
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let emissiveStrength = material.getExtension(KHR_MATERIALS_EMISSIVE_STRENGTH);
      if (emissiveStrength) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], emissiveStrengthDef = context.createPropertyDef(emissiveStrength);
        materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_EMISSIVE_STRENGTH] = emissiveStrengthDef, emissiveStrengthDef.emissiveStrength = emissiveStrength.getEmissiveStrength();
      }
    }), this;
  }
}, IOR = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_IOR;
  init() {
    this.extensionName = KHR_MATERIALS_IOR, this.propertyType = "IOR", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { ior: 1.5 });
  }
  /**********************************************************************************************
  * IOR.
  */
  /** IOR. */
  getIOR() {
    return this.get("ior");
  }
  /** IOR. */
  setIOR(ior) {
    return this.set("ior", ior);
  }
}, KHRMaterialsIOR = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_IOR;
  extensionName = KHR_MATERIALS_IOR;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new IOR property for use on a {@link Material}. */
  createIOR() {
    return new IOR(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    return (context.jsonDoc.json.materials || []).forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_ior) {
        let ior = this.createIOR();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_IOR, ior);
        let iorDef = materialDef.extensions[KHR_MATERIALS_IOR];
        iorDef.extras && ior.setExtras(iorDef.extras), iorDef.ior !== void 0 && ior.setIOR(iorDef.ior);
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let ior = material.getExtension(KHR_MATERIALS_IOR);
      if (ior) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], iorDef = context.createPropertyDef(ior);
        materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_IOR] = iorDef, iorDef.ior = ior.getIOR();
      }
    }), this;
  }
}, { R: R$4, G: G$4 } = TextureChannel, Iridescence = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_IRIDESCENCE;
  init() {
    this.extensionName = KHR_MATERIALS_IRIDESCENCE, this.propertyType = "Iridescence", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      iridescenceFactor: 0,
      iridescenceTexture: null,
      iridescenceTextureInfo: new TextureInfo(this.graph, "iridescenceTextureInfo"),
      iridescenceIOR: 1.3,
      iridescenceThicknessMinimum: 100,
      iridescenceThicknessMaximum: 400,
      iridescenceThicknessTexture: null,
      iridescenceThicknessTextureInfo: new TextureInfo(this.graph, "iridescenceThicknessTextureInfo")
    });
  }
  /**********************************************************************************************
  * Iridescence.
  */
  /** Iridescence; linear multiplier. See {@link Iridescence.getIridescenceTexture getIridescenceTexture}. */
  getIridescenceFactor() {
    return this.get("iridescenceFactor");
  }
  /** Iridescence; linear multiplier. See {@link Iridescence.getIridescenceTexture getIridescenceTexture}. */
  setIridescenceFactor(factor) {
    return this.set("iridescenceFactor", factor);
  }
  /**
  * Iridescence intensity.
  *
  * Only the red (R) channel is used for iridescence intensity, but this texture may optionally
  * be packed with additional data in the other channels.
  */
  getIridescenceTexture() {
    return this.getRef("iridescenceTexture");
  }
  /**
  * Settings affecting the material's use of its iridescence texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getIridescenceTextureInfo() {
    return this.getRef("iridescenceTexture") ? this.getRef("iridescenceTextureInfo") : null;
  }
  /** Iridescence intensity. See {@link Iridescence.getIridescenceTexture getIridescenceTexture}. */
  setIridescenceTexture(texture) {
    return this.setRef("iridescenceTexture", texture, { channels: R$4 });
  }
  /**********************************************************************************************
  * Iridescence IOR.
  */
  /** Index of refraction of the dielectric thin-film layer. */
  getIridescenceIOR() {
    return this.get("iridescenceIOR");
  }
  /** Index of refraction of the dielectric thin-film layer. */
  setIridescenceIOR(ior) {
    return this.set("iridescenceIOR", ior);
  }
  /**********************************************************************************************
  * Iridescence thickness.
  */
  /** Minimum thickness of the thin-film layer, in nanometers (nm). */
  getIridescenceThicknessMinimum() {
    return this.get("iridescenceThicknessMinimum");
  }
  /** Minimum thickness of the thin-film layer, in nanometers (nm). */
  setIridescenceThicknessMinimum(thickness) {
    return this.set("iridescenceThicknessMinimum", thickness);
  }
  /** Maximum thickness of the thin-film layer, in nanometers (nm). */
  getIridescenceThicknessMaximum() {
    return this.get("iridescenceThicknessMaximum");
  }
  /** Maximum thickness of the thin-film layer, in nanometers (nm). */
  setIridescenceThicknessMaximum(thickness) {
    return this.set("iridescenceThicknessMaximum", thickness);
  }
  /**
  * The green channel of this texture defines the thickness of the
  * thin-film layer by blending between the minimum and maximum thickness.
  */
  getIridescenceThicknessTexture() {
    return this.getRef("iridescenceThicknessTexture");
  }
  /**
  * Settings affecting the material's use of its iridescence thickness texture.
  * If no texture is attached, {@link TextureInfo} is `null`.
  */
  getIridescenceThicknessTextureInfo() {
    return this.getRef("iridescenceThicknessTexture") ? this.getRef("iridescenceThicknessTextureInfo") : null;
  }
  /**
  * Sets iridescence thickness texture.
  * See {@link Iridescence.getIridescenceThicknessTexture getIridescenceThicknessTexture}.
  */
  setIridescenceThicknessTexture(texture) {
    return this.setRef("iridescenceThicknessTexture", texture, { channels: G$4 });
  }
}, KHRMaterialsIridescence = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_IRIDESCENCE;
  extensionName = KHR_MATERIALS_IRIDESCENCE;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Iridescence property for use on a {@link Material}. */
  createIridescence() {
    return new Iridescence(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_iridescence) {
        let iridescence = this.createIridescence();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_IRIDESCENCE, iridescence);
        let iridescenceDef = materialDef.extensions[KHR_MATERIALS_IRIDESCENCE];
        if (iridescenceDef.extras && iridescence.setExtras(iridescenceDef.extras), iridescenceDef.iridescenceFactor !== void 0 && iridescence.setIridescenceFactor(iridescenceDef.iridescenceFactor), iridescenceDef.iridescenceIor !== void 0 && iridescence.setIridescenceIOR(iridescenceDef.iridescenceIor), iridescenceDef.iridescenceThicknessMinimum !== void 0 && iridescence.setIridescenceThicknessMinimum(iridescenceDef.iridescenceThicknessMinimum), iridescenceDef.iridescenceThicknessMaximum !== void 0 && iridescence.setIridescenceThicknessMaximum(iridescenceDef.iridescenceThicknessMaximum), iridescenceDef.iridescenceTexture !== void 0) {
          let textureInfoDef = iridescenceDef.iridescenceTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          iridescence.setIridescenceTexture(texture), context.setTextureInfo(iridescence.getIridescenceTextureInfo(), textureInfoDef);
        }
        if (iridescenceDef.iridescenceThicknessTexture !== void 0) {
          let textureInfoDef = iridescenceDef.iridescenceThicknessTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          iridescence.setIridescenceThicknessTexture(texture), context.setTextureInfo(iridescence.getIridescenceThicknessTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let iridescence = material.getExtension(KHR_MATERIALS_IRIDESCENCE);
      if (iridescence) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], iridescenceDef = context.createPropertyDef(iridescence);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_IRIDESCENCE] = iridescenceDef, iridescence.getIridescenceFactor() > 0 && (iridescenceDef.iridescenceFactor = iridescence.getIridescenceFactor()), iridescence.getIridescenceIOR() !== 1.3 && (iridescenceDef.iridescenceIor = iridescence.getIridescenceIOR()), iridescence.getIridescenceThicknessMinimum() !== 100 && (iridescenceDef.iridescenceThicknessMinimum = iridescence.getIridescenceThicknessMinimum()), iridescence.getIridescenceThicknessMaximum() !== 400 && (iridescenceDef.iridescenceThicknessMaximum = iridescence.getIridescenceThicknessMaximum()), iridescence.getIridescenceTexture()) {
          let texture = iridescence.getIridescenceTexture(), textureInfo = iridescence.getIridescenceTextureInfo();
          iridescenceDef.iridescenceTexture = context.createTextureInfoDef(texture, textureInfo);
        }
        if (iridescence.getIridescenceThicknessTexture()) {
          let texture = iridescence.getIridescenceThicknessTexture(), textureInfo = iridescence.getIridescenceThicknessTextureInfo();
          iridescenceDef.iridescenceThicknessTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, { R: R$3, G: G$3, B: B$2, A: A$2 } = TextureChannel, PBRSpecularGlossiness = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS;
  init() {
    this.extensionName = KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS, this.propertyType = "PBRSpecularGlossiness", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      diffuseFactor: [
        1,
        1,
        1,
        1
      ],
      diffuseTexture: null,
      diffuseTextureInfo: new TextureInfo(this.graph, "diffuseTextureInfo"),
      specularFactor: [
        1,
        1,
        1
      ],
      glossinessFactor: 1,
      specularGlossinessTexture: null,
      specularGlossinessTextureInfo: new TextureInfo(this.graph, "specularGlossinessTextureInfo")
    });
  }
  /**********************************************************************************************
  * Diffuse.
  */
  /** Diffuse; Linear-sRGB components. See {@link PBRSpecularGlossiness.getDiffuseTexture getDiffuseTexture}. */
  getDiffuseFactor() {
    return this.get("diffuseFactor");
  }
  /** Diffuse; Linear-sRGB components. See {@link PBRSpecularGlossiness.getDiffuseTexture getDiffuseTexture}. */
  setDiffuseFactor(factor) {
    return this.set("diffuseFactor", factor);
  }
  /**
  * Diffuse texture; sRGB. Alternative to baseColorTexture, used within the
  * spec/gloss PBR workflow.
  */
  getDiffuseTexture() {
    return this.getRef("diffuseTexture");
  }
  /**
  * Settings affecting the material's use of its diffuse texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getDiffuseTextureInfo() {
    return this.getRef("diffuseTexture") ? this.getRef("diffuseTextureInfo") : null;
  }
  /** Sets diffuse texture. See {@link PBRSpecularGlossiness.getDiffuseTexture getDiffuseTexture}. */
  setDiffuseTexture(texture) {
    return this.setRef("diffuseTexture", texture, {
      channels: R$3 | G$3 | B$2 | A$2,
      isColor: !0
    });
  }
  /**********************************************************************************************
  * Specular.
  */
  /** Specular; linear multiplier. */
  getSpecularFactor() {
    return this.get("specularFactor");
  }
  /** Specular; linear multiplier. */
  setSpecularFactor(factor) {
    return this.set("specularFactor", factor);
  }
  /**********************************************************************************************
  * Glossiness.
  */
  /** Glossiness; linear multiplier. */
  getGlossinessFactor() {
    return this.get("glossinessFactor");
  }
  /** Glossiness; linear multiplier. */
  setGlossinessFactor(factor) {
    return this.set("glossinessFactor", factor);
  }
  /**********************************************************************************************
  * Specular/Glossiness.
  */
  /** Spec/gloss texture; linear multiplier. */
  getSpecularGlossinessTexture() {
    return this.getRef("specularGlossinessTexture");
  }
  /**
  * Settings affecting the material's use of its spec/gloss texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getSpecularGlossinessTextureInfo() {
    return this.getRef("specularGlossinessTexture") ? this.getRef("specularGlossinessTextureInfo") : null;
  }
  /** Spec/gloss texture; linear multiplier. */
  setSpecularGlossinessTexture(texture) {
    return this.setRef("specularGlossinessTexture", texture, { channels: R$3 | G$3 | B$2 | A$2 });
  }
}, KHRMaterialsPBRSpecularGlossiness = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS;
  extensionName = KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new PBRSpecularGlossiness property for use on a {@link Material}. */
  createPBRSpecularGlossiness() {
    return new PBRSpecularGlossiness(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_pbrSpecularGlossiness) {
        let specGloss = this.createPBRSpecularGlossiness();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS, specGloss);
        let specGlossDef = materialDef.extensions[KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS];
        if (specGlossDef.extras && specGloss.setExtras(specGlossDef.extras), specGlossDef.diffuseFactor !== void 0 && specGloss.setDiffuseFactor(specGlossDef.diffuseFactor), specGlossDef.specularFactor !== void 0 && specGloss.setSpecularFactor(specGlossDef.specularFactor), specGlossDef.glossinessFactor !== void 0 && specGloss.setGlossinessFactor(specGlossDef.glossinessFactor), specGlossDef.diffuseTexture !== void 0) {
          let textureInfoDef = specGlossDef.diffuseTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          specGloss.setDiffuseTexture(texture), context.setTextureInfo(specGloss.getDiffuseTextureInfo(), textureInfoDef);
        }
        if (specGlossDef.specularGlossinessTexture !== void 0) {
          let textureInfoDef = specGlossDef.specularGlossinessTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          specGloss.setSpecularGlossinessTexture(texture), context.setTextureInfo(specGloss.getSpecularGlossinessTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let specGloss = material.getExtension(KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS);
      if (specGloss) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], specGlossDef = context.createPropertyDef(specGloss);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_PBR_SPECULAR_GLOSSINESS] = specGlossDef, specGlossDef.diffuseFactor = specGloss.getDiffuseFactor(), specGlossDef.specularFactor = specGloss.getSpecularFactor(), specGlossDef.glossinessFactor = specGloss.getGlossinessFactor(), specGloss.getDiffuseTexture()) {
          let texture = specGloss.getDiffuseTexture(), textureInfo = specGloss.getDiffuseTextureInfo();
          specGlossDef.diffuseTexture = context.createTextureInfoDef(texture, textureInfo);
        }
        if (specGloss.getSpecularGlossinessTexture()) {
          let texture = specGloss.getSpecularGlossinessTexture(), textureInfo = specGloss.getSpecularGlossinessTextureInfo();
          specGlossDef.specularGlossinessTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, { R: R$2, G: G$2, B: B$1, A: A$1 } = TextureChannel, Sheen = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_SHEEN;
  init() {
    this.extensionName = KHR_MATERIALS_SHEEN, this.propertyType = "Sheen", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      sheenColorFactor: [
        0,
        0,
        0
      ],
      sheenColorTexture: null,
      sheenColorTextureInfo: new TextureInfo(this.graph, "sheenColorTextureInfo"),
      sheenRoughnessFactor: 0,
      sheenRoughnessTexture: null,
      sheenRoughnessTextureInfo: new TextureInfo(this.graph, "sheenRoughnessTextureInfo")
    });
  }
  /**********************************************************************************************
  * Sheen color.
  */
  /** Sheen; linear multiplier. */
  getSheenColorFactor() {
    return this.get("sheenColorFactor");
  }
  /** Sheen; linear multiplier. */
  setSheenColorFactor(factor) {
    return this.set("sheenColorFactor", factor);
  }
  /**
  * Sheen color texture, in sRGB colorspace.
  */
  getSheenColorTexture() {
    return this.getRef("sheenColorTexture");
  }
  /**
  * Settings affecting the material's use of its sheen color texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getSheenColorTextureInfo() {
    return this.getRef("sheenColorTexture") ? this.getRef("sheenColorTextureInfo") : null;
  }
  /** Sets sheen color texture. See {@link Sheen.getSheenColorTexture getSheenColorTexture}. */
  setSheenColorTexture(texture) {
    return this.setRef("sheenColorTexture", texture, {
      channels: R$2 | G$2 | B$1,
      isColor: !0
    });
  }
  /**********************************************************************************************
  * Sheen roughness.
  */
  /** Sheen roughness; linear multiplier. See {@link Sheen.getSheenRoughnessTexture getSheenRoughnessTexture}. */
  getSheenRoughnessFactor() {
    return this.get("sheenRoughnessFactor");
  }
  /** Sheen roughness; linear multiplier. See {@link Sheen.getSheenRoughnessTexture getSheenRoughnessTexture}. */
  setSheenRoughnessFactor(factor) {
    return this.set("sheenRoughnessFactor", factor);
  }
  /**
  * Sheen roughness texture; linear multiplier. The `a` channel of this texture specifies
  * roughness, independent of the base layer's roughness.
  */
  getSheenRoughnessTexture() {
    return this.getRef("sheenRoughnessTexture");
  }
  /**
  * Settings affecting the material's use of its sheen roughness texture. If no texture is
  * attached, {@link TextureInfo} is `null`.
  */
  getSheenRoughnessTextureInfo() {
    return this.getRef("sheenRoughnessTexture") ? this.getRef("sheenRoughnessTextureInfo") : null;
  }
  /**
  * Sets sheen roughness texture.  The `a` channel of this texture specifies
  * roughness, independent of the base layer's roughness.
  */
  setSheenRoughnessTexture(texture) {
    return this.setRef("sheenRoughnessTexture", texture, { channels: A$1 });
  }
}, KHRMaterialsSheen = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_SHEEN;
  extensionName = KHR_MATERIALS_SHEEN;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Sheen property for use on a {@link Material}. */
  createSheen() {
    return new Sheen(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_sheen) {
        let sheen = this.createSheen();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_SHEEN, sheen);
        let sheenDef = materialDef.extensions[KHR_MATERIALS_SHEEN];
        if (sheenDef.extras && sheen.setExtras(sheenDef.extras), sheenDef.sheenColorFactor !== void 0 && sheen.setSheenColorFactor(sheenDef.sheenColorFactor), sheenDef.sheenRoughnessFactor !== void 0 && sheen.setSheenRoughnessFactor(sheenDef.sheenRoughnessFactor), sheenDef.sheenColorTexture !== void 0) {
          let textureInfoDef = sheenDef.sheenColorTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          sheen.setSheenColorTexture(texture), context.setTextureInfo(sheen.getSheenColorTextureInfo(), textureInfoDef);
        }
        if (sheenDef.sheenRoughnessTexture !== void 0) {
          let textureInfoDef = sheenDef.sheenRoughnessTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          sheen.setSheenRoughnessTexture(texture), context.setTextureInfo(sheen.getSheenRoughnessTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let sheen = material.getExtension(KHR_MATERIALS_SHEEN);
      if (sheen) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], sheenDef = context.createPropertyDef(sheen);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_SHEEN] = sheenDef, sheenDef.sheenColorFactor = sheen.getSheenColorFactor(), sheenDef.sheenRoughnessFactor = sheen.getSheenRoughnessFactor(), sheen.getSheenColorTexture()) {
          let texture = sheen.getSheenColorTexture(), textureInfo = sheen.getSheenColorTextureInfo();
          sheenDef.sheenColorTexture = context.createTextureInfoDef(texture, textureInfo);
        }
        if (sheen.getSheenRoughnessTexture()) {
          let texture = sheen.getSheenRoughnessTexture(), textureInfo = sheen.getSheenRoughnessTextureInfo();
          sheenDef.sheenRoughnessTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, { R: R$1, G: G$1, B: B2, A: A2 } = TextureChannel, Specular = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_SPECULAR;
  init() {
    this.extensionName = KHR_MATERIALS_SPECULAR, this.propertyType = "Specular", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      specularFactor: 1,
      specularTexture: null,
      specularTextureInfo: new TextureInfo(this.graph, "specularTextureInfo"),
      specularColorFactor: [
        1,
        1,
        1
      ],
      specularColorTexture: null,
      specularColorTextureInfo: new TextureInfo(this.graph, "specularColorTextureInfo")
    });
  }
  /**********************************************************************************************
  * Specular.
  */
  /** Specular; linear multiplier. See {@link Specular.getSpecularTexture getSpecularTexture}. */
  getSpecularFactor() {
    return this.get("specularFactor");
  }
  /** Specular; linear multiplier. See {@link Specular.getSpecularTexture getSpecularTexture}. */
  setSpecularFactor(factor) {
    return this.set("specularFactor", factor);
  }
  /** Specular color; Linear-sRGB components. See {@link Specular.getSpecularTexture getSpecularTexture}. */
  getSpecularColorFactor() {
    return this.get("specularColorFactor");
  }
  /** Specular color; Linear-sRGB components. See {@link Specular.getSpecularTexture getSpecularTexture}. */
  setSpecularColorFactor(factor) {
    return this.set("specularColorFactor", factor);
  }
  /**
  * Specular texture; linear multiplier. Configures the strength of the specular reflection in
  * the dielectric BRDF. A value of zero disables the specular reflection, resulting in a pure
  * diffuse material.
  *
  * Only the alpha (A) channel is used for specular strength, but this texture may optionally
  * be packed with specular color (RGB) into a single texture.
  */
  getSpecularTexture() {
    return this.getRef("specularTexture");
  }
  /**
  * Settings affecting the material's use of its specular texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getSpecularTextureInfo() {
    return this.getRef("specularTexture") ? this.getRef("specularTextureInfo") : null;
  }
  /** Sets specular texture. See {@link Specular.getSpecularTexture getSpecularTexture}. */
  setSpecularTexture(texture) {
    return this.setRef("specularTexture", texture, { channels: A2 });
  }
  /**
  * Specular color texture; linear multiplier. Defines the F0 color of the specular reflection
  * (RGB channels, encoded in sRGB) in the the dielectric BRDF.
  *
  * Only RGB channels are used here, but this texture may optionally be packed with a specular
  * factor (A) into a single texture.
  */
  getSpecularColorTexture() {
    return this.getRef("specularColorTexture");
  }
  /**
  * Settings affecting the material's use of its specular color texture. If no texture is
  * attached, {@link TextureInfo} is `null`.
  */
  getSpecularColorTextureInfo() {
    return this.getRef("specularColorTexture") ? this.getRef("specularColorTextureInfo") : null;
  }
  /** Sets specular color texture. See {@link Specular.getSpecularColorTexture getSpecularColorTexture}. */
  setSpecularColorTexture(texture) {
    return this.setRef("specularColorTexture", texture, {
      channels: R$1 | G$1 | B2,
      isColor: !0
    });
  }
}, KHRMaterialsSpecular = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_SPECULAR;
  extensionName = KHR_MATERIALS_SPECULAR;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Specular property for use on a {@link Material}. */
  createSpecular() {
    return new Specular(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_specular) {
        let specular = this.createSpecular();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_SPECULAR, specular);
        let specularDef = materialDef.extensions[KHR_MATERIALS_SPECULAR];
        if (specularDef.extras && specular.setExtras(specularDef.extras), specularDef.specularFactor !== void 0 && specular.setSpecularFactor(specularDef.specularFactor), specularDef.specularColorFactor !== void 0 && specular.setSpecularColorFactor(specularDef.specularColorFactor), specularDef.specularTexture !== void 0) {
          let textureInfoDef = specularDef.specularTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          specular.setSpecularTexture(texture), context.setTextureInfo(specular.getSpecularTextureInfo(), textureInfoDef);
        }
        if (specularDef.specularColorTexture !== void 0) {
          let textureInfoDef = specularDef.specularColorTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          specular.setSpecularColorTexture(texture), context.setTextureInfo(specular.getSpecularColorTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let specular = material.getExtension(KHR_MATERIALS_SPECULAR);
      if (specular) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], specularDef = context.createPropertyDef(specular);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_SPECULAR] = specularDef, specular.getSpecularFactor() !== 1 && (specularDef.specularFactor = specular.getSpecularFactor()), MathUtils.eq(specular.getSpecularColorFactor(), [
          1,
          1,
          1
        ]) || (specularDef.specularColorFactor = specular.getSpecularColorFactor()), specular.getSpecularTexture()) {
          let texture = specular.getSpecularTexture(), textureInfo = specular.getSpecularTextureInfo();
          specularDef.specularTexture = context.createTextureInfoDef(texture, textureInfo);
        }
        if (specular.getSpecularColorTexture()) {
          let texture = specular.getSpecularColorTexture(), textureInfo = specular.getSpecularColorTextureInfo();
          specularDef.specularColorTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, { R: R2 } = TextureChannel, Transmission = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_TRANSMISSION;
  init() {
    this.extensionName = KHR_MATERIALS_TRANSMISSION, this.propertyType = "Transmission", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      transmissionFactor: 0,
      transmissionTexture: null,
      transmissionTextureInfo: new TextureInfo(this.graph, "transmissionTextureInfo")
    });
  }
  /**********************************************************************************************
  * Transmission.
  */
  /** Transmission; linear multiplier. See {@link Transmission.getTransmissionTexture getTransmissionTexture}. */
  getTransmissionFactor() {
    return this.get("transmissionFactor");
  }
  /** Transmission; linear multiplier. See {@link Transmission.getTransmissionTexture getTransmissionTexture}. */
  setTransmissionFactor(factor) {
    return this.set("transmissionFactor", factor);
  }
  /**
  * Transmission texture; linear multiplier. The `r` channel of this texture specifies
  * transmission [0-1] of the material's surface. By default this is a thin transparency
  * effect, but volume effects (refraction, subsurface scattering) may be introduced with the
  * addition of the `KHR_materials_volume` extension.
  */
  getTransmissionTexture() {
    return this.getRef("transmissionTexture");
  }
  /**
  * Settings affecting the material's use of its transmission texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getTransmissionTextureInfo() {
    return this.getRef("transmissionTexture") ? this.getRef("transmissionTextureInfo") : null;
  }
  /** Sets transmission texture. See {@link Transmission.getTransmissionTexture getTransmissionTexture}. */
  setTransmissionTexture(texture) {
    return this.setRef("transmissionTexture", texture, { channels: R2 });
  }
}, KHRMaterialsTransmission = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_TRANSMISSION;
  extensionName = KHR_MATERIALS_TRANSMISSION;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Transmission property for use on a {@link Material}. */
  createTransmission() {
    return new Transmission(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_transmission) {
        let transmission = this.createTransmission();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_TRANSMISSION, transmission);
        let transmissionDef = materialDef.extensions[KHR_MATERIALS_TRANSMISSION];
        if (transmissionDef.extras && transmission.setExtras(transmissionDef.extras), transmissionDef.transmissionFactor !== void 0 && transmission.setTransmissionFactor(transmissionDef.transmissionFactor), transmissionDef.transmissionTexture !== void 0) {
          let textureInfoDef = transmissionDef.transmissionTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          transmission.setTransmissionTexture(texture), context.setTextureInfo(transmission.getTransmissionTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let transmission = material.getExtension(KHR_MATERIALS_TRANSMISSION);
      if (transmission) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], transmissionDef = context.createPropertyDef(transmission);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_TRANSMISSION] = transmissionDef, transmissionDef.transmissionFactor = transmission.getTransmissionFactor(), transmission.getTransmissionTexture()) {
          let texture = transmission.getTransmissionTexture(), textureInfo = transmission.getTransmissionTextureInfo();
          transmissionDef.transmissionTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, Unlit = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_UNLIT;
  init() {
    this.extensionName = KHR_MATERIALS_UNLIT, this.propertyType = "Unlit", this.parentTypes = [PropertyType.MATERIAL];
  }
}, KHRMaterialsUnlit = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_UNLIT;
  extensionName = KHR_MATERIALS_UNLIT;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Unlit property for use on a {@link Material}. */
  createUnlit() {
    return new Unlit(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    return (context.jsonDoc.json.materials || []).forEach((materialDef, materialIndex) => {
      materialDef.extensions && materialDef.extensions.KHR_materials_unlit && context.materials[materialIndex].setExtension(KHR_MATERIALS_UNLIT, this.createUnlit());
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      if (material.getExtension("KHR_materials_unlit")) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex];
        materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_UNLIT] = {};
      }
    }), this;
  }
}, Mapping = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_VARIANTS;
  init() {
    this.extensionName = KHR_MATERIALS_VARIANTS, this.propertyType = "Mapping", this.parentTypes = ["MappingList"];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      material: null,
      variants: new RefSet()
    });
  }
  /** The {@link Material} designated for this {@link Primitive}, under the given variants. */
  getMaterial() {
    return this.getRef("material");
  }
  /** The {@link Material} designated for this {@link Primitive}, under the given variants. */
  setMaterial(material) {
    return this.setRef("material", material);
  }
  /** Adds a {@link Variant} to this mapping. */
  addVariant(variant) {
    return this.addRef("variants", variant);
  }
  /** Removes a {@link Variant} from this mapping. */
  removeVariant(variant) {
    return this.removeRef("variants", variant);
  }
  /** Lists {@link Variant}s in this mapping. */
  listVariants() {
    return this.listRefs("variants");
  }
}, MappingList = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_VARIANTS;
  init() {
    this.extensionName = KHR_MATERIALS_VARIANTS, this.propertyType = "MappingList", this.parentTypes = [PropertyType.PRIMITIVE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { mappings: new RefSet() });
  }
  /** Adds a {@link Mapping} to this mapping. */
  addMapping(mapping) {
    return this.addRef("mappings", mapping);
  }
  /** Removes a {@link Mapping} from the list for this {@link Primitive}. */
  removeMapping(mapping) {
    return this.removeRef("mappings", mapping);
  }
  /** Lists {@link Mapping}s in this {@link Primitive}. */
  listMappings() {
    return this.listRefs("mappings");
  }
}, Variant = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_VARIANTS;
  init() {
    this.extensionName = KHR_MATERIALS_VARIANTS, this.propertyType = "Variant", this.parentTypes = ["MappingList"];
  }
}, KHRMaterialsVariants = class extends Extension {
  extensionName = KHR_MATERIALS_VARIANTS;
  static EXTENSION_NAME = KHR_MATERIALS_VARIANTS;
  /** Creates a new MappingList property. */
  createMappingList() {
    return new MappingList(this.document.getGraph());
  }
  /** Creates a new Variant property. */
  createVariant(name = "") {
    return new Variant(this.document.getGraph(), name);
  }
  /** Creates a new Mapping property. */
  createMapping() {
    return new Mapping(this.document.getGraph());
  }
  /** Lists all Variants on the current Document. */
  listVariants() {
    return Array.from(this.properties).filter((prop) => prop instanceof Variant);
  }
  /** @hidden */
  read(context) {
    let jsonDoc = context.jsonDoc;
    if (!jsonDoc.json.extensions || !jsonDoc.json.extensions.KHR_materials_variants) return this;
    let variants = (jsonDoc.json.extensions.KHR_materials_variants.variants || []).map((variantDef) => this.createVariant().setName(variantDef.name || ""));
    return (jsonDoc.json.meshes || []).forEach((meshDef, meshIndex) => {
      let mesh = context.meshes[meshIndex];
      (meshDef.primitives || []).forEach((primDef, primIndex) => {
        if (!primDef.extensions || !primDef.extensions.KHR_materials_variants) return;
        let mappingList = this.createMappingList(), variantPrimDef = primDef.extensions[KHR_MATERIALS_VARIANTS];
        for (let mappingDef of variantPrimDef.mappings) {
          let mapping = this.createMapping();
          mappingDef.material !== void 0 && mapping.setMaterial(context.materials[mappingDef.material]);
          for (let variantIndex of mappingDef.variants || []) mapping.addVariant(variants[variantIndex]);
          mappingList.addMapping(mapping);
        }
        mesh.listPrimitives()[primIndex].setExtension(KHR_MATERIALS_VARIANTS, mappingList);
      });
    }), this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc, variants = this.listVariants();
    if (!variants.length) return this;
    let variantDefs = [], variantIndexMap = /* @__PURE__ */ new Map();
    for (let variant of variants)
      variantIndexMap.set(variant, variantDefs.length), variantDefs.push(context.createPropertyDef(variant));
    for (let mesh of this.document.getRoot().listMeshes()) {
      let meshIndex = context.meshIndexMap.get(mesh);
      mesh.listPrimitives().forEach((prim, primIndex) => {
        let mappingList = prim.getExtension(KHR_MATERIALS_VARIANTS);
        if (!mappingList) return;
        let primDef = context.jsonDoc.json.meshes[meshIndex].primitives[primIndex], mappingDefs = mappingList.listMappings().map((mapping) => {
          let mappingDef = context.createPropertyDef(mapping), material = mapping.getMaterial();
          return material && (mappingDef.material = context.materialIndexMap.get(material)), mappingDef.variants = mapping.listVariants().map((variant) => variantIndexMap.get(variant)), mappingDef;
        });
        primDef.extensions = primDef.extensions || {}, primDef.extensions[KHR_MATERIALS_VARIANTS] = { mappings: mappingDefs };
      });
    }
    return jsonDoc.json.extensions = jsonDoc.json.extensions || {}, jsonDoc.json.extensions[KHR_MATERIALS_VARIANTS] = { variants: variantDefs }, this;
  }
}, { G: G2 } = TextureChannel, Volume = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_MATERIALS_VOLUME;
  init() {
    this.extensionName = KHR_MATERIALS_VOLUME, this.propertyType = "Volume", this.parentTypes = [PropertyType.MATERIAL];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      thicknessFactor: 0,
      thicknessTexture: null,
      thicknessTextureInfo: new TextureInfo(this.graph, "thicknessTexture"),
      attenuationDistance: 1 / 0,
      attenuationColor: [
        1,
        1,
        1
      ]
    });
  }
  /**********************************************************************************************
  * Thickness.
  */
  /**
  * Thickness of the volume beneath the surface in meters in the local coordinate system of the
  * node. If the value is 0 the material is thin-walled. Otherwise the material is a volume
  * boundary. The doubleSided property has no effect on volume boundaries.
  */
  getThicknessFactor() {
    return this.get("thicknessFactor");
  }
  /**
  * Thickness of the volume beneath the surface in meters in the local coordinate system of the
  * node. If the value is 0 the material is thin-walled. Otherwise the material is a volume
  * boundary. The doubleSided property has no effect on volume boundaries.
  */
  setThicknessFactor(factor) {
    return this.set("thicknessFactor", factor);
  }
  /**
  * Texture that defines the thickness, stored in the G channel. This will be multiplied by
  * thicknessFactor.
  */
  getThicknessTexture() {
    return this.getRef("thicknessTexture");
  }
  /**
  * Settings affecting the material's use of its thickness texture. If no texture is attached,
  * {@link TextureInfo} is `null`.
  */
  getThicknessTextureInfo() {
    return this.getRef("thicknessTexture") ? this.getRef("thicknessTextureInfo") : null;
  }
  /**
  * Texture that defines the thickness, stored in the G channel. This will be multiplied by
  * thicknessFactor.
  */
  setThicknessTexture(texture) {
    return this.setRef("thicknessTexture", texture, { channels: G2 });
  }
  /**********************************************************************************************
  * Attenuation.
  */
  /**
  * Density of the medium given as the average distance in meters that light travels in the
  * medium before interacting with a particle.
  */
  getAttenuationDistance() {
    return this.get("attenuationDistance");
  }
  /**
  * Density of the medium given as the average distance in meters that light travels in the
  * medium before interacting with a particle.
  */
  setAttenuationDistance(distance) {
    return this.set("attenuationDistance", distance);
  }
  /**
  * Color (linear) that white light turns into due to absorption when reaching the attenuation
  * distance.
  */
  getAttenuationColor() {
    return this.get("attenuationColor");
  }
  /**
  * Color (linear) that white light turns into due to absorption when reaching the attenuation
  * distance.
  */
  setAttenuationColor(color) {
    return this.set("attenuationColor", color);
  }
}, KHRMaterialsVolume = class extends Extension {
  static EXTENSION_NAME = KHR_MATERIALS_VOLUME;
  extensionName = KHR_MATERIALS_VOLUME;
  prereadTypes = [PropertyType.MESH];
  prewriteTypes = [PropertyType.MESH];
  /** Creates a new Volume property for use on a {@link Material}. */
  createVolume() {
    return new Volume(this.document.getGraph());
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(_context) {
    return this;
  }
  /** @hidden */
  preread(context) {
    let jsonDoc = context.jsonDoc, materialDefs = jsonDoc.json.materials || [], textureDefs = jsonDoc.json.textures || [];
    return materialDefs.forEach((materialDef, materialIndex) => {
      if (materialDef.extensions && materialDef.extensions.KHR_materials_volume) {
        let volume = this.createVolume();
        context.materials[materialIndex].setExtension(KHR_MATERIALS_VOLUME, volume);
        let volumeDef = materialDef.extensions[KHR_MATERIALS_VOLUME];
        if (volumeDef.extras && volume.setExtras(volumeDef.extras), volumeDef.thicknessFactor !== void 0 && volume.setThicknessFactor(volumeDef.thicknessFactor), volumeDef.attenuationDistance !== void 0 && volume.setAttenuationDistance(volumeDef.attenuationDistance), volumeDef.attenuationColor !== void 0 && volume.setAttenuationColor(volumeDef.attenuationColor), volumeDef.thicknessTexture !== void 0) {
          let textureInfoDef = volumeDef.thicknessTexture, texture = context.textures[textureDefs[textureInfoDef.index].source];
          volume.setThicknessTexture(texture), context.setTextureInfo(volume.getThicknessTextureInfo(), textureInfoDef);
        }
      }
    }), this;
  }
  /** @hidden */
  prewrite(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listMaterials().forEach((material) => {
      let volume = material.getExtension(KHR_MATERIALS_VOLUME);
      if (volume) {
        let materialIndex = context.materialIndexMap.get(material), materialDef = jsonDoc.json.materials[materialIndex], volumeDef = context.createPropertyDef(volume);
        if (materialDef.extensions = materialDef.extensions || {}, materialDef.extensions[KHR_MATERIALS_VOLUME] = volumeDef, volume.getThicknessFactor() > 0 && (volumeDef.thicknessFactor = volume.getThicknessFactor()), Number.isFinite(volume.getAttenuationDistance()) && (volumeDef.attenuationDistance = volume.getAttenuationDistance()), MathUtils.eq(volume.getAttenuationColor(), [
          1,
          1,
          1
        ]) || (volumeDef.attenuationColor = volume.getAttenuationColor()), volume.getThicknessTexture()) {
          let texture = volume.getThicknessTexture(), textureInfo = volume.getThicknessTextureInfo();
          volumeDef.thicknessTexture = context.createTextureInfoDef(texture, textureInfo);
        }
      }
    }), this;
  }
}, KHRMeshPrimitiveRestart = class extends Extension {
  extensionName = KHR_MESH_PRIMITIVE_RESTART;
  static EXTENSION_NAME = KHR_MESH_PRIMITIVE_RESTART;
  /** @hidden */
  read(_) {
    return this;
  }
  /** @hidden */
  write(_) {
    return this;
  }
}, KHRMeshQuantization = class extends Extension {
  extensionName = KHR_MESH_QUANTIZATION;
  static EXTENSION_NAME = KHR_MESH_QUANTIZATION;
  /** @hidden */
  read(_) {
    return this;
  }
  /** @hidden */
  write(_) {
    return this;
  }
}, Visibility = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_NODE_VISIBILITY;
  init() {
    this.extensionName = KHR_NODE_VISIBILITY, this.propertyType = "Visibility", this.parentTypes = [PropertyType.NODE];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), { visible: !0 });
  }
  /** Visibility of node and descendants. */
  getVisible() {
    return this.get("visible");
  }
  /** Visibility of node and descendants. */
  setVisible(visible) {
    return this.set("visible", visible);
  }
}, KHRNodeVisibility = class extends Extension {
  static EXTENSION_NAME = KHR_NODE_VISIBILITY;
  extensionName = KHR_NODE_VISIBILITY;
  /** Creates a new Visibility property for use on a {@link Node}. */
  createVisibility() {
    return new Visibility(this.document.getGraph());
  }
  /** @hidden */
  read(context) {
    return (context.jsonDoc.json.nodes || []).forEach((nodeDef, nodeIndex) => {
      if (nodeDef.extensions && nodeDef.extensions.KHR_node_visibility) {
        let visibility = this.createVisibility();
        context.nodes[nodeIndex].setExtension(KHR_NODE_VISIBILITY, visibility);
        let visibilityDef = nodeDef.extensions[KHR_NODE_VISIBILITY];
        visibilityDef.visible !== void 0 && visibility.setVisible(visibilityDef.visible);
      }
    }), this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    for (let node of this.document.getRoot().listNodes()) {
      let visibility = node.getExtension(KHR_NODE_VISIBILITY);
      if (!visibility) continue;
      let nodeIndex = context.nodeIndexMap.get(node), nodeDef = jsonDoc.json.nodes[nodeIndex];
      nodeDef.extensions = nodeDef.extensions || {}, nodeDef.extensions[KHR_NODE_VISIBILITY] = { visible: visibility.getVisible() };
    }
    return this;
  }
};
function isUncompressed(container) {
  return container.vkFormat > 0 && container.vkFormat <= 123;
}
function isUniversal(container) {
  let isBasisHDR = container.vkFormat === 1000066e3 && container.dataFormatDescriptor[0].colorModel === 167;
  return container.vkFormat === 0 || isBasisHDR;
}
var KTX2ImageUtils = class {
  match(array) {
    return array[0] === 171 && array[1] === 75 && array[2] === 84 && array[3] === 88 && array[4] === 32 && array[5] === 50 && array[6] === 48 && array[7] === 187 && array[8] === 13 && array[9] === 10 && array[10] === 26 && array[11] === 10;
  }
  getSize(array) {
    let container = read2(array);
    return [container.pixelWidth, container.pixelHeight];
  }
  getChannels(array) {
    let container = read2(array), dfd = container.dataFormatDescriptor[0];
    if (isUncompressed(container)) return dfd.samples.length;
    if (isUniversal(container)) switch (dfd.colorModel) {
      case 163:
        return dfd.samples.length === 2 && (dfd.samples[1].channelType & 15) === 15 ? 4 : 3;
      case 166:
        return (dfd.samples[0].channelType & 15) === 3 ? 4 : 3;
      default:
        throw new Error(`Unexpected KTX2 colorModel, "${dfd.colorModel}".`);
    }
    throw new Error(`Unexpected KTX2 vkFormat, "${container.vkFormat}".`);
  }
  getVRAMByteLength(array) {
    let container = read2(array), uncompressedBytes = 0;
    if (isUniversal(container)) {
      let hasAlpha = this.getChannels(array) > 3;
      for (let i = 0; i < container.levels.length; i++) {
        let level = container.levels[i];
        if (level.uncompressedByteLength) uncompressedBytes += level.uncompressedByteLength;
        else {
          let levelWidth = Math.max(1, Math.floor(container.pixelWidth / Math.pow(2, i))), levelHeight = Math.max(1, Math.floor(container.pixelHeight / Math.pow(2, i))), blockSize = hasAlpha ? 16 : 8;
          uncompressedBytes += levelWidth / 4 * (levelHeight / 4) * blockSize;
        }
      }
    } else for (let level of container.levels) container.supercompressionScheme === 0 ? uncompressedBytes += level.levelData.byteLength : uncompressedBytes += level.uncompressedByteLength;
    return uncompressedBytes;
  }
}, KHRTextureBasisu = class extends Extension {
  static EXTENSION_NAME = KHR_TEXTURE_BASISU;
  extensionName = KHR_TEXTURE_BASISU;
  /** @hidden */
  prereadTypes = [PropertyType.TEXTURE];
  /** @hidden */
  static register() {
    ImageUtils.registerFormat("image/ktx2", new KTX2ImageUtils());
  }
  /** @hidden */
  preread(context) {
    return context.jsonDoc.json.textures && context.jsonDoc.json.textures.forEach((textureDef) => {
      textureDef.extensions && textureDef.extensions.KHR_texture_basisu && (textureDef.source = textureDef.extensions[KHR_TEXTURE_BASISU].source);
    }), this;
  }
  /** @hidden */
  read(_context) {
    return this;
  }
  /** @hidden */
  write(context) {
    let jsonDoc = context.jsonDoc;
    return this.document.getRoot().listTextures().forEach((texture) => {
      if (texture.getMimeType() === "image/ktx2") {
        let imageIndex = context.imageIndexMap.get(texture);
        jsonDoc.json.textures.forEach((textureDef) => {
          textureDef.source === imageIndex && (textureDef.extensions = textureDef.extensions || {}, textureDef.extensions[KHR_TEXTURE_BASISU] = { source: textureDef.source }, delete textureDef.source);
        });
      }
    }), this;
  }
}, Transform = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_TEXTURE_TRANSFORM;
  init() {
    this.extensionName = KHR_TEXTURE_TRANSFORM, this.propertyType = "Transform", this.parentTypes = [PropertyType.TEXTURE_INFO];
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      offset: [0, 0],
      rotation: 0,
      scale: [1, 1],
      texCoord: null
    });
  }
  getOffset() {
    return this.get("offset");
  }
  setOffset(offset) {
    return this.set("offset", offset);
  }
  getRotation() {
    return this.get("rotation");
  }
  setRotation(rotation) {
    return this.set("rotation", rotation);
  }
  getScale() {
    return this.get("scale");
  }
  setScale(scale) {
    return this.set("scale", scale);
  }
  getTexCoord() {
    return this.get("texCoord");
  }
  setTexCoord(texCoord) {
    return this.set("texCoord", texCoord);
  }
}, KHRTextureTransform = class extends Extension {
  extensionName = KHR_TEXTURE_TRANSFORM;
  static EXTENSION_NAME = KHR_TEXTURE_TRANSFORM;
  /** Creates a new Transform property for use on a {@link TextureInfo}. */
  createTransform() {
    return new Transform(this.document.getGraph());
  }
  /** @hidden */
  read(context) {
    for (let [textureInfo, textureInfoDef] of Array.from(context.textureInfos.entries())) {
      if (!textureInfoDef.extensions || !textureInfoDef.extensions.KHR_texture_transform) continue;
      let transform = this.createTransform(), transformDef = textureInfoDef.extensions[KHR_TEXTURE_TRANSFORM];
      transformDef.offset !== void 0 && transform.setOffset(transformDef.offset), transformDef.rotation !== void 0 && transform.setRotation(transformDef.rotation), transformDef.scale !== void 0 && transform.setScale(transformDef.scale), transformDef.texCoord !== void 0 && transform.setTexCoord(transformDef.texCoord), textureInfo.setExtension(KHR_TEXTURE_TRANSFORM, transform);
    }
    return this;
  }
  /** @hidden */
  write(context) {
    let textureInfoEntries = Array.from(context.textureInfoDefMap.entries());
    for (let [textureInfo, textureInfoDef] of textureInfoEntries) {
      let transform = textureInfo.getExtension(KHR_TEXTURE_TRANSFORM);
      if (!transform) continue;
      textureInfoDef.extensions = textureInfoDef.extensions || {};
      let transformDef = {}, eq = MathUtils.eq;
      eq(transform.getOffset(), [0, 0]) || (transformDef.offset = transform.getOffset()), transform.getRotation() !== 0 && (transformDef.rotation = transform.getRotation()), eq(transform.getScale(), [1, 1]) || (transformDef.scale = transform.getScale()), transform.getTexCoord() != null && (transformDef.texCoord = transform.getTexCoord()), textureInfoDef.extensions[KHR_TEXTURE_TRANSFORM] = transformDef;
    }
    return this;
  }
}, PARENT_TYPES = [
  PropertyType.ROOT,
  PropertyType.SCENE,
  PropertyType.NODE,
  PropertyType.MESH,
  PropertyType.MATERIAL,
  PropertyType.TEXTURE,
  PropertyType.ANIMATION
], Packet = class extends ExtensionProperty {
  static EXTENSION_NAME = KHR_XMP_JSON_LD;
  init() {
    this.extensionName = KHR_XMP_JSON_LD, this.propertyType = "Packet", this.parentTypes = PARENT_TYPES;
  }
  getDefaults() {
    return Object.assign(super.getDefaults(), {
      context: {},
      properties: {}
    });
  }
  /**********************************************************************************************
  * Context.
  */
  /**
  * Returns the XMP context definition URL for the given term.
  * See: https://json-ld.org/spec/latest/json-ld/#the-context
  * @param term Case-sensitive term. Usually a concise, lowercase, alphanumeric identifier.
  */
  getContext() {
    return this.get("context");
  }
  /**
  * Sets the XMP context definition URL for the given term.
  * See: https://json-ld.org/spec/latest/json-ld/#the-context
  *
  * Example:
  *
  * ```typescript
  * packet.setContext({
  *   dc: 'http://purl.org/dc/elements/1.1/',
  *   model3d: 'https://schema.khronos.org/model3d/xsd/1.0/',
  * });
  * ```
  *
  * @param term Case-sensitive term. Usually a concise, lowercase, alphanumeric identifier.
  * @param definition URI for XMP namespace.
  */
  setContext(context) {
    return this.set("context", { ...context });
  }
  /**********************************************************************************************
  * Properties.
  */
  /**
  * Lists properties defined in this packet.
  *
  * Example:
  *
  * ```typescript
  * packet.listProperties(); // → ['dc:Language', 'dc:Creator', 'xmp:CreateDate']
  * ```
  */
  listProperties() {
    return Object.keys(this.get("properties"));
  }
  /**
  * Returns the value of a property, as a literal or JSONLD object.
  *
  * Example:
  *
  * ```typescript
  * packet.getProperty('dc:Creator'); // → {"@list": ["Acme, Inc."]}
  * packet.getProperty('dc:Title'); // → {"@type": "rdf:Alt", "rdf:_1": {"@language": "en-US", "@value": "Lamp"}}
  * packet.getProperty('xmp:CreateDate'); // → "2022-01-01"
  * ```
  */
  getProperty(name) {
    let properties = this.get("properties");
    return name in properties ? properties[name] : null;
  }
  /**
  * Sets the value of a property, as a literal or JSONLD object.
  *
  * Example:
  *
  * ```typescript
  * packet.setProperty('dc:Creator', {'@list': ['Acme, Inc.']});
  * packet.setProperty('dc:Title', {
  * 	'@type': 'rdf:Alt',
  * 	'rdf:_1': {'@language': 'en-US', '@value': 'Lamp'}
  * });
  * packet.setProperty('model3d:preferredSurfaces', {'@list': ['vertical']});
  * ```
  */
  setProperty(name, value) {
    this._assertContext(name);
    let properties = { ...this.get("properties") };
    return value ? properties[name] = value : delete properties[name], this.set("properties", properties);
  }
  /**********************************************************************************************
  * Serialize / Deserialize.
  */
  /**
  * Serializes the packet context and properties to a JSONLD object.
  */
  toJSONLD() {
    return {
      "@context": copyJSON(this.get("context")),
      ...copyJSON(this.get("properties"))
    };
  }
  /**
  * Deserializes a JSONLD packet, then overwrites existing context and properties with
  * the new values.
  */
  fromJSONLD(jsonld) {
    jsonld = copyJSON(jsonld);
    let context = jsonld["@context"];
    return context && this.set("context", context), delete jsonld["@context"], this.set("properties", jsonld);
  }
  /**********************************************************************************************
  * Validation.
  */
  /** @hidden */
  _assertContext(name) {
    if (!(name.split(":")[0] in this.get("context"))) throw new Error(`${KHR_XMP_JSON_LD}: Missing context for term, "${name}".`);
  }
};
function copyJSON(object) {
  return JSON.parse(JSON.stringify(object));
}
var KHRXMP = class extends Extension {
  extensionName = KHR_XMP_JSON_LD;
  static EXTENSION_NAME = KHR_XMP_JSON_LD;
  /** Creates a new XMP packet, to be linked with a {@link Document} or {@link Property Properties}. */
  createPacket() {
    return new Packet(this.document.getGraph());
  }
  /** Lists XMP packets currently defined in a {@link Document}. */
  listPackets() {
    return Array.from(this.properties);
  }
  /** @hidden */
  read(context) {
    let extensionDef = context.jsonDoc.json.extensions?.[KHR_XMP_JSON_LD];
    if (!extensionDef || !extensionDef.packets) return this;
    let json = context.jsonDoc.json, root = this.document.getRoot(), packets = extensionDef.packets.map((packetDef) => this.createPacket().fromJSONLD(packetDef)), defLists = [
      [json.asset],
      json.scenes,
      json.nodes,
      json.meshes,
      json.materials,
      json.images,
      json.animations
    ], propertyLists = [
      [root],
      root.listScenes(),
      root.listNodes(),
      root.listMeshes(),
      root.listMaterials(),
      root.listTextures(),
      root.listAnimations()
    ];
    for (let i = 0; i < defLists.length; i++) {
      let defs = defLists[i] || [];
      for (let j = 0; j < defs.length; j++) {
        let def = defs[j];
        if (def.extensions && def.extensions.KHR_xmp_json_ld) {
          let xmpDef = def.extensions[KHR_XMP_JSON_LD];
          propertyLists[i][j].setExtension(KHR_XMP_JSON_LD, packets[xmpDef.packet]);
        }
      }
    }
    return this;
  }
  /** @hidden */
  write(context) {
    let { json } = context.jsonDoc, packetDefs = [];
    for (let packet of this.properties) {
      packetDefs.push(packet.toJSONLD());
      for (let parent of packet.listParents()) {
        let parentDef;
        switch (parent.propertyType) {
          case PropertyType.ROOT:
            parentDef = json.asset;
            break;
          case PropertyType.SCENE:
            parentDef = json.scenes[context.sceneIndexMap.get(parent)];
            break;
          case PropertyType.NODE:
            parentDef = json.nodes[context.nodeIndexMap.get(parent)];
            break;
          case PropertyType.MESH:
            parentDef = json.meshes[context.meshIndexMap.get(parent)];
            break;
          case PropertyType.MATERIAL:
            parentDef = json.materials[context.materialIndexMap.get(parent)];
            break;
          case PropertyType.TEXTURE:
            parentDef = json.images[context.imageIndexMap.get(parent)];
            break;
          case PropertyType.ANIMATION:
            parentDef = json.animations[context.animationIndexMap.get(parent)];
            break;
          default:
            parentDef = null, this.document.getLogger().warn(`[${KHR_XMP_JSON_LD}]: Unsupported parent property, "${parent.propertyType}"`);
        }
        parentDef && (parentDef.extensions = parentDef.extensions || {}, parentDef.extensions[KHR_XMP_JSON_LD] = { packet: packetDefs.length - 1 });
      }
    }
    return packetDefs.length > 0 && (json.extensions = json.extensions || {}, json.extensions[KHR_XMP_JSON_LD] = { packets: packetDefs }), this;
  }
}, KHRONOS_EXTENSIONS = [
  KHRAccessorFloat16,
  KHRAccessorFloat64,
  KHRDracoMeshCompression,
  KHRLightsPunctual,
  KHRMaterialsAnisotropy,
  KHRMaterialsClearcoat,
  KHRMaterialsDiffuseTransmission,
  KHRMaterialsDispersion,
  KHRMaterialsEmissiveStrength,
  KHRMaterialsIOR,
  KHRMaterialsIridescence,
  KHRMaterialsPBRSpecularGlossiness,
  KHRMaterialsSpecular,
  KHRMaterialsSheen,
  KHRMaterialsTransmission,
  KHRMaterialsUnlit,
  KHRMaterialsVariants,
  KHRMaterialsVolume,
  KHRMeshPrimitiveRestart,
  KHRMeshQuantization,
  KHRNodeVisibility,
  KHRTextureBasisu,
  KHRTextureTransform,
  KHRXMP
], ALL_EXTENSIONS = [
  EXTMeshGPUInstancing,
  EXTMeshFeatures,
  EXTMeshoptCompression,
  EXTStructuralMetadata,
  EXTTextureAVIF,
  EXTTextureWebP,
  ...KHRONOS_EXTENSIONS
];

// node_modules/meshoptimizer/meshopt_encoder.js
var MeshoptEncoder = (function() {
  var wasm = "b9H79Tebbbe9ok9Geueu9Geub9Gbb9Gruuuuuuueu9Gvuuuuueu9Gduueu9Gluuuueu9Gvuuuuub9Gouuuuuub9Gluuuub9GiuuueuiE8AdilveoveovrrwrrrDDoDrbqqbelve9Weiiviebeoweuecj:Gdkr:PlCo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bb8F9TW79O9V9Wt9FW9U9J9V9KW9wWVtW949c919M9MWV9mW4W2be8A9TW79O9V9Wt9FW9U9J9V9KW9wWVtW949c919M9MWVbd8F9TW79O9V9Wt9FW9U9J9V9KW9wWVtW949c919M9MWV9c9V919U9KbiE9TW79O9V9Wt9FW9U9J9V9KW9wWVtW949wWV79P9V9UblY9TW79O9V9Wt9FW9U9J9V9KW69U9KW949c919M9MWVbv8E9TW79O9V9Wt9FW9U9J9V9KW69U9KW949c919M9MWV9c9V919U9Kbo8A9TW79O9V9Wt9FW9U9J9V9KW69U9KW949wWV79P9V9UbrE9TW79O9V9Wt9FW9U9J9V9KW69U9KW949tWG91W9U9JWbwa9TW79O9V9Wt9FW9U9J9V9KW69U9KW949tWG91W9U9JW9c9V919U9KbDL9TW79O9V9Wt9FW9U9J9V9KWS9P2tWV9p9JtbqK9TW79O9V9Wt9FW9U9J9V9KWS9P2tWV9r919HtbkL9TW79O9V9Wt9FW9U9J9V9KWS9P2tWVT949WbxY9TW79O9V9Wt9FW9U9J9V9KWS9P2tWVJ9V29VVbmE9TW79O9V9Wt9F9V9Wt9P9T9P96W9wWVtW94J9H9J9OWbza9TW79O9V9Wt9F9V9Wt9P9T9P96W9wWVtW94J9H9J9OW9ttV9P9WbHa9TW79O9V9Wt9F9V9Wt9P9T9P96W9wWVtW94SWt9J9O9sW9T9H9WbOK9TW79O9V9Wt9F79W9Ht9P9H29t9VVt9sW9T9H9WbAl79IV9RbXDwebcekdKYq:Nf8Adbk;wadhud9:8Jjjjjbc;qw9Rgr8KjjjjbcbhwdnaeTmbabcbyd;i:I:cjbaoaocb9iEgDc:GeV86bbarc;adfcbcjdz:xjjjb8AdnaiTmbarc;adfadalz:wjjjb8Akarc;abfalfcbcbcjdal9RalcFe0Ez:xjjjb8Aarc;abfarc;adfalz:wjjjb8Aar9cb83iUar9cb83i8War9cb83iyar9cb83iaar9cb83iKar9cb83izar9cb83iwar9cb83ibcj;abal9Uc;WFbGcjdalca0Ehqdnaicd6mbavcd9imbaDTmbadcefhkaqci2gxal2hmarc;alfclfhParc;qlfceVhsarc;qofclVhzcbhHincdhOcbhAdnavci6mbar9cb83i;Ooar9cb83i;Goar9cb83i;yoar9cb83i;qoadaHfgoybbhCcbhXincbhwcbhQdninaoalfhLaoybbgKaC7aQVhQawcP0meaLhoaKhCawcefgwaXfai6mbkkcbhCarc;qofhwincwhYcwh8AdnaQaC93gocFeGgEcs0mbclh8AaEci0mbcdcbaEEh8Akdnaocw4cFeGgEcs0mbclhYaEci0mbcdcbaEEhYkaYa8AfhEawydbh3cwhYcwh8Adnaocz4cFeGg5cs0mbclh8Aa5ci0mbcdcba5Eh8AkaEa3fhEdnaocFFFFb0mbclhYaocFFF8F0mbcbcdaocjjjw6EhYkawaEa8AfaYfBdbawclfhwaCcefgCcw9hmbkaLhoaKhCaXczfgXai6mbkcbhocehwazhQinawaoaQydbarc;qofaocdtfydb6EhoaQclfhQawcefgwcw9hmbkaoclthAcihOkcbhEarc;qlfcbcjdz:xjjjb8AarcbBd;ilar9cb83i;aladh8Eaqh8Fakh3inarc;qlfadaEaEcb9h9Ral2falz:wjjjb8Aaia8Faia8F6EhadnaqaiaE9RaEaqfai6EgKcsfc9WGgoaK9nmbarc;qofaKfcbaoaK9Rz:xjjjb8AkadaEal2fhhcbhginagaAVcl4hXarc;alfagcdtfh8JaHh8Kcbh8Lina8LaHfhwdndndndndndndnagPlbedibkaKTmvahawfhoarc;qlfawfRbbhQarc;qofhwaahCinawaoRbbgYaQ9RgQcetaQcKtc8F91786bbawcefhwaoalfhoaYhQaEaCcufgC9hmbxvkkaKTmla8Kc9:Ghoa8LcitcwGh8Aarc;qlfawceVfRbbcwtarc;qlfawc9:GfRbbVhQarc;qofhwaahCinawa3aofRbbcwta8EaofRbbVgYaQ9RgQcetaQcztc8F917cFFiGa8A486bbaoalfhoawcefhwaYhQaEaCcufgC9hmbxlkkasa8Kc98GgQfhoa3aQfhYarc;qlfawc98GgQfRbbhCcwhwinaoRbbawtaCVhCaocefhoawcwfgwca9hmbxdkkaKTmdxekaKTmea8Lcith5ahaQfh8AcbhLina8ARbbhQcwhoaYhwinawRbbaotaQVhQawcefhwaocwfgoca9hmbkarc;qofaLfaQaC7aX93a5486bbaYalfhYa8Aalfh8AaQhCaLcefgLaK9hmbkka8Jydbh8AcbhLarc;qofhoincdhQcbhwinaQaoawfRbbcb9hfhQawcefgwcz9hmbkclhCcbhwinaCaoawfRbbcd0fhCawcefgwcz9hmbkcwhYcbhwinaYaoawfRbbcP0fhYawcefgwcz9hmbkaQaCaQaC6EgwaYawaY6Egwczawcz6Ea8Afh8AaoczfhoaLczfgLaK6mbka8Ja8ABdbka8Kcefh8Ka8Lcefg8Lcl9hmbkagcefggaO9hmbka8Eamfh8Ea8Faxfh8Fa3amfh3aEaxfgEai6mbkcbhocehwaPhQinawaoaQydbarc;alfaocdtfydb6EhoaQclfhQaOawcefgw9hmbkaraHcd4faAcdVaoaocdSE86bbaHclfgHal6mbkkabaefhgabcefhoalcd4g8McbaDEhkadcefh8Narc;abfceVhecbhmdndninaiam9nmearc;qofcbcjdz:xjjjb8Aagao9Rak6mdadamal2gwfhxcbhHa8Nawfhzaocbakz:xjjjbg8Fakfh3aqaiam9Ramaqfai6Egscsfgocl4cifcd4hOaoc9WGg8JThPindndndndndndndndndndnaDTmbaraHcd4fRbbgQciGPlbedlbkasTmdaxaHfhoarc;abfaHfRbbhQarc;qofhwashCinawaoRbbgYaQ9RgQcetaQcKtc8F91786bbawcefhwaoalfhoaYhQaCcufgCmbxikkasTmiaHcitcwGh8Aarc;abfaHceVfRbbcwtarc;abfaHc9:GgofRbbVhQaxaofhoarc;qofhwashCinawao8VbbgYaQ9RgQcetaQcztc8F917cFFiGa8A486bbawcefhwaoalfhoaYhQaCcufgCmbxikkaeaHc98Gg8Afhoaza8AfhYarc;abfa8AfRbbhCcwhwinaoRbbawtaCVhCaocefhoawcwfgwca9hmbkasTmdaQcl4hKaHcitcKGhEaxa8Afh8AcbhLina8ARbbhQcwhoaYhwinawRbbaotaQVhQawcefhwaocwfgoca9hmbkarc;qofaLfaQaC7aK93aE486bbaYalfhYa8Aalfh8AaQhCaLcefgLas9hmbkkaDmbcbhoxlka8JTmbcbhodninarc;qofaofgwcwf8Pibaw8Pib:e9qTmeaoczfgoa8J9pmdxbkkdnavmbcehoxikcbh8AaOhLaOhKinarc;qofa8Afgocwf8Pibhyao8Pibh8PcdhQcbhwinaQaoawfRbbcb9hfhQawcefgwcz9hmbkclhCcbhwinaCaoawfRbbcd0fhCawcefgwcz9hmbkcwhYcbhwinaYaoawfRbbcP0fhYawcefgwcz9hmbkaQaCaQaC6EgoaYaoaY6Egoczaocz6EaKfhKaocucbaya8P:e9cb9sEgwaoaw6EaLfhLa8Aczfg8Aa8J9pmdxbkka8FaHcd4fgoaoRbbcdaHcetcoGtV86bbxikdnaLas6mbaKas6mba8FaHcd4fgoaoRbbciaHcetcoGtV86bbaga39Ras6mra3arc;qofasz:wjjjbasfh3xikaLaK9phoka8FaHcd4fgwawRbbaoaHcetcoGtV86bbkaga39RaO6mla3cbaOz:xjjjbgaaOfhKdndna8JmbaPhoxekdnagaK9RcK9pmbaPhoxekaocdtc:q:G:cjbfcj:G:cjbaDEg3ydxghcetc;:FFFeGhAcuhEcuahtcu7cFeGh8Ecbh8Karc;qofhQinarc;qofa8KfhXczh8AdndndnahPDbeeeeeeedekcucbaXcwf8PibaX8Pib:e9cb9sEh8AxekcbhoaAh8Aina8Aa8EaQaofRbb9nfh8Aaocefgocz9hmbkkcih5cbhYinczhwdndndna3aYcdtfydbgLPDbeeeeeeedekcucbaXcwf8PibaX8Pib:e9cb9sEhwxekaLcetc;:FFFeGhwcuaLtcu7cFeGhCcbhoinawaCaQaofRbb9nfhwaocefgocz9hmbkkdndnawa8A6mbaLaE9hmeawa8A9hmea3a5cdtfydbcwSmekaYh5awh8AkaYcefgYci9hmbkaaa8Kco4fgoaoRbba5a8Kci4coGtV86bbdndndna3a5cdtfydbgEPDdbbbbbbbebkdncwaE9Tg5TmbcuaEtcu7hwdndnaEceSmbcbh8LaQhXinaXhoa5hYcbhCinaoRbbg8AawcFeGgLa8AaL6EaCaEtVhCaocefhoaYcufgYmbkaKaC86bbaXa5fhXaKcefhKa8La5fg8Lcz6mbxdkkcbh8LaQhXinaXhoa5hYcbhCinaoRbbg8AawcFeGgLa8AaL6EaCcetVhCaocefhoaYcufgYmbkaKaC:T9cFe:d9c:c:qj:bw9:9c:q;c1:I1e:d9c:b:c:e1z9:9ca188bbaXa5fhXaKcefhKa8La5fg8Lcz6mbkkcbhoinaKaQaofRbbgC86bbaKaCawcFeG9pfhKaocefgocz9hmbxikkdnaEceSmbinaKcb86bbaKcefhKxbkkinaKcb86bbaKcefhKxbkkaKaX8Pbw83bwaKaX8Pbb83bbaKczfhKka8Kczfg8Ka8J9pgomeaQczfhQagaK9RcK9pmbkkaoTmlaKh3aKTmlkaHcefgHal9hmbkarc;abfaxascufal2falz:wjjjb8Aasamfhma3hoa3mbkcbhwxdkdnagao9RakalfgwcKcaaDEgQawaQ0EgC9pmbcbhwxdkdnawaQ9pmbaocbaCaw9Rgwz:xjjjbawfhokaoarc;adfalz:wjjjbalfhodnaDTmbaoara8Mz:wjjjba8Mfhokaoab9Rhwxekcbhwkarc;qwf8Kjjjjbawk5babaeadaialcdcbyd;i:I:cjbz:bjjjbk9reduaecd4gdaefgicaaica0Ecj;abae9Uc;WFbGcjdaeca0Egicl4cifcd4aifae2adfabaifcufai9U2fcefkmbcbabBd;i:I:cjbk;HPeLu8Jjjjjbc;ae9Rgl8Kjjjjbcbhvdnaeaici9UgocHf6mbabcbyd;m:I:cjbgrc;GeV86bbalc;abfcFecjez:xjjjb8Aal9cu83iUal9cu83i8Wal9cu83iyal9cu83iaal9cu83iKal9cu83izal9cu83iwal9cu83ibabaefc9WfhwabcefgDaofhednaiTmbcmcsarcb9kgqEhkcbhxcbhmcbhPcbhscbhzindnaeaw9nmbcbhvxikazcufhvadaPcdtfgHydbhOaHcwfydbhAaHclfydbhCcbhXdndndninalc;abfavcsGcitfgoydlhQdndndnaoydbgoaO9hmbaQaCSmekdnaoaC9hmbaQaA9hmbaXcefhXxekaoaA9hmeaQaO9hmeaXcdfhXkaXc870mdascufhvaHaXcdtgAcxGgoyd:4:G:cjbcdtfydbhQaHaoyd:0:G:cjbcdtfydbhCaHaoyd:W:G:cjbcdtfydbhOcbhodnindnalavcsGcdtfydbaQ9hmbaohXxdkcuhXavcufhvaocefgocz9hmbkkaxaQaxSgvaXce9iaXak9oVgoGfhxdndndncbcsavEaXaoEgvcs9hmbarce9imbaQaQamaQcefamSgvEgmcefSmecmcsavEhvkaDavaAc;WeGV86bbavcs9hmeaQam9Rgvcetavc8F917hvinaecbcjeavcje6EavcFbGV86bbaecefheavcr4gvmbkaQhmxvkcPhvaDaAcPV86bbaQhmkavTmiavak9omicdhocehXazhAxlkavcufhvaXclfgXc;ab9hmbkkdnaHcecdcbaAaxSEaCaxSEcdtgvyd:W:G:cjbcdtfydbgOTaHavyd:0:G:cjbcdtfydbgCceSGaHavyd:4:G:cjbcdtfydbgQcdSGaxcb9hGaqGgLce9hmbal9cu83iUal9cu83i8Wal9cu83iyal9cu83iaal9cu83iKal9cu83izal9cu83iwal9cu83ibcbhxkcbhXascufgvhodnindnalaocsGcdtfydbaC9hmbaXhAxdkcuhAaocufhoaXcefgXcz9hmbkkcbhodnindnalavcsGcdtfydbaQ9hmbaohXxdkcuhXavcufhvaocefgocz9hmbkkaxaOaxSgKfhHdndnaAcm0mbaAcefhAxekcbcsaCaHSgvEhAaHavfhHkdndnaXcm0mbaXcefhXxekcbcsaQaHSgvEhXaHavfhHkc9:cuaKEhYcbhvaXaAcltVg8AcFeGhodndndninavc;q:G:cjbfRbbaoSmeavcefgvcz9hmbxdkkaLaOax9havcm0VVmbaDavc;WeV86bbxekaDaY86bbaea8A86bbaecefhekdnaKmbaOam9Rgvcetavc8F917hvinaecbcjeavcje6EavcFbGV86bbaecefheavcr4gvmbkaOhmkdnaAcs9hmbaCam9Rgvcetavc8F917hvinaecbcjeavcje6EavcFbGV86bbaecefheavcr4gvmbkaChmkdnaXcs9hmbaQam9Rgvcetavc8F917hvinaecbcjeavcje6EavcFbGV86bbaecefheavcr4gvmbkaQhmkalascdtfaOBdbascefcsGhvdndnaAPzbeeeeeeeeeeeeeebekalavcdtfaCBdbascdfcsGhvkdndnaXPzbeeeeeeeeeeeeeebekalavcdtfaQBdbavcefcsGhvkcihoalc;abfazcitfgXaOBdlaXaCBdbazcefcsGhAcdhXavhsaHhxxekcdhoalascdtfaQBdbcehXascefcsGhsazhAkalc;abfaAcitfgvaCBdlavaQBdbalc;abfazaXfcsGcitfgvaQBdlavaOBdbaDcefhDazaofcsGhzaPcifgPai6mbkkdnaeaw9nmbcbhvxekcbhvinaeavfavc;q:G:cjbfRbb86bbavcefgvcz9hmbkaeab9Ravfhvkalc;aef8KjjjjbavkZeeucbhddninadcefgdc8F0meaeceadt0mbkkadcrfcFeGcr9Uci2cdfabci9U2cHfkmbcbabBd;m:I:cjbk:zderu8Jjjjjbcz9Rhlcbhvdnaeaicvf6mbabcbRb;m:I:cjbc;qeV86bbal9cb83iwabcefhvabaefc98fhodnaiTmbcbhecbhrcbhwindnavao6mbcbskadawcdtfydbgDalcwfaraDae9Rgeaec8F91ge7ae9Rc507grcdtfgqydb9Rgec8E91c9:Gaecdt7arVheinavcbcjeaecje6EaecFbGV86bbavcefhvaecr4gembkaqaDBdbaDheawcefgwai9hmbkkdnavao9nmbcbskavcbBbbavab9RclfhvkavkBeeucbhddninadcefgdc8F0meaeceadt0mbkkabadcwfcFeGcr9U2cvfk:dvli99dui99ludnaeTmbcuadcetcuftcu7:Zhvdndncuaicuftcu7:ZgoJbbbZMgr:lJbbb9p9DTmbar:Ohwxekcjjjj94hwkcbhicbhDinalclfIdbgrJbbbbJbbjZalIdbgq:lar:lMalcwfIdbgk:lMgr:varJbbbb9BEgrNhxaqarNhralcxfIdbhqdndnakJbbbb9GTmbaxhkxekJbbjZar:l:tgkak:maxJbbbb9GEhkJbbjZax:l:tgxax:marJbbbb9GEhrkdndnaqJbbj:;aqJbbj:;9GEgxJbbjZaxJbbjZ9FEavNJbbbZJbbb:;aqJbbbb9GEMgq:lJbbb9p9DTmbaq:Ohmxekcjjjj94hmkdndnakJbbj:;akJbbj:;9GEgqJbbjZaqJbbjZ9FEaoNJbbbZJbbb:;akJbbbb9GEMgq:lJbbb9p9DTmbaq:OhPxekcjjjj94hPkdndnarJbbj:;arJbbj:;9GEgqJbbjZaqJbbjZ9FEaoNJbbbZJbbb:;arJbbbb9GEMgr:lJbbb9p9DTmbar:Ohsxekcjjjj94hskdndnadcl9hmbabaDfgzas86bbazcifam86bbazcdfaw86bbazcefaP86bbxekabaifgzas87ebazcofam87ebazclfaw87ebazcdfaP87ebkaicwfhiaDclfhDalczfhlaecufgembkkk;hlld99eud99eudnaeTmbdndncuaicuftcu7:ZgvJbbbZMgo:lJbbb9p9DTmbao:Ohixekcjjjj94hikaic;8FiGhrinabcofcicdalclfIdb:lalIdb:l9EgialcwfIdb:lalaicdtfIdb:l9EEgialcxfIdb:lalaicdtfIdb:l9EEgiarV87ebdndnJbbj:;JbbjZalaicdtfIdbJbbbb9DEgoalaicd7cdtfIdbJ;Zl:1ZNNgwJbbj:;awJbbj:;9GEgDJbbjZaDJbbjZ9FEavNJbbbZJbbb:;awJbbbb9GEMgw:lJbbb9p9DTmbaw:Ohqxekcjjjj94hqkabcdfaq87ebdndnalaicefciGcdtfIdbJ;Zl:1ZNaoNgwJbbj:;awJbbj:;9GEgDJbbjZaDJbbjZ9FEavNJbbbZJbbb:;awJbbbb9GEMgw:lJbbb9p9DTmbaw:Ohqxekcjjjj94hqkabaq87ebdndnaoalaicufciGcdtfIdbJ;Zl:1ZNNgoJbbj:;aoJbbj:;9GEgwJbbjZawJbbjZ9FEavNJbbbZJbbb:;aoJbbbb9GEMgo:lJbbb9p9DTmbao:Ohixekcjjjj94hikabclfai87ebabcwfhbalczfhlaecufgembkkk;uvdDue998Jjjjjbcjd9Rgo8Kjjjjbdndndnadcd4grTmbc:CucbavEhwaohdarhDinadawBdbadclfhdaDcufgDmbkavcd9hmbaeTmbarcdthqcbhkalhxinaohdaxhDarhwinadadydbgmaDydbcL4cFeGc:cufgPamaP9kEBdbaDclfhDadclfhdawcufgwmbkaxaqfhxakcefgkae9hmbxdkkaeTmekarcdthxavce9hhqcbhkindndndnaqmbarTmdc:CuhwalhdarhDinawadydbcL4cFeGc:cufgmawam9kEhwadclfhdaDcufgDmbxdkkdndndndnavPleddbdkarTmlaohdalhDarhwinadcbaDydbcL4cFeGgmc:cufgPaPam0EBdbadclfhdaDclfhDawcufgwmbxikkarTmicbhdarhDindnaladfIdbgsJbbbb9Bmbaoadfas:8cL4cFeGgwc8Aawc8A0Ec:cufBdbkadclfhdaDcufgDmbxdkkarTmdkc:CuhwkcbhdarhminawhDdnavceSmbaoadfydbhDkdndnaladfIdbgscjjj;8iaDai9RcefgPcLt9R::NJbbbZJbbb:;asJbbbb9GEMgs:lJbbb9p9DTmbas:OhDxekcjjjj94hDkabadfaDcFFFiaDcFFFi9iEcFFFrGaPcKtVBdbadclfhdamcufgmmbkkabaxfhbalaxfhlakcefgkae9hmbkkaocjdf8Kjjjjbk:Olveue99iue99iudnaeTmbceaicufthvcuaitcu7:Zhocbhradcl9hhwcbhDindndnalcwfIdbgqJbbbbaqJbbbb9GEgqJbbjZaqJbbjZ9FEaoNJbbbZMgq:lJbbb9p9DTmbaq:Ohixekcjjjj94hikdndnalIdbgqJbbbbaqJbbbb9GEgqJbbjZaqJbbjZ9FEaoNJbbbZMgq:lJbbb9p9DTmbaq:Ohdxekcjjjj94hdkadai9Rcd9TgkaifhidndnalclfIdbgqJbbbbaqJbbbb9GEgqJbbjZaqJbbjZ9FEaoNJbbbZMgq:lJbbb9p9DTmbaq:Ohdxekcjjjj94hdkadai9Rcd9ThddndnalcxfIdbgqJbbbbaqJbbbb9GEgqJbbjZaqJbbjZ9FEaoNJbbbZMgq:lJbbb9p9DTmbaq:Ohxxekcjjjj94hxkadaifhiaxce91avVhxdndnawmbabaDfgmai86bbamcifax86bbamcdfad86bbamcefak86bbxekabarfgmai87ebamcofax87ebamclfad87ebamcdfak87ebkarcwfhraDclfhDalczfhlaecufgembkkk;mqdQui998Jjjjjbc:qd9Rgv8Kjjjjbavc:Sefcbc;Kbz:xjjjb8AdnadTmbaiTmbdndnabaeSmbaehoxekavcuadcdtgradcFFFFi0Ecbyd;q:I:cjbHjjjjbbgoBd:SeavceBd:mdaoaearz:wjjjb8AkavcbBd:Oeav9cb83i:Geavc:Gefaoadaiavc:Sefz:pjjjbavyd:Gehwadci9UgDcbyd;q:I:cjbHjjjjbbheavc:Sefavyd:mdgqcdtfaeBdbavaqcefgrBd:mdaecbaDz:xjjjbhkavc:SefarcdtfcuaicdtaicFFFFi0Ecbyd;q:I:cjbHjjjjbbgxBdbavaqcdfgmBd:mdalc;ebfhPawheaxhrinaralIdbaPaeydbgscwascw6EcdtfIdbMUdbaeclfhearclfhraicufgimbkavc:SefamcdtfcuaDcdtadcFFFF970Ecbyd;q:I:cjbHjjjjbbgmBdbdnadci6mbaoheamhraDhiinaraxaeydbcdtfIdbaxaeclfydbcdtfIdbMaxaecwfydbcdtfIdbMUdbaecxfhearclfhraicufgimbkkaqcifhzalc;ebfhHavc;qbfhOavheavyd:KehAavyd:OehCcbhscbhrcbhXcehQinaehLaoarcx2fgKydbhPaKclfydbhdabaXcx2fgecwfaKcwfydbgYBdbaeclfadBdbaeaPBdbakarfce86bbaOaYBdwaOadBdlaOaPBdbamarcdtfcbBdbcih8AdnasTmbaLhiinaOa8AcdtfaiydbgeBdba8AaeaY9haeaP9haead9hGGfh8AaiclfhiascufgsmbkkaXcefhXcbhsinaCaAaKascdtfydbcdtgifydbcdtfgYheawaifgdydbgPhidnaPTmbdninaeydbarSmeaeclfheaicufgiTmdxbkkaeaYaPcdtfc98fydbBdbadadydbcufBdbkascefgsci9hmbkdndndna8ATmbcuhrJbbbbhEcbhdavyd:KehYavyd:OehKindnawaOadcdtfydbcdtgsfydbgeTmbaxasfgiIdbh3aialcuadadcs0EcdtfclfIdbaHaecwaecw6EcdtfIdbMg5Udba5a3:th5aecdthiaKaYasfydbcdtfheinamaeydbgscdtfgPa5aPIdbMg3Udba3aEaEa39DgPEhEasaraPEhraeclfheaic98fgimbkkadcefgda8A9hmbkarcu9hmekaQaD9pmeindnakaQfRbbmbaQhrxdkaDaQcefgQ9hmbxdkka8Acza8Acz6EhsaOheaLhOarcu9hmekkazTmbaqcdtavc:Seffcwfheinaeydbcbyd;u:I:cjbH:bjjjbbaec98fheazcufgzmbkkavc:qdf8Kjjjjbk:0leoucuaicdtgvaicFFFFi0Egocbyd;q:I:cjbHjjjjbbhralalyd9GgwcdtfarBdbalawcefBd9GabarBdbaocbyd;q:I:cjbHjjjjbbhralalyd9GgocdtfarBdbalaocefBd9GabarBdlcuadcdtadcFFFFi0Ecbyd;q:I:cjbHjjjjbbhralalyd9GgocdtfarBdbalaocefBd9GabarBdwabydbcbavz:xjjjb8AabydbhraehladhvinaralydbcdtfgoaoydbcefBdbalclfhlavcufgvmbkcbhvabydlglhoarhwaihDinaoavBdbaoclfhoawydbavfhvawclfhwaDcufgDmbkadci9Uhqdnadcd9nmbabydwhocbhvinaecwfydbhwaeclfydbhDalaeydbcdtfgbabydbgbcefBdbaoabcdtfavBdbalaDcdtfgDaDydbgDcefBdbaoaDcdtfavBdbalawcdtfgwawydbgwcefBdbaoawcdtfavBdbaecxfheaqavcefgv9hmbkkinalalydbarydb9RBdbarclfhralclfhlaicufgimbkkQbabaeadaic;G:G:cjbz:ojjjbkQbabaeadaic;i:H:cjbz:ojjjbk9DeeuabcFeaicdtz:xjjjbhlcbhbdnadTmbindnalaeydbcdtfgiydbcu9hmbaiabBdbabcefhbkaeclfheadcufgdmbkkabk:3vioud9:du8Jjjjjbc;Wa9Rgl8Kjjjjbcbhvalcxfcbc;Kbz:xjjjb8AalcuadcitgoadcFFFFe0Ecbyd;q:I:cjbHjjjjbbgrBdxalceBd2araeadaicezNjjjbalcuaoadcjjjjoGEcbyd;q:I:cjbHjjjjbbgwBdzadcdthednadTmbabhiinaiavBdbaiclfhiadavcefgv9hmbkkawaefhDalabBdwalawBdl9cbhqindnadTmbaq9cq9:hkarhvaDhiadheinaiav8Pibak1:NcFrG87ebavcwfhvaicdfhiaecufgembkkalclfaq:NceGcdtfydbhxalclfaq9ce98gq:NceGcdtfydbhmalc;Wbfcbcjaz:xjjjb8AaDhvadhidnadTmbinalc;Wbfav8VebcdtfgeaeydbcefBdbavcdfhvaicufgimbkkcbhvcbhiinalc;WbfavfgeydbhoaeaiBdbaoaifhiavclfgvcja9hmbkadhvdndnadTmbinalc;WbfaDamydbgicetf8VebcdtfgeaeydbgecefBdbaxaecdtfaiBdbamclfhmavcufgvmbkaq9cv9smdcbhvinabawydbcdtfavBdbawclfhwadavcefgv9hmbxdkkaq9cv9smekkcwhvcbhiinalcxfavfc98fydbcbyd;u:I:cjbH:bjjjbbaiceGheclhvcehiaeTmbkalc;Waf8Kjjjjbk:Awliuo99iud9:cbhv8Jjjjjbca9Rgocbyd:4:I:cjbBdKaocb8Pd:W:I:cjb83izaocbyd;e:I:cjbBdwaocb8Pd:8:I:cjb83ibaicd4hrdndnadmbJFFuFhwJFFuuhDJFFuuhqJFFuFhkJFFuuhxJFFuFhmxekarcdthPaehsincbhiinaoczfaifgzasaifIdbgwazIdbgDaDaw9EEUdbaoaifgzawazIdbgDaDaw9DEUdbaiclfgicx9hmbkasaPfhsavcefgvad9hmbkaoIdKhDaoIdwhwaoIdChqaoIdlhkaoIdzhxaoIdbhmkdnadTmbJbbbbJbFu9hJbbbbamax:tgmamJbbbb9DEgmakaq:tgkakam9DEgkawaD:tgwawak9DEgw:vawJbbbb9BEhwdnalmbarcdthoindndnaeclfIdbaq:tawNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikai:S9cC:ghHdndnaeIdbax:tawNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikaHai:S:ehHdndnaecwfIdbaD:tawNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikabaHai:T9cy:g:e83ibaeaofheabcwfhbadcufgdmbxdkkarcdthoindndnaeIdbax:tawNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikai:SgH9ca:gaH9cz:g9cjjj;4s:d:eaH9cFe:d:e9cF:bj;4:pj;ar:d9c:bd9:9c:p;G:d;4j:E;ar:d9cH9:9c;d;H:W:y:m:g;d;Hb:d9cv9:9c;j:KM;j:KM;j:Kd:dhOdndnaeclfIdbaq:tawNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikai:SgH9ca:gaH9cz:g9cjjj;4s:d:eaH9cFe:d:e9cF:bj;4:pj;ar:d9c:bd9:9c:p;G:d;4j:E;ar:d9cH9:9c;d;H:W:y:m:g;d;Hb:d9cq9:9cM;j:KM;j:KM;jl:daO:ehOdndnaecwfIdbaD:tawNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikabaOai:SgH9ca:gaH9cz:g9cjjj;4s:d:eaH9cFe:d:e9cF:bj;4:pj;ar:d9c:bd9:9c:p;G:d;4j:E;ar:d9cH9:9c;d;H:W:y:m:g;d;Hb:d9cC9:9c:KM;j:KM;j:KMD:d:e83ibaeaofheabcwfhbadcufgdmbkkk9teiucbcbyd;y:I:cjbgeabcifc98GfgbBd;y:I:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;LeeeudndnaeabVciGTmbabhixekdndnadcz9pmbabhixekabhiinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaeczfheaiczfhiadc9Wfgdcs0mbkkadcl6mbinaiaeydbBdbaeclfheaiclfhiadc98fgdci0mbkkdnadTmbinaiaeRbb86bbaicefhiaecefheadcufgdmbkkabk;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabk9teiucbcbyd;y:I:cjbgeabcrfc94GfgbBd;y:I:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikTeeucbabcbyd;y:I:cjbge9Rcifc98GaefgbBd;y:I:cjbdnabZbcztge9nmbabae9RcFFifcz4nb8Akkk;Sddbcj:Gdk;idbbbbdbbblbbbwbbbbbbbebbbdbbblbbbwbbbbbbbbbbbbbbbbbbbebbbdbbbbbbbebbbbbbbbbbbbbbbb4:h9w9N94:P:gW:j9O:ye9Pbbbbbb:l29hZ;69:9kZ;N;76Z;rg97Z;z;o9xZ8J;B85Z;:;u9yZ;b;k9HZ:2;Z9DZ9e:l9mZ59A8KZ:r;T3Z:A:zYZ79OHZ;j4::8::Y:D9V8:bbbb9s:49:Z8R:hBZ9M9M;M8:L;z;o8:;8:PG89q;x:J878R:hQ8::M:B;e87bbbbbbjZbbjZbbjZ:E;V;N8::Y:DsZ9i;H;68:xd;R8:;h0838:;W:NoZbbbb:WV9O8:uf888:9i;H;68:9c9G;L89;n;m9m89;D8Ko8:bbbbf:8tZ9m836ZS:2AZL;zPZZ818EZ9e:lxZ;U98F8:819E;68:FFuuFFuuFFuuFFuFFFuFFFuFbc;i:IdkCebbbebbbebbbdbbb9G:rbb", wasmpack = new Uint8Array([
    32,
    0,
    65,
    2,
    1,
    106,
    34,
    33,
    3,
    128,
    11,
    4,
    13,
    64,
    6,
    253,
    10,
    7,
    15,
    116,
    127,
    5,
    8,
    12,
    40,
    16,
    19,
    54,
    20,
    9,
    27,
    255,
    113,
    17,
    42,
    67,
    24,
    23,
    146,
    148,
    18,
    14,
    22,
    45,
    70,
    69,
    56,
    114,
    101,
    21,
    25,
    63,
    75,
    136,
    108,
    28,
    118,
    29,
    73,
    115
  ]);
  if (typeof WebAssembly != "object")
    return {
      supported: !1
    };
  var instance, ready = WebAssembly.instantiate(unpack(wasm), {}).then(function(result) {
    instance = result.instance, instance.exports.__wasm_call_ctors(), instance.exports.meshopt_encodeVertexVersion(1), instance.exports.meshopt_encodeIndexVersion(1);
  });
  function unpack(data) {
    for (var result = new Uint8Array(data.length), i = 0; i < data.length; ++i) {
      var ch = data.charCodeAt(i);
      result[i] = ch > 96 ? ch - 97 : ch > 64 ? ch - 39 : ch + 4;
    }
    for (var write = 0, i = 0; i < data.length; ++i)
      result[write++] = result[i] < 60 ? wasmpack[result[i]] : (result[i] - 60) * 64 + result[++i];
    return result.buffer.slice(0, write);
  }
  function assert(cond) {
    if (!cond)
      throw new Error("Assertion failed");
  }
  function bytes2(view) {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  function reorder(fun, indices, vertices, optf) {
    var sbrk = instance.exports.sbrk, ip = sbrk(indices.length * 4), rp = sbrk(vertices * 4), heap = new Uint8Array(instance.exports.memory.buffer), indices8 = bytes2(indices);
    heap.set(indices8, ip), optf && optf(ip, ip, indices.length, vertices);
    var unique = fun(rp, ip, indices.length, vertices);
    heap = new Uint8Array(instance.exports.memory.buffer);
    var remap = new Uint32Array(vertices);
    new Uint8Array(remap.buffer).set(heap.subarray(rp, rp + vertices * 4)), indices8.set(heap.subarray(ip, ip + indices.length * 4)), sbrk(ip - sbrk(0));
    for (var i = 0; i < indices.length; ++i) indices[i] = remap[indices[i]];
    return [remap, unique];
  }
  function spatialsort(fun, positions, count, stride) {
    var sbrk = instance.exports.sbrk, ip = sbrk(count * 4), sp = sbrk(count * stride), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(positions), sp), fun(ip, sp, count, stride), heap = new Uint8Array(instance.exports.memory.buffer);
    var remap = new Uint32Array(count);
    return new Uint8Array(remap.buffer).set(heap.subarray(ip, ip + count * 4)), sbrk(ip - sbrk(0)), remap;
  }
  function encode(fun, bound, source, count, size, level, version) {
    var sbrk = instance.exports.sbrk, tp = sbrk(bound), sp = sbrk(count * size), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(source), sp);
    var res = fun(tp, bound, sp, count, size, level, version), target = new Uint8Array(res);
    return target.set(heap.subarray(tp, tp + res)), sbrk(tp - sbrk(0)), target;
  }
  function maxindex(source) {
    for (var result = 0, i = 0; i < source.length; ++i) {
      var index = source[i];
      result = result < index ? index : result;
    }
    return result;
  }
  function index32(source, size) {
    if (assert(size == 2 || size == 4), size == 4)
      return new Uint32Array(source.buffer, source.byteOffset, source.byteLength / 4);
    var view = new Uint16Array(source.buffer, source.byteOffset, source.byteLength / 2);
    return new Uint32Array(view);
  }
  function filter(fun, source, count, stride, bits, insize, mode) {
    var sbrk = instance.exports.sbrk, tp = sbrk(count * stride), sp = sbrk(count * insize), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(source), sp), fun(tp, count, stride, bits, sp, mode);
    var target = new Uint8Array(count * stride);
    return target.set(heap.subarray(tp, tp + count * stride)), sbrk(tp - sbrk(0)), target;
  }
  return {
    ready,
    supported: !0,
    reorderMesh: function(indices, triangles2, optsize) {
      assert(indices instanceof Uint32Array || indices instanceof Int32Array), assert(!triangles2 || indices.length % 3 == 0);
      var optf = triangles2 ? optsize ? instance.exports.meshopt_optimizeVertexCacheStrip : instance.exports.meshopt_optimizeVertexCache : void 0;
      return reorder(instance.exports.meshopt_optimizeVertexFetchRemap, indices, maxindex(indices) + 1, optf);
    },
    reorderPoints: function(positions, positions_stride) {
      return assert(positions instanceof Float32Array), assert(positions.length % positions_stride == 0), assert(positions_stride >= 3), spatialsort(instance.exports.meshopt_spatialSortRemap, positions, positions.length / positions_stride, positions_stride * 4);
    },
    encodeVertexBuffer: function(source, count, size) {
      assert(size > 0 && size <= 256), assert(size % 4 == 0);
      var bound = instance.exports.meshopt_encodeVertexBufferBound(count, size);
      return encode(instance.exports.meshopt_encodeVertexBuffer, bound, source, count, size);
    },
    encodeVertexBufferLevel: function(source, count, size, level, version) {
      assert(size > 0 && size <= 256), assert(size % 4 == 0), assert(level >= 0 && level <= 3), assert(version === void 0 || version == 0 || version == 1);
      var bound = instance.exports.meshopt_encodeVertexBufferBound(count, size);
      return encode(instance.exports.meshopt_encodeVertexBufferLevel, bound, source, count, size, level, version === void 0 ? -1 : version);
    },
    encodeIndexBuffer: function(source, count, size) {
      assert(size == 2 || size == 4), assert(count % 3 == 0);
      var indices = index32(source, size), bound = instance.exports.meshopt_encodeIndexBufferBound(count, maxindex(indices) + 1);
      return encode(instance.exports.meshopt_encodeIndexBuffer, bound, indices, count, 4);
    },
    encodeIndexSequence: function(source, count, size) {
      assert(size == 2 || size == 4);
      var indices = index32(source, size), bound = instance.exports.meshopt_encodeIndexSequenceBound(count, maxindex(indices) + 1);
      return encode(instance.exports.meshopt_encodeIndexSequence, bound, indices, count, 4);
    },
    encodeGltfBuffer: function(source, count, size, mode, version) {
      var table = {
        ATTRIBUTES: this.encodeVertexBufferLevel,
        TRIANGLES: this.encodeIndexBuffer,
        INDICES: this.encodeIndexSequence
      };
      return assert(table[mode]), table[mode](
        source,
        count,
        size,
        /* level= */
        2,
        version === void 0 ? 0 : version
      );
    },
    encodeFilterOct: function(source, count, stride, bits) {
      return assert(stride == 4 || stride == 8), assert(bits >= 2 && bits <= 16), filter(instance.exports.meshopt_encodeFilterOct, source, count, stride, bits, 16);
    },
    encodeFilterQuat: function(source, count, stride, bits) {
      return assert(stride == 8), assert(bits >= 4 && bits <= 16), filter(instance.exports.meshopt_encodeFilterQuat, source, count, stride, bits, 16);
    },
    encodeFilterExp: function(source, count, stride, bits, mode) {
      assert(stride > 0 && stride % 4 == 0), assert(bits >= 1 && bits <= 24);
      var table = {
        Separate: 0,
        SharedVector: 1,
        SharedComponent: 2,
        Clamped: 3
      };
      return assert(!mode || mode in table), filter(instance.exports.meshopt_encodeFilterExp, source, count, stride, bits, stride, mode ? table[mode] : 1);
    },
    encodeFilterColor: function(source, count, stride, bits) {
      return assert(stride == 4 || stride == 8), assert(bits >= 2 && bits <= 16), filter(instance.exports.meshopt_encodeFilterColor, source, count, stride, bits, 16);
    }
  };
})();

// node_modules/meshoptimizer/meshopt_decoder.mjs
var MeshoptDecoder = (function() {
  var wasm_base = "b9H79Tebbbe8Fv9Gbb9Gvuuuuueu9Giuuub9Geueu9Giuuueuixkbeeeddddillviebeoweuecj:Gdkr;Neqo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bb8A9TW79O9V9Wt9F9KW9J9V9KW9wWVtW949c919M9MWVbeY9TW79O9V9Wt9F9KW9J9V9KW69U9KW949c919M9MWVbdE9TW79O9V9Wt9F9KW9J9V9KW69U9KW949tWG91W9U9JWbiL9TW79O9V9Wt9F9KW9J9V9KWS9P2tWV9p9JtblK9TW79O9V9Wt9F9KW9J9V9KWS9P2tWV9r919HtbvL9TW79O9V9Wt9F9KW9J9V9KWS9P2tWVT949WboY9TW79O9V9Wt9F9KW9J9V9KWS9P2tWVJ9V29VVbrl79IV9Rbwq;X8:kdbk:kYi5ud9:du8Jjjjjbcjq9Rgv8Kjjjjbc9:hodnalTmbcuhoaiRbbgrc;WeGc:Ge9hmbarcsGgwce0mbc9:hoalcufadcd4cbawEgDadfgrcKcaawEgqaraq0Egk6mbaicefhxcj;abad9Uc;WFbGcjdadca0EhmaialfgPar9Rgoadfhsavaoadz:jjjjbgzceVhHcbhOdndninaeaO9nmeaPax9RaD6mdamaeaO9RaOamfgoae6EgAcsfglc9WGhCaAcethXaxaDfhiaOaeaoaeao6E9RhQalcl4cifcd4hLazcjdfaAfhKcbhYabaOad2fg8AhEaHh3incbh5dnawTmbaxaYcd4fRbbh5kcbh8Eazcjdfhqinaih8Fdndndndna5a8Ecet4ciGgoc9:fPdebdkaPa8F9RaA6mrazcjdfa8EaA2fa8FaAz:jjjjb8Aa8FaAfhixdkazcjdfa8EaA2fcbaAz:kjjjb8Aa8FhixekaPa8F9RaL6mva8FaLfhidnaCTmbaPai9RcK6mbaocdtc:q:G:cjbfcj:G:cjbawEhaczhrcbhlinargoc9Wfghaqfhrdndndndndndnaaa8Fahco4fRbbalcoG4ciGcdtfydbPDbedvivvvlvkar9cb83bwar9cb83bbxlkarcbaiRbdai8Xbb9c:c:qj:bw9:9c:q;c1:I1e:d9c:b:c:e1z9:gg9cjjjjjz:dg8J9qE86bbaqaofgrcGfcbaicdfa8J9c8N1:NfghRbbag9cjjjjjw:dg8J9qE86bbarcVfcbaha8J9c8M1:NfghRbbag9cjjjjjl:dg8J9qE86bbarc7fcbaha8J9c8L1:NfghRbbag9cjjjjjd:dg8J9qE86bbarctfcbaha8J9c8K1:NfghRbbag9cjjjjje:dg8J9qE86bbarc91fcbaha8J9c8J1:NfghRbbag9cjjjj;ab:dg8J9qE86bbarc4fcbaha8J9cg1:NfghRbbag9cjjjja:dg8J9qE86bbarc93fcbaha8J9ch1:NfghRbbag9cjjjjz:dgg9qE86bbarc94fcbahag9ca1:NfghRbbai8Xbe9c:c:qj:bw9:9c:q;c1:I1e:d9c:b:c:e1z9:gg9cjjjjjz:dg8J9qE86bbarc95fcbaha8J9c8N1:NfgiRbbag9cjjjjjw:dg8J9qE86bbarc96fcbaia8J9c8M1:NfgiRbbag9cjjjjjl:dg8J9qE86bbarc97fcbaia8J9c8L1:NfgiRbbag9cjjjjjd:dg8J9qE86bbarc98fcbaia8J9c8K1:NfgiRbbag9cjjjjje:dg8J9qE86bbarc99fcbaia8J9c8J1:NfgiRbbag9cjjjj;ab:dg8J9qE86bbarc9:fcbaia8J9cg1:NfgiRbbag9cjjjja:dg8J9qE86bbarcufcbaia8J9ch1:NfgiRbbag9cjjjjz:dgg9qE86bbaiag9ca1:NfhixikaraiRblaiRbbghco4g8Ka8KciSg8KE86bbaqaofgrcGfaiclfa8Kfg8KRbbahcl4ciGg8La8LciSg8LE86bbarcVfa8Ka8Lfg8KRbbahcd4ciGg8La8LciSg8LE86bbarc7fa8Ka8Lfg8KRbbahciGghahciSghE86bbarctfa8Kahfg8KRbbaiRbeghco4g8La8LciSg8LE86bbarc91fa8Ka8Lfg8KRbbahcl4ciGg8La8LciSg8LE86bbarc4fa8Ka8Lfg8KRbbahcd4ciGg8La8LciSg8LE86bbarc93fa8Ka8Lfg8KRbbahciGghahciSghE86bbarc94fa8Kahfg8KRbbaiRbdghco4g8La8LciSg8LE86bbarc95fa8Ka8Lfg8KRbbahcl4ciGg8La8LciSg8LE86bbarc96fa8Ka8Lfg8KRbbahcd4ciGg8La8LciSg8LE86bbarc97fa8Ka8Lfg8KRbbahciGghahciSghE86bbarc98fa8KahfghRbbaiRbigico4g8Ka8KciSg8KE86bbarc99faha8KfghRbbaicl4ciGg8Ka8KciSg8KE86bbarc9:faha8KfghRbbaicd4ciGg8Ka8KciSg8KE86bbarcufaha8KfgrRbbaiciGgiaiciSgiE86bbaraifhixdkaraiRbwaiRbbghcl4g8Ka8KcsSg8KE86bbaqaofgrcGfaicwfa8Kfg8KRbbahcsGghahcsSghE86bbarcVfa8KahfghRbbaiRbeg8Kcl4g8La8LcsSg8LE86bbarc7faha8LfghRbba8KcsGg8Ka8KcsSg8KE86bbarctfaha8KfghRbbaiRbdg8Kcl4g8La8LcsSg8LE86bbarc91faha8LfghRbba8KcsGg8Ka8KcsSg8KE86bbarc4faha8KfghRbbaiRbig8Kcl4g8La8LcsSg8LE86bbarc93faha8LfghRbba8KcsGg8Ka8KcsSg8KE86bbarc94faha8KfghRbbaiRblg8Kcl4g8La8LcsSg8LE86bbarc95faha8LfghRbba8KcsGg8Ka8KcsSg8KE86bbarc96faha8KfghRbbaiRbvg8Kcl4g8La8LcsSg8LE86bbarc97faha8LfghRbba8KcsGg8Ka8KcsSg8KE86bbarc98faha8KfghRbbaiRbog8Kcl4g8La8LcsSg8LE86bbarc99faha8LfghRbba8KcsGg8Ka8KcsSg8KE86bbarc9:faha8KfghRbbaiRbrgicl4g8Ka8KcsSg8KE86bbarcufaha8KfgrRbbaicsGgiaicsSgiE86bbaraifhixekarai8Pbw83bwarai8Pbb83bbaiczfhikdnaoaC9pmbalcdfhlaoczfhraPai9RcL0mekkaoaC6moaimexokaCmva8FTmvkaqaAfhqa8Ecefg8Ecl9hmbkdndndndnawTmbasaYcd4fRbbgociGPlbedrbkaATmdazaYfh8Fazcjdfhhcbh8EaEhaina8FRbbhraahocbhlinaoahalfRbbgqce4cbaqceG9R7arfgr86bbaoadfhoaAalcefgl9hmbkaacefhaa8Fcefh8FahaAfhha8Ecefg8Ecl9hmbxikkaATmeazaYfhaazcjdfhhcbhoceh8EaKh8FinaEaofhlaa8Vbbhrcbhoinala8FaofRbbcwtahaofRbbgqVc;:FiGce4cbaqceG9R7arfgr87bbaladfhlaQaocefgofmbka8FaXfh8FcdhoaacdfhaahaXfhha8EceGhlcbh8EalmbxdkkaATmbaocl4h8EazaYfRbbhqcwhoa3hlinalRbbaotaqVhqalcefhlaocwfgoca9hmbkcbhhaEh8FaKhainazcjdfahfRbbhrcwhoaahlinalRbbaotarVhralaAfhlaocwfgoca9hmbkara8E94aq7hqcbhoa8Fhlinalaqao486bbalcefhlaocwfgoca9hmbka8Fadfh8FaacefhaahcefghaA9hmbkkaEclfhEa3clfh3aYclfgYad6mbkaza8AaAcufad2fadz:jjjjb8AaAaOfhOaihxaimbkc9:hoxdkcbc99aPax9RakSEhoxekc9:hokavcjqf8Kjjjjbaok:bsesu8Jjjjjbc;ae9Rgv8Kjjjjbc9:hodnalaeci9UgrcHf6mbcuhoaiRbbgwc;WeGc;Ge9hmbawcsGgwce0mbavc;abfcFecjez:kjjjb8Aav9cu83iUav9cu83i8Wav9cu83iyav9cu83iaav9cu83iKav9cu83izav9cu83iwav9cu83ibaialfc9WfhDaicefgiarfhqdndnaeci9pmbaqhexekcmcsawceSEhkcbhxcbhmaqhecbhlcbhoindndnaiRbbgrc;Ve0mbavc;abfaoarcu7gPcl4fcsGcitfgwydlhsawydbhzdndnarcsGgwak9pmbavalaPfcsGcdtfydbaxawEhraxawTgHfhxxekdnaeaD9nmbc9:hoxokdndnawcsSmbcehHamawcetfcWfhrxekaecefhrae8SbbgwcFeGhPdndnawcu9mmbarhexekaecvfheaPcFbGhPcrhwdninar8SbbgHcFbGawtaPVhPaHcu9kmearcefhrawcrfgwc8J9hmbxdkkarcefhekcehHaPce4cbaPceG9R7amfhrkarhmkavc;abfaocitfgwarBdbawasBdlavalcdtfarBdbavc;abfaocefcsGcitfgwazBdbawarBdlaocdfhoaHalfhldnadcd9hmbabar87elabas87edabaz87ebabcofhbxdkabarBdwabasBdlabazBdbabcxfhbxekdnarcpe0mbavalaDarcsGfRbbgwcl4gP9RcsGcdtfydbaxcefgsaPEhravalaw9RcsGcdtfydbasaPTgzfgsawcsGgPEhwaPThPdndnadcd9hmbabaw87elabar87edabax87ebcohHxekabawBdwabarBdlabaxBdbcxhHkavalcdtfaxBdbavc;abfaocitfgOarBdbaOaxBdlavalcefglcsGcdtfarBdbavc;abfaocefcsGcitfgOawBdbaOarBdlavalazfglcsGcdtfawBdbavc;abfaocdfcsGcitfgraxBdbarawBdlaocifhoabaHfhbalaPfhlasaPfhxxekdnaeaD9nmbc9:hoxlkaxcbaeRbbgwEgHarc;:eSgrfhsawcsGhOdndnawcl4gAmbascefhzxekashzavalaA9RcsGcdtfydbhskdndnaOmbazcefhxxekazhxavalaw9RcsGcdtfydbhzkdndnarTmbaecefhrxekaecdfhrae8SbegPcFeGhwdnaPcu9kmbaecofhHawcFbGhwcrhedninar8SbbgPcFbGaetawVhwaPcu9kmearcefhraecrfgec8J9hmbkaHhrxekarcefhrkawce4cbawceG9R7amfgmhHkdndnaAcsSmbarhwxekarcefhwar8SbbgecFeGhPdnaecu9kmbarcvfhsaPcFbGhPcrhedninaw8SbbgrcFbGaetaPVhParcu9kmeawcefhwaecrfgec8J9hmbkashwxekawcefhwkaPce4cbaPceG9R7amfgmhskdndnaOcsSmbawhexekawcefheaw8SbbgrcFeGhPdnarcu9kmbawcvfhzaPcFbGhPcrhrdninae8SbbgwcFbGartaPVhPawcu9kmeaecefhearcrfgrc8J9hmbkazhexekaecefhekaPce4cbaPceG9R7amfgmhzkdndnadcd9hmbabaz87elabas87edabaH87ebcohrxekabazBdwabasBdlabaHBdbcxhrkavc;abfaocitfgwasBdbawaHBdlavalcdtfaHBdbavc;abfaocefcsGcitfgwazBdbawasBdlavalcefglcsGcdtfasBdbavc;abfaocdfcsGcitfgwaHBdbawazBdlavalaATaAcsSVfglcsGcdtfazBdbalaOTaOcsSVfhlaocifhoabarfhbkaocsGhoalcsGhlaicefgiaq6mbkkcbc99aeaDSEhokavc;aef8Kjjjjbaok:clevu8Jjjjjbcz9Rhvdnalaecvf9pmbc9:skdnaiRbbc;:eGc;qeSmbcuskav9cb83iwaicefhoaialfc98fhrdnaeTmbdnadcdSmbcbhwindnaoar6mbc9:skaocefhlao8SbbgicFeGhddndnaicu9mmbalhoxekaocvfhoadcFbGhdcrhidninal8SbbgDcFbGaitadVhdaDcu9kmealcefhlaicrfgic8J9hmbxdkkalcefhokabawcdtfadc8Etc8F91adcd47avcwfadceGcdtVglydbfgiBdbalaiBdbawcefgwae9hmbxdkkcbhwindnaoar6mbc9:skaocefhlao8SbbgicFeGhddndnaicu9mmbalhoxekaocvfhoadcFbGhdcrhidninal8SbbgDcFbGaitadVhdaDcu9kmealcefhlaicrfgic8J9hmbxdkkalcefhokabawcetfadc8Etc8F91adcd47avcwfadceGcdtVglydbfgi87ebalaiBdbawcefgwae9hmbkkcbc99aoarSEk:Lvoeue99dud99eud99dndnadcl9hmbaeTmeindndnabcdfgd8Sbb:Yab8Sbbgi:Ygl:l:tabcefgv8Sbbgo:Ygr:l:tgwJbb;:9cawawNJbbbbawawJbbbb9GgDEgq:mgkaqaicb9iEalMgwawNakaqaocb9iEarMgqaqNMM:r:vglNJbbbZJbbb:;aDEMgr:lJbbb9p9DTmbar:Ohixekcjjjj94hikadai86bbdndnaqalNJbbbZJbbb:;aqJbbbb9GEMgq:lJbbb9p9DTmbaq:Ohdxekcjjjj94hdkavad86bbdndnawalNJbbbZJbbb:;awJbbbb9GEMgw:lJbbb9p9DTmbaw:Ohdxekcjjjj94hdkabad86bbabclfhbaecufgembxdkkaeTmbindndnabclfgd8Ueb:Yab8Uebgi:Ygl:l:tabcdfgv8Uebgo:Ygr:l:tgwJb;:FSawawNJbbbbawawJbbbb9GgDEgq:mgkaqaicb9iEalMgwawNakaqaocb9iEarMgqaqNMM:r:vglNJbbbZJbbb:;aDEMgr:lJbbb9p9DTmbar:Ohixekcjjjj94hikadai87ebdndnaqalNJbbbZJbbb:;aqJbbbb9GEMgq:lJbbb9p9DTmbaq:Ohdxekcjjjj94hdkavad87ebdndnawalNJbbbZJbbb:;awJbbbb9GEMgw:lJbbb9p9DTmbaw:Ohdxekcjjjj94hdkabad87ebabcwfhbaecufgembkkk:4ioiue99dud99dud99dnaeTmbcbhiabhlindndnal8Uebgv:YgoJ:ji:1Salcof8UebgrciVgw:Y:vgDNJbbbZJbbb:;avcu9kEMgq:lJbbb9p9DTmbaq:Ohkxekcjjjj94hkkalclf8Uebhvalcdf8UebhxalarcefciGcetfak87ebdndnax:YgqaDNJbbbZJbbb:;axcu9kEMgm:lJbbb9p9DTmbam:Ohxxekcjjjj94hxkabaiarciGgkfcd7cetfax87ebdndnav:YgmaDNJbbbZJbbb:;avcu9kEMgP:lJbbb9p9DTmbaP:Ohvxekcjjjj94hvkalarcufciGcetfav87ebdndnawaw2:ZgPaPMaoaoN:taqaqN:tamamN:tgoJbbbbaoJbbbb9GE:raDNJbbbZMgD:lJbbb9p9DTmbaD:Ohrxekcjjjj94hrkalakcetfar87ebalcwfhlaiclfhiaecufgembkkk9mbdnadcd4ae2gdTmbinababydbgecwtcw91:Yaece91cjjj98Gcjjj;8if::NUdbabclfhbadcufgdmbkkk:Tvirud99eudndnadcl9hmbaeTmeindndnabRbbgiabcefgl8Sbbgvabcdfgo8Sbbgrf9R:YJbbuJabcifgwRbbgdce4adVgDcd4aDVgDcl4aDVgD:Z:vgqNJbbbZMgk:lJbbb9p9DTmbak:Ohxxekcjjjj94hxkaoax86bbdndnaraif:YaqNJbbbZMgk:lJbbb9p9DTmbak:Ohoxekcjjjj94hokalao86bbdndnavaifar9R:YaqNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikabai86bbdndnaDadcetGadceGV:ZaqNJbbbZMgq:lJbbb9p9DTmbaq:Ohdxekcjjjj94hdkawad86bbabclfhbaecufgembxdkkaeTmbindndnab8Vebgiabcdfgl8Uebgvabclfgo8Uebgrf9R:YJbFu9habcofgw8Vebgdce4adVgDcd4aDVgDcl4aDVgDcw4aDVgD:Z:vgqNJbbbZMgk:lJbbb9p9DTmbak:Ohxxekcjjjj94hxkaoax87ebdndnaraif:YaqNJbbbZMgk:lJbbb9p9DTmbak:Ohoxekcjjjj94hokalao87ebdndnavaifar9R:YaqNJbbbZMgk:lJbbb9p9DTmbak:Ohixekcjjjj94hikabai87ebdndnaDadcetGadceGV:ZaqNJbbbZMgq:lJbbb9p9DTmbaq:Ohdxekcjjjj94hdkawad87ebabcwfhbaecufgembkkk9teiucbcbyd:K:G:cjbgeabcifc98GfgbBd:K:G:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;LeeeudndnaeabVciGTmbabhixekdndnadcz9pmbabhixekabhiinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaeczfheaiczfhiadc9Wfgdcs0mbkkadcl6mbinaiaeydbBdbaeclfheaiclfhiadc98fgdci0mbkkdnadTmbinaiaeRbb86bbaicefhiaecefheadcufgdmbkkabk;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabkk83dbcj:Gdk8Kbbbbdbbblbbbwbbbbbbbebbbdbbblbbbwbbbbc:K:Gdkl8W:qbb", wasm_simd = "b9H79TebbbeKl9Gbb9Gvuuuuueu9Giuuub9Geueuixkbbebeeddddilve9Weeeviebeoweuecj:Gdkr;Neqo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bb8A9TW79O9V9Wt9F9KW9J9V9KW9wWVtW949c919M9MWVbdY9TW79O9V9Wt9F9KW9J9V9KW69U9KW949c919M9MWVblE9TW79O9V9Wt9F9KW9J9V9KW69U9KW949tWG91W9U9JWbvL9TW79O9V9Wt9F9KW9J9V9KWS9P2tWV9p9JtboK9TW79O9V9Wt9F9KW9J9V9KWS9P2tWV9r919HtbrL9TW79O9V9Wt9F9KW9J9V9KWS9P2tWVT949WbwY9TW79O9V9Wt9F9KW9J9V9KWS9P2tWVJ9V29VVbDl79IV9Rbqq:I9Dklbzik94evu8Jjjjjbcz9Rhbcbheincbhdcbhiinabcwfadfaicjuaead4ceGglE86bbaialfhiadcefgdcw9hmbkaeai86b:q:W:cjbaecitab8Piw83i:q:G:cjbaecefgecjd9hmbkk:SBlEud97dur978Jjjjjbcj;kb9Rgv8Kjjjjbc9:hodnalTmbcuhoaiRbbgrc;WeGc:Ge9hmbarcsGgwce0mbc9:hoalcufadcd4cbawEgDadfgrcKcaawEgqaraq0Egk6mbaialfgxar9RhodnadTgmmbavaoad;8qbbkaicefhPcj;abad9Uc;WFbGcjdadca0EhsdndndnadTmbaoadfhzcbhHinaeaH9nmdaxaP9RaD6miabaHad2fgOavcjdfasaeaH9RaHasfae6EgAaAcsfgoc9WGgCSEhXaPaDfhQaocl4cifcd4hLavcj;cbfaCcetfhKavcj;cbfaCci2fhYavcj;cbfaCfh8AcbhEaoc;ab6h3incbh5dnawTmbaPaEcd4fRbbh5kcbh8Eavcj;cbfh8Findndndndna5a8Ecet4ciGgoc9:fPdebdkaxaQ9RaC6mwdnaCTmbavcj;cbfa8EaC2faQaC;8qbbkaQaAfhQxdkaCTmeavcj;cbfa8EaC2fcbaC;8kbxekaxaQ9RaL6moaoclVcbawEhraQaLfhocbhidna3mbaxao9Rc;Gb6mbcbhlina8FalfhidndndndndndnaQalco4fRbbgqciGarfPDbedibledibkaipxbbbbbbbbbbbbbbbbpklbxlkaiaopbblaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLgacdp:meaapmbzeHdOiAlCvXoQrLpxiiiiiiiiiiiiiiiip9oghpxiiiiiiiiiiiiiiiip8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbagaoclffa8JRb:q:W:cjbfhoxikaiaopbbwaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLpxssssssssssssssssp9oghpxssssssssssssssssp8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbagaocwffa8JRb:q:W:cjbfhoxdkaiaopbbbpklbaoczfhoxekaiaopbbdaoRbbggcitpbi:q:G:cjbagRb:q:W:cjbggpsaoRbeg8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPpklbagaocdffa8JRb:q:W:cjbfhokdndndndndndnaqcd4ciGarfPDbedibledibkaiczfpxbbbbbbbbbbbbbbbbpklbxlkaiczfaopbblaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLgacdp:meaapmbzeHdOiAlCvXoQrLpxiiiiiiiiiiiiiiiip9oghpxiiiiiiiiiiiiiiiip8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbagaoclffa8JRb:q:W:cjbfhoxikaiczfaopbbwaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLpxssssssssssssssssp9oghpxssssssssssssssssp8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbagaocwffa8JRb:q:W:cjbfhoxdkaiczfaopbbbpklbaoczfhoxekaiczfaopbbdaoRbbggcitpbi:q:G:cjbagRb:q:W:cjbggpsaoRbeg8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPpklbagaocdffa8JRb:q:W:cjbfhokdndndndndndnaqcl4ciGarfPDbedibledibkaicafpxbbbbbbbbbbbbbbbbpklbxlkaicafaopbblaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLgacdp:meaapmbzeHdOiAlCvXoQrLpxiiiiiiiiiiiiiiiip9oghpxiiiiiiiiiiiiiiiip8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbagaoclffa8JRb:q:W:cjbfhoxikaicafaopbbwaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLpxssssssssssssssssp9oghpxssssssssssssssssp8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbagaocwffa8JRb:q:W:cjbfhoxdkaicafaopbbbpklbaoczfhoxekaicafaopbbdaoRbbggcitpbi:q:G:cjbagRb:q:W:cjbggpsaoRbeg8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPpklbagaocdffa8JRb:q:W:cjbfhokdndndndndndnaqco4arfPDbedibledibkaic8Wfpxbbbbbbbbbbbbbbbbpklbxlkaic8Wfaopbblaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLgacdp:meaapmbzeHdOiAlCvXoQrLpxiiiiiiiiiiiiiiiip9oghpxiiiiiiiiiiiiiiiip8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Ngicitpbi:q:G:cjbaiRb:q:W:cjbgipsaap5e9cjF;8;4;W;G;ab9:9cU1:Ngqcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbaiaoclffaqRb:q:W:cjbfhoxikaic8Wfaopbbwaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLpxssssssssssssssssp9oghpxssssssssssssssssp8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Ngicitpbi:q:G:cjbaiRb:q:W:cjbgipsaap5e9cjF;8;4;W;G;ab9:9cU1:Ngqcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spklbaiaocwffaqRb:q:W:cjbfhoxdkaic8Wfaopbbbpklbaoczfhoxekaic8WfaopbbdaoRbbgicitpbi:q:G:cjbaiRb:q:W:cjbgipsaoRbegqcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPpklbaiaocdffaqRb:q:W:cjbfhokalc;abfhialcjefaC0meaihlaxao9Rc;Fb0mbkkdnaiaC9pmbaici4hlinaxao9RcK6mwa8FaifhqdndndndndndnaQaico4fRbbalcoG4ciGarfPDbedibledibkaqpxbbbbbbbbbbbbbbbbpkbbxlkaqaopbblaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLgacdp:meaapmbzeHdOiAlCvXoQrLpxiiiiiiiiiiiiiiiip9oghpxiiiiiiiiiiiiiiiip8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spkbbagaoclffa8JRb:q:W:cjbfhoxikaqaopbbwaopbbbgaclp:meaapmbzeHdOiAlCvXoQrLpxssssssssssssssssp9oghpxssssssssssssssssp8Jgap5b9cjF;8;4;W;G;ab9:9cU1:Nggcitpbi:q:G:cjbagRb:q:W:cjbggpsaap5e9cjF;8;4;W;G;ab9:9cU1:Ng8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPahaap9spkbbagaocwffa8JRb:q:W:cjbfhoxdkaqaopbbbpkbbaoczfhoxekaqaopbbdaoRbbggcitpbi:q:G:cjbagRb:q:W:cjbggpsaoRbeg8Jcitpbi:q:G:cjbp9UpmbedilvorzHOACXQLpPpkbbagaocdffa8JRb:q:W:cjbfhokalcdfhlaiczfgiaC6mbkkaohQaoTmoka8FaCfh8Fa8Ecefg8Ecl9hmbkdndndndnawTmbazaEcd4fRbbglciGPlbedwbkaCTmdaXaEfhlavaEfpbdbh8Kcbhoinalavcj;cbfaofpblbg8La8Aaofpblbg8MpmbzeHdOiAlCvXoQrLg8NaKaofpblbgyaYaofpblbg8PpmbzeHdOiAlCvXoQrLgIpmbezHdiOAlvCXorQLgacep9Taapxeeeeeeeeeeeeeeeeghp9op9Hp9rgaa8Kp9Ug8Kp9Abbbaladfgla8Kaaaapmlvorlvorlvorlvorp9Ug8Kp9Abbbaladfgla8KaaaapmwDqkwDqkwDqkwDqkp9Ug8Kp9Abbbaladfgla8KaaaapmxmPsxmPsxmPsxmPsp9Ug8Kp9Abbbaladfgla8Ka8NaIpmwDKYqk8AExm35Ps8E8Fgacep9Taaahp9op9Hp9rgap9Ug8Kp9Abbbaladfgla8Kaaaapmlvorlvorlvorlvorp9Ug8Kp9Abbbaladfgla8KaaaapmwDqkwDqkwDqkwDqkp9Ug8Kp9Abbbaladfgla8KaaaapmxmPsxmPsxmPsxmPsp9Ug8Kp9Abbbaladfgla8Ka8La8MpmwKDYq8AkEx3m5P8Es8Fg8Laya8PpmwKDYq8AkEx3m5P8Es8Fg8MpmbezHdiOAlvCXorQLgacep9Taaahp9op9Hp9rgap9Ug8Kp9Abbbaladfgla8Kaaaapmlvorlvorlvorlvorp9Ug8Kp9Abbbaladfgla8KaaaapmwDqkwDqkwDqkwDqkp9Ug8Kp9Abbbaladfgla8KaaaapmxmPsxmPsxmPsxmPsp9Ug8Kp9Abbbaladfgla8Ka8La8MpmwDKYqk8AExm35Ps8E8Fgacep9Taaahp9op9Hp9rgap9Ughp9Abbbaladfglahaaaapmlvorlvorlvorlvorp9Ughp9AbbbaladfglahaaaapmwDqkwDqkwDqkwDqkp9Ughp9AbbbaladfglahaaaapmxmPsxmPsxmPsxmPsp9Ug8Kp9AbbbaladfhlaoczfgoaC6mbxikkaCTmeaXaEfhlavaEfpbdbh8Kcbhoinalavcj;cbfaofpblbg8La8Aaofpblbg8MpmbzeHdOiAlCvXoQrLg8NaKaofpblbgyaYaofpblbg8PpmbzeHdOiAlCvXoQrLgIpmbezHdiOAlvCXorQLgacep:neaapxebebebebebebebebghp9op:bep9rgaa8Kp:oeg8Kp9Abbbaladfgla8Kaaaapmlvorlvorlvorlvorp:oeg8Kp9Abbbaladfgla8KaaaapmwDqkwDqkwDqkwDqkp:oeg8Kp9Abbbaladfgla8KaaaapmxmPsxmPsxmPsxmPsp:oeg8Kp9Abbbaladfgla8Ka8NaIpmwDKYqk8AExm35Ps8E8Fgacep:neaaahp9op:bep9rgap:oeg8Kp9Abbbaladfgla8Kaaaapmlvorlvorlvorlvorp:oeg8Kp9Abbbaladfgla8KaaaapmwDqkwDqkwDqkwDqkp:oeg8Kp9Abbbaladfgla8KaaaapmxmPsxmPsxmPsxmPsp:oeg8Kp9Abbbaladfgla8Ka8La8MpmwKDYq8AkEx3m5P8Es8Fg8Laya8PpmwKDYq8AkEx3m5P8Es8Fg8MpmbezHdiOAlvCXorQLgacep:neaaahp9op:bep9rgap:oeg8Kp9Abbbaladfgla8Kaaaapmlvorlvorlvorlvorp:oeg8Kp9Abbbaladfgla8KaaaapmwDqkwDqkwDqkwDqkp:oeg8Kp9Abbbaladfgla8KaaaapmxmPsxmPsxmPsxmPsp:oeg8Kp9Abbbaladfgla8Ka8La8MpmwDKYqk8AExm35Ps8E8Fgacep:neaaahp9op:bep9rgap:oeghp9Abbbaladfglahaaaapmlvorlvorlvorlvorp:oeghp9AbbbaladfglahaaaapmwDqkwDqkwDqkwDqkp:oeghp9AbbbaladfglahaaaapmxmPsxmPsxmPsxmPsp:oeg8Kp9AbbbaladfhlaoczfgoaC6mbxdkkaCTmbaXaEfhrcbhocbalcl4gl9Rc8FGhiavaEfpbdbhhinaravcj;cbfaofpblbg8Ka8Aaofpblbg8LpmbzeHdOiAlCvXoQrLg8MaKaofpblbg8NaYaofpblbgypmbzeHdOiAlCvXoQrLg8PpmbezHdiOAlvCXorQLgaaip:Reaaalp:Tep9qgaahp9rghp9Abbbaradfgrahaaaapmlvorlvorlvorlvorp9rghp9AbbbaradfgrahaaaapmwDqkwDqkwDqkwDqkp9rghp9AbbbaradfgrahaaaapmxmPsxmPsxmPsxmPsp9rghp9Abbbaradfgraha8Ma8PpmwDKYqk8AExm35Ps8E8Fgaaip:Reaaalp:Tep9qgap9rghp9Abbbaradfgrahaaaapmlvorlvorlvorlvorp9rghp9AbbbaradfgrahaaaapmwDqkwDqkwDqkwDqkp9rghp9AbbbaradfgrahaaaapmxmPsxmPsxmPsxmPsp9rghp9Abbbaradfgraha8Ka8LpmwKDYq8AkEx3m5P8Es8Fg8Ka8NaypmwKDYq8AkEx3m5P8Es8Fg8LpmbezHdiOAlvCXorQLgaaip:Reaaalp:Tep9qgap9rghp9Abbbaradfgrahaaaapmlvorlvorlvorlvorp9rghp9AbbbaradfgrahaaaapmwDqkwDqkwDqkwDqkp9rghp9AbbbaradfgrahaaaapmxmPsxmPsxmPsxmPsp9rghp9Abbbaradfgraha8Ka8LpmwDKYqk8AExm35Ps8E8Fgaaip:Reaaalp:Tep9qgap9rghp9Abbbaradfgrahaaaapmlvorlvorlvorlvorp9rghp9AbbbaradfgrahaaaapmwDqkwDqkwDqkwDqkp9rghp9AbbbaradfgrahaaaapmxmPsxmPsxmPsxmPsp9rghp9AbbbaradfhraoczfgoaC6mbkkaEclfgEad6mbkdnaXavcjdf9hmbaAad2goTmbaOavcjdfao;8qbbkdnammbavaXaAcufad2fad;8qbbkaAaHfhHc9:hoaQhPaQmbxlkkaeTmbaDalfhrcbhocuhlinaralaD9RglfaD6mdasaeao9Raoasfae6Eaofgoae6mbkaial9RhPkcbc99axaP9RakSEhoxekc9:hokavcj;kbf8Kjjjjbaokwbz:bjjjbkpPesu8Jjjjjbc;ae9Rgv8Kjjjjbc9:hodnalaeci9UgrcHf6mbcuhoaiRbbgwc;WeGc;Ge9hmbawcsGgwce0mbavc;abfcFecje;8kbav9cu83iUav9cu83i8Wav9cu83iyav9cu83iaav9cu83iKav9cu83izav9cu83iwav9cu83ibaialfc9WfhDaicefgiarfhqdndnaeci9pmbaqhexekcmcsawceSEhkcbhxcbhmaqhecbhlcbhoindndnaiRbbgrc;Ve0mbavc;abfaoarcu7gPcl4fcsGcitfgwydlhsawydbhzdndnarcsGgwak9pmbavalaPfcsGcdtfydbaxawEhraxawTgHfhxxekdnaeaD9nmbc9:hoxokdndnawcsSmbcehHamawcetfcWfhrxekaecefhrae8SbbgwcFeGhPdndnawcu9mmbarhexekaecvfheaPcFbGhPcrhwdninar8SbbgHcFbGawtaPVhPaHcu9kmearcefhrawcrfgwc8J9hmbxdkkarcefhekcehHaPce4cbaPceG9R7amfhrkarhmkavc;abfaocitfgwarBdbawasBdlavalcdtfarBdbavc;abfaocefcsGcitfgwazBdbawarBdlaocdfhoaHalfhldnadcd9hmbabar87elabas87edabaz87ebabcofhbxdkabarBdwabasBdlabazBdbabcxfhbxekdnarcpe0mbavalaDarcsGfRbbgwcl4gP9RcsGcdtfydbaxcefgsaPEhravalaw9RcsGcdtfydbasaPTgzfgsawcsGgPEhwaPThPdndnadcd9hmbabaw87elabar87edabax87ebcohHxekabawBdwabarBdlabaxBdbcxhHkavalcdtfaxBdbavc;abfaocitfgOarBdbaOaxBdlavalcefglcsGcdtfarBdbavc;abfaocefcsGcitfgOawBdbaOarBdlavalazfglcsGcdtfawBdbavc;abfaocdfcsGcitfgraxBdbarawBdlaocifhoabaHfhbalaPfhlasaPfhxxekdnaeaD9nmbc9:hoxlkaxcbaeRbbgwEgHarc;:eSgrfhsawcsGhOdndnawcl4gAmbascefhzxekashzavalaA9RcsGcdtfydbhskdndnaOmbazcefhxxekazhxavalaw9RcsGcdtfydbhzkdndnarTmbaecefhrxekaecdfhrae8SbegPcFeGhwdnaPcu9kmbaecofhHawcFbGhwcrhedninar8SbbgPcFbGaetawVhwaPcu9kmearcefhraecrfgec8J9hmbkaHhrxekarcefhrkawce4cbawceG9R7amfgmhHkdndnaAcsSmbarhwxekarcefhwar8SbbgecFeGhPdnaecu9kmbarcvfhsaPcFbGhPcrhedninaw8SbbgrcFbGaetaPVhParcu9kmeawcefhwaecrfgec8J9hmbkashwxekawcefhwkaPce4cbaPceG9R7amfgmhskdndnaOcsSmbawhexekawcefheaw8SbbgrcFeGhPdnarcu9kmbawcvfhzaPcFbGhPcrhrdninae8SbbgwcFbGartaPVhPawcu9kmeaecefhearcrfgrc8J9hmbkazhexekaecefhekaPce4cbaPceG9R7amfgmhzkdndnadcd9hmbabaz87elabas87edabaH87ebcohrxekabazBdwabasBdlabaHBdbcxhrkavc;abfaocitfgwasBdbawaHBdlavalcdtfaHBdbavc;abfaocefcsGcitfgwazBdbawasBdlavalcefglcsGcdtfasBdbavc;abfaocdfcsGcitfgwaHBdbawazBdlavalaATaAcsSVfglcsGcdtfazBdbalaOTaOcsSVfhlaocifhoabarfhbkaocsGhoalcsGhlaicefgiaq6mbkkcbc99aeaDSEhokavc;aef8Kjjjjbaok:clevu8Jjjjjbcz9Rhvdnalaecvf9pmbc9:skdnaiRbbc;:eGc;qeSmbcuskav9cb83iwaicefhoaialfc98fhrdnaeTmbdnadcdSmbcbhwindnaoar6mbc9:skaocefhlao8SbbgicFeGhddndnaicu9mmbalhoxekaocvfhoadcFbGhdcrhidninal8SbbgDcFbGaitadVhdaDcu9kmealcefhlaicrfgic8J9hmbxdkkalcefhokabawcdtfadc8Etc8F91adcd47avcwfadceGcdtVglydbfgiBdbalaiBdbawcefgwae9hmbxdkkcbhwindnaoar6mbc9:skaocefhlao8SbbgicFeGhddndnaicu9mmbalhoxekaocvfhoadcFbGhdcrhidninal8SbbgDcFbGaitadVhdaDcu9kmealcefhlaicrfgic8J9hmbxdkkalcefhokabawcetfadc8Etc8F91adcd47avcwfadceGcdtVglydbfgi87ebalaiBdbawcefgwae9hmbkkcbc99aoarSEk;Toio97eue97aec98Ghedndnadcl9hmbaeTmecbhdinababpbbbgicKp:RecKp:Sep;6eglaicwp:RecKp:Sep;6ealp;Geaiczp:RecKp:Sep;6egvp;Gep;Kep;Legopxbbbbbbbbbbbbbbbbp:2egralpxbbbjbbbjbbbjbbbjgwp9op9rp;Keglpxbb;:9cbb;:9cbb;:9cbb;:9calalp;Meaoaop;Meavaravawp9op9rp;Keglalp;Mep;Kep;Kep;Jep;Negvp;Mepxbbn0bbn0bbn0bbn0grp;KepxFbbbFbbbFbbbFbbbp9oaipxbbbFbbbFbbbFbbbFp9op9qalavp;Mearp;Kecwp:RepxbFbbbFbbbFbbbFbbp9op9qaoavp;Mearp;Keczp:RepxbbFbbbFbbbFbbbFbp9op9qpkbbabczfhbadclfgdae6mbxdkkaeTmbcbhdinabczfgDaDpbbbgipxbbbbbbFFbbbbbbFFgwp9oabpbbbgoaipmbediwDqkzHOAKY8AEgvczp:Reczp:Sep;6eglaoaipmlvorxmPsCXQL358E8FpxFubbFubbFubbFubbp9op;6eavczp:Sep;6egvp;Gealp;Gep;Kep;Legipxbbbbbbbbbbbbbbbbp:2egralpxbbbjbbbjbbbjbbbjgqp9op9rp;Keglpxb;:FSb;:FSb;:FSb;:FSalalp;Meaiaip;Meavaravaqp9op9rp;Keglalp;Mep;Kep;Kep;Jep;Negvp;Mepxbbn0bbn0bbn0bbn0grp;KepxFFbbFFbbFFbbFFbbp9oaiavp;Mearp;Keczp:Rep9qgialavp;Mearp;KepxFFbbFFbbFFbbFFbbp9oglpmwDKYqk8AExm35Ps8E8Fp9qpkbbabaoawp9oaialpmbezHdiOAlvCXorQLp9qpkbbabcafhbadclfgdae6mbkkk;2ileue97euo97dnaec98GgiTmbcbheinabcKfpx:ji:1S:ji:1S:ji:1S:ji:1SabpbbbglabczfgvpbbbgopmlvorxmPsCXQL358E8Fgrczp:Segwpxibbbibbbibbbibbbp9qp;6egDp;NegqaDaDp;MegDaDp;KealaopmbediwDqkzHOAKY8AEgDczp:Reczp:Sep;6eglalp;MeaDczp:Sep;6egoaop;Mearczp:Reczp:Sep;6egrarp;Mep;Kep;Kep;Lepxbbbbbbbbbbbbbbbbp:4ep;Jep;Mepxbbn0bbn0bbn0bbn0gDp;KepxFFbbFFbbFFbbFFbbgkp9oaqaop;MeaDp;Keczp:Rep9qgoaqalp;MeaDp;Keakp9oaqarp;MeaDp;Keczp:Rep9qgDpmwDKYqk8AExm35Ps8E8Fglp5eawclp:RegqpEi:T:j83ibavalp5baqpEd:T:j83ibabcwfaoaDpmbezHdiOAlvCXorQLgDp5eaqpEe:T:j83ibabaDp5baqpEb:T:j83ibabcafhbaeclfgeai6mbkkkuee97dnadcd4ae2c98GgeTmbcbhdinababpbbbgicwp:Recwp:Sep;6eaicep:SepxbbjFbbjFbbjFbbjFp9opxbbjZbbjZbbjZbbjZp:Uep;Mepkbbabczfhbadclfgdae6mbkkk:Sodw97euaec98Ghedndnadcl9hmbaeTmecbhdinabpxbbuJbbuJbbuJbbuJabpbbbgicKp:TeglaicYp:Tep9qgvcdp:Teavp9qgvclp:Teavp9qgop;6ep;Negvaicwp:RecKp:SegraipxFbbbFbbbFbbbFbbbgwp9ogDp:Uep;6ep;Mepxbbn0bbn0bbn0bbn0gqp;Kecwp:RepxbFbbbFbbbFbbbFbbp9oavaDarp:Xeaiczp:RecKp:Segip:Uep;6ep;Meaqp;Keawp9op9qavaDaraip:Uep:Xep;6ep;Meaqp;Keczp:RepxbbFbbbFbbbFbbbFbp9op9qavaoalcep:Rep9oalpxebbbebbbebbbebbbp9op9qp;6ep;Meaqp;KecKp:Rep9qpkbbabczfhbadclfgdae6mbxdkkaeTmbcbhdinabczfgkpxbFu9hbFu9hbFu9hbFu9habpbbbglakpbbbgrpmlvorxmPsCXQL358E8Fgvczp:TegqavcHp:Tep9qgicdp:Teaip9qgiclp:Teaip9qgicwp:Teaip9qgop;6ep;NegialarpmbediwDqkzHOAKY8AEgDpxFFbbFFbbFFbbFFbbglp9ograDczp:Segwp:Ueavczp:Reczp:SegDp:Xep;6ep;Mepxbbn0bbn0bbn0bbn0gvp;Kealp9oaiarawaDp:Uep:Xep;6ep;Meavp;Keczp:Rep9qgwaiaoaqcep:Rep9oaqpxebbbebbbebbbebbbp9op9qp;6ep;Meavp;Keczp:ReaiaDarp:Uep;6ep;Meavp;Kealp9op9qgipmwDKYqk8AExm35Ps8E8FpkbbabawaipmbezHdiOAlvCXorQLpkbbabcafhbadclfgdae6mbkkk9teiucbcbydj:G:cjbgeabcifc98GfgbBdj:G:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikkxebcj:Gdklz:zbb", detector = new Uint8Array([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    1,
    4,
    1,
    96,
    0,
    0,
    3,
    3,
    2,
    0,
    0,
    5,
    3,
    1,
    0,
    1,
    12,
    1,
    0,
    10,
    22,
    2,
    12,
    0,
    65,
    0,
    65,
    0,
    65,
    0,
    252,
    10,
    0,
    0,
    11,
    7,
    0,
    65,
    0,
    253,
    15,
    26,
    11
  ]), wasmpack = new Uint8Array([
    32,
    0,
    65,
    2,
    1,
    106,
    34,
    33,
    3,
    128,
    11,
    4,
    13,
    64,
    6,
    253,
    10,
    7,
    15,
    116,
    127,
    5,
    8,
    12,
    40,
    16,
    19,
    54,
    20,
    9,
    27,
    255,
    113,
    17,
    42,
    67,
    24,
    23,
    146,
    148,
    18,
    14,
    22,
    45,
    70,
    69,
    56,
    114,
    101,
    21,
    25,
    63,
    75,
    136,
    108,
    28,
    118,
    29,
    73,
    115
  ]);
  if (typeof WebAssembly != "object")
    return {
      supported: !1
    };
  var wasm = WebAssembly.validate(detector) ? unpack(wasm_simd) : unpack(wasm_base), instance, ready = WebAssembly.instantiate(wasm, {}).then(function(result) {
    instance = result.instance, instance.exports.__wasm_call_ctors();
  });
  function unpack(data) {
    for (var result = new Uint8Array(data.length), i = 0; i < data.length; ++i) {
      var ch = data.charCodeAt(i);
      result[i] = ch > 96 ? ch - 97 : ch > 64 ? ch - 39 : ch + 4;
    }
    for (var write = 0, i = 0; i < data.length; ++i)
      result[write++] = result[i] < 60 ? wasmpack[result[i]] : (result[i] - 60) * 64 + result[++i];
    return result.buffer.slice(0, write);
  }
  function decode(instance2, fun, target, count, size, source, filter) {
    var sbrk = instance2.exports.sbrk, count4 = count + 3 & -4, tp = sbrk(count4 * size), sp = sbrk(source.length), heap = new Uint8Array(instance2.exports.memory.buffer);
    heap.set(source, sp);
    var res = fun(tp, count, size, sp, source.length);
    if (res == 0 && filter && filter(tp, count4, size), target.set(heap.subarray(tp, tp + count * size)), sbrk(tp - sbrk(0)), res != 0)
      throw new Error("Malformed buffer data: " + res);
  }
  var filters = {
    NONE: "",
    OCTAHEDRAL: "meshopt_decodeFilterOct",
    QUATERNION: "meshopt_decodeFilterQuat",
    EXPONENTIAL: "meshopt_decodeFilterExp",
    COLOR: "meshopt_decodeFilterColor"
  }, decoders = {
    ATTRIBUTES: "meshopt_decodeVertexBuffer",
    TRIANGLES: "meshopt_decodeIndexBuffer",
    INDICES: "meshopt_decodeIndexSequence"
  }, workers = [], requestId = 0;
  function createWorker(url) {
    var worker = {
      object: new Worker(url),
      pending: 0,
      requests: {}
    };
    return worker.object.onmessage = function(event) {
      var data = event.data;
      worker.pending -= data.count, worker.requests[data.id][data.action](data.value), delete worker.requests[data.id];
    }, worker;
  }
  function initWorkers(count) {
    for (var source = "self.ready = WebAssembly.instantiate(new Uint8Array([" + new Uint8Array(wasm) + "]), {}).then(function(result) { result.instance.exports.__wasm_call_ctors(); return result.instance; });self.onmessage = " + workerProcess.name + ";" + decode.toString() + workerProcess.toString(), blob = new Blob([source], { type: "text/javascript" }), url = URL.createObjectURL(blob), i = workers.length; i < count; ++i)
      workers[i] = createWorker(url);
    for (var i = count; i < workers.length; ++i)
      workers[i].object.postMessage({});
    workers.length = count, URL.revokeObjectURL(url);
  }
  function decodeWorker(count, size, source, mode, filter) {
    for (var worker = workers[0], i = 1; i < workers.length; ++i)
      workers[i].pending < worker.pending && (worker = workers[i]);
    return new Promise(function(resolve4, reject) {
      var data = new Uint8Array(source), id = ++requestId;
      worker.pending += count, worker.requests[id] = { resolve: resolve4, reject }, worker.object.postMessage({ id, count, size, source: data, mode, filter }, [data.buffer]);
    });
  }
  function workerProcess(event) {
    var data = event.data;
    self.ready.then(function(instance2) {
      if (!data.id)
        return self.close();
      try {
        var target = new Uint8Array(data.count * data.size);
        decode(instance2, instance2.exports[data.mode], target, data.count, data.size, data.source, instance2.exports[data.filter]), self.postMessage({ id: data.id, count: data.count, action: "resolve", value: target }, [target.buffer]);
      } catch (error) {
        self.postMessage({ id: data.id, count: data.count, action: "reject", value: error });
      }
    });
  }
  return {
    ready,
    supported: !0,
    useWorkers: function(count) {
      initWorkers(count);
    },
    decodeVertexBuffer: function(target, count, size, source, filter) {
      decode(instance, instance.exports.meshopt_decodeVertexBuffer, target, count, size, source, instance.exports[filters[filter]]);
    },
    decodeIndexBuffer: function(target, count, size, source) {
      decode(instance, instance.exports.meshopt_decodeIndexBuffer, target, count, size, source);
    },
    decodeIndexSequence: function(target, count, size, source) {
      decode(instance, instance.exports.meshopt_decodeIndexSequence, target, count, size, source);
    },
    decodeGltfBuffer: function(target, count, size, source, mode, filter) {
      decode(instance, instance.exports[decoders[mode]], target, count, size, source, instance.exports[filters[filter]]);
    },
    decodeGltfBufferAsync: function(count, size, source, mode, filter) {
      return workers.length > 0 ? decodeWorker(count, size, source, decoders[mode], filters[filter]) : ready.then(function() {
        var target = new Uint8Array(count * size);
        return decode(instance, instance.exports[decoders[mode]], target, count, size, source, instance.exports[filters[filter]]), target;
      });
    }
  };
})();

// node_modules/meshoptimizer/meshopt_simplifier.js
var MeshoptSimplifier = (function() {
  var wasm = "b9H79Tebbbe;veC9Geueu9Geub9Gbb9Gsuuuuuuuuuuuu99uueu9Gvuuuuub9Gruuuuuuub9Gouuuuuue999Gvuuuuueu9Gzuuuuuuuuuuu99uuuub9Gquuuuuuu99uueu9GPuuuuuuuuuuu99uueu9Gquuuuuuuu99ueu9Gruuuuuu99eu9Gwuuuuuu99ueu9Giuuue999GDuuuuuuuuueu9Gkuuuuuuuu99uub9Gluuuueu9Gluuuub9Giuuueui3EdilvorlwDiqkrxmPszdHObAAbeAlve9Weiiviebeoweuecj:Gdkr:Sdmo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bbz9TW79O9V9Wt9F79P9T9W29P9M95bw8E9TW79O9V9Wt9F79P9T9W29P9M959x9Pt9OcttV9P9I91tW7bD8A9TW79O9V9Wt9F79P9T9W29P9M959x9Pt9O9v9W9K9HtWbqQ9TW79O9V9Wt9F79P9T9W29P9M959t29V9W9W95bkX9TW79O9V9Wt9F79P9T9W29P9M959qV919UWbmQ9TW79O9V9Wt9F79P9T9W29P9M959q9V9P9Ut7bPX9TW79O9V9Wt9F79P9T9W29P9M959t9J9H2WbsP9TW79O9V9Wt9FVW9TW79Obza9TW79O9V9Wt9F9V9Wt9P9T9P96W9wWVtW94SWt9J9O9sW9T9H9WbA59TW79O9V9Wt9F9NW9UWV9HtW9q9V79Pt9P9V9U9sW9T9H9WbCl79IV9RbXDwebcekdKYq:p:1dElbzOk:Q:tekYue99iuQ99eui99Due99xue9:w998Jjjjjbcj;sb9Rgs8Kjjjjbcbhzasc:Cefcbc;Kbz:xjjjb8AdnabaeSmbabaeadcdtz:wjjjb8AkdnamcdGTmbalcrfci4cbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egecdtfaHBdbasaecefBd;8ecbhlcbhednadTmbabheadhOinaHaeydbci4fcb86bbaeclfheaOcufgOmbkcbhlabheadhOinaHaeydbgAci4fgCaCRbbgCceaAcrGgAtV86bbaCcu7aA4ceGalfhlaeclfheaOcufgOmbkcualcdtalcFFFFi0Ehekaecbyd;y:L:cjbHjjjjbbhzasc:Cefasyd;8egecdtfazBdbasaecefBd;8ealcd4alfhOcehHinaHgecethHaeaO6mbkcbhXcuaecdtgOaecFFFFi0Ecbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egAcdtfaHBdbasaAcefBd;8eaHcFeaOz:xjjjbhQdnadTmbaecufhLcbhKindndnaQabaKcdtfgYydbgAc:v;t;h;Ev2aLGgOcdtfgCydbgHcuSmbceheinazaHcdtfydbaASmdaOaefhHaecefheaQaHaLGgOcdtfgCydbgHcu9hmbkkazaXcdtfaABdbaCaXBdbaXhHaXcefhXkaYaHBdbaKcefgKad9hmbkkaQcbyd;C:L:cjbH:bjjjbbasasyd;8ecufBd;8ekcbh8AcualcefgecdtaecFFFFi0Ecbyd;y:L:cjbHjjjjbbhKasc:Cefasyd;8egecdtfaKBdbasaKBdNeasaecefBd;8ecuadcitadcFFFFe0Ecbyd;y:L:cjbHjjjjbbhEasc:Cefasyd;8egecdtfaEBdbasaEBd:yeasaecefBd;8eascNefabadalcbz:cjjjbcualcdtgealcFFFFi0Eg3cbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egOcdtfaHBdbasaOcefBd;8ea3cbyd;y:L:cjbHjjjjbbhXasc:Cefasyd;8egOcdtfaXBdbasaOcefBd;8eaHaXaialavazasc:Cefz:djjjbalcbyd;y:L:cjbHjjjjbbh5asc:Cefasyd;8egOcdtfa5BdbasaOcefBd;8ea3cbyd;y:L:cjbHjjjjbbhOasc:Cefasyd;8egAcdtfaOBdbasaAcefBd;8ea3cbyd;y:L:cjbHjjjjbbhAasc:Cefasyd;8egCcdtfaABdbasaCcefBd;8eaOcFeaez:xjjjbh8EaAcFeaez:xjjjbh8FdnalTmbindnaKa8AgAcefg8AcdtfydbgCaKaAcdtgefydbgOSmbaCaO9RhYaEaOcitfhaa8Faefhha8EaefhLcbhCindndnaaaCcitfydbgQaA9hmbaLaABdbahaABdbxekdnaKaQcdtggfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheinaeydbaASmdaecwfheaOcufgOmbkka8FagfgeaAaQaeydbcuSEBdbaLaQaAaLydbcuSEBdbkaCcefgCaY9hmbkka8Aal9hmbkaHhOaXhAa8EhQa8FhCcbheindndnaeaOydbgL9hmbdnaeaAydbgL9hmbaQydbhLdnaCydbgYcu9hmbaLcu9hmba5aefcb86bbxikdnaYcuSmbaLcuSmbaeaYSmbaHaYcdtfydbaHaLcdtfydb9hmba5aefcd86bbxika5aefhadnaeaYSmbaeaLSmbaace86bbxikaacv86bbxdkdnaeaXaLcdtgYfydb9hmbdnaCydbgacuSmbaeaaSmbaQydbggcuSmbaeagSmba8FaYfydbghcuSmbahaLSmba8EaYfydbgYcuSmbaYaLSmbaHaacdtfydbgLaHaYcdtfydb9hmbaLaHagcdtfydbgYSmbaYaHahcdtfydb9hmba5aefcd86bbxika5aefcv86bbxdka5aefcv86bbxeka5aefa5aLfRbb86bbkaOclfhOaAclfhAaQclfhQaCclfhCalaecefge9hmbkdnamcaGTmbcbh8Jindndna5a8Jfg8KRbbg8Lc9:fPlbeebekdndndnaHa8Jcdtfydbgea8J9hmbcbhYcbh8MaqTmednazTmbcbh8Ma8JheinaqazaecdtgefydbfRbbce4a8MVceGh8MaXaefydbgea8J9hmbxikkcbh8Ma8JheinaqaefRbbce4a8MVceGh8MaXaecdtfydbgea8J9hmbxdkka5aefRbbhexeka8JheindnaKaecdtg8AfgeclfydbgOaeydbgeSmbaOae9RhgaEaecitfhhaHa8AfhacbhLinahaLcitfydbgQhednindnaKaecdtgCfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheaaydbhAdninaHaeydbcdtfydbaASmeaecwfheaOcufgOTmdxbkkcbhexdkaXaCfydbgeaQ9hmbkcehekaYaeVhYaLcefgLag9hmbkkaXa8Afydbgea8J9hmbka8LclciaYceGEa8MEheka8Kae86bbka8Jcefg8Jal9hmbkkdnaqTmbdndnazTmbazheaHhOalhAindnaqaeydbfRbbceGTmba5aOydbfcv86bbkaeclfheaOclfhOaAcufgAmbxdkkaqheaHhOalhAindnaeRbbceGTmba5aOydbfcv86bbkaecefheaOclfhOaAcufgAmbkkaHhealhAa5hOindna5aeydbfRbbcv9hmbaOcv86bbkaeclfheaOcefhOaAcufgAmbkkamceGTmba5healhOindndnaeRbbcufPlbeebekaecv86bbkaecefheaOcufgOmbkkcbh8Ncualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbh8Kasc:Cefasyd;8egecdtfa8KBdbasaecefBd;8eascbBd:qeas9cb83i1ea8Kaialavazasc1efz:ejjjbhydndnaDmbcbh8PcbhaxekcbhaawhecbhOindnaeIdbJbbbb9ETmbasaacdtfaOBdbaacefhakaeclfheaDaOcefgO9hmbkcuaaal2gecdtaecFFFFi0Ecbyd;y:L:cjbHjjjjbbh8Pasc:Cefasyd;8egecdtfa8PBdbasaecefBd;8ealTmbdnaambcbhaxekarcd4hgdnazTmbaacdthhcbhLa8PhYinaoazaLcdtfydbag2cdtfhQasheaYhOaahAinaOaQaeydbcdtgCfIdbawaCfIdbNUdbaeclfheaOclfhOaAcufgAmbkaYahfhYaLcefgLal9hmbxdkkaacdthhcbhLa8PhYinaoaLag2cdtfhQasheaYhOaahAinaOaQaeydbcdtgCfIdbawaCfIdbNUdbaeclfheaOclfhOaAcufgAmbkaYahfhYaLcefgLal9hmbkkcualc8S2gOalc;D;O;f8U0EgCcbyd;y:L:cjbHjjjjbbheasc:Cefasyd;8egAcdtfaeBdbasaAcefBd;8eaecbaOz:xjjjbhIcbh8RcbhgdnaaTmbcbh8NaCcbyd;y:L:cjbHjjjjbbhgasc:Cefasyd;8egecdtfagBdbasaecefBd;8eagcbaOz:xjjjb8Acuaaal2gecltgOaecFFFFb0Ecbyd;y:L:cjbHjjjjbbh8Rasc:Cefasyd;8egecdtfa8RBdbasaecefBd;8ea8RcbaOz:xjjjb8AamcjjjjdGTmbcualcltgealcFFFFb0Ecbyd;y:L:cjbHjjjjbbh8Nasc:Cefasyd;8egOcdtfa8NBdbasaOcefBd;8ea8Ncbaez:xjjjb8AkdnadTmbcbhQabhOina8KaOclfydbgLcx2fgeIdba8KaOydbgYcx2fgAIdbg8S:tgRa8KaOcwfydbghcx2fgCIdlaAIdlg8U:tg8VNaeIdla8U:tg8WaCIdba8S:tg8XN:tg8Ya8YNa8WaCIdwaAIdwg8Z:tg80NaeIdwa8Z:tg8Wa8VN:tg81a81Na8Wa8XNaRa80N:tg80a80NMMg8V:rhBa8Yh8Xa80h8Wa81hRdna8VJbbbb9EgATmba8YaB:vh8Xa80aB:vh8Wa81aB:vhRkaIaHaYcdtfydbgCc8S2fgeaRaB:rg8VaRNNg83aeIdbMUdbaea8Wa8Va8WNgUNg85aeIdlMUdlaea8Xa8Va8XNg86Ng87aeIdwMUdwaeaRaUNgUaeIdxMUdxaea86aRNg88aeIdzMUdzaea8Wa86Ng89aeIdCMUdCaeaRa8Va8Xa8ZNaRa8SNa8Ua8WNMM:mg8:Ng86NgRaeIdKMUdKaea8Wa86Ng8WaeId3MUd3aea8Xa86Ng8XaeIdaMUdaaea86a8:Ng86aeId8KMUd8Kaea8VaeIdyMUdyaIaHaLcdtfydbgLc8S2fgea83aeIdbMUdbaea85aeIdlMUdlaea87aeIdwMUdwaeaUaeIdxMUdxaea88aeIdzMUdzaea89aeIdCMUdCaeaRaeIdKMUdKaea8WaeId3MUd3aea8XaeIdaMUdaaea86aeId8KMUd8Kaea8VaeIdyMUdyaIaHahcdtfydbgYc8S2fgea83aeIdbMUdbaea85aeIdlMUdlaea87aeIdwMUdwaeaUaeIdxMUdxaea88aeIdzMUdzaea89aeIdCMUdCaeaRaeIdKMUdKaea8WaeId3MUd3aea8XaeIdaMUdaaea86aeId8KMUd8Kaea8VaeIdyMUdydna8NTmbdnaATmba8YaB:vh8Ya80aB:vh80a81aB:vh81ka8NaCcltfgeaBJbbbZNgRa80Ng8VaeIdlMUdlaeaRa8YNg8WaeIdwMUdwaeaRa81Ng8XaeIdbMUdbaeaRa8S:ma81Na8Ua80N:ta8Za8YN:tNgRaeIdxMUdxa8NaLcltfgea8VaeIdlMUdlaea8WaeIdwMUdwaea8XaeIdbMUdbaeaRaeIdxMUdxa8NaYcltfgea8VaeIdlMUdlaea8WaeIdwMUdwaea8XaeIdbMUdbaeaRaeIdxMUdxkaOcxfhOaQcifgQad6mbkkdnalTmbJq;x8J88J;n;m;m89J:v:;;w8ZamczGEamc;abGEh80cbhOaHhCazhQaIhea8KhAindnaOaCydb9hmbaOhLdnazTmbaQydbhLka80hRdnaqTmbJbbjZa80aqaLfRbbclGEhRkaecxfgLaLIdbJbbbbMUdbaeczfgLaLIdbJbbbbMUdbaecCfgLaLIdbJbbbbMUdbaeaRaecyfgLIdbg8YNgRaeIdbMUdbaeclfgYaRaYIdbMUdbaecwfgYaRaYIdbMUdbaecKfgYaYIdbaAIdbg8WaRN:tUdbaAcwfIdbh8Vaec3fgYaYIdbaRaAclfIdbg8XN:tUdbaecafgYaYIdbaRa8VN:tUdbaec8KfgYIdbh81aLa8YaRMUdbaYa81aRa8Va8VNa8Wa8WNa8Xa8XNMMNMUdbkaCclfhCaQclfhQaec8SfheaAcxfhAalaOcefgO9hmbkkdnadTmbcbh8AabhLinaba8AcdtfhYcbheindna5aLaefydbgCfRbbgOTmba5aYaec:G:G:cjbfydbcdtfydbgQfRbbcFeGgATmbdnaOclSghmbaOci6mbaAclSmbaAcd0mekdnaOcd0mba8EaCcdtfydbaQ9hmekdnaAcd0mba8FaQcdtfydbaC9hmekdndnahmbaAcl9hmekaOciSmeaAciSmekJbbbZJbbbZJbbacaAcdSEaOcdSEhUdna8KaYaec:K:G:cjbfydbcdtfydbcx2fgOIdwa8KaCcx2fgAIdwg86:tg8Sa8KaQcx2fghIdwa86:tg8Xa8XNahIdbaAIdbg8U:tg80a80NahIdlaAIdlg8Z:tg8Va8VNMMg81Na8Xa8Sa8XNaOIdba8U:tg83a80Na8VaOIdla8Z:tg85NMMg8WN:tg8Ya8YNa83a81Na80a8WN:tgRaRNa85a81Na8Va8WN:tg8Wa8WNMMgBJbbbb9ETmba8YaB:rgB:vh8Ya8WaB:vh8WaRaB:vhRkaUa81:rNgBa8Ya86NaRa8UNa8Za8WNMM:mg81Ng87a81Nh88a80a85Na8Va83N:tg81a81Na8Va8SNa8Xa85N:tg8Va8VNa8Xa83Na80a8SN:tg8Xa8XNMMg83:rh80a8Ya87Nh85a8Wa87Nh89aRa87Nh87a8WaBa8YNg8SNh8:a8SaRNhZaRaBa8WNgnNhca8Ya8SNh8Ya8WanNh8WaRaBaRNNh8Sdna83Jbbbb9ETmba81a80:vh81a8Xa80:vh8Xa8Va80:vh8VkaIaHaCcdtfydbc8S2fgOaOIdba8Sa8VaUa80:rNgRa8VNNMg80MUdbaOa8Wa8XaRa8XNg8SNMg83aOIdlMUdlaOa8Ya81aRa81Ng8WNMg8YaOIdwMUdwaOaca8Va8SNMg8SaOIdxMUdxaOaZa8Wa8VNMgUaOIdzMUdzaOa8:a8Xa8WNMg8WaOIdCMUdCaOa87a8VaRa81a86Na8Va8UNa8Za8XNMMg86:mNgRNMg8VaOIdKMUdKaOa89a8XaRNMg8XaOId3MUd3aOa85a81aRNMg81aOIdaMUdaaOa88a86aRN:tgRaOId8KMUd8KaOaBaOIdyMUdyaIaHaQcdtfydbc8S2fgOa80aOIdbMUdbaOa83aOIdlMUdlaOa8YaOIdwMUdwaOa8SaOIdxMUdxaOaUaOIdzMUdzaOa8WaOIdCMUdCaOa8VaOIdKMUdKaOa8XaOId3MUd3aOa81aOIdaMUdaaOaRaOId8KMUd8KaOaBaOIdyMUdykaeclfgecx9hmbkaLcxfhLa8Acifg8Aad6mbkkdnamcjeGTmbalTmbcbh9cindnaKa9cgecdtgOfydbghaKaecefg9ccdtfydbg8M9pmba8Kaecx2fhDaIaHaOfydbgCc8S2fh8AindnaHaEahcitfgeydbgLcdtfydbg8JaC0mbaeydlh8LcuhAaLheindnaKaecdtgYfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheindnaHaeydbcdtfydbaC9hmbaAcu9hhQaLhAaQmbaeclfydbhAkaecwfheaOcufgOmbkkaXaYfydbgeaL9hmbkaAaLSmbaAcuSmba8KaLcx2fgeIdbaDIdbg81:tgRa8Ka8Lcx2fgOIdlaDIdlg80:tg8XNaeIdla80:tg8VaOIdba81:tg8YN:tg86a8KaAcx2fgAIdba81:tg8Za8VNaAIdla80:tg83aRN:tg8SNa8VaOIdwaDIdwgB:tg8UNaeIdwaB:tg8Wa8XN:tg85a83a8WNaAIdwaB:tg87a8VN:tgUNa8Wa8YNaRa8UN:tg88a87aRNa8Za8WN:tg89NMMa86a86Na85a85Na88a88NMM:rJ:A:z9z:;Na8Sa8SNaUaUNa89a89NMM:rN9Gmbdna8Ua8Wa8WNaRaRNa8Va8VNMMg8SNa8Wa8Ua8WNa8YaRNa8Va8XNMMg86N:tg8Ua8UNa8Ya8SNaRa86N:tg8Ya8YNa8Xa8SNa8Va86N:tg86a86NMMg8XJbbbb9ETmba8Ua8X:rg8X:vh8Ua86a8X:vh86a8Ya8X:vh8Yka8S:rg8Xa8UaBNa8Ya81Na80a86NMM:mgUNg85aUNhUa8Ua85Nh88a86a85Nh89a8Ya85Nh8:a86a8Xa8UNg85NhZa85a8YNhna8Ya8Xa86NgcNhJa8Ua85Nh8Ua86acNh86a8Ya8Xa8YNNh85dna87a8SNa8Wa87a8WNa8ZaRNa8Va83NMMg8YN:tg8Wa8WNa8Za8SNaRa8YN:tgRaRNa83a8SNa8Va8YN:tg8Va8VNMMg8YJbbbb9ETmba8Wa8Y:rg8Y:vh8Wa8Va8Y:vh8VaRa8Y:vhRka8Aa8AIdba85aRa8XaRNNMg8SMUdba8Aa86a8Va8Xa8VNg8ZNMg86a8AIdlMUdla8Aa8Ua8Wa8Xa8WNg8YNMg8Ua8AIdwMUdwa8AaJaRa8ZNMg8Za8AIdxMUdxa8Aana8YaRNMg83a8AIdzMUdza8AaZa8Va8YNMg85a8AIdCMUdCa8Aa8:aRa8Xa8WaBNaRa81Na80a8VNMMg81:mNg8YNMgRa8AIdKMUdKa8Aa89a8Va8YNMg8Va8AId3MUd3a8Aa88a8Wa8YNMg8Wa8AIdaMUdaa8AaUa81a8YN:tg8Ya8AId8KMUd8Ka8Aa8Xa8XMg8Xa8AIdyMUdyaIa8Jc8S2fgea8SaeIdbMUdbaea86aeIdlMUdlaea8UaeIdwMUdwaea8ZaeIdxMUdxaea83aeIdzMUdzaea85aeIdCMUdCaeaRaeIdKMUdKaea8VaeId3MUd3aea8WaeIdaMUdaaea8YaeId8KMUd8Kaea8XaeIdyMUdykahcefgha8M9hmbkka9cal9hmbkkdnadTmbaaTmbcbhYinJbbbbh80a8KabaYcdtfgeclfydbgLcx2fgOIdwa8Kaeydbghcx2fgAIdwg8Z:tg8Va8VNaOIdbaAIdbg83:tg8Wa8WNaOIdlaAIdlg85:tg8Xa8XNMMg8Sa8Kaecwfydbg8Acx2fgeIdwa8Z:tg8YNa8Va8YNa8WaeIdba83:tg81Na8XaeIdla85:tgBNMMgRa8VN:tJbbbbJbbjZa8Sa8Ya8YNa81a81NaBaBNMMg8UNaRaRN:tg86:va86Jbbbb9BEg86Nh88a8Ua8VNaRa8YN:ta86Nh89a8SaBNaRa8XN:ta86Nh8:a8Ua8XNaRaBN:ta86NhZa8Sa81NaRa8WN:ta86Nhna8Ua8WNaRa81N:ta86Nhca8WaBNa8Xa81N:tgRaRNa8Xa8YNa8VaBN:tgRaRNa8Va81Na8Wa8YN:tgRaRNMM:rJbbbZNhRa8Pahaa2g8JcdtfhOa8Pa8Aaa2g8McdtfhAa8PaLaa2gDcdtfhCa8Z:mhJa85:mh9ea83:mhTascjdfheaahQJbbbbhBJbbbbh86Jbbbbh8SJbbbbh8UJbbbbh8ZJbbbbh83Jbbbbh85Jbbbbh87JbbbbhUinaecwfaRa89aCIdbaOIdbg8Y:tg8XNa88aAIdba8Y:tg81NMg8VNUdbaeclfaRaZa8XNa8:a81NMg8WNUdbaeaRaca8XNana81NMg8XNUdbaecxfaRaJa8VNa9ea8WNa8YaTa8XNMMMg8YNUdbaRa8Va8WNNa8ZMh8ZaRa8Va8XNNa8UMh8UaRa8Wa8XNNa8SMh8SaRa8Ya8YNNaUMhUaRa8Va8YNNa87Mh87aRa8Wa8YNNa85Mh85aRa8Xa8YNNa83Mh83aRa8Va8VNNa86Mh86aRa8Wa8WNNaBMhBaRa8Xa8XNNa80Mh80aOclfhOaCclfhCaAclfhAaeczfheaQcufgQmbkagahc8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdyagaLc8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdyaga8Ac8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdya8Ra8JcltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8RaDcltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8Ra8McltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbkaYcifgYad6mbkkcbhAdndnamcwGgSmbJbbbbh86cbh9hcbh9icbh6xekcbh9ha3cbyd;y:L:cjbHjjjjbbh6asc:Cefasyd;8egecdtfa6BdbasaecefBd;8ecua6alabadaHz:fjjjbgCcltaCcjjjjiGEcbyd;y:L:cjbHjjjjbbh9iasc:Cefasyd;8egecdtfa9iBdbasaecefBd;8ea9iaCa6a8Kalz:gjjjbJFFuuh86aCTmba9iheaChOinaeIdbgRa86a86aR9EEh86aeclfheaOcufgOmbkaCh9hkdnalTmbaKclfheaKydbhCa5hOalhQcbhAincbaeydbgLaC9RaORbbcpeGEaAfhAaOcefhOaeclfheaLhCaQcufgQmbkaAce4hAkcuadaA9Rcifg9kcx2a9kc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbh0asc:Cefasyd;8egecdtfa0BdbasaecefBd;8ecua9kcdta9kcFFFFi0Ecbyd;y:L:cjbHjjjjbbh9masc:Cefasyd;8egecdtfa9mBdbasaecefBd;8ea3cbyd;y:L:cjbHjjjjbbh9nasc:Cefasyd;8egecdtfa9nBdbasaecefBd;8ealcbyd;y:L:cjbHjjjjbbh9oasc:Cefasyd;8egecdtfa9oBdbasaecefBd;8eaxaxNayJbbjZamclGEg9pa9pN:vh87JbbbbhUdnadak9nmbdna9kci6mbamcjdGh9qaaclth9ra0cwfh9sJbbbbh85JbbbbhUinascNefabadalaHz:cjjjbabh8Acbh3cbh9tinaba9tcdtfh8McbheindnaHa8AaefydbgAcdtghfydbgCaHa8Maec:W:G:cjbfydbcdtfydbgOcdtg8JfydbgQSmba5aOfRbbgYco2a5aAfRbbgLfRb;a:G:cjbg8LaLco2aYfgDRb;a:G:cjbg9cVcFeGTmbdnaQaC9nmbaDRb;W:G:cjbcFeGmekdnaLcufcFeGce0mbaYTmba8EahfydbaO9hmekdnaLTmbaYcufcFeGce0mba8Fa8JfydbaA9hmeka0a3cx2fgCaOaAa9ccFeGgQEBdlaCaAaOaQEBdbaCaQa8LGcb9hBdwa3cefh3kaeclfgecx9hmbkdna9tcifg9tad9pmba8Acxfh8Aa3cifa9k9nmekka3TmdcbhDinaIaHa0aDcx2fghydbgLcdtgCfydbg8Jc8S2fgeIdwa8KahydlgYcx2fgOIdwg8WNaeIdzaOIdbg8XNaeIdaMgRaRMMa8WNaeIdlaOIdlg8YNaeIdCa8WNaeId3MgRaRMMa8YNaeIdba8XNaeIdxa8YNaeIdKMgRaRMMa8XNaeId8KMMM:lhRJbbbbJbbjZaeIdyg8V:va8VJbbbb9BEh8Vdndnahydwg8MmbJFFuuhBxekJbbbbJbbjZaIaHaYcdtfydbc8S2fgeIdyg81:va81Jbbbb9BEaeIdwa8KaLcx2fgOIdwg81NaeIdzaOIdbg80NaeIdaMgBaBMMa81NaeIdlaOIdlgBNaeIdCa81NaeId3Mg81a81MMaBNaeIdba80NaeIdxaBNaeIdKMg81a81MMa80NaeId8KMMM:lNhBka8VaRNh80dnaaTmbagaLc8S2fgAIdwa8WNaAIdza8XNaAIdaMgRaRMMa8WNaAIdla8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8PaYaa2gQcdtfhOa8RaLaa2g8AcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEh8Sdndna8MmbJbbbbhRxekagaYc8S2fgAIdwa8KaLcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Pa8AcdtfhOa8RaQcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEhRka80a8SMh80aBaRMhBdndndna5aLfRbbc9:fPibeedkdna8Fa8Ea8EaCfydbaYSEaXaCfydbgQcdtfydbgCcu9hmbaXaYcdtfydbhCkagaQc8S2fgAIdwa8KaCcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8PaCaa2g8AcdtfhOa8RaQaa2g8JcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEh8Sdndna8MmbJbbbbhRxekagaCc8S2fgAIdwa8KaQcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Pa8JcdtfhOa8Ra8AcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEhRka80a8SMh80aBaRMhBxdkaXaCfydbgCaLSmbaHaYcdtfydbh8Aindndna8EaCcdtgQfydbgecuSmbaHaecdtfydba8ASmekdna8FaQfydbgecuSmbaHaecdtfydba8ASmekaYhekagaCc8S2fgAIdwa8Kaecx2fgOIdwg8WNaAIdzaOIdbg8XNaAIdaMgRaRMMa8WNaAIdlaOIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Paeaa2cdtfhOa8RaCaa2cltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbka80aR:lgRa81aRa819DEaRa9qEMh80aXaQfydbgCaL9hmbkkdna5aYfRbbgeciSmbaecl9hmeka8MTmbaXaYcdtfydbgCaYSmbindndna8EaCcdtgQfydbgecuSmbaHaecdtfydba8JSmekdna8FaQfydbgecuSmbaHaecdtfydba8JSmekaLhekagaCc8S2fgAIdwa8Kaecx2fgOIdwg8WNaAIdzaOIdbg8XNaAIdaMgRaRMMa8WNaAIdlaOIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Paeaa2cdtfhOa8RaCaa2cltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaBaR:lgRa81aRa819DEaRa9qEMhBaXaQfydbgCaY9hmbkkahaBa80aBa809DgeEUdwahaLaYaea8Mcb9hGgeEBdlahaYaLaeEBdbaDcefgDa39hmbkascjdfcbcj;qbz:xjjjb8Aa9shea3hOinascjdfaeydbcA4cF8FGgAcFAaAcFA6EcdtfgAaAydbcefBdbaecxfheaOcufgOmbkcbhecbhOinascjdfaefgAydbhCaAaOBdbaCaOfhOaeclfgecj;qb9hmbkcbhea9shOinascjdfaOydbcA4cF8FGgAcFAaAcFA6EcdtfgAaAydbgAcefBdba9maAcdtfaeBdbaOcxfhOa3aecefge9hmbkadak9RgAci9Uh9udnalTmbcbhea9nhOinaOaeBdbaOclfhOalaecefge9hmbkkcbh9va9ocbalz:xjjjbh9caAcO9Uh9wa9uce4h9tcbh8Lcbh8Mdnina0a9ma8Mcdtfydbcx2fg8JIdwgRa879Emea8La9u9pmeJFFuuh8Vdna9ta39pmba0a9ma9tcdtfydbcx2fIdwJbb;aZNh8VkdnaRa8V9ETmbaRaU9ETmba8La9w0mdkdna9caHa8JydlgDcdtg9xfg8AydbgAfg9yRbba9caHa8Jydbghcdtg9zfydbgefg9ARbbVmba5ahfRbbh9BdndnaKaecdtfgOclfydbgCaOydbgOSmbaCaO9RhCa8KaAcx2fhLa8Kaecx2fhYaEaOcitfheindna9naeydbcdtfydbgOaASmba9naeclfydbcdtfydbgQaASmbaOaQSmba8KaQcx2fgQIdba8KaOcx2fgOIdbg8W:tgRaYIdlaOIdlg8X:tg80NaQIdla8X:tg8VaYIdba8W:tgBN:tg8YaRaLIdla8X:tg8SNa8VaLIdba8W:tg8UN:tg8XNa8VaYIdwaOIdwg81:tg8ZNaQIdwa81:tg8Wa80N:tg80a8VaLIdwa81:tg83Na8Wa8SN:tg8VNa8WaBNaRa8ZN:tg81a8Wa8UNaRa83N:tgRNMMa8Ya8YNa80a80Na81a81NMMa8Xa8XNa8Va8VNaRaRNMMN:rJbbj8:N9FmikaecwfheaCcufgCmbkkdndna9Bc99fcFeGce0mba9na9zfaDBdbaXa9zfydbgeahSmeina8AydbhAdndna8EaecdtgOfydbgecuSmbaHaecdtfydbaASmekdna8FaOfydbgecuSmbaHaecdtfydbaASmekaDheka9naOfaeBdbaXaOfydbgeah9hmbxdkkdndna9BcFeGcdSmbaDhexekdna8Fa8Ea8Ea9zfydbaDSEaXa9zfydbghcdtfydbgecu9hmbaXa9xfydbheka9na9zfaDBdbka9nahcdtfaeBdbka9Ace86bba9yce86bba8JIdwgRaUaUaR9DEhUa9vcefh9vcecda9BcFeGceSEa8Lfh8Lxeka9tcefh9tka8Mcefg8Ma39hmbkka9vTmddnalTmbcbhLcbhhindna9nahcdtgefydbgAahSmbaHaAcdtfydbh8AdnahaHaefydb9hg8JmbaIa8Ac8S2fgeaIahc8S2fgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxaeaOIdzaeIdzMUdzaeaOIdCaeIdCMUdCaeaOIdKaeIdKMUdKaeaOId3aeId3MUd3aeaOIdaaeIdaMUdaaeaOId8KaeId8KMUd8KaeaOIdyaeIdyMUdya8NTmba8Na8Acltfgea8NahcltfgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxkaaTmbagaAc8S2fgeagahc8S2g8MfgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxaeaOIdzaeIdzMUdzaeaOIdCaeIdCMUdCaeaOIdKaeIdKMUdKaeaOId3aeId3MUd3aeaOIdaaeIdaMUdaaeaOId8KaeId8KMUd8KaeaOIdyaeIdyMUdya9raA2hYa8RhOaahCinaOaYfgeaOaLfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8JmbJbbbbJbbjZaIa8MfgeIdygR:vaRJbbbb9BEaeIdwa8Ka8Acx2fgOIdwgRNaeIdzaOIdbg8VNaeIdaMg8Wa8WMMaRNaeIdlaOIdlg8WNaeIdCaRNaeId3MgRaRMMa8WNaeIdba8VNaeIdxa8WNaeIdKMgRaRMMa8VNaeId8KMMM:lNgRa85a85aR9DEh85kaLa9rfhLahcefghal9hmbkcbhOa8EheindnaeydbgAcuSmbdnaOa9naAcdtgCfydbgA9hmbcuhAa8EaCfydbgCcuSmba9naCcdtfydbhAkaeaABdbkaeclfhealaOcefgO9hmbkcbhOa8FheindnaeydbgAcuSmbdnaOa9naAcdtgCfydbgA9hmbcuhAa8FaCfydbgCcuSmba9naCcdtfydbhAkaeaABdbkaeclfhealaOcefgO9hmbkka85aUaaEh85cbhOabhecbhAindnaHa9naeydbcdtfydbgLcdtfydbgCaHa9naeclfydbcdtfydbgYcdtfydbgQSmbaCaHa9naecwfydbcdtfydbg8AcdtfydbghSmbaQahSmbabaOcdtfgCaLBdbaCcwfa8ABdbaCclfaYBdbaOcifhOkaecxfheaAcifgAad6mbkdndnaSmbaOhdxekdnaOak0mbaOhdxekdna86a859FmbaOhdxekJFFuuh86cbhdabhecbhAindna9ia6aeydbgCcdtfydbcdtfIdbgRa859ETmbaeclf8Pdbh9CabadcdtfgQaCBdbaQclfa9C83dbaRa86a86aR9EEh86adcifhdkaecxfheaAcifgAaO6mbkkadak0mbxdkkascNefabadalaHz:cjjjbkdndnadak0mbadhYxekdnaSmbadhYxekdna86a879FmbadhYxekcehQina86Jbb;aZNgRa87aRa879DEh8WJbbbbhRdna9hTmba9ihea9hhOinaeIdbg8VaRa8Va8W9FEaRa8VaR9EEhRaeclfheaOcufgOmbkkJFFuuh86cbhYabhecbhOindna9ia6aeydbgAcdtfydbcdtfIdbg8Va8W9ETmbaeclf8Pdbh9CabaYcdtfgCaABdbaCclfa9C83dba8Va86a86a8V9EEh86aYcifhYkaecxfheaOcifgOad6mbkdnaQaYad9hVceGmbadhYxdkaRaUaUaR9DEhUaYak9nmecbhQaYhda86a879FmbkkdnamcjjjjdGTmba9ocbalz:xjjjbh8AdnaYTmbabheaYhOina8AaeydbgAfce86bba8AaHaAcdtfydbfce86bbaeclfheaOcufgOmbkkascNefabaYalaHz:cjjjbdndnalTmbcbhCindna8AaCfRbbTmbdna5aCfRbbPlbeebekdnaHaCcdtgLfydbgeaCSmba8KaCcx2fgOa8Kaecx2fgeydwBdwaOae8Pdb83dbxekaIaCc8S2fgQIdygnanJL:3;rUNgRMh87aQIdwgxaRMh8SaQIdlg9DaRMh8UaQIdbg9EaRMh81aQIdag9FaRa8KaCcx2fg8JIdwg88N:th8ZaQId3g9GaRa8JIdlg89N:th83aQIdKg9Ha8JIdbg8:aRN:th80JbbbbhZaQIdCg9IJbbbbMh85aQIdzg9JJbbbbMhBaQIdxg9KJbbbbMh86dndnaaTmbaChAinJbbbba87agaAc8S2fgOIdygR:vaRJbbbb9BEhRa8RaAaa2cltfheaOIdaa87Na8ZMh8ZaOId3a87Na83Mh83aOIdKa87Na80Mh80aOIdCa87Na85Mh85aOIdza87NaBMhBaOIdxa87Na86Mh86aOIdwa87Na8SMh8SaOIdla87Na8UMh8UaOIdba87Na81Mh81aahOina8ZaecwfIdbg8VaecxfIdbg8YNaRN:th8Za83aeclfIdbg8Wa8YNaRN:th83a85a8Wa8VNaRN:th85a81aeIdbg8Xa8XNaRN:th81a80a8Xa8YNaRN:th80aBa8Xa8VNaRN:thBa86a8Xa8WNaRN:th86a8Sa8Va8VNaRN:th8Sa8Ua8Wa8WNaRN:th8UaeczfheaOcufgOmbkaXaAcdtfydbgAaC9hmbka8NTmba8NaCcltfgeIdxhTaeIdwhcaeIdlhJaeIdbhRxekJbbbbhTJbbbbhcJbbbbhJJbbbbhRkaBa81:vg8Wa80Na8Z:ta85aBa86a81:vg8VN:tg8Za8Ua86a8VN:tg8Y:vg8Xa8Va80Na83:tg8UN:th83acaRa8WN:taJaRa8VN:tg86a8XN:tg85a8SaBa8WN:ta8Za8XN:tgB:vg8S:mh8Za86a8Y:vgc:mhJdnJbbbbaRaRa81:vg9eN:ta86acN:ta85a8SN:tg86:la87J:983:g81NgR9ETmba8Za83NaJa8UNa9ea80NaT:tMMa86:vhZka81:laR9ETmba8Y:laR9ETmbaB:laR9ETmba9e:maZNa8W:ma8ZaZNa83aB:vMgBNa8V:maJaZNa8X:maBNa8Ua8Y:vMMg85Na80:ma81:vMMMh87aKaLfgeclfydbgOaeydbge9RhhaEaecitfhLJbbbbhRdnaOaeSg8MmbJbbbbhRaLheahhAina8Kaeclfydbcx2fgOIdwa88:tg8Va8VNaOIdba8::tg8Va8VNaOIdla89:tg8Va8VNMMg8Va8Kaeydbcx2fgOIdwa88:tg8Wa8WNaOIdba8::tg8Wa8WNaOIdla89:tg8Wa8WNMMg8WaRaRa8W9DEgRaRa8V9DEhRaecwfheaAcufgAmbkaR:rgRaRNhRkaBa88:tg8Va8VNa87a8::tg8Va8VNa85a89:tg8Va8VNMMaR9EmbaQId8KhZdna8Mmbina8KaLclfydbcx2fgeIdba8KaLydbcx2fgOIdbg8W:tgRa89aOIdlg8X:tg80NaeIdla8X:tg8Va8:a8W:tg86N:tg8YaRa85a8X:tg8SNa8Va87a8W:tg8UN:tg8XNa8Va88aOIdwg81:tg8ZNaeIdwa81:tg8Wa80N:tg80a8VaBa81:tg83Na8Wa8SN:tg8VNa8Wa86NaRa8ZN:tg81a8Wa8UNaRa83N:tgRNMMa8Ya8YNa80a80Na81a81NMMa8Xa8XNa8Va8VNaRaRNMMN:rJbbj8:N9FmdaLcwfhLahcufghmbkkJbbbbJbbjZan:vanJbbbb9BEgRaxaBNa9Ja87Na9FMg8Va8VMMaBNa9Da85Na9IaBNa9GMg8Va8VMMa85Na9Ea87Na9Ka85Na9HMg8Va8VMMa87NaZMMM:lNaRaxa88Na9Ja8:Na9FMg8Va8VMMa88Na9Da89Na9Ia88Na9GMg8Va8VMMa89Na9Ea8:Na9Ka89Na9HMg8Va8VMMa8:NaZMMM:lNJbb;aZNJ:983:g81M9Emba8JaBUdwa8Ja85Udla8Ja87UdbkaCcefgCal9hmbkdnaambcbhaxdkcbhQindna8AaQfRbbTmbaHaQcdtgefydbaQ9hmba5aQfhhaXaefh8Ja8KaQcx2fhAa8PaQaa2cdtfh8McbhEincuhCdnahRbbc99fcFeGce0mbaQhCa8JydbgeaQSmba8PaEcdtgOfhLa8MaOfIdbhRaQhCinaChOcuhCdnaLaeaa2cdtfIdbaR9CmbaOcuSmbaOhCagaec8S2fIdyagaOc8S2fIdy9ETmbaehCkaXaecdtfydbgeaQ9hmbkka8PaEcdtfhLa8RaEcltfhKaQheinaLaeaa2cdtfJbbbbJbbjZagaeaCaCcuSEgOc8S2fIdygR:vaRJbbbb9BEaKaOaa2cltfgOIdwaAIdwNaOIdbaAIdbNaOIdlaAIdlNMMaOIdxMNUdbaXaecdtfydbgeaQ9hmbkaEcefgEaa9hmbkkaQcefgQal9hmbxdkkaambcbhakaiavaoarawaaala8Ka8Pazasayasc1efa5a8Aaqz:hjjjbkdnamcjjjjlGTmbazmbaYTmbabhecbhLina5aeydbgAfRbbc3thQaecwfgXydbhHcjjjj94hCdna8EaAcdtgEfydbaeclfgKydbgOSmbcjjjj94cba8FaOcdtfydbaASEhCkaeaQaCVaAVBdba5aOfRbbc3thacjjjj94hCcjjjj94hQdna8EaOcdtfydbaHSmbcjjjj94cba8FaHcdtfydbaOSEhQkaKaaaQVaOVBdba5aHfRbbc3thOdna8EaHcdtfydbaASmbcjjjj94cba8FaEfydbaHSEhCkaXaOaCVaHVBdbaecxfheaLcifgLaY6mbkkdnazTmbaYTmbaYheinabazabydbcdtfydbBdbabclfhbaecufgembkkdnaPTmbaPa9paU:rNUdbkdnasyd;8egHTmbaHcdtasc:Ceffc98fheinaeydbcbyd;C:L:cjbH:bjjjbbaec98fheaHcufgHmbkkascj;sbf8KjjjjbaYk;Yieouabydlhvabydbclfcbaicdtz:xjjjbhoadci9UhrdnadTmbdnalTmbaehwadhDinaoalawydbcdtfydbcdtfgqaqydbcefBdbawclfhwaDcufgDmbxdkkaehwadhDinaoawydbcdtfgqaqydbcefBdbawclfhwaDcufgDmbkkdnaiTmbcbhDaohwinawydbhqawaDBdbawclfhwaqaDfhDaicufgimbkkdnadci6mbinaecwfydbhwaeclfydbhDaeydbhidnalTmbalawcdtfydbhwalaDcdtfydbhDalaicdtfydbhikavaoaicdtfgqydbcitfaDBdbavaqydbcitfawBdlaqaqydbcefBdbavaoaDcdtfgqydbcitfawBdbavaqydbcitfaiBdlaqaqydbcefBdbavaoawcdtfgwydbcitfaiBdbavawydbcitfaDBdlawawydbcefBdbaecxfhearcufgrmbkkabydbcbBdbk:todDue99aicd4aifhrcehwinawgDcethwaDar6mbkcuaDcdtgraDcFFFFi0Ecbyd;y:L:cjbHjjjjbbhwaoaoyd9GgqcefBd9GaoaqcdtfawBdbawcFearz:xjjjbhkdnaiTmbalcd4hlaDcufhxcbhminamhDdnavTmbavamcdtfydbhDkcbadaDal2cdtfgDydlgwawcjjjj94SEgwcH4aw7c:F:b:DD2cbaDydbgwawcjjjj94SEgwcH4aw7c;D;O:B8J27cbaDydwgDaDcjjjj94SEgDcH4aD7c:3F;N8N27axGhwamcdthPdndndnavTmbakawcdtfgrydbgDcuSmeadavaPfydbal2cdtfgsIdbhzcehqinaqhrdnadavaDcdtfydbal2cdtfgqIdbaz9CmbaqIdlasIdl9CmbaqIdwasIdw9BmlkarcefhqakawarfaxGgwcdtfgrydbgDcu9hmbxdkkakawcdtfgrydbgDcuSmbadamal2cdtfgsIdbhzcehqinaqhrdnadaDal2cdtfgqIdbaz9CmbaqIdlasIdl9CmbaqIdwasIdw9BmikarcefhqakawarfaxGgwcdtfgrydbgDcu9hmbkkaramBdbamhDkabaPfaDBdbamcefgmai9hmbkkakcbyd;C:L:cjbH:bjjjbbaoaoyd9GcufBd9GdnaeTmbaiTmbcbhDaehwinawaDBdbawclfhwaiaDcefgD9hmbkcbhDaehwindnaDabydbgrSmbawaearcdtfgrydbBdbaraDBdbkabclfhbawclfhwaiaDcefgD9hmbkkk;:odvuv998Jjjjjbca9Rgocbyd1:G:cjbBdKaocb8Pdj:G:cjb83izaocbydN:G:cjbBdwaocb8Pd:m:G:cjb83ibdnadTmbaicd4hrdnabmbdnalTmbcbhwinaealawcdtfydbar2cdtfhDcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkawcefgwad9hmbxikkarcdthwcbhDincbhiinaoczfaifgqaeaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkaeawfheaDcefgDad9hmbxdkkdnalTmbcbhwinabawcx2fgiaealawcdtfydbar2cdtfgDIdbUdbaiaDIdlUdlaiaDIdwUdwcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkawcefgwad9hmbxdkkarcdthlcbhwaehDinabawcx2fgiaeawar2cdtfgqIdbUdbaiaqIdlUdlaiaqIdwUdwcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkaDalfhDawcefgwad9hmbkkJbbbbaoIdbaoIdzgx:tgkakJbbbb9DEgkaoIdlaoIdCgm:tgPaPak9DEgkaoIdwaoIdKgP:tgsasak9DEhsdnabTmbadTmbJbbbbJbbjZas:vasJbbbb9BEhkinabakabIdbax:tNUdbabclfgoakaoIdbam:tNUdbabcwfgoakaoIdbaP:tNUdbabcxfhbadcufgdmbkkdnavTmbavaPUdwavamUdlavaxUdbkask:WlewudnaeTmbcbhvabhoinaoavBdbaoclfhoaeavcefgv9hmbkkdnaiTmbcbhrinadarcdtfhwcbhDinalawaDcdtgvyd:G:G:cjbcdtfydbcdtfydbhodnalawavfydbcdtfydbgqabaqcdtfgkydbgvSmbinakabavgqcdtfgxydbgvBdbaxhkaqav9hmbkkdnaoabaocdtfgkydbgvSmbinakabavgocdtfgxydbgvBdbaxhkaoav9hmbkkdnaqaoSmbabaqaoaqao0Ecdtfaqaoaqao6EBdbkaDcefgDci9hmbkarcifgrai6mbkkdnaembcbskcbhxindnalaxcdtgvfydbax9hmbaxhodnaxabavfgDydbgvSmbaDhqinaqabavgocdtfgkydbgvBdbakhqaoav9hmbkkaDaoBdbkaxcefgxae9hmbkcbhkabhvcbhoindndnaoalydbgq9hmbdnaoavydbgq9hmbavakBdbakcefhkxdkavabaqcdtfydbBdbxekavabaqcdtfydbBdbkalclfhlavclfhvaeaocefgo9hmbkakk;jiilud99euabcbaecltz:xjjjbhvdnalTmbadhoaihralhwinarcwfIdbhDarclfIdbhqavaoydbcltfgkarIdbakIdbMUdbakaqakIdlMUdlakaDakIdwMUdwakakIdxJbbjZMUdxaoclfhoarcxfhrawcufgwmbkkdnaeTmbavhkaehrinakcxfgoIdbhDaocbBdbakakIdbJbbbbJbbjZaD:vaDJbbbb9BEgDNUdbakclfgoaDaoIdbNUdbakcwfgoaDaoIdbNUdbakczfhkarcufgrmbkkdnalTmbinavadydbcltfgkaicwfIdbakIdw:tgDaDNaiIdbakIdb:tgDaDNaiclfIdbakIdl:tgDaDNMMgDakIdxgqaqaD9DEUdxadclfhdaicxfhialcufglmbkkdnaeTmbavcxfhkinabakIdbUdbakczfhkabclfhbaecufgembkkk:moerudnaoTmbaecd4hzdnavTmbaicd4hHavcdthOcbhAindnaPaAfRbbTmbaAhednaDTmbaDaAcdtfydbhekdnasTmbasaefRbbceGmekdnamaAfRbbcvSmbabaeaz2cdtfgiaraAcx2fgCIdbakNaxIdbMUdbaiaCIdlakNaxIdlMUdlaiaCIdwakNaxIdwMUdwkadaeaH2cdtfhXaqheawhiavhCinaXaeydbcdtgQfaiIdbalaQfIdb:vUdbaeclfheaiclfhiaCcufgCmbkkawaOfhwaAcefgAao9hmbxdkkdnasmbcbheaDhiindnaPaefRbbTmbaehCdnaDTmbaiydbhCkamaefRbbcvSmbabaCaz2cdtfgCarIdbakNaxIdbMUdbaCarclfIdbakNaxIdlMUdlaCarcwfIdbakNaxIdwMUdwkaiclfhiarcxfhraoaecefge9hmbxdkkdnaDTmbindnaPRbbTmbasaDydbgefRbbceGmbamRbbcvSmbabaeaz2cdtfgearIdbakNaxIdbMUdbaearclfIdbakNaxIdlMUdlaearcwfIdbakNaxIdwMUdwkaPcefhPaDclfhDamcefhmarcxfhraocufgombxdkkazcdthicbheindnaPaefRbbTmbasaefRbbceGmbamaefRbbcvSmbabarIdbakNaxIdbMUdbabclfarclfIdbakNaxIdlMUdbabcwfarcwfIdbakNaxIdwMUdbkarcxfhrabaifhbaoaecefge9hmbkkk8MbabaeadaialavcbcbcbcbcbaoarawaDz:bjjjbk8MbabaeadaialavaoarawaDaqakaxamaPz:bjjjbkRbababaeadaialavaoarawaDaqakaxcjjjjdVamz:bjjjbk:vgoque99due99duq998Jjjjjbc;Wb9Rgq8Kjjjjbcbhkaqcxfcbc;Kbz:xjjjb8Aaqcualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbgxBdxaqceBd2axaialavcbcbz:ejjjb8AaqcualcdtalcFFFFi0Egmcbyd;y:L:cjbHjjjjbbgiBdzaqcdBd2dndnJFF959eJbbjZawJbbjZawJbbjZ9DE:vawJ9VO:d869DEgw:lJbbb9p9DTmbaw:OhPxekcjjjj94hPkadci9Uhsarco9UhzdndnaombaPcd9imekdnalTmbaPcuf:YhwdnaoTmbcbhvaihHaxhOindndnaoavfRbbceGTmbavcjjjjlVhAxekdndnaOclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcqthAdndnaOcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXVhAdndnaOIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXcCtVhAkaHaABdbaHclfhHaOcxfhOalavcefgv9hmbxdkkaxhvaihOalhHindndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcCthAdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqtaAVhAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaOaAaXVBdbavcxfhvaOclfhOaHcufgHmbkkadTmbcbhkaehvcbhOinakaiavclfydbcdtfydbgHaiavcwfydbcdtfydbgA9haiavydbcdtfydbgXaH9haXaA9hGGfhkavcxfhvaOcifgOad6mbkkarci9UhQdndnaz:Z:rJbbbZMgw:lJbbb9p9DTmbaw:Ohvxekcjjjj94hvkaQ:ZhLcbhKc:bwhzdninakaQ9pmeazaP9Rcd9imeavazcufgOavaO9iEaPcefavaP9kEhYdnalTmbaYcuf:YhwdnaoTmbcbhOaihHaxhvindndnaoaOfRbbceGTmbaOcjjjjlVhAxekdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcqthAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXVhAdndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXcCtVhAkaHaABdbaHclfhHavcxfhvalaOcefgO9hmbxdkkaxhvaihOalhHindndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcCthAdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqtaAVhAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaOaAaXVBdbavcxfhvaOclfhOaHcufgHmbkkcbhOdnadTmbaehvcbhHinaOaiavclfydbcdtfydbgAaiavcwfydbcdtfydbgX9haiavydbcdtfydbgraA9haraX9hGGfhOavcxfhvaHcifgHad6mbkkdnas:ZgCaL:taY:Ygwaz:Y:tg8ANak:ZgEaO:Zg3:tNaEaL:tawaP:Y:tg5Na3aC:tNMg8EJbbbb9BmbaCaE:ta5a8Aa3aL:tNNNa8E:vawMhwkdndnaOaQ0mbaOhkaYhPxekaOhsaYhzkdndnaKcl0mbdnawJbbbZMgw:lJbbb9p9DTmbaw:Ohvxdkcjjjj94hvxekaPazfcd9ThvkaKcefgKcs9hmbkkdndndnakmbJbbjZhwcbhOcdhvaDmexdkalcd4alfhHcehOinaOgvcethOavaH6mbkaqcuavcdtavcFFFFi0Ecbyd;y:L:cjbHjjjjbbgYBdCaqciBd2aqamcbyd;y:L:cjbHjjjjbbgzBdKaqclBd2dnalTmbaPcuf:YhwdnaoTmbcbhOaihAaxhHindndnaoaOfRbbceGTmbaOcjjjjlVhXxekdndnaHclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqthXdndnaHcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaXarVhXdndnaHIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaXarcCtVhXkaAaXBdbaAclfhAaHcxfhHalaOcefgO9hmbxdkkaxhOaihHalhAindndnaOIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcCthXdndnaOclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkarcqtaXVhXdndnaOcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaHaXarVBdbaOcxfhOaHclfhHaAcufgAmbkkaqcuaYavazaialz:mjjjbgXc8S2gvaXc;D;O;f8U0Ecbyd;y:L:cjbHjjjjbbgiBd3aqcvBd2aicbavz:xjjjbhOdnadTmbcbhraehiinaxaiclfydbgocx2fgvIdbaxaiydbgPcx2fgHIdbg3:tgCaxaicwfydbgYcx2fgAIdlaHIdlg8A:tgwNavIdla8A:tgEaAIdba3:tg8EN:tgLaLNaEaAIdwaHIdwg5:tg8FNavIdwa5:tgEawN:tgwawNaEa8ENaCa8FN:tgCaCNMMg8E:rhEJbbnnJbbjZazaPcdtfydbgvazaocdtfydbgASavazaYcdtfydbgoSGgHEh8Fdna8EJbbbb9ETmbaLaE:vhLaCaE:vhCawaE:vhwkaOavc8S2fgvavIdbawa8FaE:rNgEawNNg8FMUdbavaCaEaCNgaNghavIdlMUdlavaLaEaLNg8ENggavIdwMUdwavawaaNgaavIdxMUdxava8EawNg8JavIdzMUdzavaCa8ENg8EavIdCMUdCavawaEaLa5Nawa3Na8AaCNMM:mg8ANg3NgwavIdKMUdKavaCa3NgCavId3MUd3avaLa3NgLavIdaMUdaava3a8ANg3avId8KMUd8KavaEavIdyMUdydnaHmbaOaAc8S2fgva8FavIdbMUdbavahavIdlMUdlavagavIdwMUdwavaaavIdxMUdxava8JavIdzMUdzava8EavIdCMUdCavawavIdKMUdKavaCavId3MUd3avaLavIdaMUdaava3avId8KMUd8KavaEavIdyMUdyaOaoc8S2fgva8FavIdbMUdbavahavIdlMUdlavagavIdwMUdwavaaavIdxMUdxava8JavIdzMUdzava8EavIdCMUdCavawavIdKMUdKavaCavId3MUd3avaLavIdaMUdaava3avId8KMUd8KavaEavIdyMUdykaicxfhiarcifgrad6mbkkcbhAaqcuaXcdtgvaXcFFFFi0Egicbyd;y:L:cjbHjjjjbbgHBdaaqcoBd2aqaicbyd;y:L:cjbHjjjjbbgiBd8KaqcrBd2aHcFeavz:xjjjbhPdnalTmbazhHinJbbbbJbbjZaOaHydbgrc8S2fgvIdygw:vawJbbbb9BEavIdwaxcwfIdbgwNavIdzaxIdbgCNavIdaMgLaLMMawNavIdlaxclfIdbgLNavIdCawNavId3MgwawMMaLNavIdbaCNavIdxaLNavIdKMgwawMMaCNavId8KMMM:lNhwdndnaParcdtgvfgrydbcuSmbaiavfIdbaw9ETmekaraABdbaiavfawUdbkaHclfhHaxcxfhxalaAcefgA9hmbkkdndnaXmbJbbbbhwxekJbbbbhwinaiIdbgCawawaC9DEhwaiclfhiaXcufgXmbkaw:rhwkakcd4akfhOcehiinaigvcethiavaO6mbkcbhOaqcuavcdtgiavcFFFFi0Ecbyd;y:L:cjbHjjjjbbgHBdyaHcFeaiz:xjjjbhXdnadTmbavcufhrcbhkcbhxindnazaeaxcdtfgvydbcdtfydbgiazavclfydbcdtfydbgOSmbaiazavcwfydbcdtfydbgvSmbaOavSmbaPavcdtfydbhAdndnaPaOcdtfydbgvaPaicdtfydbgi9pmbavaA9pmbaAhlaihoavhAxekdnaAai9pmbaAav9pmbaihlavhoxekavhlaAhoaihAkabakcx2fgvaABdbavcwfaoBdbavclfalBdbdnaXaoc:3F;N8N2alc:F:b:DD27aAc;D;O:B8J27arGgOcdtfgvydbgicuSmbcehHinaHhvdnabaicx2fgiydbaA9hmbaiydlal9hmbaiydwaoSmikavcefhHaXaOavfarGgOcdtfgvydbgicu9hmbkkavakBdbakcefhkkaxcifgxad6mbkakci2hOkcwhvaDTmekaDawUdbkavcdthvaqcxfc98fhiinaiavfydbcbyd;C:L:cjbH:bjjjbbavc98fgvmbkaqc;Wbf8KjjjjbaOk:0iewuabcFeaecdtz:xjjjbhbdnalmbcbskaecufhvdndnaiTmbcbhocbhrindndndnabaiarcdtgwfydbgDcm4aD7c:v;t;h;Ev2gecs4ae7avGgqcdtfgkydbgxcuSmbceheinaiaxcdtgxfydbaDSmdaqaefhxaecefheabaxavGgqcdtfgkydbgxcu9hmbkkakarBdbaoheaocefhoxekadaxfydbhekadawfaeBdbarcefgral9hmbxdkkcbhocbhDindnabaDcm4aD7c:v;t;h;Ev2gecs4ae7avGgqcdtfgkydbgxcuSmbaxaDSmbceheinabaqaefavGgqcdtfgkydbgxcuSmeaecefheaxaD9hmbkkdndnaxcu9hmbakaDBdbaoheaocefhoxekadaxcdtfydbhekadaDcdtfaeBdbaDcefgDal9hmbkkaok:3ldrue9:8Jjjjjbc;Wb9Rgr8Kjjjjbcbhwarcxfcbc;Kbz:xjjjb8AdnabaeSmbabaeadcdtz:wjjjb8AkarcualcdtalcFFFFi0EgDcbyd;y:L:cjbHjjjjbbgqBdxarceBd2aqcbaialavcbarcxfz:djjjbcualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbhkarcxfaryd2gxcdtfakBdbaraxcefgmBd2akaialavcbcbz:ejjjb8AarcxfamcdtfaDcbyd;y:L:cjbHjjjjbbgiBdbaraxcdfgvBd2arcxfavcdtfcuaialaeadaqz:fjjjbgecltaecjjjjiGEcbyd;y:L:cjbHjjjjbbgqBdbaqaeaiakalz:gjjjbaxcifhkdnadTmbaoaoNhocbhwabhlcbheindnaqaialydbgvcdtfydbcdtfIdbao9ETmbalclf8PdbhPabawcdtfgDavBdbaDclfaP83dbawcifhwkalcxfhlaecifgead6mbkkdnakTmbaxcdtarcxffcwfhlinalydbcbyd;C:L:cjbH:bjjjbbalc98fhlakcufgkmbkkarc;Wbf8Kjjjjbawk;lOoDud99oue99vuv998Jjjjjbc;Wb9Rgw8KjjjjbdndnarmbcbhDxekawcxfcbc;Kbz:xjjjb8Aawcuadcx2adc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbgqBdxawceBd2aqaeadaicbcbz:ejjjb8AawcuadcdtadcFFFFi0Egkcbyd;y:L:cjbHjjjjbbgxBdzawcdBd2adcd4adfhecehiinaigmcethiamae6mbkcbhPawcuamcdtgsamcFFFFi0Ecbyd;y:L:cjbHjjjjbbgzBdCawciBd2dndnar:ZgH:rJbbbZMgO:lJbbb9p9DTmbaO:Ohixekcjjjj94hikamcufhAc:bwhCcbhXadhQcbhLinaiaCcufgeaiae9iEaPcefaiaP9kEhDdndnadTmbaDcuf:YhOaqhiaxheadhKindndnaiIdbaONJbbbZMgY:lJbbb9p9DTmbaY:Oh8Axekcjjjj94h8Aka8AcCth8AdndnaiclfIdbaONJbbbZMgY:lJbbb9p9DTmbaY:OhExekcjjjj94hEkaEcqta8AVh8AdndnaicwfIdbaONJbbbZMgY:lJbbb9p9DTmbaY:OhExekcjjjj94hEkaea8AaEVBdbaicxfhiaeclfheaKcufgKmbkazcFeasz:xjjjbh3cbh5cbh8Eindna3axa8Ecdtfydbg8Acm4a8A7c:v;t;h;Ev2gics4ai7aAGgKcdtfgEydbgecuSmbaea8ASmbcehiina3aKaifaAGgKcdtfgEydbgecuSmeaicefhiaea8A9hmbkkaEa8ABdba5aecuSfh5a8Ecefg8Ead9hmbxdkkazcFeasz:xjjjb8Acbh5kdnaQ:ZgYaH:taD:YgOaC:Y:tg8FNaX:Zgaa5:Zgh:tNaaaH:taOaP:Y:tggNahaY:tNMg8JJbbbb9BmbaYaa:taga8FahaH:tNNNa8J:vaOMhOkaPaDa5ar0geEhPaXa5aeEhXdna5arSmbaDaCaeEgCaP9Rcd9imbdndnaLcl0mbdnaOJbbbZMgO:lJbbb9p9DTmbaO:Ohixdkcjjjj94hixekaPaCfcd9Thika5aQaeEhQaLcefgLcs9hmekkdndnaXmbcihicbhDxekawakcbyd;y:L:cjbHjjjjbbg8ABdKawclBd2aPcuf:YhYdnadTmbaqhiaxheadhKindndnaiIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:OhExekcjjjj94hEkaEcCthEdndnaiclfIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:Oh3xekcjjjj94h3ka3cqtaEVhEdndnaicwfIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:Oh3xekcjjjj94h3kaeaEa3VBdbaicxfhiaeclfheaKcufgKmbkkawcuazama8Aaxadz:mjjjbgDc32giaDc;j:KM;jb0Ecbyd;y:L:cjbHjjjjbbgeBd3awcvBd2aecbaiz:xjjjbh3avcd4hxdnadTmbdnalTmbaxcdth8Ea8AhEaqhealhKadhAina3aEydbc32fgiaeIdbaiIdbMUdbaiaeclfIdbaiIdlMUdlaiaecwfIdbaiIdwMUdwaiaKIdbaiIdxMUdxaiaKclfIdbaiIdzMUdzaiaKcwfIdbaiIdCMUdCaiaiIdKJbbjZMUdKaEclfhEaecxfheaKa8EfhKaAcufgAmbxdkka8AhKaqheadhEina3aKydbc32fgiaeIdbaiIdbMUdbaiaeclfIdbaiIdlMUdlaiaecwfIdbaiIdwMUdwaiaiIdxJbbbbMUdxaiaiIdzJbbbbMUdzaiaiIdCJbbbbMUdCaiaiIdKJbbjZMUdKaKclfhKaecxfheaEcufgEmbkkdnaDTmba3hiaDheinaiaiIdbJbbbbJbbjZaicKfIdbgO:vaOJbbbb9BEgONUdbaiclfgKaOaKIdbNUdbaicwfgKaOaKIdbNUdbaicxfgKaOaKIdbNUdbaiczfgKaOaKIdbNUdbaicCfgKaOaKIdbNUdbaic3fhiaecufgembkkcbhEawcuaDcdtgCaDcFFFFi0Egicbyd;y:L:cjbHjjjjbbgeBdaawcoBd2awaicbyd;y:L:cjbHjjjjbbg8EBd8KaecFeaCz:xjjjbh5dnadTmbaoJbbjZJbbjZaY:vaPceSENgOaONhYaxcdthxalheinaYaecN:H:cjbalEgKIdwa3a8AydbgAc32fgiIdC:tgOaONaKIdbaiIdx:tgOaONaKIdlaiIdz:tgOaONMMNaqcwfIdbaiIdw:tgOaONaqIdbaiIdb:tgOaONaqclfIdbaiIdl:tgOaONMMMhOdndna5aAcdtgifgKydbcuSmba8EaifIdbaO9ETmekaKaEBdba8EaifaOUdbka8Aclfh8AaqcxfhqaeaxfheadaEcefgE9hmbkkaba5aCz:wjjjb8Acrhikaicdthiawcxfc98fheinaeaifydbcbyd;C:L:cjbH:bjjjbbaic98fgimbkkawc;Wbf8KjjjjbaDk:Pdidui99ducbhi8Jjjjjbca9Rglcbyd1:G:cjbBdKalcb8Pdj:G:cjb83izalcbydN:G:cjbBdwalcb8Pd:m:G:cjb83ibdndnaembJbbjFhvJbbjFhoJbbjFhrxekadcd4cdthwincbhdinalczfadfgDabadfIdbgvaDIdbgoaoav9EEUdbaladfgDavaDIdbgoaoav9DEUdbadclfgdcx9hmbkabawfhbaicefgiae9hmbkalIdwalIdK:thralIdlalIdC:thoalIdbalIdz:thvkJbbbbavavJbbbb9DEgvaoaoav9DEgvararav9DEk:H8Modui99lud99Aus998Jjjjjbcji9RgD8KjjjjbcbhqaDcxfcbc;Kbz:xjjjb8AaDcbBdwaD9cb83ibaDcbyd;i:L:cjbBd1eaDcb8Pd;a:L:cjb83ijeaDcbyd;u:L:cjbBd94aDcb8Pd;m:L:cjb83i9WdndnavmbJbbjFhkJbbjFhxJbbjFhmxekaocd4cdthPalhsincbhzinaDcjefazfgHasazfIdbgkaHIdbgxaxak9EEUdbaDc;WbfazfgHakaHIdbgxaxak9DEUdbazclfgzcx9hmbkasaPfhsaqcefgqav9hmbkaDId94aDId1e:thmaDIdtaDId:ee:thxaDId9WaDIdje:thkkJbbbbhOdnar:YgAJq;x8J88MaA:vJbbbbakakJbbbb9DEgkaxaxak9DEgkamamak9DENgxJbbbb9Bmbarc9:f:Yax:vhOkaDcCfhCaDcxfcxfhXcbhzinaDazfaDcjefazfIdbgkaxaDc;WbfazfIdbak:t:tJbbb:;NMUdbazclfgzcx9hmbkcbhQaDarar2gLar2gzcbyd;y:L:cjbHjjjjbbgHBdxaDceBd2aHcbazz:xjjjbgKcbcbadaialaoaraOaDawz:rjjjbcdhYaDcuaLcdtaLcFFFFi0Eg8Acbyd;y:L:cjbHjjjjbbgEBdzaDcdBd2aDcjefcbarz:xjjjb8Acbh3dnaLTmbdnarcb9kmbaKhzaEhHaLhsincbh3aHcbcuazaDcjefarz:AjjjbEBdbazarfhzaHclfhHascufgsmbxdkkaKhPcbh3cbhvindndnaKavar2faDcjefarz:AjjjbTmbcbhHaPhzarhsinazaHazRbbgqfgHcbaqE86bbazcefhzascufgsmbkaEavcdtfa3BdbaHa3fh3xekaEavcdtfcuBdbkaParfhPavcefgvaL9hmbkkdnabTmbaDcua3cotgza3cFFF8F0Ecbyd;y:L:cjbHjjjjbbgQBdCcihYaDciBd2aQcbazz:xjjjb8AaXhCkdnawceGmbaCa8Acbyd;y:L:cjbHjjjjbbg5BdbaDaYcefgzBd2aDcxfazcdtfaLcbyd;y:L:cjbHjjjjbbgzBdbaDaYcdfgYBd2azcbaLz:xjjjbh8EarcufhXdnarci9imbarc9:fhCararcef2aKfcefh8Aceh8Fina8Far2hPa8AhvcehqindnaEaqaPfcdtfydbcuSmbavhzaChHinazazRbbgscuasE86bbazcefhzaHcufgHmbkkavarfhvaqcefgqaX9hmbka8AaLfh8Aa8Fcefg8FaX9hmbkkarce9imbcbh8Acbhqcbhvina8EaqfhscbhzindnasazfgHRbbmbaHce86bba5a8AcdtfaqazfBdba8Acefh8Akarazcefgz9hmbkaqarfhqavcefgvar9hmbka8ATmbaKcefhaaKc9:fhharc9:fhgarci9ih8Jina8Ea5a8Acufg8Acdtfydbgvfcb86bbavar2hPdna8JmbaEavcdtfydbcuSmbaKaPfhHaghqindnaHcefgzRbbgscFe9hmbaHRbbmbcbhskazas86bbazhHaqcufgqmbkaharavcef2fhzaXhsindnazRbbgHcFe9hmbazcefRbbmbcbhHkazaH86bbazcufhzascufgsce9kmbkkaaaPfh8Kavavar9Ug8Lar29Rh8FcbhCindnaCceScuaCEa8Ffgzce9imbazaX9ombcuaCciSaCcdSEa8LfgHce9imbaHaX9ombaEaHar2azfg8McdtfydbcuSmba8Jmbaaa8Mar2fhzcbhqa8KhsaghvinazazRbbgHcbaHaHcFeSEasRbbEgP86bbascefhsazcefhzaPaH7aqVhqavcufgvmbkaqcFeGTmba8Ea8MfgzRbbmbazce86bba5a8Acdtfa8MBdba8Acefh8AkaCcefgCcl9hmbka8AmbkkdnaQTmbaKaEaQadaialaoaraOaDawz:rjjjba3TmbJbbjZaO:vhkawcjjjjlGhPdnawcdGTmbJbbnnaOaON:vh8NakJbbbZNhyaQhzinazczfgsIdbg8PazcCfIdbgx:vhmazcxfgqIdbgIax:vhAazcwfgvIdbg8Rax:vh8SakazydbgHcFrG:ZNhRakaHcq4cFrG:ZNh8UakaHcC4cFrG:ZNh8VdnaxJ:p;c;188Ng8WazcKfIdbMg8X:laxJ:983:g81Ngx9ETmba8Wazc3fIdbMazc8KfIdbg8Ya8Ya8X:vg8YN:tg8Z:lax9ETmba8WazcafIdbMazcyfIdbg8Wa8Wa8X:vg80N:tazc8SfIdba8Wa8YN:tg8Wa8Wa8Z:vg8WN:tg81:lax9ETmba8PJ:p;c;188NazcUfIdb:ta80a8RJ:p;c;188Nazc8WfIdb:tg8PN:ta8WaIJ:p;c;188Nazc80fIdb:ta8Ya8PN:tgIN:ta81:vgxam:tg8Ra8RNa8Pa8X:va8YaIa8Z:va8WaxN:tg8XN:ta80axN:tg8Wa8S:tg8Ya8YNa8XaA:tg8Ya8YNMMa8N9DTmbaxaRaxaR9EEgxakaRMgmaxam9DEhma8Xa8Ua8Xa8U9EEgxaka8UMgAaxaA9DEhAa8Wa8Va8Wa8V9EEgxaka8VMg8Saxa8S9DEh8SkdnaPTmbayaRMhmaya8UMhAaya8VMh8SkasamUdbaqaAUdbava8SUdbazc;abfhza3cufg3mbxdkkdnaPTmbakJbbbZNhxaQhzinazczfaxakazydbgHcFrG:ZNMUdbazcxfaxakaHcq4cFrG:ZNMUdbazcwfaxakaHcC4cFrG:ZNMUdbazc;abfhza3cufg3mbxdkkaQcCfhzinazc98fgHaHIdbazIdbgk:vUdbazc94fgHaHIdbak:vUdbazctfgHaHIdbak:vUdbazc;abfhza3cufg3mbkkcbhsdndnarcd9imbarcufh3aEarcdtfhadnabmbaKcefg8Mararcefgz2fh8JaKazfhba8MaLfh8Ecbhscbh8Kina8Kar2h8La8Mheabh8Aa8Eh8Fa8Jh5cbhXindnaEaXa8LfgqcdtgzfgHclfydbaHydbGaaazfgzydbGazclfydbGcuSmbclcbaKaqar2fgzarfRbbEazRbbcb9hVczcbazaLfgzRbbEVc;abcbazarfRbbEVhPaehza8AhHa8Fhqa5hva3hQindnaPclcbaHRbbEazRbbcb9hVczcbaqRbbEVc;abcbavRbbEVgPcetVgCTmbaCcFeSmbasaCRb;W;p:cjbfhskazcefhzaHcefhHaqcefhqavcefhvaQcufgQmbkkaearfhea8Aarfh8Aa8Farfh8Fa5arfh5aXcefgXa39hmbka8MaLfh8MabaLfhba8EaLfh8Ea8JaLfh8Ja8Kcefg8Ka39hmbxdkkJbbjZaO:vgkakJk;x8J88NNh8RawcdGh8EaDIdwhkaDIdlhxaDIdbhmcbhscbhPinaPar2h8KcbhvindnaEava8KfgqcdtgzfgHclfydbaHydbGaaazfgzydbGazclfydbGcuSmbcbh8AclcbaKaqar2fgYarfRbbEaYRbbcb9hVczcbaYaLfg8JRbbEVc;abcba8JarfRbbEVh8Lindna8LclcbaYa8Ag8Mcefg8AfgzarfRbbEazRbbcb9hVczcba8Ja8AfgzRbbEVc;abcbazarfRbbEVg8LcetVgCTmbaCcFeSmbcbhqdndndnaCRb;W;n:cjbcufPdebdka8ETmeaCcC2gz8Ve;W:L:cjbcltaz8Ve;Y:L:cjbcsGVh8FaKa8Mfh5cxhzaDcjefhHinaHaQaEa8Faz4gqce4ceGavfaqcd4ceGaPfar2fgXcdtfydbcotfa5aqceGfaXar2fRbbcotfcnfBdbaHclfhHazc98fgzc989hmbkaDydjegzIdyaDyd:megHIdyMaDyd:eegqIdyaDyd1egXIdyMMg8XaqIdwaXIdwMJbbbZNgANazIdUaHIdUMaqIdUaXIdUMMg8WMg8Sa8SMazIdaaHIdaMaqIdaaXIdaMMg8YaqIdzaXIdzMJbbbZNg8SNMa8SNazId8SaHId8SMaqId8SaXId8SMMgRa8SNazId80aHId80MaqId80aXId80MMg8UMg8Sa8SMazId3aHId3MaqId3aXId3MMg8VaqIdxaXIdxMJbbbZNg8SNMa8SNazId8KaHId8KMaqId8KaXId8KMMg8Za8SNazId8WaHId8WMaqId8WaXId8WMMg80Mg8Sa8SMazIdKaHIdKMaqIdKaXIdKMMgyaANMaANazId88aHId88MaqId88aXId88MMg8PMMM:lgIa8RazIdCaHIdCMaqIdCaXIdCMMN9Ea8XazIdwaHIdwMJbbbZNgANa8WMg8Sa8SMa8YazIdzaHIdzMJbbbZNg8SNMa8SNaRa8SNa8UMg8Sa8SMa8VazIdxaHIdxMJbbbZNg8SNMa8SNa8Za8SNa80Mg8Sa8SMayaANMaANa8PMMM:laIJ;d;1UZN9DGhqxekaKa8Mfh8FcbhzcrhHindnaCaz4ceGTmba8FazceGfazce4ceGavfazcd4aPfar2fgqar2fRbbgXcFeSmbaQaEaqcdtfydbcotfaXcotfc9efRbbaH4ceGTmbcbhqxdkaHcufhHcehqazcefgzcw9hmbkkaCcC2aqcq2fgH8Ve;W:L:cjbgzTmbaHc;Y:L:cjbfhqaKa8MfhCabasc8K2fhHindnasae9pmbaHaQaEazcD4ceGavfazcq4ceGaPfar2fgXcdtfydbcotfaCazcw4ceGfaXar2fRbbcotfgXc9ifIdbamMUdbaHclfaXc9mfIdbaxMUdbaHcwfaXc9qfIdbakMUdbaHcxfamaQaEazcv4ceGavfazco4ceGaPfar2fgXcdtfydbcotfaCazcl4ceGfaXar2fRbbcotfgXc9ifIdbMUdbaHczfaxaXc9mfIdbMUdbaHcCfakaXc9qfIdbMUdbaHcKfamaQaEazce4ceGavfazcd4ceGaPfar2fgXcdtfydbcotfaCazceGfaXar2fRbbcotfgzc9ifIdbMUdbaHc3faxazc9mfIdbMUdbaHcafakazc9qfIdbMUdbkaHc8KfhHascefhsaq8Vebhzaqcdfhqazmbkka8Aa39hmbkkavcefgva39hmbkaPcefgPa39hmbkaDyd2gYTmekaYcdtaDcxffc98fhzinazydbcbyd;C:L:cjbH:bjjjbbazc98fhzaYcufgYmbkkaDcjif8Kjjjjbask;Kxmiue99due99euz99eui99eud99dud99oudnalTmbaocd4hkaqcdGhxarc99fhqarcethmawawMhPcbhsindndnawavaiascdtfgoclfydbak2cdtfgzIdwgHavaoydbak2cdtfgOIdwgA:tgCaCNazIdbgXaOIdbgQ:tgLaLNazIdlgKaOIdlgY:tg8Aa8ANMMgEavaocwfydbak2cdtfgoIdwg3aA:tg5a5NaoIdbg8EaQ:tg8Fa8FNaoIdlgaaY:tghahNMMggaEag9EEgEa3aH:tgHaHNa8EaX:tgHaHNaaaK:tgHaHNMMgHaEaH9EE:rNgHaHMgH:lJbbb9p9DTmbaH:Ohoxekcjjjj94hokdnaLahNa8Aa8FN:tgHaHNa8Aa5NaCahN:tgXaXNaCa8FNaLa5N:tgKaKNMMg3Jbbbb9BmbJbbjZhEdnaoceaoce9kEgoamaoam9iEg8Jcd9imbJbbjZa8J:Z:vhEkarcb9imbaAaDIdw:th8KaYaDIdl:th8LaQaDIdb:th8Ma8Jcba8Jcb9kEh8NdnadTmbaHJbbjZa3:rgA:vgQNg3aAa8Jcefa8Jcdf2:Y:vgANh8EaKaQNgKaANhyaXaQNgXaXaANNh8PcbhIina8Jcba8Jcb9kEcefh8RaEaI:ZNgQaCNa8KMhgaQa8ANa8LMh8SaQaLNa8MMhRcbhzindndnaPaEaz:ZNgQahNa8SMgYNgH:lJbbb9p9DTmbaH:OhOxekcjjjj94hOkaOce91goaqaoaq6Eh8UdndnaPaQa5NagMgHNga:lJbbb9p9DTmbaa:Oh8Vxekcjjjj94h8Vka8Ua8Vce91goaqaoaq6Eg8Wcefar2fcefgoar2h8XdndnaPaQa8FNaRMgQNga:lJbbb9p9DTmbaa:Oh8Yxekcjjjj94h8Ykadaeaocdtfydbcotfaba8Yce91goaqaoaq6Eg8Zfa8XfcefRbbcotfgocnfa8Ucqta8ZcCtVa8WVBdbaoc9efg8Ua8URbbcea8YceGaOcetcdGVa8VcdtclGVtV86bbaoc9ifgOaQaANaOIdbMUdbaoc9mfgOaYaANaOIdbMUdbaoc9qfgOaHaANaOIdbMUdbaoc9ufgOaAaOIdbMUdbdnaxTmbaoc9yfgOa8PaOIdbMUdbaoc9CfgOaKayNaOIdbMUdbaoc9GfgOa3a8ENaOIdbMUdbaoc9KfgOaXayNaOIdbMUdbaoc9OfgOaXa8ENaOIdbMUdbaoc2fgOaKa8ENaOIdbMUdbaoc9WfgOaXaAa3aHNaXaQNaKaYNMMgY:mNgQNaOIdbMUdbaoctfgOaKaQNaOIdbMUdbaoc94fgOa3aQNaOIdbMUdbaoc98fgoaoIdbaYaQN:tUdbka8Razcefgz9hmbka8Jcufh8JaIa8NShoaIcefhIaoTmbxdkkcbh8Vina8Jcba8Jcb9kEcefh8UaEa8V:ZNgAaCNa8KMhYaAa8ANa8LMhHaAaLNa8MMhXcbhoindndnaPaEao:ZNgAahNaHMNgQ:lJbbb9p9DTmbaQ:Ohzxekcjjjj94hzkazce91gzaqazaq6EhzdndnaPaAa5NaYMNgQ:lJbbb9p9DTmbaQ:OhOxekcjjjj94hOkazaOce91gOaqaOaq6Ecefar2fcefar2hzdndnaPaAa8FNaXMNgA:lJbbb9p9DTmbaA:OhOxekcjjjj94hOkabaOce91gOaqaOaq6Efazfcefce86bba8Uaocefgo9hmbka8Jcufh8Ja8Va8NShoa8Vcefh8VaoTmbkkascifgsal6mbkkk:Nvezu8Jjjjjbcjd9Rgb8Kjjjjbcbheabcbcjdz:xjjjbhdc:W:H:cjbhbinabRbbgicC2glabcqf8Veb87e;4:L:cjbalabcdfgv8Peb83e;W:L:cjbaiabcefRbb86b;W;n:cjbadaifce86bbalavabcxfceaetc:F:d;avGEgi8Peb83e;6:L:cjbalai8Vew87e:c:M:cjbabcQfhbaecefgecK9hmbkcbhoinc;Y:L:cjbhrcbhvindnadavfgwRbbce9hmbavcC2c;W:L:cjbfhDcbhbcehqavc;W;n:cjbfhkinabcitc:G:H:cjbfhlcbhbcbheinaeavab4ceGalabfRbbtVheabcefgbcw9hmbkdnadaecFeGgxfgmRbbmbaxcC2c;W:L:cjbfhPcbhbcehsindnaDabcq2gif8VebgbTmbaraifheaPaifhiinaialabcl4csGfRbbcltalabcw4csGfRbbcwtValabcsGfRbbV87ebaicdfhiae8VebhbaecdfheabmbkkcehbasceGhecbhsaembkamce86bbaxakRbb86b;W;n:cjbkcehbaqceGhlcbhqalmbkawcd86bbkarcCfhravcefgvcjd9hmbkaocefgoci9hmbkcbhic;W:L:cjbhvincuhlavhbinalcefhlab8Vebheabcdfhbaembkaial86b;W;p:cjbavcCfhvaicefgicjd9hmbkadcjdf8Kjjjjbk9DeeuabcFeaicdtz:xjjjbhlcbhbdnadTmbindnalaeydbcdtfgiydbcu9hmbaiabBdbabcefhbkaeclfheadcufgdmbkkabk;Bidqui998Jjjjjbc;Wb9Rgl8Kjjjjbalcxfcbc;Kbz:xjjjb8Aadcd4adfhvcehoinaogrcethoarav6mbkalcuarcdtgoarcFFFFi0Ecbyd;y:L:cjbHjjjjbbgvBdxavcFeaoz:xjjjbhwdnadTmbaicd4hDarcufhqcbhkindndnawcbaeakaD2cdtfgrydlgiaicjjjj94SEgocH4ao7c:F:b:DD2cbarydbgxaxcjjjj94SEgocH4ao7c;D;O:B8J27cbarydwgmamcjjjj94SEgrcH4ar7c:3F;N8N27aqGgvcdtfgrydbgocuSmbam::hPai::hsax::hzcehiinaihrdnaeaoaD2cdtfgiIdbaz9CmbaiIdlas9CmbaiIdwaP9BmikarcefhiawavarfaqGgvcdtfgrydbgocu9hmbkkarakBdbakhokabakcdtfaoBdbakcefgkad9hmbkkalydxcbyd;C:L:cjbH:bjjjbbalc;Wbf8Kjjjjbk9teiucbcbyd;G:L:cjbgeabcifc98GfgbBd;G:L:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;LeeeudndnaeabVciGTmbabhixekdndnadcz9pmbabhixekabhiinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaeczfheaiczfhiadc9Wfgdcs0mbkkadcl6mbinaiaeydbBdbaeclfheaiclfhiadc98fgdci0mbkkdnadTmbinaiaeRbb86bbaicefhiaecefheadcufgdmbkkabk;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabk9teiucbcbyd;G:L:cjbgeabcrfc94GfgbBd;G:L:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikTeeucbabcbyd;G:L:cjbge9Rcifc98GaefgbBd;G:L:cjbdnabZbcztge9nmbabae9RcFFifcz4nb8Akk6eiucbhidnadTmbdninabRbbglaeRbbgv9hmeaecefheabcefhbadcufgdmbxdkkalav9Rhikaikk;0vdbcj:Gdk;yvFFuuFFuuFFuuFFuFFFuFFFuFbbbbbbbbebbbdbbbbbbbebbbebbbdbbbbbbbbbbbeeeeeebebbeebbebbebbbeeebbbbebbbbbbbbbbbbbbbbbbbeeeeeeebebbbeeebbeebbbbbebbbbbebebbbbbbbbbbbbbbbdiorbelvlbodveribbbbbbbbbbbbbbbbbbbbbbebbbbbbbbbbbbbbbbbbbbbibbbbbbbbbbbbbbbbbbbbbobbbbbbbbbbbbbbbbbbbbbrbaebbbbbbbbbbbbbbbbbbsd8We8YbbbbbbbhiaebbbbbbQe8Ke9cebbbbbbbbbbbbbbbbLb8KebbbbbbbbbbbbbbbbbbKbbbbbbbbbbbbbbbbbbbbbYeJbilbbbbbbbbbbbbbbbbEe80e8WlbbbbbbzlAbbbbbbb5eJdnibbbbbbai8Kbbbbbbb8Ee9ce8Ylcibbbb8Yebbbbbbbb8FdOlAdbbbbbb80e8Ylbbbbbb88eTi8KiJv8Jlbbbbbbbbbbbb89e9td8Kv9qibbbbndlvaibbbbZd8Li8KvbbbbbbJdTibbbbbb9Pe81b9GvoiBvbbbbbbbbbbbb9Re9JbvoWibbbbvibbbbbbbb9VeWi9Gvbbbbbb8WvBbbbbbbb9:b9ceBvbbbbbbbbbbbbbbbbubWibbbbbbbbbbbbbbbbbb;Wd9hvSrbbbbbbWl9NvbbbbbbFbbbbbbbbbbbbbbbbbbbbbFFuuFFuuFFuuFFuFFFuFFFuFbc;y:Ldkxebbbdbbb;W:Obb", wasmpack = new Uint8Array([
    32,
    0,
    65,
    2,
    1,
    106,
    34,
    33,
    3,
    128,
    11,
    4,
    13,
    64,
    6,
    253,
    10,
    7,
    15,
    116,
    127,
    5,
    8,
    12,
    40,
    16,
    19,
    54,
    20,
    9,
    27,
    255,
    113,
    17,
    42,
    67,
    24,
    23,
    146,
    148,
    18,
    14,
    22,
    45,
    70,
    69,
    56,
    114,
    101,
    21,
    25,
    63,
    75,
    136,
    108,
    28,
    118,
    29,
    73,
    115
  ]);
  if (typeof WebAssembly != "object")
    return {
      supported: !1
    };
  var instance, ready = WebAssembly.instantiate(unpack(wasm), {}).then(function(result) {
    instance = result.instance, instance.exports.__wasm_call_ctors();
  });
  function unpack(data) {
    for (var result = new Uint8Array(data.length), i = 0; i < data.length; ++i) {
      var ch = data.charCodeAt(i);
      result[i] = ch > 96 ? ch - 97 : ch > 64 ? ch - 39 : ch + 4;
    }
    for (var write = 0, i = 0; i < data.length; ++i)
      result[write++] = result[i] < 60 ? wasmpack[result[i]] : (result[i] - 60) * 64 + result[++i];
    return result.buffer.slice(0, write);
  }
  function assert(cond) {
    if (!cond)
      throw new Error("Assertion failed");
  }
  function bytes2(view) {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  function genremap(fun, positions, vertices, stride) {
    var sbrk = instance.exports.sbrk, rp = sbrk(vertices * 4), sp = sbrk(vertices * stride * 4), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(positions), sp), fun(rp, sp, vertices, stride * 4), heap = new Uint8Array(instance.exports.memory.buffer);
    var remap = new Uint32Array(vertices);
    return new Uint8Array(remap.buffer).set(heap.subarray(rp, rp + vertices * 4)), sbrk(rp - sbrk(0)), remap;
  }
  function reorder(fun, indices, vertices) {
    var sbrk = instance.exports.sbrk, ip = sbrk(indices.length * 4), rp = sbrk(vertices * 4), heap = new Uint8Array(instance.exports.memory.buffer), indices8 = bytes2(indices);
    heap.set(indices8, ip);
    var unique = fun(rp, ip, indices.length, vertices);
    heap = new Uint8Array(instance.exports.memory.buffer);
    var remap = new Uint32Array(vertices);
    new Uint8Array(remap.buffer).set(heap.subarray(rp, rp + vertices * 4)), sbrk(ip - sbrk(0));
    for (var i = 0; i < indices.length; ++i) indices[i] = remap[indices[i]];
    return [remap, unique];
  }
  function maxindex(source) {
    for (var result = 0, i = 0; i < source.length; ++i) {
      var index = source[i];
      result = result < index ? index : result;
    }
    return result;
  }
  function simplify(fun, indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, target_index_count, target_error, options) {
    var sbrk = instance.exports.sbrk, te = sbrk(4), ti = sbrk(index_count * 4), sp = sbrk(vertex_count * vertex_positions_stride), si = sbrk(index_count * 4), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), heap.set(bytes2(indices), si);
    var result = fun(ti, si, index_count, sp, vertex_count, vertex_positions_stride, target_index_count, target_error, options, te);
    heap = new Uint8Array(instance.exports.memory.buffer);
    var target = new Uint32Array(result);
    bytes2(target).set(heap.subarray(ti, ti + result * 4));
    var error = new Float32Array(1);
    return bytes2(error).set(heap.subarray(te, te + 4)), sbrk(te - sbrk(0)), [target, error[0]];
  }
  function simplifyAttr(fun, indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, vertex_attributes, vertex_attributes_stride, attribute_weights, vertex_lock, target_index_count, target_error, options) {
    var sbrk = instance.exports.sbrk, te = sbrk(4), ti = sbrk(index_count * 4), sp = sbrk(vertex_count * vertex_positions_stride), sa = sbrk(vertex_count * vertex_attributes_stride), sw = sbrk(attribute_weights.length * 4), si = sbrk(index_count * 4), vl = vertex_lock ? sbrk(vertex_count) : 0, heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), heap.set(bytes2(vertex_attributes), sa), heap.set(bytes2(attribute_weights), sw), heap.set(bytes2(indices), si), vertex_lock && heap.set(bytes2(vertex_lock), vl);
    var result = fun(
      ti,
      si,
      index_count,
      sp,
      vertex_count,
      vertex_positions_stride,
      sa,
      vertex_attributes_stride,
      sw,
      attribute_weights.length,
      vl,
      target_index_count,
      target_error,
      options,
      te
    );
    heap = new Uint8Array(instance.exports.memory.buffer);
    var target = new Uint32Array(result);
    bytes2(target).set(heap.subarray(ti, ti + result * 4));
    var error = new Float32Array(1);
    return bytes2(error).set(heap.subarray(te, te + 4)), sbrk(te - sbrk(0)), [target, error[0]];
  }
  function simplifyUpdate(fun, indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, vertex_attributes, vertex_attributes_stride, attribute_weights, vertex_lock, target_index_count, target_error, options) {
    var sbrk = instance.exports.sbrk, te = sbrk(4), sp = sbrk(vertex_count * vertex_positions_stride), sa = sbrk(vertex_count * vertex_attributes_stride), sw = sbrk(attribute_weights.length * 4), si = sbrk(index_count * 4), vl = vertex_lock ? sbrk(vertex_count) : 0, heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), heap.set(bytes2(vertex_attributes), sa), heap.set(bytes2(attribute_weights), sw), heap.set(bytes2(indices), si), vertex_lock && heap.set(bytes2(vertex_lock), vl);
    var result = fun(
      si,
      index_count,
      sp,
      vertex_count,
      vertex_positions_stride,
      sa,
      vertex_attributes_stride,
      sw,
      attribute_weights.length,
      vl,
      target_index_count,
      target_error,
      options,
      te
    );
    heap = new Uint8Array(instance.exports.memory.buffer), bytes2(indices).set(heap.subarray(si, si + result * 4)), bytes2(vertex_positions).set(heap.subarray(sp, sp + vertex_count * vertex_positions_stride)), bytes2(vertex_attributes).set(heap.subarray(sa, sa + vertex_count * vertex_attributes_stride));
    var error = new Float32Array(1);
    return bytes2(error).set(heap.subarray(te, te + 4)), sbrk(te - sbrk(0)), [result, error[0]];
  }
  function simplifyScale(fun, vertex_positions, vertex_count, vertex_positions_stride) {
    var sbrk = instance.exports.sbrk, sp = sbrk(vertex_count * vertex_positions_stride), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp);
    var result = fun(sp, vertex_count, vertex_positions_stride);
    return sbrk(sp - sbrk(0)), result;
  }
  function simplifyPoints(fun, vertex_positions, vertex_count, vertex_positions_stride, vertex_colors, vertex_colors_stride, color_weight, target_vertex_count) {
    var sbrk = instance.exports.sbrk, ti = sbrk(target_vertex_count * 4), sp = sbrk(vertex_count * vertex_positions_stride), sc = vertex_colors ? sbrk(vertex_count * vertex_colors_stride) : 0, heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), vertex_colors && heap.set(bytes2(vertex_colors), sc);
    var result = fun(ti, sp, vertex_count, vertex_positions_stride, sc, vertex_colors_stride, color_weight, target_vertex_count);
    heap = new Uint8Array(instance.exports.memory.buffer);
    var target = new Uint32Array(result);
    return bytes2(target).set(heap.subarray(ti, ti + result * 4)), sbrk(ti - sbrk(0)), target;
  }
  function simplifySloppy(fun, indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, vertex_lock, target_index_count, target_error) {
    var sbrk = instance.exports.sbrk, te = sbrk(4), ti = sbrk(index_count * 4), sp = sbrk(vertex_count * vertex_positions_stride), si = sbrk(index_count * 4), vl = vertex_lock ? sbrk(vertex_count) : 0, heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), heap.set(bytes2(indices), si), vertex_lock && heap.set(bytes2(vertex_lock), vl);
    var result = fun(ti, si, index_count, sp, vertex_count, vertex_positions_stride, vl, target_index_count, target_error, te);
    heap = new Uint8Array(instance.exports.memory.buffer);
    var target = new Uint32Array(result);
    bytes2(target).set(heap.subarray(ti, ti + result * 4));
    var error = new Float32Array(1);
    return bytes2(error).set(heap.subarray(te, te + 4)), sbrk(te - sbrk(0)), [target, error[0]];
  }
  function simplifyPrune(fun, indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, target_error) {
    var sbrk = instance.exports.sbrk, ti = sbrk(index_count * 4), sp = sbrk(vertex_count * vertex_positions_stride), si = sbrk(index_count * 4), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), heap.set(bytes2(indices), si);
    var result = fun(ti, si, index_count, sp, vertex_count, vertex_positions_stride, target_error);
    heap = new Uint8Array(instance.exports.memory.buffer);
    var target = new Uint32Array(result);
    return bytes2(target).set(heap.subarray(ti, ti + result * 4)), sbrk(ti - sbrk(0)), target;
  }
  function remesh(fun, indices, vertex_positions, vertex_positions_stride, resolution, options) {
    var sbrk = instance.exports.sbrk, sp = sbrk(vertex_positions.byteLength), si = sbrk(indices.byteLength), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), sp), heap.set(bytes2(indices), si);
    var vertex_count = vertex_positions.byteLength / vertex_positions_stride, capacity = fun(0, 0, si, indices.length, sp, vertex_count, vertex_positions_stride, resolution, options), tp = sbrk(capacity * 9 * 4), count = fun(tp, capacity, si, indices.length, sp, vertex_count, vertex_positions_stride, resolution, options);
    assert(count <= capacity), heap = new Uint8Array(instance.exports.memory.buffer);
    var target = new Float32Array(count * 9);
    return bytes2(target).set(heap.subarray(tp, tp + target.byteLength)), sbrk(sp - sbrk(0)), target;
  }
  var simplifyOptions = {
    LockBorder: 1,
    Sparse: 2,
    ErrorAbsolute: 4,
    Prune: 8,
    Regularize: 16,
    Permissive: 32,
    RegularizeLight: 64,
    PreserveFolds: 128,
    ErrorClamped: 256,
    _InternalDebug: 1 << 30
    // internal, don't use!
  }, remeshOptions = {
    Shell: 1,
    Solve: 2,
    Thicken: 0,
    // currently a no-op but may be re-added in the future
    _InternalDebug: 1 << 30
    // internal, don't use!
  };
  return {
    ready,
    supported: !0,
    compactMesh: function(indices) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0);
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices), result = reorder(instance.exports.meshopt_optimizeVertexFetchRemap, indices32, maxindex(indices) + 1);
      if (indices !== indices32)
        for (var i = 0; i < indices32.length; ++i)
          indices[i] = indices32[i];
      return result;
    },
    generatePositionRemap: function(vertex_positions, vertex_positions_stride) {
      return assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), genremap(
        instance.exports.meshopt_generatePositionRemap,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride
      );
    },
    simplify: function(indices, vertex_positions, vertex_positions_stride, target_index_count, target_error, flags) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(target_index_count >= 0 && target_index_count <= indices.length), assert(target_index_count % 3 == 0), assert(target_error >= 0);
      for (var options = 0, i = 0; i < (flags ? flags.length : 0); ++i)
        assert(flags[i] in simplifyOptions), options |= simplifyOptions[flags[i]];
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices), result = simplify(
        instance.exports.meshopt_simplify,
        indices32,
        indices.length,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        target_index_count,
        target_error,
        options
      );
      return result[0] = indices instanceof Uint32Array ? result[0] : new indices.constructor(result[0]), result;
    },
    simplifyWithAttributes: function(indices, vertex_positions, vertex_positions_stride, vertex_attributes, vertex_attributes_stride, attribute_weights, vertex_lock, target_index_count, target_error, flags) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(vertex_attributes instanceof Float32Array), assert(vertex_attributes.length == vertex_attributes_stride * (vertex_positions.length / vertex_positions_stride)), assert(vertex_attributes_stride >= 0), assert(vertex_lock == null || vertex_lock instanceof Uint8Array), assert(vertex_lock == null || vertex_lock.length == vertex_positions.length / vertex_positions_stride), assert(target_index_count >= 0 && target_index_count <= indices.length), assert(target_index_count % 3 == 0), assert(target_error >= 0), assert(Array.isArray(attribute_weights)), assert(vertex_attributes_stride >= attribute_weights.length), assert(attribute_weights.length <= 32);
      for (var i = 0; i < attribute_weights.length; ++i)
        assert(attribute_weights[i] >= 0);
      for (var options = 0, i = 0; i < (flags ? flags.length : 0); ++i)
        assert(flags[i] in simplifyOptions), options |= simplifyOptions[flags[i]];
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices), result = simplifyAttr(
        instance.exports.meshopt_simplifyWithAttributes,
        indices32,
        indices.length,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        vertex_attributes,
        vertex_attributes_stride * 4,
        new Float32Array(attribute_weights),
        vertex_lock,
        target_index_count,
        target_error,
        options
      );
      return result[0] = indices instanceof Uint32Array ? result[0] : new indices.constructor(result[0]), result;
    },
    simplifyWithUpdate: function(indices, vertex_positions, vertex_positions_stride, vertex_attributes, vertex_attributes_stride, attribute_weights, vertex_lock, target_index_count, target_error, flags) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(vertex_attributes instanceof Float32Array), assert(vertex_attributes.length == vertex_attributes_stride * (vertex_positions.length / vertex_positions_stride)), assert(vertex_attributes_stride >= 0), assert(vertex_lock == null || vertex_lock instanceof Uint8Array), assert(vertex_lock == null || vertex_lock.length == vertex_positions.length / vertex_positions_stride), assert(target_index_count >= 0 && target_index_count <= indices.length), assert(target_index_count % 3 == 0), assert(target_error >= 0), assert(Array.isArray(attribute_weights)), assert(vertex_attributes_stride >= attribute_weights.length), assert(attribute_weights.length <= 32);
      for (var i = 0; i < attribute_weights.length; ++i)
        assert(attribute_weights[i] >= 0);
      for (var options = 0, i = 0; i < (flags ? flags.length : 0); ++i)
        assert(flags[i] in simplifyOptions), options |= simplifyOptions[flags[i]];
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices), result = simplifyUpdate(
        instance.exports.meshopt_simplifyWithUpdate,
        indices32,
        indices.length,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        vertex_attributes,
        vertex_attributes_stride * 4,
        new Float32Array(attribute_weights),
        vertex_lock,
        target_index_count,
        target_error,
        options
      );
      if (indices !== indices32)
        for (var i = 0; i < result[0]; ++i)
          indices[i] = indices32[i];
      return result;
    },
    getScale: function(vertex_positions, vertex_positions_stride) {
      return assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), simplifyScale(
        instance.exports.meshopt_simplifyScale,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4
      );
    },
    simplifyPoints: function(vertex_positions, vertex_positions_stride, target_vertex_count, vertex_colors, vertex_colors_stride, color_weight) {
      return assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(target_vertex_count >= 0 && target_vertex_count <= vertex_positions.length / vertex_positions_stride), vertex_colors ? (assert(vertex_colors instanceof Float32Array), assert(vertex_colors.length % vertex_colors_stride == 0), assert(vertex_colors_stride >= 3), assert(vertex_positions.length / vertex_positions_stride == vertex_colors.length / vertex_colors_stride), simplifyPoints(
        instance.exports.meshopt_simplifyPoints,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        vertex_colors,
        vertex_colors_stride * 4,
        color_weight || 0,
        target_vertex_count
      )) : simplifyPoints(
        instance.exports.meshopt_simplifyPoints,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        void 0,
        0,
        0,
        target_vertex_count
      );
    },
    simplifySloppy: function(indices, vertex_positions, vertex_positions_stride, vertex_lock, target_index_count, target_error) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(vertex_lock == null || vertex_lock instanceof Uint8Array), assert(vertex_lock == null || vertex_lock.length == vertex_positions.length / vertex_positions_stride), assert(target_index_count >= 0 && target_index_count <= indices.length), assert(target_index_count % 3 == 0), assert(target_error >= 0);
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices), result = simplifySloppy(
        instance.exports.meshopt_simplifySloppy,
        indices32,
        indices.length,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        vertex_lock,
        target_index_count,
        target_error
      );
      return result[0] = indices instanceof Uint32Array ? result[0] : new indices.constructor(result[0]), result;
    },
    simplifyPrune: function(indices, vertex_positions, vertex_positions_stride, target_error) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(target_error >= 0);
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices), result = simplifyPrune(
        instance.exports.meshopt_simplifyPrune,
        indices32,
        indices.length,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        target_error
      );
      return result = indices instanceof Uint32Array ? result : new indices.constructor(result), result;
    },
    remesh: function(indices, vertex_positions, vertex_positions_stride, resolution, flags) {
      assert(
        indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(resolution >= 4 && resolution <= 256);
      for (var options = 0, i = 0; i < (flags ? flags.length : 0); ++i)
        assert(flags[i] in remeshOptions), options |= remeshOptions[flags[i]];
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return remesh(instance.exports.meshopt_remesh, indices32, vertex_positions, vertex_positions_stride * 4, resolution, options);
    }
  };
})();

// node_modules/meshoptimizer/meshopt_clusterizer.js
var MeshoptClusterizer = (function() {
  var wasm = "b9H79Tebbbe:neP9Geueu9Geub9Gbb9Giuuueu9Gmuuuuuuuuuuu9999eu9Gouuuuuueu9Gruuuuuuub9Gxuuuuuuuuuuuueu9Gxuuuuuuuuuuu99eu9GPuuuuuuuuuuuuu99b9Gouuuuuub9Gwuuuuuuuub9Gvuuuuub9GluuuubiQXdilvorwDqokoqxmbiibeilve9Weiiviebeoweuecj:Gdkr;Zeqo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bb8A9TW79O9V9Wt9F9I919P29K9nW79O2Wt79c9V919U9KbeY9TW79O9V9Wt9F9I919P29K9nW79O2Wt7S2W94bd39TW79O9V9Wt9F9I919P29K9nW79O2Wt79t9W9Ht9P9H2bo39TW79O9V9Wt9F9J9V9T9W91tWJ2917tWV9c9V919U9K7bw39TW79O9V9Wt9F9J9V9T9W91tW9nW79O2Wt9c9V919U9K7bkE9TW79O9V9Wt9F9J9V9T9W91tW9t9W9OWVW9c9V919U9K7bxL9TW79O9V9Wt9F9V9Wt9P9T9P96W9nW79O2WtbPl79IV9RbsDwebcekdOAq;W:leXdbkIbabaec9:fgefcufae9Ugeabci9Uadfcufad9Ugbaeab0Ek:88JDPue99eux99due99euo99iu8Jjjjjbc:WD9Rgm8KjjjjbdndnalmbcbhPxekamc:Cwfcbc;Kbz:rjjjb8AcuaocdtgsaocFFFFi0Ehzcbyd;0:G:cjbhHdndnalcb9imbaoal9nmbamazaHHjjjjbbgHBd:CwamceBd;8wamazcbyd;0:G:cjbHjjjjbbgOBd:GwamcdBd;8wamcualcdtalcFFFFi0Ecbyd;0:G:cjbHjjjjbbgABd:KwamciBd;8waihzalhsinaHazydbcdtfcbBdbazclfhzascufgsmbkaihzalhsinaHazydbcdtfgCaCydbcefBdbazclfhzascufgsmbkaihzalhCcbhXindnaHazydbcdtgQfgsydbcb9imbaOaQfaXBdbasasydbgQcjjjj94VBdbaQaXfhXkazclfhzaCcufgCmbkalci9UhLdnalci6mbcbhzaihsinascwfydbhCasclfydbhXaOasydbcdtfgQaQydbgQcefBdbaAaQcdtfazBdbaOaXcdtfgXaXydbgXcefBdbaAaXcdtfazBdbaOaCcdtfgCaCydbgCcefBdbaAaCcdtfazBdbascxfhsaLazcefgz9hmbkkaihzalhsindnaHazydbcdtgCfgXydbgQcu9kmbaXaQcFFFFrGgQBdbaOaCfgCaCydbaQ9RBdbkazclfhzascufgsmbxdkkamazaHHjjjjbbgHBd:CwamceBd;8wamazcbyd;0:G:cjbHjjjjbbgOBd:GwamcdBd;8wamcualcdtalcFFFFi0Ecbyd;0:G:cjbHjjjjbbgABd:KwamciBd;8waHcbasz:rjjjbhXaihzalhsinaXazydbcdtfgCaCydbcefBdbazclfhzascufgsmbkalci9UhLdnaoTmbcbhzaOhsaXhCaohQinasazBdbasclfhsaCydbazfhzaCclfhCaQcufgQmbkkdnalci6mbcbhzaihsinascwfydbhCasclfydbhQaOasydbcdtfgKaKydbgKcefBdbaAaKcdtfazBdbaOaQcdtfgQaQydbgQcefBdbaAaQcdtfazBdbaOaCcdtfgCaCydbgCcefBdbaAaCcdtfazBdbascxfhsaLazcefgz9hmbkkaoTmbcbhzaohsinaOazfgCaCydbaXazfydb9RBdbazclfhzascufgsmbkkamaLcbyd;0:G:cjbHjjjjbbgzBd:OwamclBd;8wazcbaLz:rjjjbhYamcuaLcK2alcjjjjd0Ecbyd;0:G:cjbHjjjjbbg8ABd:SwamcvBd;8wJbbbbhEdnalci6g3mbarcd4hKaihsa8AhzaLhrJbbbbh5inavasclfydbaK2cdtfgCIdlh8EavasydbaK2cdtfgXIdlhEavascwfydbaK2cdtfgQIdlh8FaCIdwhaaXIdwhhaQIdwhgazaCIdbg8JaXIdbg8KMaQIdbg8LMJbbnn:vUdbazclfaXIdlaCIdlMaQIdlMJbbnn:vUdbaQIdwh8MaCIdwh8NaXIdwhyazcxfa8EaE:tg8Eagah:tggNaaah:tgaa8FaE:tghN:tgEJbbbbJbbjZa8Ja8K:tg8FahNa8Ea8La8K:tg8KN:tghahNaEaENaaa8KNa8FagN:tgEaENMMg8K:rg8E:va8KJbbbb9BEg8KNUdbazczfaEa8KNUdbazcCfaha8KNUdbazcwfa8Maya8NMMJbbnn:vUdba5a8EMh5ascxfhsazcKfhzarcufgrmbka5aL:Z:vJbbbZNhEkamcuaLcdtalcFFFF970Ecbyd;0:G:cjbHjjjjbbgCBd:WwamcoBd;8waq:Zhhdna3mbcbhzaChsinasazBdbasclfhsaLazcefgz9hmbkkaEahNhhamcuaLcltalcFFFFd0Ecbyd;0:G:cjbHjjjjbbg8PBd:0wamcrBd;8wcba8Pa8AaCaLcbz:djjjb8AJFFuuh8MJFFuuh8NJFFuuhydnalci6mbJFFuuhya8AhzaLhsJFFuuh8NJFFuuh8MinazcwfIdbgEa8Ma8MaE9EEh8MazclfIdbgEa8Na8NaE9EEh8NazIdbgEayayaE9EEhyazcKfhzascufgsmbkkah:rhEamaocetgzcuaocu9kEcbyd;0:G:cjbHjjjjbbgCBd:4wdndnaoal9nmbaihzalhsinaCazydbcetfcFFi87ebazclfhzascufgsmbxdkkaCcFeazz:rjjjb8AkaEJbbbZNh8JcuhIdnalci6mbcbhsJFFuuhEa8AhzcuhIinazcwfIdba8M:tghahNazIdbay:tghahNazclfIdba8N:tghahNMM:rghaEaIcuSahaE9DVgXEhEasaIaXEhIazcKfhzaLascefgs9hmbkkamczfcbcjwz:rjjjb8Aam9cb83iwam9cb83ibaxa8JNh8RJbbjZak:th8Lcbh8SJbbbbhRJbbbbh8UJbbbbh8VJbbbbh8WJbbbbh8XJbbbbh8Ycbh8ZcbhPinJbbbbhEdna8STmbJbbjZa8S:Z:vhEkJbbbbhhdna8Ya8YNa8Wa8WNa8Xa8XNMMg8KJbbbb9BmbJbbjZa8K:r:vhhka8VaENh8Ka8UaENh5aRaENh8EaIhLdndndndndna8SaPVTmbamydwg80Tmea8YahNh8Fa8XahNhaa8WahNhgaeamydbcdtfh81cbh3JFFuuhEcvhQcuhLindnaHa81a3cdtfydbcdtgzfydbgvTmbaAaOazfydbcdtfhsindndnaCaiasydbgKcx2fgzclfydbgrcetf8Vebcs4aCazydbgXcetf8Vebcs4faCazcwfydbglcetf8Vebcs4fgombcbhzxekcehzaHaXcdtfydbgXceSmbcehzaHarcdtfydbgrceSmbcehzaHalcdtfydbglceSmbdnarcdSaXcdSfalcdSfcd6mbaocefhzxekaocdfhzkdnazaQ9kmba8AaKcK2fgXIdwa8K:tghahNaXIdba8E:tghahNaXIdla5:tghahNMM:ra8J:va8LNJbbjZMJ9VO:d86JbbjZaXIdCa8FNaXIdxagNaaaXIdzNMMakN:tghahJ9VO:d869DENghaEazaQ6ahaE9DVgXEhEaKaLaXEhLazaQaXEhQkasclfhsavcufgvmbkka3cefg3a809hmbkkaLcu9hmekama8KUd:ODama5Ud:KDama8EUd:GDamcuBd:qDamcFFF;7rBdjDa8Pcba8AaYamc:GDfamc:qDfamcjDfz:ejjjbamyd:qDhLdndnaxJbbbb9ETmba8SaD6mbaLcuSmeceh3amIdjDa8R9EmixdkaLcu9hmekdna8STmbabaPcltfgHam8Piw83dwaHam8Pib83dbaPcefhPkc3hHinamc:CwfaHfydbcbyd;4:G:cjbH:bjjjbbaHc98fgHc989hmbxvkkcbh3a8Saq9pmbamydwaCaiaLcx2fgzydbcetf8Vebcs4aCazcwfydbcetf8Vebcs4faCazclfydbcetf8Vebcs4ffaw9nmekcbhzcbhsdna8ZTmbcbhsamczfhXinamczfascdtfaXydbgQBdbaXclfhXasaYaQfRbbTfhsa8Zcufg8ZmbkkamydwhlamydbhXam9cu83i:GDam9cu83i:ODam9cu83i:qDam9cu83i:yDinamcjDfazfcFFF;7rBdbazclfgzcz9hmbkasc;8easclfc:bd6Eg8Zcdth80dnalTmbaeaXcdtfhocbhrindnaHaoarcdtfydbcdtgzfydbgvTmbaAaOazfydbcdtfhscuhQcuhzinaHaiasydbgKcx2fgXclfydbcdtfydbaHaXydbcdtfydbfaHaXcwfydbcdtfydbfgXazaXaz6gXEhzaKaQaXEhQasclfhsavcufgvmbkaQcuSmba8AaQcK2fgsIdwa8M:tgEaENasIdbay:tgEaENasIdla8N:tgEaENMM:rhEcbhsindndnazamc:qDfasfgvydbgX6mbazaX9hmeaEamcjDfasfIdb9FTmekavazBdbamc:GDfasfaQBdbamcjDfasfaEUdbxdkasclfgscz9hmbkkarcefgral9hmbkkamczfa80fhQcbhzcbhsindnamc:GDfazfydbgXcuSmbaQascdtfaXBdbascefhskazclfgzcz9hmbkasa8Zfg8ZTmbJFFuuhhcuhKamczfhza8ZhvcuhQina8AazydbgXcK2fgsIdwa8M:tgEaENasIdbay:tgEaENasIdla8N:tgEaENMM:rhEdndnaHaiaXcx2fgsclfydbcdtfydbaHasydbcdtfydbfaHascwfydbcdtfydbfgsaQ6mbasaQ9hmeaEah9DTmekaEhhashQaXhKkazclfhzavcufgvmbkaKcuSmbaKhLkdnamaiaLcx2fgrydbarclfydbarcwfydbaCabaeadaPawaqa3z:fjjjbTmbaPcefhPJbbbbhRJbbbbh8UJbbbbh8VJbbbbh8WJbbbbh8XJbbbbh8YkcbhXinaAaOaraXcdtfydbcdtgsfydbcdtfgKhzaHasfgvydbgQhsdnaQTmbdninazydbaLSmeazclfhzascufgsTmdxbkkazaKaQcdtfc98fydbBdbavavydbcufBdbkaXcefgXci9hmbka8AaLcK2fgzIdbhEazIdlhhazIdwh8KazIdxh5azIdzh8EazIdCh8FaYaLfce86bba8Ya8FMh8Ya8Xa8EMh8Xa8Wa5Mh8Wa8Va8KMh8Va8UahMh8UaRaEMhRamydxh8Sxbkkamc:WDf8KjjjjbaPkjoivuv99lu8Jjjjjbca9Rgo8Kjjjjbdndnalcw0mbaiydbhraeabcitfgwalcdtciVBdlawarBdbdnalcd6mbaiclfhralcufhDawcxfhwinarydbhqawcuBdbawc98faqBdbawcwfhwarclfhraDcufgDmbkkalabfhwxekcbhqaocbBdKao9cb83izaocbBdwao9cb83ibJbbjZhkJbbjZhxinadaiaqcdtfydbcK2fhDcbhwinaoczfawfgraDawfIdbgmarIdbgP:tgsaxNaPMgPUdbaoawfgrasamaP:tNarIdbMUdbawclfgwcx9hmbkJbbjZakJbbjZMgk:vhxaqcefgqal9hmbkcbhradcbcecdaoIdlgmaoIdwgP9GEgwaoIdbgsaP9GEawasam9GEgzcdtgwfhHaoczfawfIdbhmaihwalhDinaiarcdtfgqydbhOaqawydbgABdbawaOBdbawclfhwaraHaAcK2fIdbam9DfhraDcufgDmbkdndnarcv6mbavc8X9kmbaralc98f6mekaiydbhraeabcitfgwalcdtciVBdlawarBdbaiclfhralcufhDawcxfhwinarydbhqawcuBdbawc98faqBdbawcwfhwarclfhraDcufgDmbkalabfhwxekaeabcitfgwamUdbawawydlc98GazVBdlabcefaeadaiaravcefgqz:djjjbhDawawydlciGaDabcu7fcdtVBdlaDaeadaiarcdtfalar9Raqz:djjjbhwkaocaf8Kjjjjbawk;Oddvue99dninabaecitfgrydlgwcd4gDTmednawciGgqci9hmbcihqdnawcl6mbabaecitfhbcbheawhqcehkindnaiabydbgDfRbbmbcbhkadaDcK2fgwIdwalIdw:tgxaxNawIdbalIdb:tgxaxNawIdlalIdl:tgxaxNMM:rgxaoIdb9DTmbaoaxUdbavaDBdbarydlhqkabcwfhbaecefgeaqcd46mbkakceGTmikaraqciGBdlskdnabcbaDalaqcdtfIdbarIdb:tgxJbbbb9FEgwaD7aecefgDfgecitfydlabawaDfgDcitfydlVci0mbaraqBdlkabaDadaialavaoz:ejjjbax:laoIdb9Fmbkkkjlevudndnabydwgxaladcetfgm8Vebcs4alaecetfgP8Vebgscs4falaicetfgz8Vebcs4ffaD0mbakmbcbhDabydxaq6mekavawcltfgxab8Pdw83dwaxab8Pdb83dbabydbhDdnabydwgwTmbaoaDcdtfhxawhsinalaxydbcetfcFFi87ebaxclfhxascufgsmbkkabaDawfBdbabydxhxab9cb83dwababydlaxci2fBdlaP8VebhscehDcbhxkdnascztcz91cu9kmbabaxcefBdwaPax87ebaoabydbcdtfaxcdtfaeBdbkdnam8Uebcu9kmbababydwgxcefBdwamax87ebaoabydbcdtfaxcdtfadBdbkdnaz8Uebcu9kmbababydwgxcefBdwazax87ebaoabydbcdtfaxcdtfaiBdbkarabydlfabydxci2faPRbb86bbarabydlfabydxci2fcefamRbb86bbarabydlfabydxci2fcdfazRbb86bbababydxcefBdxaDk:mPrHue99eue99eue99iu8Jjjjjbc;W;Gb9Rgx8KjjjjbdndnalmbcbhmxekcbhPaxc:m;Gbfcbc;Kbz:rjjjb8Aaxcualci9UgscltascjjjjiGEcbyd;0:G:cjbHjjjjbbgzBd:m9GaxceBd;S9GaxcuascK2gHcKfalcpFFFe0Ecbyd;0:G:cjbHjjjjbbgOBd:q9GaxcdBd;S9Gdnalci6gAmbarcd4hCascdthXaOhQazhLinavaiaPcx2fgrydwaC2cdtfhKavarydlaC2cdtfhYavarydbaC2cdtfh8AcbhraLhEinaQarfgma8Aarfg3Idbg5aYarfg8EIdbg8Fa5a8F9DEg5UdbamaKarfgaIdbg8Fa5a8Fa59DEg8FUdbamcxfgma3Idbg5a8EIdbgha5ah9EEg5UdbamaaIdbgha5aha59EEg5UdbaEa8Fa5MJbbbZNUdbaEaXfhEarclfgrcx9hmbkaQcKfhQaLclfhLaPcefgPas9hmbkkaOaHfgr9cb83dbar9cb83dzar9cb83dwaxcuascx2gralc:bjjjl0Ecbyd;0:G:cjbHjjjjbbgHBdN9GaxciBd;S9GascdthgazarfhvaxcwVhPaxclVhCaHh8Jazh8KcbhLinaxcbcj;Gbz:rjjjbhEaLas2cdthadnaAmba8Khrash3inaEarydbgmc8F91cjjjj94Vam7gmcQ4cx2fg8Ea8EydwcefBdwaEamcd4cFrGcx2fg8Ea8EydbcefBdbaEamcx4cFrGcx2fgmamydlcefBdlarclfhra3cufg3mbkkazaafh8AaHaafhXcbhmcbh3cbh8EcbhainaEamfgrydbhQara3BdbarcwfgKydbhYaKaaBdbarclfgrydbhKara8EBdbaQa3fh3aYaafhaaKa8Efh8Eamcxfgmcj;Gb9hmbkdnaAmbcbhravhminamarBdbamclfhmasarcefgr9hmbkavhrashminaEa8Aarydbg3cdtfydbg8Ec8F91a8E7cd4cFrGcx2fg8Ea8Eydbg8EcefBdbaXa8Ecdtfa3Bdbarclfhramcufgmmbka8JhrashminaCa8Aarydbg3cdtfydbg8Ec8F91a8E7cx4cFrGcx2fg8Ea8Eydbg8EcefBdbava8Ecdtfa3BdbarclfhramcufgmmbkavhrashminaPa8Aarydbg3cdtfydbg8Ec8F91cjjjj94Va8E7cQ4cx2fg8Ea8Eydbg8EcefBdbaXa8Ecdtfa3Bdbarclfhramcufgmmbkka8Jagfh8Ja8Kagfh8KaLcefgLci9hmbkaEaocetgrcuaocu9kEcbyd;0:G:cjbHjjjjbbgKBd:y9GaEclBd;S9Gdndnaoal9nmbaihralhminaKarydbcetfcFFi87ebarclfhramcufgmmbxdkkaKcFearz:rjjjb8Akcbh8EaEascbyd;0:G:cjbHjjjjbbg8ABd:C9GaOaHaHascdtfaHascitfa8AascbazaKaiawaDaqakz:hjjjbdndnalci6mba8Ahrashmina8EarRbbfh8EarcefhramcufgmmbkaE9cb83iwaE9cb83ibalawc9:fgrfcufar9UgrasaDfcufaD9Ugmaram0EhYcbhmcbhra8Ehaincbh3dnarTmba8AarfRbbceSh3kamaEaiaHydbcx2fgQydbaQclfydbaQcwfydbaKabaeadamawaqa3a3ce7a8EaY9nVaaamfaY6VGz:fjjjbfhmaHclfhHaaa8AarfRbb9Rhaasarcefgr9hmbkaEydxTmeabamcltfgraE8Piw83dwaraE8Pib83dbamcefhmxekaE9cb83iwaE9cb83ibcbhmkczhrinaEc:m;Gbfarfydbcbyd;4:G:cjbH:bjjjbbarc98fgrc989hmbkkaxc;W;Gbf8Kjjjjbamk:wKDQue99iue99iul9:euw99iu8Jjjjjbc;qb9RgP8Kjjjjbaxhsaxhzdndnavax0gHmbdnavTmbcbhOaehzavhAinawaDazydbcx2fgCcwfydbcetfgX8VebhQawaCclfydbcetfgL8VebhKawaCydbcetfgC8VebhYaXce87ebaLce87ebaCce87ebaOaKcs4aYcs4faQcs4ffhOazclfhzaAcufgAmbkaehzavhAinawaDazydbcx2fgCcwfydbcetfcFFi87ebawaCclfydbcetfcFFi87ebawaCydbcetfcFFi87ebazclfhzaAcufgAmbkcehzaqhsaOaq0mekalce86bbalcefcbavcufz:rjjjb8AxekaPaiBdxaPadBdwaPaeBdlavakaqci9Ug8Aaka8Aak6EaHEgK9RhEaxaK9Rh3aKcufh5aKceth8EaKcdtgCc98fh8FavcitgOaC9Rarfc98fhaascufhhavcufhgaraOfh8JJbbjZas:Y:vh8KcbazceakaxSEg8Lcdtg8M9Rh8NJFFuuhycuh8PcbhIcbh8RinaPclfa8RcdtfydbhQaPcb8Pd:y:G:cjbg8S83i9iaPcb8Pd:q:G:cjbgR83inaPcb8Pd1:G:cjbg8U83iUaPcb8Pdj:G:cjbg8V83i8WaPa8S83iyaPaR83iaaPa8U83iKaPa8V83izaQavcdtgYfh8WcbhXinabaQaXcdtgLfydbcK2fhAcbhzinaPc8WfazfgCaAazfgOIdbg8XaCIdbg8Ya8Xa8Y9DEUdbaCczfgCaOcxfIdbg8XaCIdbg8Ya8Xa8Y9EEUdbazclfgzcx9hmbkaba8WaXcu7cdtfydbcK2fhAcbhzaPIdUh8ZaPId9ih80aPId80h81aPId9ehBaPId8Wh83aPIdnhUinaPczfazfgCaAazfgOIdbg8XaCIdbg8Ya8Xa8Y9DEUdbaCczfgCaOcxfIdbg8XaCIdbg8Ya8Xa8Y9EEUdbazclfgzcx9hmbkaraLfgza80a8Z:tg8XaUa83:tg8YNa8YaBa81:tg8ZNa8Za8XNMMUdbazaYfaPIdyaPIdK:tg8XaPIdaaPIdz:tg8YNa8YaPId8KaPIdC:tg8ZNa8Za8XNMMUdbaXcefgXav9hmbkcbh85dnaHmbcbhAaQhza8JhCavhXinawaDazydbcx2fgOcwfydbcetfgL8Vebh8WawaOclfydbcetfg858Vebh86awaOydbcetfgO8Vebh87aLce87eba85ce87ebaOce87ebaCaAa86cs4a87cs4fa8Wcs4ffgABdbazclfhzaCclfhCaXcufgXmbkavhCinawaDaQydbcx2fgzcwfydbcetfcFFi87ebawazclfydbcetfcFFi87ebawazydbcetfcFFi87ebaQclfhQaCcufgCmbka8Jh85kdndndndndndndndndndndnava8E6mba8Eax9nmeavavaK9UgzaK29Raza320mda5aE9pmqa85Th87ceh8WaEhQxwka5ag9pmDa8Eax9nmixokavaK6mea5aE9pmwcehQaEhXa85Tmixlka5ag6mlxrka5ag9pmokcbhQaghXa85mekJFFuuh8XcbhLa5hzindnazcefgCaK6mbaQavaC9RgOaK6GmbarazcdtfIdbg8YaC:YNaravaz9RcdtfaYfc94fIdbg8ZaO:YNMg80a8X9Embdndna8KaOahf:YNg81:lJbbb9p9DTmba81:OhAxekcjjjj94hAka8ZasaA2aO9R:YNh8Zdndna8Kazasf:YNg81:lJbbb9p9DTmba81:OhOxekcjjjj94hOkamasaO2aC9R:Ya8YNa8ZMNa80Mg8Ya8Xa8Ya8X9DgOEh8XaCaLaOEhLkaza8LfgzaX6mbxlkkJFFuuh8XcbhLaEhCaahAa8FhOaKhzindnazaK6mbaQaCaK6GmbaraOfIdbg8Yaz:YNaAIdbg8ZaC:YNMg80a8X9Embdndna8Ka85aOfydbgYahf:YNg81:lJbbb9p9DTmba81:Oh8Wxekcjjjj94h8Wkamasa8W2aY9R:Yg81a8YNa8Za81NMNa80Mg8Ya8Xa8Ya8X9DgYEh8XazaLaYEhLkaCa8L9RhCaAa8NfhAaOa8MfhOaza8LfgzcufaX6mbxikka85Th87cbh8WaghQkJFFuuh8XcbhLaEhCaahAa8FhOaKhzindnazazaK9UgXaK29RaXa320mbdna8WTmbaCaCaK9UgXaK29RaXa320mekaraOfIdbg8Yaz:YNaAIdbg8ZaC:YNMg80a8X9EmbazhXaChYdna87mba85aOfydbgXhYkdndna8KaYahf:YNg81:lJbbb9p9DTmba81:Oh86xekcjjjj94h86ka8Zasa862aY9R:YNh8Zdndna8KaXahf:YNg81:lJbbb9p9DTmba81:OhYxekcjjjj94hYkamasaY2aX9R:Ya8YNa8ZMNa80Mg8Ya8Xa8Ya8X9DgXEh8XazaLaXEhLkaCa8L9RhCaAa8NfhAaOa8MfhOaza8LfgzcufaQ6mbkkaLTmba8Xay9DTmba8XhyaLhIa8Rh8Pka8Rcefg8Rci9hmbkdndnaoc8X9kmba8Pcb9omeka8Acufh85cbhYindndndnavaY9RaxaYaxfav0Eg8WTmbcbhAaeaYcdtfgzhCa8WhXinawaDaCydbcx2fgOcwfydbcetfgQ8VebhbawaOclfydbcetfgL8VebhrawaOydbcetfgO8VebhKaQce87ebaLce87ebaOce87ebaAarcs4aKcs4fabcs4ffhAaCclfhCaXcufgXmbka8WhOinawaDazydbcx2fgCcwfydbcetfcFFi87ebawaCclfydbcetfcFFi87ebawaCydbcetfcFFi87ebazclfhzaOcufgOmbkaAaq0mekalaYfgzce86bbazcefcba8Wcufz:rjjjb8AxekalaYfgzce86bbazcefcba85z:rjjjb8Aa8Ah8Wka8WaYfgYav9pmdxbkkaravcdtg8WfhLdnaITmbaPclfa8PcdtfydbhzaIhCinaLazydbfcb86bbazclfhzaCcufgCmbkkdnavaI9nmbaPclfa8PcdtfydbaIcdtfhzavaI9RhCinaLazydbfce86bbazclfhzaCcufgCmbkkcbhYindnaYa8PSmbcbhzaraPclfaYcdtfydbgKa8Wz:qjjjbhCavhXaIhOinaKaOazaLaCydbgQfRbbgAEcdtfaQBdbaCclfhCaOaAfhOazaA9RcefhzaXcufgXmbkkaYcefgYci9hmbkabaeadaialaIaocefgCarawaDaqakaxamz:hjjjbabaeaIcdtgzfadazfaiazfalaIfavaI9RaCarawaDaqakaxamz:hjjjbkaPc;qbf8Kjjjjbk:Seeru8Jjjjjbc:q;ab9Rgo8Kjjjjbaoc:q8WfcFecjzz:rjjjb8AcbhrdnadTmbaehwadhDinaoarcdtfawydbgqBdbaoc:q8WfaqcFiGcdtfgkydbhxakaqBdbawclfhwaraxaq9hfhraDcufgDmbkkabaeadaoaraiavz:jjjjbaoc:q;abf8Kjjjjbk;Sqloud99euD998Jjjjjbc:W;ab9Rgr8KjjjjbdndnadTmbaocd4hwcbhDcbhqindnavaeclfydbaw2cdtfgkIdbavaeydbaw2cdtfgxIdbgm:tgPavaecwfydbaw2cdtfgsIdlaxIdlgz:tgHNakIdlaz:tgOasIdbam:tgAN:tgCaCNaOasIdwaxIdwgX:tgQNakIdwaX:tgOaHN:tgHaHNaOaANaPaQN:tgPaPNMMgOJbbbb9Bmbarc8WfaDcltfgkaCaO:rgO:vgCUdwakaPaO:vgPUdlakaHaO:vgHUdbakaCaXNaHamNazaPNMM:mUdxaDcefhDkaecxfheaqcifgqad6mbkab9cb83dyab9cb83daab9cb83dKab9cb83dzab9cb83dwab9cb83dbaDTmearcbBd8Sar9cb83iKar9cb83izarczfavalaoarc8Sfcbcraiz:kjjjbarIdKhQarIdChLarIdzhKar9cb83iwar9cb83ibararc8WfaDczarc8Sfcbcicbz:kjjjbJbbbbhmdnarIdwgzazNarIdbgHaHNarIdlgXaXNMMgCJbbbb9BmbJbbjZaC:r:vhmkazamNhCaXamNhXaHamNhHJbbjZhmarc8WfheaDhvinaecwfIdbaCNaeIdbaHNaXaeclfIdbNMMgzamazam9DEhmaeczfheavcufgvmbkabaQUdwabaLUdlabaKUdbabarId3UdxdndnamJ;n;m;m899FmbJbbbbhzarc8WfheinaecxfIdbaQaecwfIdbgPNaKaeIdbgONaLaeclfIdbgANMMMaCaPNaHaONaXaANMM:vgPazaPaz9EEhzaeczfheaDcufgDmbkabaCUd8KabaXUdaabaHUd3abaQaCazN:tUdKabaLaXazN:tUdCabaKaHazN:tUdzabJbbjZamamN:t:rgmUdydndnaCJbbj:;aCJbbj:;9GEgzJbbjZazJbbjZ9FEJbb;:9cNJbbbZJbbb:;aCJbbbb9GEMgz:lJbbb9p9DTmbaz:Ohexekcjjjj94hekabae86b8UdndnaXJbbj:;aXJbbj:;9GEgzJbbjZazJbbjZ9FEJbb;:9cNJbbbZJbbb:;aXJbbbb9GEMgz:lJbbb9p9DTmbaz:Ohvxekcjjjj94hvkabav86bRdndnaHJbbj:;aHJbbj:;9GEgzJbbjZazJbbjZ9FEJbb;:9cNJbbbZJbbb:;aHJbbbb9GEMgz:lJbbb9p9DTmbaz:Ohwxekcjjjj94hwkabaw86b8SdndnaecKtcK91:YJbb;:9c:vaC:t:lavcKtcK91:YJbb;:9c:vaX:t:lawcKtcK91:YJbb;:9c:vaH:t:lamMMMJbb;:9cNJbbjZMgm:lJbbb9p9DTmbam:Ohexekcjjjj94hekaecFbaecFb9iEhexekabcjjj;8iBdycFbhekabae86b8Vxekab9cb83dyab9cb83daab9cb83dKab9cb83dzab9cb83dwab9cb83dbkarc:W;abf8Kjjjjbk;7woDuo99eue99euv998Jjjjjbcje9Rgw8Kjjjjbawc;abfcbaocdtgDz:rjjjb8Aawc;GbfcbaDz:rjjjb8AawcafhDawhqaohkinaqcFFF97BdbaDcFFF;7rBdbaqclfhqaDclfhDakcufgkmbkavcd4hxaicd4hmdnadTmbaocx2hPcbhsinashzdnarTmbarascdtfydbhzkaeazam2cdtfgDIdwhHaDIdlhOaDIdbhAalazax2cdtfIdbhCcbhDawcafhqawc;Gbfhvawhkawc;abfhiinaCaDc:O:G:cjbfIdbaHNaDc:G:G:cjbfIdbaANaDc:K:G:cjbfIdbaONMMgXMhQazhLdnaXaC:tgXaqIdbgK9DgYmbavydbhLkavaLBdbazhLdnaQakIdbg8A9EmbaiydbhLa8AhQkaiaLBdbakaQUdbaqaXaKaYEUdbaiclfhiakclfhkavclfhvaqclfhqaPaDcxfgD9hmbkascefgsad9hmbkkJbbbbhQcbhLawc;GbfhDawc;abfhqcbhkinalaqydbgvax2cdtfIdbalaDydbgiax2cdtfIdbaeavam2cdtfgvIdwaeaiam2cdtfgiIdw:tgCaCNavIdbaiIdb:tgCaCNavIdlaiIdl:tgCaCNMM:rMMgCaQaCaQ9EgvEhQakaLavEhLaqclfhqaDclfhDaoakcefgk9hmbkJbbbbhCdnaeawc;abfaLcdtgqfydbgkam2cdtfgDIdwaeawc;Gbfaqfydbgvam2cdtfgqIdwgH:tgXaXNaDIdbaqIdbgA:tg8Aa8ANaDIdlaqIdlgE:tgOaONMMgKJbbbb9ETmbaK:rgCalakax2cdtfIdbMalavax2cdtfIdb:taCaCM:vhCkaQJbbbZNhKaXaCNaHMhHaOaCNaEMhOa8AaCNaAMhAdnadTmbcbhqarhkinaqhDdnarTmbakydbhDkdnalaDax2cdtfIdbg3aeaDam2cdtfgDIdwaH:tgQaQNaDIdbaA:tgCaCNaDIdlaO:tgXaXNMMg5:rgEMg8EaK9ETmbJbbbbh8Adna5Jbbbb9ETmba8EaK:taEaEM:vh8Aka8AaQNaHMhHa8AaXNaOMhOa8AaCNaAMhAa3aKaEMMJbbbZNhKkakclfhkadaqcefgq9hmbkkabaKUdxabaHUdwabaOUdlabaAUdbawcjef8Kjjjjbk:reevu8Jjjjjbcj8W9Rgr8Kjjjjbaici2hwcbhDdnaiTmbarhiawhqinaiaeadRbbgkcdtfydbBdbaDakcefgkaDak0EhDaiclfhiadcefhdaqcufgqmbkkabarawaeaDalaoz:jjjjbarcj8Wf8Kjjjjbk:Eeeeu8Jjjjjbca9Rgo8Kjjjjbab9cb83dyab9cb83daab9cb83dKab9cb83dzab9cb83dwab9cb83dbdnadTmbaocbBd3ao9cb83iwao9cb83ibaoaeadaialaoc3falEavcbalEcrcbz:kjjjbabao8Pib83dbabao8Piw83dwkaocaf8Kjjjjbk::meQu8Jjjjjbcjz9Rgv8KjjjjbcbhoavcjPfcbaez:rjjjb8Aavcjxfcbaez:rjjjb8AdnaiTmbadhoaihrinavcjxfaoRbbfgwawRbbcef86bbavcjxfaocefRbbfgwawRbbcef86bbavcjxfaocdfRbbfgwawRbbcef86bbaocifhoarcufgrmbkcbhDcjehoadhqcehkindndnalTmbcbhxcuhmaqhrakhwcuhPinawcufamaoavcjPfarcefRbbgsfRbb9RcFeGgzci6aoavcjPfarRbbgHfRbb9RcFeGgOci6faoavcjPfarcdfRbbgAfRbb9RcFeGgCci6fgXcOtaOcFr7azaCf9RcwtVavcjxfaAfRbbgzavcjxfaHfRbbgHavcjxfasfRbbgsaHas6Egsazas6EcFe7VgsaP9kgzEhmaXcd6gHaxcefgOal9iVce9hmdasaPazEhPaxaOaHEhxarcifhrawai6hsawcefhwasmbxdkkcuhmaqhrakhwcuhxinawcufamaoavcjPfarcefRbbfRbb9RcFeGci6aoavcjPfarRbbfRbb9RcFeGci6faoavcjPfarcdfRbbfRbb9RcFeGci6fgPax9kgsEhmaPce0meaPaxasEhxarcifhrawai6hPawcefhwaPmbkkadamci2fgrcdfRbbhwarcefRbbhxarRbbhPadaDci2fgrcifaramaD9Rci2zNjjjb8AaPavcjPffaocefgo86bbaPavcjxffgmamRbbcuf86bbaxavcjPffao86bbaxavcjxffgmamRbbcuf86bbarcdfaw86bbarcefax86bbaraP86bbawavcjPffao86bbawavcjxffgrarRbbcuf86bbaqcifhqakcefhkaDcefgDai9hmbkcbhzdnalcb9mmbcbhsavcjPfcbaez:rjjjb8Aadcvfhlinadasci2fgxcefgDRbbhoaxcdfgqRbbhrdndnavcjPfaxRbbgmfRbbmbavcjPfarfRbbhwdndndnavcjPfaofRbbTmbawcFeGTmexikawcFeGmdascefgAai9pmdasc980mdascifhQcbhLarcFeGhCamcFeGhXalhwcbhKcbhYinawcufRbbhPawRbbhOcehkdndnawc9:fRbbgHao9hmbaPcFeGamSmekdnaPcFeGao9hmbaOcFeGamSmekaHamSaOcFeGaoSGhkkceh8AaYceGhYdndnaHar9hmbaPcFeGaoSmekdnaPcFeGar9hmbaOcFeGaoSmekaHaoSaOcFeGarSGh8AkakaYVhYaLaHcFeGgHaXSaPcFeGgPaCSGaPaXSaOcFeGgPaCSGVaHaCSaPaXSGVVhLa8AaKceGVhKdnaAcefgPai9pmbawcifhwaAaQ6hHaPhAaHmekkaYTmeaKmekarhwaohPaohHarhOamhrxdkdnaYTaLVceGTmbaYaKTVaLVceGmekamhwarhParhHamhOaohrxekaohwamhPamhHaohOkavcjPfarfce86bbavcjPfawfce86bbaxaH86bbaqar86bbaDaO86bbavcjPfaPfce86bbalcifhlascefgsai9hmbkkavcFeaecetz:rjjjbhwaici2hrindnawadRbbgmcetfgx8Uebgocu9kmbaxaz87ebawcjlfazcdtfabamcdtfydbBdbazhoazcefhzkadao86bbadcefhdarcufgrmbkazcdthokabavcjlfaoz:qjjjb8Aavcjzf8KjjjjbkObabaiaeadcbz:njjjbk9teiucbcbyd;8:G:cjbgeabcifc98GfgbBd;8:G:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;LeeeudndnaeabVciGTmbabhixekdndnadcz9pmbabhixekabhiinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaeczfheaiczfhiadc9Wfgdcs0mbkkadcl6mbinaiaeydbBdbaeclfheaiclfhiadc98fgdci0mbkkdnadTmbinaiaeRbb86bbaicefhiaecefheadcufgdmbkkabk;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabk9teiucbcbyd;8:G:cjbgeabcrfc94GfgbBd;8:G:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikTeeucbabcbyd;8:G:cjbge9Rcifc98GaefgbBd;8:G:cjbdnabZbcztge9nmbabae9RcFFifcz4nb8Akk:3qeludndnadch6mbadTmeabaead;8qbbabskabaeSmbdnaeadabfgi9Rcbadcet9R0mbadTmeabaead;8qbbabskaeab7ciGhldndndnabae9pmbdnalTmbadhvabhixikdnabciGmbadhvabhixdkadTmiabaeRbb86bbadcufhvdnabcefgiciGmbaecefhexdkavTmiabaeRbe86beadc9:fhvdnabcdfgiciGmbaecdfhexdkavTmiabaeRbd86bdadc99fhvdnabcifgiciGmbaecifhexdkavTmiabaeRbi86biabclfhiaeclfheadc98fhvxekdnalmbdnaiciGTmbadTmlabadcufgifglaeaifRbb86bbdnalciGmbaihdxekaiTmlabadc9:fgifglaeaifRbb86bbdnalciGmbaihdxekaiTmlabadc99fgifglaeaifRbb86bbdnalciGmbaihdxekaiTmlabadc98fgdfaeadfRbb86bbkadcl6mbdnadc98fgocxGcxSmbaocd4cefciGhiaec98fhlabc98fhvinavadfaladfydbBdbadc98fhdaicufgimbkkaocx6mbaec9Wfhvabc9WfhoinaoadfgicxfavadfglcxfydbBdbaicwfalcwfydbBdbaiclfalclfydbBdbaialydbBdbadc9Wfgdci0mbkkadTmdadhidnadciGglTmbaecufhvabcufhoadhiinaoaifavaifRbb86bbaicufhialcufglmbkkadcl6mdaec98fhlabc98fhvinavaifgecifalaifgdcifRbb86bbaecdfadcdfRbb86bbaecefadcefRbb86bbaeadRbb86bbaic98fgimbxikkavcl6mbdnavc98fglc3Gc3Smbavalcd4cefcrGgdcdt9RhvinaiaeydbBdbaeclfheaiclfhiadcufgdmbkkalc36mbinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaiczfaeczfydbBdbaicCfaecCfydbBdbaicKfaecKfydbBdbaic3faec3fydbBdbaecafheaicafhiavc9Gfgvci0mbkkavTmbdndnavcrGgdmbavhlxekavc94GhlinaiaeRbb86bbaicefhiaecefheadcufgdmbkkavcw6mbinaiaeRbb86bbaicefaecefRbb86bbaicdfaecdfRbb86bbaicifaecifRbb86bbaiclfaeclfRbb86bbaicvfaecvfRbb86bbaicofaecofRbb86bbaicrfaecrfRbb86bbaicwfhiaecwfhealc94fglmbkkabkk:pedbcj:GdktFFuuFFuuFFuubbbbFFuFFFuFFFuFbbbbbbjZbbbbbbbbbbbbbbjZbbbbbbbbbbbbbbjZ86;nAZ86;nAZ86;nAZ86;nA:;86;nAZ86;nAZ86;nAZ86;nA:;86;nAZ86;nAZ86;nAZ86;nA:;bc;0:Gdkxebbbdbbbj:qbb", wasmpack = new Uint8Array([
    32,
    0,
    65,
    2,
    1,
    106,
    34,
    33,
    3,
    128,
    11,
    4,
    13,
    64,
    6,
    253,
    10,
    7,
    15,
    116,
    127,
    5,
    8,
    12,
    40,
    16,
    19,
    54,
    20,
    9,
    27,
    255,
    113,
    17,
    42,
    67,
    24,
    23,
    146,
    148,
    18,
    14,
    22,
    45,
    70,
    69,
    56,
    114,
    101,
    21,
    25,
    63,
    75,
    136,
    108,
    28,
    118,
    29,
    73,
    115
  ]);
  if (typeof WebAssembly != "object")
    return {
      supported: !1
    };
  var instance, ready = WebAssembly.instantiate(unpack(wasm), {}).then(function(result) {
    instance = result.instance, instance.exports.__wasm_call_ctors();
  });
  function unpack(data) {
    for (var result = new Uint8Array(data.length), i = 0; i < data.length; ++i) {
      var ch = data.charCodeAt(i);
      result[i] = ch > 96 ? ch - 97 : ch > 64 ? ch - 39 : ch + 4;
    }
    for (var write = 0, i = 0; i < data.length; ++i)
      result[write++] = result[i] < 60 ? wasmpack[result[i]] : (result[i] - 60) * 64 + result[++i];
    return result.buffer.slice(0, write);
  }
  function assert(cond) {
    if (!cond)
      throw new Error("Assertion failed");
  }
  function bytes2(view) {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  var BOUNDS_SIZE = 48, MESHLET_SIZE = 16;
  function extractMeshlet(buffers, index) {
    var vertex_offset = buffers.meshlets[index * 4 + 0], triangle_offset = buffers.meshlets[index * 4 + 1], vertex_count = buffers.meshlets[index * 4 + 2], triangle_count = buffers.meshlets[index * 4 + 3];
    return {
      vertices: buffers.vertices.subarray(vertex_offset, vertex_offset + vertex_count),
      triangles: buffers.triangles.subarray(triangle_offset, triangle_offset + triangle_count * 3)
    };
  }
  function buildMeshlets(fun, indices, vertex_positions, vertex_count, vertex_positions_stride, max_vertices, min_triangles, max_triangles, parama, paramb) {
    var sbrk = instance.exports.sbrk, max_meshlets = instance.exports.meshopt_buildMeshletsBound(indices.length, max_vertices, min_triangles), meshletsp = sbrk(max_meshlets * MESHLET_SIZE), meshlet_verticesp = sbrk(indices.length * 4), meshlet_trianglesp = sbrk(indices.length), indicesp = sbrk(indices.byteLength), verticesp = sbrk(vertex_positions.byteLength), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(indices), indicesp), heap.set(bytes2(vertex_positions), verticesp);
    var count = fun(
      meshletsp,
      meshlet_verticesp,
      meshlet_trianglesp,
      indicesp,
      indices.length,
      verticesp,
      vertex_count,
      vertex_positions_stride,
      max_vertices,
      min_triangles,
      max_triangles,
      parama,
      paramb
    );
    heap = new Uint8Array(instance.exports.memory.buffer);
    for (var meshletBytes = heap.subarray(meshletsp, meshletsp + count * MESHLET_SIZE), meshlets = new Uint32Array(meshletBytes.buffer, meshletBytes.byteOffset, meshletBytes.byteLength / 4).slice(), i = 0; i < count; ++i) {
      var vertex_offset = meshlets[i * 4 + 0], triangle_offset = meshlets[i * 4 + 1], vertex_count = meshlets[i * 4 + 2], triangle_count = meshlets[i * 4 + 3];
      instance.exports.meshopt_optimizeMeshlet(
        meshlet_verticesp + vertex_offset * 4,
        meshlet_trianglesp + triangle_offset,
        triangle_count,
        vertex_count
      );
    }
    var used_vertices = count ? meshlets[(count - 1) * 4 + 0] + meshlets[(count - 1) * 4 + 2] : 0, used_triangles = count ? meshlets[(count - 1) * 4 + 1] + meshlets[(count - 1) * 4 + 3] * 3 : 0, result = {
      meshlets,
      vertices: new Uint32Array(heap.buffer, meshlet_verticesp, used_vertices).slice(),
      triangles: new Uint8Array(heap.buffer, meshlet_trianglesp, used_triangles).slice(),
      meshletCount: count
    };
    return sbrk(meshletsp - sbrk(0)), result;
  }
  function extractBounds(boundsp) {
    var bounds_floats = new Float32Array(instance.exports.memory.buffer, boundsp, BOUNDS_SIZE / 4);
    return {
      centerX: bounds_floats[0],
      centerY: bounds_floats[1],
      centerZ: bounds_floats[2],
      radius: bounds_floats[3],
      coneApexX: bounds_floats[4],
      coneApexY: bounds_floats[5],
      coneApexZ: bounds_floats[6],
      coneAxisX: bounds_floats[7],
      coneAxisY: bounds_floats[8],
      coneAxisZ: bounds_floats[9],
      coneCutoff: bounds_floats[10]
    };
  }
  function computeMeshletBounds(buffers, vertex_positions, vertex_count, vertex_positions_stride) {
    var sbrk = instance.exports.sbrk, results = [], verticesp = sbrk(vertex_positions.byteLength), meshlet_verticesp = sbrk(buffers.vertices.byteLength), meshlet_trianglesp = sbrk(buffers.triangles.byteLength), resultp = sbrk(BOUNDS_SIZE), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(vertex_positions), verticesp), heap.set(bytes2(buffers.vertices), meshlet_verticesp), heap.set(bytes2(buffers.triangles), meshlet_trianglesp);
    for (var i = 0; i < buffers.meshletCount; ++i) {
      var vertex_offset = buffers.meshlets[i * 4 + 0], triangle_offset = buffers.meshlets[i * 4 + 1], triangle_count = buffers.meshlets[i * 4 + 3];
      instance.exports.meshopt_computeMeshletBounds(
        resultp,
        meshlet_verticesp + vertex_offset * 4,
        meshlet_trianglesp + triangle_offset,
        triangle_count,
        verticesp,
        vertex_count,
        vertex_positions_stride
      ), results.push(extractBounds(resultp));
    }
    return sbrk(verticesp - sbrk(0)), results;
  }
  function computeClusterBounds(indices, vertex_positions, vertex_count, vertex_positions_stride) {
    var sbrk = instance.exports.sbrk, resultp = sbrk(BOUNDS_SIZE), indicesp = sbrk(indices.byteLength), verticesp = sbrk(vertex_positions.byteLength), heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(indices), indicesp), heap.set(bytes2(vertex_positions), verticesp), instance.exports.meshopt_computeClusterBounds(resultp, indicesp, indices.length, verticesp, vertex_count, vertex_positions_stride);
    var result = extractBounds(resultp);
    return sbrk(resultp - sbrk(0)), result;
  }
  function computeSphereBounds(positions, count, positions_stride, radii, radii_stride) {
    var sbrk = instance.exports.sbrk, resultp = sbrk(BOUNDS_SIZE), positionsp = sbrk(positions.byteLength), radiip = radii ? sbrk(radii.byteLength) : 0, heap = new Uint8Array(instance.exports.memory.buffer);
    heap.set(bytes2(positions), positionsp), radii && heap.set(bytes2(radii), radiip), instance.exports.meshopt_computeSphereBounds(resultp, positionsp, count, positions_stride, radiip, radii ? radii_stride : 0);
    var result = extractBounds(resultp);
    return sbrk(resultp - sbrk(0)), result;
  }
  return {
    ready,
    supported: !0,
    buildMeshlets: function(indices, vertex_positions, vertex_positions_stride, max_vertices, max_triangles, cone_weight) {
      assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(max_vertices >= 3 && max_vertices <= 256), assert(max_triangles >= 1 && max_triangles <= 512), cone_weight = cone_weight || 0;
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return buildMeshlets(
        instance.exports.meshopt_buildMeshletsFlex,
        indices32,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        max_vertices,
        max_triangles,
        max_triangles,
        cone_weight,
        0
      );
    },
    buildMeshletsFlex: function(indices, vertex_positions, vertex_positions_stride, max_vertices, min_triangles, max_triangles, cone_weight, split_factor) {
      assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(max_vertices >= 3 && max_vertices <= 256), assert(min_triangles >= 1 && max_triangles <= 512), assert(min_triangles <= max_triangles), cone_weight = cone_weight || 0, split_factor = split_factor || 0;
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return buildMeshlets(
        instance.exports.meshopt_buildMeshletsFlex,
        indices32,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        max_vertices,
        min_triangles,
        max_triangles,
        cone_weight,
        split_factor
      );
    },
    buildMeshletsSpatial: function(indices, vertex_positions, vertex_positions_stride, max_vertices, min_triangles, max_triangles, fill_weight) {
      assert(indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(max_vertices >= 3 && max_vertices <= 256), assert(min_triangles >= 1 && max_triangles <= 512), assert(min_triangles <= max_triangles), fill_weight = fill_weight || 0;
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return buildMeshlets(
        instance.exports.meshopt_buildMeshletsSpatial,
        indices32,
        vertex_positions,
        vertex_positions.length / vertex_positions_stride,
        vertex_positions_stride * 4,
        max_vertices,
        min_triangles,
        max_triangles,
        fill_weight
      );
    },
    extractMeshlet: function(buffers, index) {
      return assert(index >= 0 && index < buffers.meshletCount), extractMeshlet(buffers, index);
    },
    computeClusterBounds: function(indices, vertex_positions, vertex_positions_stride) {
      assert(indices.length % 3 == 0), assert(indices.length / 3 <= 512), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3);
      var indices32 = indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return computeClusterBounds(indices32, vertex_positions, vertex_positions.length / vertex_positions_stride, vertex_positions_stride * 4);
    },
    computeMeshletBounds: function(buffers, vertex_positions, vertex_positions_stride) {
      return assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), computeMeshletBounds(buffers, vertex_positions, vertex_positions.length / vertex_positions_stride, vertex_positions_stride * 4);
    },
    computeSphereBounds: function(positions, positions_stride, radii, radii_stride) {
      return assert(positions instanceof Float32Array), assert(positions.length % positions_stride == 0), assert(positions_stride >= 3), assert(!radii || radii instanceof Float32Array), assert(!radii || radii.length % radii_stride == 0), assert(!radii || radii_stride >= 1), assert(!radii || positions.length / positions_stride == radii.length / radii_stride), radii_stride = radii_stride || 0, computeSphereBounds(positions, positions.length / positions_stride, positions_stride * 4, radii, radii_stride * 4);
    }
  };
})();

// node_modules/meshoptimizer/meshopt_tangents.js
var MeshoptTangents = (function() {
  var wasm = "b9H79Tebbbe9vx9Geueu9Geub9Gbb9Gkuuuuuuuuuuub9Gouuuuuub9Gwuuuuuu9999b9Giuuueu9Ge98e999Gvuuuuueu9Gd99ueu9Ge99e999Gd98ue98isPdilvboberrwDqklve9Weiiviebeoweuecj:Gdkr9Avo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bbK9TW79O9V9Wt9F9NW9UWV9HtW9u9H9U9NW9Ut7beL9TW79O9V9Wt9F9NW9UWV9HtW9o9VV9T9H27bil79IV9RblDwebcekdorq;X9PPdbk;e8EvHuw99euv99wu8Jjjjjbc;Wb9Rgk8Kjjjjbakcxfcbc;Kbz:fjjjb8AakcualcdtalcFFFFi0Ecbyd:W:2:cjbHjjjjbbgxBdxakceBd2adci9Uhmalcd4alfhPcehsinasgzcethsazaP6mbkakcuazcdtgsazcFFFFi0Ecbyd:W:2:cjbHjjjjbbgPBdzakcdBd2aPcFeasz:fjjjbhHaDcd4hOarcd4hAavcd4hCdnalTmbazcufhrcbhvindndnaHcbaiavaC2cdtfgzydlgDaDcjjjj94SEgPcH4cbaoavaA2cdtfgsydlgXcs4aXcjjjj94SE7aP7c:F:b:DD2cbazydbgQaQcjjjj94SEgPcH4cbasydbgLcs4aLcjjjj94SE7aP7c;D;O:B8J27cbazydwgKaKcjjjj94SEgzcH4cbasydwgYcs4aYcjjjj94SE7az7c:3F;N8N27awavaO2cdtfgzydlg8AazydbgE7cFFFFrGgzcm4az7c:fjjK27arGgPcdtfgzydbgscuSmba8A::h3aE::h5aY::h8EaX::h8FaL::haaK::hhaD::hgaQ::h8JcehDinaDhzdnaiasaC2cdtfgDIdba8J9CmbaDIdlag9CmbaDIdwah9CmbaoasaA2cdtfgDIdbaa9CmbaDIdla8F9CmbaDIdwa8E9CmbawasaO2cdtfgDIdba59CmbaDIdla39BmikazcefhDaHaPazfarGgPcdtfgzydbgscu9hmbkkazavBdbavhskaxavcdtfasBdbavcefgval9hmbkkcbhPaHcbyd:0:2:cjbH:bjjjbbakceBd2ak9cb83ibakaeadaxalakcxfz:cjjjbcuamcltadcFFFFd0Ecbyd:W:2:cjbHjjjjbbh8Kakcxfakyd2gKcdtfa8KBdbakaKcefgYBd2dnadci6mbaehsa8KhzamhvindndnaeTmbascwfydbhDasclfydbhHasydbhrxekaPcdfhDaPcefhHaPhrkJbbbbh8JJbbbbJbbbbJbbbbJbbbbJbbjZJbbj:;awaHaO2cdtfgXIdbawaraO2cdtfgQIdbga:tawaDaO2cdtfgLIdlaQIdlgh:tggNaXIdlah:tghaLIdbaa:tN:tgaJbbbb9EEaaJbbbb9BEg5aiaraC2cdtfgrIdwgaaiaHaC2cdtfgHIdwg39BEa5arIdlg8FaHIdlg8L9BEa5arIdbg8EaHIdbg8M9BEg5aaaiaDaC2cdtfgDIdwg8N9BEa5a8FaDIdlgy9BEa5a8EaDIdbg8P9BEg5a3a8N9BEa5a8Lay9BEa5a8Ma8P9BEh5dnaga3aa:tNaha8Naa:tN:tgaaaNaga8Ma8E:tNaha8Pa8E:tN:tg8Ea8ENaga8La8F:tNahaya8F:tN:tggagNMMghJbbbb9Bmba5ah:r:vh8Jkazcxfa5Udbazcwfaaa8JNUdbazclfaga8JNUdbaza8Ea8JNUdbascxfhsazczfhzaPcifhPavcufgvmbkkcbhzakcxfaYcdtfcuadcdtadcFFFFi0Ecbyd:W:2:cjbHjjjjbbgDBdbakaKcdfgPBd2dnadTmbaDhsinasazBdbasclfhsadazcefgz9hmbkkakcxfaPcdtfcuamcdtadcFFFF970Ecbyd:W:2:cjbHjjjjbbgvBdbakaKcifgzBd2akcxfazcdtfamcbyd:W:2:cjbHjjjjbbgYBdbakaKclfBd2dnadci6mba8KcxfhsavhPcbhzinaPazBdbaYazfcdcbasIdbg8JJbbbb9DEa8JJbbbb9EV86bbaPclfhPasczfhsamazcefgz9hmbkkdnalTmbcbhIakydlh8Rakydbh8SinaIcdthzdna8SaIcefgIcdtfydbgsa8SazfydbgzSmbasaz9RhQa8RazcdtfhLcbhRinaLaRcdtfg8Uydbgzcd4g8Vci2g8WazciGcdtgsyd:e:G:cjbfhza8Wasydj:G:cjbfhsdnaeTmbaeazcdtfydbhzaeascdtfydbhskdnaRcefgRaQ9pmbaxazcdtfydbhKaxascdtfydbhEaYa8Vfh8Aava8Vcdtfh8XaRhwinaLawcdtfgXydbgzcd4gsci2gOazciGcdtgzyd:e:G:cjbfhPaOazydj:G:cjbfhzdnaeTmbaeaPcdtfydbhPaeazcdtfydbhzkdndnaxazcdtfydbaKSmbaxaPcdtfydbaE9hmekaYasfRbbgza8ARbbgPVciSmbdnazaPGmba8VhPdna8Va8XydbgzSmba8XhHinaHavazgPcdtfgrydbgzBdbarhHaPaz9hmbkkdnasavascdtfgHydbgzSmbinaHavazgscdtfgrydbgzBdbarhHasaz9hmbkkaPasSmbaYasfgHRbbaYaPfgzRbbVciSmeavascdtfaPBdbazazRbbaHRbbV86bbkdna8UydbciGa8WfgsaDascdtfgPydbgzSmbinaPaDazgscdtfgHydbgzBdbaHhPasaz9hmbkkdnaXydbciGaOfgPaDaPcdtfgHydbgzSmbinaHaDazgPcdtfgrydbgzBdbarhHaPaz9hmbkkasaPSmbaDaPcdtfasBdbkawcefgwaQ9hmbkkaRaQ9hmbkkaIal9hmbkkdnadTmbcbhrinarhsdnaraDarcdtfgwydbgzSmbawhPinaPaDazgscdtfgHydbgzBdbaHhPasaz9hmbkkawasBdbarcefgrad9hmbkcbh8Vabcbadcltz:fjjjbhQdnadci6mbaqceGhKaDhLaeh8Acbh8Windna8Ka8WcltfgPIdxJbbbb9Bmbaea8Wci2gEcdtfhXcbhsa8VhwinaQaLasfydbcltfhzdndnaeTmba8AasfydbhHaXasc:e:G:cjbfydbcdtfydbhOaXascj:G:cjbfydbcdtfydbhxxekasc:e:G:cjbfydbaEfhOascj:G:cjbfydbaEfhxawhHkazaPIdbghaoaHaA2cdtfgrIdbg8JaPIdwg8EarIdwggNaha8JNaPIdlg5arIdlghNMMgaN:tg8FJbbbbJbbjZa8EagaaN:tg8Ea8ENa8Fa8FNa5ahaaN:tgaaaNMMg8F:r:va8FJbbbb9BEJ;As6nJbbjZaiaxaC2cdtfgrIdwaiaHaC2cdtfgHIdwg3:tg8Faga8FagNarIdbaHIdbg8L:tg8Ma8JNaharIdlaHIdlg8N:tgyNMMg8FN:tg5aiaOaC2cdtfgHIdwa3:tg3aga3agNaHIdba8L:tg8Pa8JNahaHIdla8N:tg8NNMMg3N:tggNa8Ma8Ja8FN:tg8La8Pa8Ja3N:tg8JNayaha8FN:tg8Fa8Naha3N:tghNMMJbbbbJbbjZa5a5Na8La8LNa8Fa8FNMMagagNa8Ja8JNahahNMMNg8J:rgg:va8JJbbbb9BENgh:lg8Ja8JJbbjZ9EEg8Ja8JJ7;A9s89NJ:L9t9s::MNJ;ob;jZMJbbjZa8J:t:rNg8J:ta8JahJbbbb9DENg8Jaga8JNaKEg8JNazIdbMUdbazaaa8JNazIdlMUdlaza8Ea8JNazIdwMUdwawcefhwasclfgscx9hmbkkaLcxfhLa8Acxfh8Aa8Vcifh8Va8Wcefg8Wam9hmbkcbhrinarhsdnaravarcdtfgPydbgzSmbinaPavazgscdtfgHydbgzBdbaHhPasaz9hmbkkaQarc8W2fgzc3fJbbjZJbbj:;aYasfRbbceGEg8JUdbazc8Sfa8JUdbaza8JUdxarcefgram9hmbkkaqcdGhvcbhsaDhPaQhzindnasaPydb9hmbdndnazcwfgHIdbg8Ja8JNazIdbggagNazclfgrIdbghahNMMgaJbbbb9BmbaHa8JJbbjZaa:r:vgaNUdbarahaaNUdbazagaaNg8JUdbxekaHa8JJbbbbNUdbarahJbbbbNUdbazagJbbbbNg8JUdba8JJbbjZavEh8Jkaza8JUdbkaPclfhPazczfhzadascefgs9hmbkcbhzaQhsindnazaDydbgPSmbasaQaPcltfgPydwBdwasaP8Pdb83dbkaDclfhDasczfhsadazcefgz9hmbkkdnakyd2gsTmbascdtakcxffc98fhzinazydbcbyd:0:2:cjbH:bjjjbbazc98fhzascufgsmbkkakc;Wbf8Kjjjjbk;:levucualcefgocdtaocFFFFi0Ecbyd:W:2:cjbHjjjjbbhoavavyd9GgrcdtfaoBdbavarcefBd9GabaoBdbcuadcdtadcFFFFi0Ecbyd:W:2:cjbHjjjjbbhoavavyd9GgrcdtfaoBdbavarcefBd9GabaoBdlabydbclfcbalcdtz:fjjjbhoadci9UhwdnadTmbdnaeTmbaehvadhrinaoaiavydbcdtfydbcdtfgDaDydbcefBdbavclfhvarcufgrmbxdkkadhraihvinaoavydbcdtfgDaDydbcefBdbavclfhvarcufgrmbkkdnalTmbcbhraohvinavydbhDavarBdbavclfhvaDarfhralcufglmbkkdnadci6mbabydlhrcbhlcdhvindndnaeTmbaiaealfgqydbcdtfhDaiaqcwfydbcdtfhdaiaqclfydbcdtfhqxekaialfgDcwfhdaDclfhqkadydbhdaqydbhqaoaDydbcdtfgDaDydbgDcefBdbaraDcdtfavc9:fBdbaoaqcdtfgDaDydbgDcefBdbaraDcdtfavcufBdbaoadcdtfgDaDydbgDcefBdbaraDcdtfavBdbalcxfhlavclfhvawcufgwmbkkabydbcbBdbk:SEvxui99duv99xu8Jjjjjbc;Wb9Rgw8Kjjjjbawcxfcbc;Kbz:fjjjb8AawcualcdtalcFFFFi0Ecbyd:W:2:cjbHjjjjbbgDBdxawceBd2adci9Uhqalcd4alfhkaoz:mjjjbhocehxinaxgmcethxamak6mbkawcuamcdtgxamcFFFFi0Ecbyd:W:2:cjbHjjjjbbgkBdzawcdBd2akcFeaxz:fjjjbhPavcd4hsdnalTmbamcufhzcbhHindndnaPcbaiaHas2cdtfgmydlgvavcjjjj94SEgxcH4ax7c:F:b:DD2cbamydbgOaOcjjjj94SEgxcH4ax7c;D;O:B8J27cbamydwgAaAcjjjj94SEgmcH4am7c:3F;N8N27azGgkcdtfgmydbgxcuSmbaA::hCav::hXaO::hQcehvinavhmdnaiaxas2cdtfgvIdbaQ9CmbavIdlaX9CmbavIdwaC9BmikamcefhvaPakamfazGgkcdtfgmydbgxcu9hmbkkamaHBdbaHhxkaDaHcdtfaxBdbaHcefgHal9hmbkkcbhkaPcbyd:0:2:cjbH:bjjjbbawceBd2aw9cb83ibawaeadaDalawcxfz:cjjjbcuaqcltadcFFFFd0Ecbyd:W:2:cjbHjjjjbbhLawcxfawyd2gKcdtfaLBdbawaKcefgOBd2dnadci6mbaehxaLhmaqhHindndnaeTmbaxcwfydbhzaxclfydbhvaxydbhPxekakcdfhzakcefhvakhPkJbbbbhQdnaiavas2cdtfgvIdbaiaPas2cdtfgPIdbgX:tgYaiazas2cdtfgzIdlaPIdlgC:tg8ANavIdlaC:tgCazIdbaX:tgEN:tgXaXNaCazIdwaPIdwg3:tg5NavIdwa3:tg3a8AN:tgCaCNa3aENaYa5N:tgYaYNMMg8AJbbbb9BmbJbbjZa8A:r:vhQkamcxfa8AJbbbb9CBdbamcwfaXaQNUdbamclfaYaQNUdbamaCaQNUdbaxcxfhxamczfhmakcifhkaHcufgHmbkkcbhmawcxfaOcdtfcuadcdtg8EadcFFFFi0Ecbyd:W:2:cjbHjjjjbbgvBdbawaKcdfg8FBd2dnadTmbavhxinaxamBdbaxclfhxadamcefgm9hmbkkdnalTmbcbhaawydlhhawydbhginaacdthmdnagaacefgacdtfydbgxagamfydbgmSmbaxam9RhAahamcdtfh8Jcbh8Kina8Ja8Kcdtfg8Lydbgmcd4gkci2g8MamciGcdtgxyd:e:G:cjbfhma8Maxydj:G:cjbfhxdnaeTmbaeamcdtfydbhmaeaxcdtfydbhxkdna8Kcefg8KaA9pmbaLakcltfhOaDamcdtfydbh8NaDaxcdtfydbhya8KhHina8JaHcdtfg8Pydbgmcd4gkci2gzamciGgPcdtgmyd:e:G:cjbfhxazamydj:G:cjbfhmdnaeTmbaeaxcdtfydbhxaeamcdtfydbhmkdndnaDamcdtfydba8NSmbaDaxcdtfydbay9hmekaOIdwaLakcltfgmIdwNaOIdbamIdbNaOIdlamIdlNMMao9ETmbaOydxamydx9hmbdna8LydbciGa8MfgxavaxcdtfgkydbgmSmbinakavamgxcdtfgPydbgmBdbaPhkaxam9hmbka8PydbciGhPkdnaPazfgkavakcdtfgPydbgmSmbinaPavamgkcdtfgzydbgmBdbazhPakam9hmbkkaxakSmbavakcdtfaxBdbkaHcefgHaA9hmbkka8KaA9hmbkkaaal9hmbkkdndndnadTmbcbhzinazhxdnazavazcdtfgHydbgmSmbaHhkinakavamgxcdtfgPydbgmBdbaPhkaxam9hmbkkaHaxBdbazcefgzad9hmbkcbh8Mabcbadcx2z:fjjjbh8Padcd9nmeavhAaeh8NcbhyinaLaycltfhkaeayci2g8JcdtfhDcbhxa8MhHina8PaAaxfydbcx2fhmdndnaeTmba8NaxfydbhzaDaxc:e:G:cjbfydbcdtfydbhOaDaxcj:G:cjbfydbcdtfydbhPxekaxc:e:G:cjbfydba8JfhOaxcj:G:cjbfydba8JfhPaHhzkamakIdbaiaPas2cdtfgPIdwaiazas2cdtfgzIdwgC:tgoaoNaPIdbazIdbgY:tgQaQNaPIdlazIdlg8A:tgXaXNMMaiaOas2cdtfgPIdwaC:tgCaCNaPIdbaY:tgYaYNaPIdla8A:tg8Aa8ANMMNgE:rg3J;As6nJbbjZaoaCNaQaYNaXa8ANMMJbbbbJbbjZa3:vaEJbbbb9BENgQ:lgoaoJbbjZ9EEgoaoJ7;A9s89NJ:L9t9s::MNJ;ob;jZMJbbjZao:t:rNgo:taoaQJbbbb9DENgoNamIdbMUdbamakIdlaoNamIdlMUdlamakIdwaoNamIdwMUdwaHcefhHaxclfgxcx9hmbkaAcxfhAa8Ncxfh8Na8Mcifh8MaycefgyaqSmdxbkkabcbadcx2z:fjjjb8Axekcbhxavhka8Phmindnaxakydb9hmbJbbbbhodnamcwfgPIdbgQaQNamIdbgXaXNamclfgzIdbgCaCNMMgYJbbbb9BmbJbbjZaY:r:vhokaPaQaoNUdbazaCaoNUdbamaXaoNUdbkakclfhkamcxfhmadaxcefgx9hmbkkdnarJbbbb9ETmbawcxfa8Fcdtfcuadcltg8Pa8EcFFFFi0Ecbyd:W:2:cjbHjjjjbbg8JBdbdndnar:ngo:lJbbb9p9DTmbao:Ohmxekcjjjj94hmkaKcifh8Famce9imbamcqamcq9iEh8Nadci6hLcbhAina8Jcba8Pz:fjjjbhPdnaLmbcbhDavhOinavaDcx2fhecbhxinabaOaxfydbgzcx2fgmIdwhoabaeaxcj:G:cjbfydbcdtfydbgHcx2fgkIdwhQamIdbhXakIdbhCamIdlhYakIdlh8AaPazcltfgmamIdxJbbjZMUdxamamIdbaCaX:taoaQNaXaCNaYa8ANMMgXaXNJbbbbaXJbbbb9EEgXNgCMUdbamamIdla8AaY:taXNgYMUdlamaQao:taXNgoamIdwMUdwaPaHcltfgmamIdxJbbjZMUdxamamIdbaC:tUdbamamIdlaY:tUdlamamIdwao:tUdwaxclfgxcx9hmbkaOcxfhOaDcefgDaq9hmbkkdnadTmbaraA:Z:tgoJbbjZaoJbbjZ9DEJbbbZNh8AcbhxavhkabhzaPhmindnaxakydb9hmbamcxfIdbgQJbbbb9ETmbJbbbbhodnamcwfIdba8AaQ:vgQNazcwfgPIdbMgXaXNamIdbaQNazIdbMgCaCNamclfIdbaQNazclfgHIdbMgQaQNMMgYJbbbb9BmbJbbjZaY:r:vhokaPaXaoNUdbaHaQaoNUdbazaCaoNUdbkakclfhkazcxfhzamczfhmadaxcefgx9hmbkkaAcefgAa8N9hmbkkdnadTmbcbhmabhxindnamavydbgkSmbaxabakcx2fgkydwBdwaxak8Pdb83dbkavclfhvaxcxfhxadamcefgm9hmbkkdna8FTmba8Fcdtawcxffc98fhminamydbcbyd:0:2:cjbH:bjjjbbamc98fhma8Fcufg8Fmbkkawc;Wbf8Kjjjjbk9teiucbcbyd:4:2:cjbgeabcifc98GfgbBd:4:2:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabk9teiucbcbyd:4:2:cjbgeabcrfc94GfgbBd:4:2:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikTeeucbabcbyd:4:2:cjbge9Rcifc98GaefgbBd:4:2:cjbdnabZbcztge9nmbabae9RcFFifcz4nb8Akk9pee98abab:Igbabab:Ige:Iab9e9P9q;U;G9c:t;58::I9e8N8Es;O:h;a9w:;:G:Iae9e9c86v;H9t9v:LZ:Iab9e:b9ExpFF;F:;:I9ebbbbbb;WZ:G:G:G:2k0ed98ababab:Ige:Igdaeae:I:Iae9e:NS87:m:h;n;g8::I9et;N;k;I;5bI:;:G:Iadae9e:Y;79U:jzH:bZ:I9e93:S;l9u9v9v;f:;:G:Iab:G:G:2k:K8Flqud98zul988Jjjjjbc:Wl9Rgv8Kjjjjbcbhoadc99fcK9Tgrcbarcb9kEgwc9O2adfhDdnalcdtc:q:G:cjbfydbgqaicufgkfgdcb9imbawak9RhxdnadTmbaqaifgdceGhmawcdtaicdt9Rc:O:G:cjbfhradc9:GhPavc;adfhdcbhoin9ebbbbbbbbhs9ebbbbbbbbhzdnaxaofgHcb9imbarc98fydb:3hzkadaz85ibdnaHcu9imbarydb:3hskadcwfas85ibadczfhdarcwfhraPaocdfgo9hmbkamTmeaxaofhxkdndnaxcb9omb9ebbbbbbbbhzxekaxcdtyd:G:G:cjb:3hzkavc;adfaocitfaz85ibkaDc9OfhOcbhdaqcbaqcb9kEhmaic;:FFFrGhHaiceGhAaicitavc;adffc9WfhPinadhxdndnaice9omb9ebbbbbbbbhzxekcbhr9ebbbbbbbbhzdnakTmbaPhdabhoinaocwf8Ribad8Rib:Iao8Ribadcwf8Rib:Iaz:G:Ghzadc9WfhdaoczfhoaHarcdfgr9hmbkaATmekabarcitf8Ribavc;adfaxakfar9Rcitf8Rib:Iaz:Ghzkavaxcitfaz85ibaPcwfhPaxcefhdaxam9hmbkaic;:FFFrGhHaiceGhCc8VaD9RhXc8WaD9RhQavc;Gifc98fgLaqcdtfhKawcdtc:G:G:cjbfhwavc;adfc94fhYavc;Gifc9Wfh8Aavc9WfhEaDc9Nfh3aqhxdninavaxcitgdf8Ribhzdnaxce9imbcbhrdndnaxce9hmbaxhdxekaxceGhmaxc;:FFFrGhPaEadfhdcbhravc;Gifhoinaoaz9ebbbbbb9W8::I;8d:3gs9ebbbbbb9W;b:Iaz:G;8dBdbaoclfadcwf8Ribas:Ggz9ebbbbbb9W8::I;8d:3gs9ebbbbbb9W;b:Iaz:G;8dBdbad8Ribas:Ghzaocwfhoadc9WfhdaParcdfgr9hmbkamTmeaxar9Rhdkavc;Gifarcdtfaz9ebbbbbb9W8::I;8d:3gs9ebbbbbb9W;b:Iaz:G;8dBdbavadcitfc94f8Ribas:GhzkazaOz:njjjbgz9ebbbbbb;aZ:I:C9ebbbbbba;a:Iaz:Ggzaz;8dg5:3:HhzdndndndndnaOce9ig8Embavc;Gifaxcdtfc98fgdadydbgdadaQ91gdaQt9RgoBdbaoaX91h8Fada5fh5xekaOmeavc;Gifaxcdtfc98fydbcL91h8Fka8Fce9imdxekcdh8Faz9ebbbbbb;GZ9Mmbcbh8Fxekcehodnaxce9imbcbhrcbhPdnaxceSmbaxceGhaaxc;:FFFrGhAcbhravc;GifhdcbhPinadydbhodndndndnaPTmbcFFFrhPxekaoTmecjjjwhPkadaPao9RBdbcbhPxekcehPkadclfgmydbhodndndndnaPmbcFFFrhPxekaoTmecjjjwhPkamaPao9RBdbcehPcbhoxekcbhPcehokadcwfhdaAarcdfgr9hmbkaaTmekavc;GifarcdtfgrydbhddndnaPTmbcFFFrhoxekcehoadTmecjjjwhokaraoad9RBdbcbhokdna8EmbcFFFihddndna3PdebdkcFFFehdkavc;Gifaxcdtfc98fgrarydbadGBdbka5cefh5a8Fcd9hmb9ebbbbbb;WZaz:Hhzcdh8Faombaz9ebbbbbb;WZaOz:njjjb:Hhzkdnaz9ebbbbbbbb9Imbdnaxaq9mmbaxaq9RgdciGhrcbhoaxhPdndnaqax9Rc980mbadc98Ghma8AaxcdtfhdcbhoaxhPinadydbadclfydbadcwfydbadcxfydbaoVVVVhoadc9WfhdaPc98fhPamc98fgmmbkarTmekaLaPcdtfhdinadydbaoVhoadc98fhdarcufgrmbkkaoTmbavc;Gifaxcdtfc98fhdinaxcufhxaOc9OfhOadydbhoadc98fhdaoTmbxlkkaKhdaxhPinaPcefhPadydbhoadc98fhdaoTmbkaYaiaxfcitfhminavc;adfaxaifgAcitfawaxcefgxcdtfydb:385ibdndnaice9omb9ebbbbbbbbhzxekcbhr9ebbbbbbbbhzdnakTmbamhdabhoinaocwf8Ribad8Rib:Iao8Ribadcwf8Rib:Iaz:G:Ghzadc9WfhdaoczfhoaHarcdfgr9hmbkaCTmekabarcitf8Ribavc;adfaAar9Rcitf8Rib:Iaz:Ghzkavaxcitfaz85ibamcwfhmaxaP9imbkaPhxxekkdndnazcKaD9Rz:njjjbgz9ebbbbbb9Wc9MTmbavc;Gifaxcdtfaz9ebbbbbb9W8::I;8dgd:39ebbbbbb9W;b:Iaz:G;8dBdbaxcefhxaDhOxekaz;8dhdkavc;GifaxcdtfadBdbkdnaxcb9imb9ebbbbbb;WZaOz:njjjbhzdndnaxceGTmbaxhoxekavaxcitfazavc;Gifaxcdtfydb:3:I85ibaxcufhoaz9ebbbbbb9W8::IhzkdnaxTmbaocefhraocdtavc;Giffc98fhdaocitavfc94fhoinaoaz9ebbbbbb9W8::Igsadydb:3:I85ibaocwfazadclfydb:3:I85ibadc94fhdaoc9Wfhoas9ebbbbbb9W8::Ihzarc9:fgrmbkkavaxcitfhHaxhdindndnaqaxadgi9RgAaqaA9iEgdcb9omb9ebbbbbbbbhzxekadcefgociGhrdndnadci9pmbcbhd9ebbbbbbbbhzxekcbhPcbaoc98G9Rhm9ebbbbbbbbhzcbhdinadc1:2:cjbf8RibaHadfgocKf8Rib:Iadcj:2:cjbf8Ribaoczf8Rib:Iadc;4:1:cjbf8Ribaocwf8Rib:Iadc;W:1:cjbf8Ribao8Rib:Iaz:G:G:G:GhzadcafhdamaPc98fgP9hmbkarTmecbaP9Rhdkadcithdinadc;W:1:cjbf8RibaHadf8Rib:Iaz:Ghzadcwfhdarcufgrmbkkavc:GefaAcitfaz85ibaHc94fhHaicufhdaicb9kmbkkdndndndndnalPleddblk9ebbbbbbbbhhdnaxce9imbaxhddnaxceGTmbavc:Gefaxcitfgdc94fgoao8Ribgzad8Ribgs:Ggg85ibadasazag:H:G85ibaxcufhdkaxceSmbadcdfhoadcitavc:Geffc9Wfhdinadad8Ribgsadcwfgr8RibggadczfgH8Ribg8J:Ggz:Gg8K85ibaHa8Jagaz:H:G85ibarazasa8K:H:G85ibadc9Wfhdaoc9:fgocd9kmbkaxceSmbaxcefhoaxcitavc:Geffc94fhdinadad8Ribgzadcwfgr8Ribgs:Ggg85ibarasazag:H:G85ibadc94fhdaocufgocd0mbkaxcefhoavc:Gefaxcitfhd9ebbbbbbbbhhinahad8Rib:Ghhadc94fhdaocufgocd0mbkkav8Ri:Gehza8Fmdaeaz85ibaeah85izaeav8Ri:Oe85iwxikdndnaxcb9omb9ebbbbbbbbhzxekdndnaxciGci9hmb9ebbbbbbbbhzaxhoxekaxcefciGhravc:Gefaxcitfhd9ebbbbbbbbhzaxhoinaocufhoazad8Rib:Ghzadc94fhdarcufgrmbkkaxci6mbaocefhraocitavc:Geffc9OfhdinazadcKf8Rib:Gadczf8Rib:Gadcwf8Rib:Gad8Rib:Ghzadc9Gfhdarc98fgrmbkkaeaz:Aaza8FE85ibxdkdndnaxcb9omb9ebbbbbbbbhzxekdndnaxciGci9hmb9ebbbbbbbbhzaxhoxekaxcefciGhravc:Gefaxcitfhd9ebbbbbbbbhzaxhoinaocufhoazad8Rib:Ghzadc94fhdarcufgrmbkkaxci6mbaocefhraocitavc:Geffc9OfhdinazadcKf8Rib:Gadczf8Rib:Gadcwf8Rib:Gad8Rib:Ghzadc9Gfhdarc98fgrmbkkaeaz:Aaza8FE85ibav8Ri:Geaz:Hhzcehddnaxce9imbaxciGhodnaxcufci6mbaxc;8FFFrGhHavc:Gefcafhdcbhrinazadc9Of8Rib:Gadc9Wf8Rib:Gadc94f8Rib:Gad8Rib:GhzadcafhdaHarclfgr9hmbkaoTmearcefhdkavc:Gefadcitfhdinazad8Rib:Ghzadcwfhdaocufgombkkaeaz:Aaza8FE85iwxekaeaz:A85ibaeah:A85izaeav8Ri:Oe:A85iwkavc:Wlf8Kjjjjba5crGk:ediiue98eu8Jjjjjbcz9Rgd8Kjjjjbdndnab:8gicFFFFrGglc;A:F:K;Ul0mbaeab:7gvav9e:d;i;j9T8W9F;KZ:I9ebbbbbbUJ:G9ebbbbbbU;d:Ggv9ebbb9q;7h;5:;:I:Gav9e9J9I8A9H:0z9r:::I:G85ibav;8dhlxekdnalcjjj;8r6mbaeabab:t:785ibcbhlxekadalalcL4c;Q9:fgocLt9R:::785iwadcwfadaocecbz:kjjjbhlad8Ribhvdnaicu9kmbaeav:A85ibcbal9Rhlxekaeav85ibkadczf8Kjjjjbalk;piiiue99e988Jjjjjbcz9Rge8Kjjjjbdndnab:8gdcFFFFrGgic;A:F:K;6i0mbJbbjZhlaicjjj;mi6meab:7z1jjjbhlxekdnaic;r:N;T:dl0mbdnaic;K:x;Bjl6mb9eKR9e9u;7hDn9eKR9e9u;7hD;aadcb9iEab:7:Gz1jjjb:mhlxdkab:7hvdnadcu9kmbav9eKR9e9u;7h;5Z:Gz:jjjjbhlxdk9eKR9e9u;7h;5Zav:Hz:jjjjbhlxekdnaic;v;J1:hl0mbdnaic;G;B:;:fl6mb9eKR9e9u;7hYn9eKR9e9u;7hY;aadcb9iEab:7:Gz1jjjbhlxdkdnadcu9kmb9e;sh8Zu98;zO;aab:7:Hz:jjjjbhlxdkab:79e;sh8Zu98;zO;a:Gz:jjjjbhlxekdnaicjjj;8r6mbabab:thlxekabaecwfz:ljjjbhiae8RiwhvdndndndnaiciGPlbedibkavz1jjjbhlxikav:Az:jjjjbhlxdkavz1jjjb:mhlxekavz:jjjjbhlkaeczf8Kjjjjbalk:Uebdndnaecjw9imbab9ebbbbbb;Gu:IhbdnaecFs9pmbaec:b94fhexdkab9ebbbbbb;Gu:IhbaecpLaecpL6Ec:c9Wfhexekaec:b949kmbab9ebbbbbb9Gi:Ihbdnaec:49W9nmbaec;jrfhexekab9ebbbbbb9Gi:Ihbaec;W9Oaec;W9O0EcMsfhekabaecFrf:T9c80:g:;:Ikk;mQdbcj:Gdk:WQebbbdbbbbbbbebbbibbblbbblbbbobbb:d;5:Ib9e9o9Ub;88PXb;r9x8Nb;D80;1b9I;B;ab88:z:vbc:qJb9J9r;:b:7;E:Rb:39H;fb869U8Kb;s9n9cb6o;GbD;Q8Ub3M;rb;R5;:b8P:X3b;O8::Nb;181:cb9e:78Ub:C;P:eb:08M9Wbc9:9Fb;w:r85b9t:d85b:C;085b:l9F:eby;5:9b;48F87b;EF:xbs:yvbH8V;Vbq9A:lb9T8F9Tb;p9:BbD;l8NbS9p:3b:E9MZbR;Q9Fb:68N91b;L;R;hb8997;Xb;385rbM9s:kb;79R;Qb8F:X9Fbw9D:nb8Wi9wb97;8Sb;W:R9Rba:8;pbB;0:Ab;J:P5b9E9H:rbwE;Mb:f:zWb:GC9Fb:nn9Obj;yFb8N79nboo8Xb;k9wXb;j:O7b97;I9Gb9R:m;abY;e9hb;n9N;dbD;O;Cb9z:dIb:l4;eb:M3:wb9e:V;DbY9x;rb:L8:vbvrFb8Z9:Zb;c8Y;Ob:y9p;Eb:7998Yb8M89;db8E9R;Vb:F;49Eb818F86bu;Y;kb;X:h5b98:qhbf8K98b;v9U;6b8WR93bX87Jb:1C;gb;dY:Db:T;e;cb8S9ncbxb9Db:g99Sb;JGRb:B;g:Ab8Z9Ibb:0;s98b:0:N:xb839v;vb;x8:;2b:JzKb9n4;8b9K:DIb9W;x:Rb9J98;4b96:W9xbLX;Nb;a69wb87;w;zb:N:eUb8K8J;lb;w:k93b9A9u8Jbb8F:5b;XqEbY;o;Fb:F8XFb9M8Efb:z9x9Hb:S;79hb9:u;ybgW:3b8Y;O:jb;M:;9Gb;V;e;nb2BDb9DZ;ubQ;E;xb9y87;Eb;E:BMb;sgyby:g;Ob;I9y9nb;g;k8Ybw;JQb;G99;lbL;a9qb;Z5:NbK;G9Bb8UA80b:dO9Ib:d9ieb;1:o9Bb:T:Wub8E;P;Yb9i9kJbz9N;tb:Q;D;yb:U9F9cbf9H;obqy:Kb;t:z:0bo:M;Yb9C93ub:J;c:db9H881b:k794b:V:m9Ab9V;x:9bR:M9Jb;0:;;lb:n:b;Vb8M;b9Nb9v;kTb;k;zBby:O;sb;c9H:nbO;j93bl8MCbOS:Bb;e9z;eb;i;f9eb9n:Y:rbbL;Zb;uJ:Tb8P6;Lbp;vzbb::;8b8EN;mb9W;o;UbA8:;1b;S;Xjb:Z;N;db;h;4yb:tvNb;bG8:b8UD:ZbkT;Zb1O:Cb:Ra97b8U:1:Fb9hM;cb978Y8Vbx9v9TbV:N:qb9R;N8Fb8X;l:wb95Q9kbc95;Ib;0;F:jb;ON:xb;I;M:eb:z8X:xb1;T9Rb9F9FBb:7pPb9i:A:0b9N:K2bGV9cb:n9D8Yb:FX:4b:8;LDb:n8X8Lb;3t85b8Wv3bmxeb0w9Ob8S;U9yb9h:Q:qbt;Ndb:9;w8Kb;399:Mb9U9iVb:FQ;Vb:oN:Mb:0:r;2b;r9t9rb;pq;Yba:y8Zb;109:b:Y9J9Ob;D8:9Fbn9Dib:f:jub9v9s8Pb839K;ab9T;yzb8Y9i8Yb9B9m91b9oG;ubT9u9UbkD;bbI;19PbC9M;vb8Nr:Db9Dl9qb:087;Bb;Q4;fb:h;5Lb69R99b58N:6b:w9P8Pb;g;m:Sb:TC9ub:q;Ifb1;z:jb8SV9qbl:K::b93rNb;Z8W9Wbb;88Nb;QG:Ob9M;c6b9K;G89b:x;D:db:JZ:xbJNpbm:g:mb8Xc;EbM85:Db;D9W:mbL:3;Nbw;F87bX838Rb9Cj:Gb9Aj:tbzHMbs;O;yb2j:Vb;BF0bU:qsb9zK4b9I:LXb9H;l:7b;h:j:5bzn:9b;s;Ylb6918Nb;R:2;2b;Bg:7bqC:Qb:j8M8Vb9K:d4bD878ZbPN8Ab9r86:Qb5:J;cb:V;T:Ub9C8MOb9T;c9nbR96:Cb;a9w:xbiZ:dbD;W;2b8Rn:mb9T8X:zb85:0rbxaXb;y;d9Bb;1M;eb;g:T0b9o;k:Lb:N83;nb;M:PBb:RMNb;D9c9ObY9J;Eb4:m;Vb9O:l9sb;8;B83b:U:H:Rb;FX8Xbb:U:Hbx;7;Ab9K9n9Mb;Tv:3b8PW8Wb9x9w:;b9hF86bf;5:5b91::;Zby:t;Fb:Rj8Wb9M:m;2bl;lXb;6gob;z;K5b89:Z:Kb9xE:pbB;nDb9o9c;PbA:::Kb8Z8J:1b;W:Q8Ab9pW:Ob;s;b:LbkZsb9B94;nb8J;54b97:llb:jLVb;g:M9tb9V9U;Ib;V;Rbb:B9k9yb;e;A:3b:Q9M:6b4;p;pb;rd5b:X;XRb:m:z;bb;d:T93b:g9i;Ab;39D:Gb;gj;0b:S;W8Vb;D;S:AbZ9C:8b;q;E9Tb:q;h8FbI;B:2b:J8L86bb:V:Ab:T9t:tb:29xlb8PR:0b0j9:b;Ar:Nb4:QPb979z:HbQOIb;C:3Rb;6;Lpb:j;B;:b:j::pb;K42bo:P;8b8:j9Wb:f9UXbp:hFby8:rb9H9N8ZbIK:gb9n:9;Qb:Z;N:Vb:p9T9Ub:v9N85b8X:;9Bb:e;x9ib8W;FQb;hRJb8L9H81b;j9W;ob8W;l:4b:;2pb:Kb:Ibv2;Kb9A;D:Gbh9V9hb9IO;sb:59C:eb9W9H6b9R9w;Gb:z9seb9q9v83b8E;v:3b8Z;X;ebA9U9Fb9D8W;Kb:f8U:Pb5:Y;db:H8YBbw:3:Kb;Q:X;ubQ;3hb:p9P;Kb8NF93bxijb:nnRb9p;n:Gba:L:zb:Z:I;tb8V9Dqb:0;59cbH;A;lb99::;qb:B;B;bb:RL:9b;k:I:bbwf9Cb8U9vLb8Nb9vbuC;Wb;Hr:gbCk9Kb:wc:nb:h::;Eb;ApIb9R8L:2b97:j80bv;Z;:b:5:;:Eb9Of9pb9kI:Ob9p;e9AbR;4:8b;x9A:yb;0;h:vbm9n:nba86:Mb:K9x9FbCZ:XbjU:vb;maebG;D:gb;j;E:2b:;9G;1b9nWHber9Rb:m:W:Sb:Y;a;qb9r9v9ib8E;7Pb:vV;db:Jo87b;an81bo;C97b;GT;mb9o8P;6b;w;k;ib;O;Zcb989K;Eb:B9K;yb;z::8Xb:K:x;db939y;ub9P;J;fb;W;AAb:68688bSKSb9v919Fb;s:9;1b9UM;gb:S8U9DbP9e;Tb38:9cb9H;e:hb8Pp;Pb;N;w;Zbg98;kb9V:r81bw;G;fbF;x:nb9Uf;Ib:Wp;gb:tw;bb989Dtb9R:T:Yb;n9U:Db8:V97b;gHfb;3;p:Pb8P7;Fb:1;j:6b:3b9rb;I:Ymbt:68Kb;L999Gbt;y:kbmX8Sb:bKxb9:9MNbe8PQb:F964bpp::b9wT;Vb;z9:Bb;S;zAb:l:6:5b;e:x;8b8X:O8Nb;X9U;dbN;fBb;y:O9wb:0:O:1b;p;mPbO:jRb9V9x80b8S9w:jb:z;o;Jb;wa:5b9R9E:Qb8:I:CbH9F;mbpk9kb;H;0;7b:o879Tb;I:g8Sb;P;u:eb;8:0:Pb;V;U;rb8U81;jb8V859HbUh9ebE;z;ib:b;8qb;79kfb8V3;yb9t:0:eb9o:z:mb9ug;mbI9v;Cb;a;g;wbkY:wb8A9W:4b9P:v9Kb8M9A9GbZ9s;UbuHsb;0:1Hb;8;l;1b80:8Rb80:8;Ub;O9D;mb;D9E9Gb9N:o:BbM8Z;Vb;jL:4b9H9y:Bb;H9x:8b9r:d;gb;y8:zb;DG9ibR3;Db:VK:Hbh8SSb9z;Z;xb;z96:yb:E9u;ab9p:g;6b9wo;8b;L95:Ub:jgBbU:Tgb9N:t;Cb9v;O:Qb:c8MUb;k;N:Bb9rm:Kb:z8Z:Xb:P;xPb9Pv9ibW:Y;Wbu1:Nb19m:xb;5;rBbhM:Zb97:c9kb:y;phbn:F;Cb;C9h9vb;Ht86b9N;R9cb;::D;Fb9E;u9Fb979N:Kb:6:S96b9v;2:Ib8R18Jbc:69vb9z9UwbhI:gb859h:db:j;J;Mb;L:E;ub6;7nbF9w;Pb3s;kb;f9z:kbN;68Rb;t;b;fbs;f;pb;B9A:Ub9h;f:gb:fJ9Ibh:g87b8S95Nbz9H:hbI9m97bj8S8AbJ:;Ob18M:qb9488:jb:O;e;Kb;L;B97b;e86;cb8M;0;Qb;39N:kbmM:;bW:J8Rb89:t:Xb:998kb:K9r;Cb8N;D9Jb9P;H;Db:ANYb:O8P:vb9O;oybD;T:0b9e:Fab9o:y;kb9W:c9Jb9:988Jbs:58Yb:N;1:obC9w;Nbh;Xwb:1:DIb9V9:9nb:LY9rb:1;5:Rb:c;F;wb:w;D9HbQBdb;e86:Fb:d:I:HbV;T9Tb85:n96b:c:4:Pb9R8Y9CbS8N9Bbb80;Tb;sb93b;8;09vbe9z9nb;GGjbbbbbbbbbbbbn;7h;5ZbbbbR9et8:bbbj:yS;488bbb9G9r;m9487bbbj:dE;W85bbbna8L96Ubbbjg:c;JBbbbb5;Z9P81bc:W:2dkxebbbdbbbn:Bbb", wasmpack = new Uint8Array([
    32,
    0,
    65,
    2,
    1,
    106,
    34,
    33,
    3,
    128,
    11,
    4,
    13,
    64,
    6,
    253,
    10,
    7,
    15,
    116,
    127,
    5,
    8,
    12,
    40,
    16,
    19,
    54,
    20,
    9,
    27,
    255,
    113,
    17,
    42,
    67,
    24,
    23,
    146,
    148,
    18,
    14,
    22,
    45,
    70,
    69,
    56,
    114,
    101,
    21,
    25,
    63,
    75,
    136,
    108,
    28,
    118,
    29,
    73,
    115
  ]);
  if (typeof WebAssembly != "object")
    return {
      supported: !1
    };
  var instance, ready = WebAssembly.instantiate(unpack(wasm), {}).then(function(result) {
    instance = result.instance, instance.exports.__wasm_call_ctors();
  });
  function unpack(data) {
    for (var result = new Uint8Array(data.length), i = 0; i < data.length; ++i) {
      var ch = data.charCodeAt(i);
      result[i] = ch > 96 ? ch - 97 : ch > 64 ? ch - 39 : ch + 4;
    }
    for (var write = 0, i = 0; i < data.length; ++i)
      result[write++] = result[i] < 60 ? wasmpack[result[i]] : (result[i] - 60) * 64 + result[++i];
    return result.buffer.slice(0, write);
  }
  function assert(cond) {
    if (!cond)
      throw new Error("Assertion failed");
  }
  function bytes2(view) {
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  function gentangents(indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, vertex_normals, vertex_normals_stride, vertex_uvs, vertex_uvs_stride, options) {
    var sbrk = instance.exports.sbrk, resultp = sbrk(index_count * 16), indicesp = indices ? sbrk(indices.byteLength) : 0, positionsp = sbrk(vertex_positions.byteLength), normalsp = sbrk(vertex_normals.byteLength), uvsp = sbrk(vertex_uvs.byteLength), heap = new Uint8Array(instance.exports.memory.buffer);
    indices && heap.set(bytes2(indices), indicesp), heap.set(bytes2(vertex_positions), positionsp), heap.set(bytes2(vertex_normals), normalsp), heap.set(bytes2(vertex_uvs), uvsp), instance.exports.meshopt_generateTangents(
      resultp,
      indicesp,
      index_count,
      positionsp,
      vertex_count,
      vertex_positions_stride * 4,
      normalsp,
      vertex_normals_stride * 4,
      uvsp,
      vertex_uvs_stride * 4,
      options
    ), heap = new Uint8Array(instance.exports.memory.buffer);
    var result = new Float32Array(heap.buffer, resultp, index_count * 4).slice();
    return sbrk(resultp - sbrk(0)), result;
  }
  function gennormals(indices, index_count, vertex_positions, vertex_count, vertex_positions_stride, crease_angle, smoothing) {
    var sbrk = instance.exports.sbrk, resultp = sbrk(index_count * 12), indicesp = indices ? sbrk(indices.byteLength) : 0, positionsp = sbrk(vertex_positions.byteLength), heap = new Uint8Array(instance.exports.memory.buffer);
    indices && heap.set(bytes2(indices), indicesp), heap.set(bytes2(vertex_positions), positionsp), instance.exports.meshopt_generateNormals(
      resultp,
      indicesp,
      index_count,
      positionsp,
      vertex_count,
      vertex_positions_stride * 4,
      crease_angle,
      smoothing
    ), heap = new Uint8Array(instance.exports.memory.buffer);
    var result = new Float32Array(heap.buffer, resultp, index_count * 3).slice();
    return sbrk(resultp - sbrk(0)), result;
  }
  var tangentOptions = {
    Compatible: 1,
    ZeroFallback: 2
  };
  return {
    ready,
    supported: !0,
    generateTangents: function(indices, vertex_positions, vertex_positions_stride, vertex_normals, vertex_normals_stride, vertex_uvs, vertex_uvs_stride, flags) {
      assert(
        indices === null || indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices === null || indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(vertex_normals instanceof Float32Array), assert(vertex_normals.length % vertex_normals_stride == 0), assert(vertex_normals_stride >= 3), assert(vertex_uvs instanceof Float32Array), assert(vertex_uvs.length % vertex_uvs_stride == 0), assert(vertex_uvs_stride >= 2), assert(vertex_positions.length / vertex_positions_stride == vertex_normals.length / vertex_normals_stride), assert(vertex_positions.length / vertex_positions_stride == vertex_uvs.length / vertex_uvs_stride), assert(indices !== null || vertex_positions.length / vertex_positions_stride % 3 == 0);
      for (var options = 0, i = 0; i < (flags ? flags.length : 0); ++i)
        assert(flags[i] in tangentOptions), options |= tangentOptions[flags[i]];
      var vertex_count = vertex_positions.length / vertex_positions_stride, index_count = indices ? indices.length : vertex_count, indices32 = indices === null || indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return gentangents(
        indices32,
        index_count,
        vertex_positions,
        vertex_count,
        vertex_positions_stride,
        vertex_normals,
        vertex_normals_stride,
        vertex_uvs,
        vertex_uvs_stride,
        options
      );
    },
    generateNormals: function(indices, vertex_positions, vertex_positions_stride, crease_angle, smoothing) {
      assert(
        indices === null || indices instanceof Uint32Array || indices instanceof Int32Array || indices instanceof Uint16Array || indices instanceof Int16Array
      ), assert(indices === null || indices.length % 3 == 0), assert(vertex_positions instanceof Float32Array), assert(vertex_positions.length % vertex_positions_stride == 0), assert(vertex_positions_stride >= 3), assert(indices !== null || vertex_positions.length / vertex_positions_stride % 3 == 0), assert(crease_angle >= 0 && crease_angle <= Math.PI), smoothing = smoothing || 0;
      var vertex_count = vertex_positions.length / vertex_positions_stride, index_count = indices ? indices.length : vertex_count, indices32 = indices === null || indices.BYTES_PER_ELEMENT == 4 ? indices : new Uint32Array(indices);
      return gennormals(indices32, index_count, vertex_positions, vertex_count, vertex_positions_stride, crease_angle, smoothing);
    }
  };
})();

// src/cut.mjs
var REPEAT = 4, WHOLE = 0.75, FLAT = /* @__PURE__ */ new Set(["pavement", "asphalt", "stone", "grass", "paint", "sign", "mark", "pane"]), round = (v, d = 1e3) => Math.round(v * d) / d, key2 = (x, z, s) => `${Math.floor(x / s)}_${Math.floor(z / s)}`, empty = () => [1 / 0, 1 / 0, 1 / 0, -1 / 0, -1 / 0, -1 / 0], grow = (b, x, y, z) => {
  b[0] = Math.min(b[0], x), b[1] = Math.min(b[1], y), b[2] = Math.min(b[2], z), b[3] = Math.max(b[3], x), b[4] = Math.max(b[4], y), b[5] = Math.max(b[5], z);
}, both = (a, b) => (grow(a, b[0], b[1], b[2]), grow(a, b[3], b[4], b[5]), a), point = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]], multiply2 = (a, b) => {
  let o = Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return o;
}, compose = ([x, y, z], [a, b, c, w], [i, j, k]) => [(1 - 2 * (b * b + c * c)) * i, 2 * (a * b + w * c) * i, 2 * (a * c - w * b) * i, 0, 2 * (a * b - w * c) * j, (1 - 2 * (a * a + c * c)) * j, 2 * (b * c + w * a) * j, 0, 2 * (a * c + w * b) * k, 2 * (b * c - w * a) * k, (1 - 2 * (a * a + b * b)) * k, 0, x, y, z, 1], io;
async function open2() {
  return io || (await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]), io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder }));
}
function flatten(prim, m) {
  if (prim.getMode() !== 4) return null;
  let at = prim.getAttribute("POSITION"), n = at.getCount(), names = prim.listSemantics().filter((s) => /^(NORMAL|TANGENT|TEXCOORD_\d|COLOR_\d)$/.test(s)), out = { n, material: prim.getMaterial(), attrs: {}, box: empty() }, pos = out.pos = new Float32Array(n * 3), v = [];
  for (let i = 0; i < n; i++) {
    at.getElement(i, v);
    let p = point(m, v[0], v[1], v[2]);
    pos.set(p, i * 3), grow(out.box, ...p);
  }
  let mirrored = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0, l = [0, 4, 8].map((c) => m[c] ** 2 + m[c + 1] ** 2 + m[c + 2] ** 2 || 1);
  for (let s of names) {
    let a = prim.getAttribute(s), size = a.getElementSize(), way = s === "NORMAL" || s === "TANGENT", raw = !way && s.startsWith("TEX") && !a.getNormalized() ? a.getArray().constructor : Float32Array, arr = new raw(n * size);
    for (let i = 0; i < n; i++)
      if (a.getElement(i, v), way) {
        let [x, y, z] = s === "NORMAL" ? [v[0] / l[0], v[1] / l[1], v[2] / l[2]] : v, X = m[0] * x + m[4] * y + m[8] * z, Y = m[1] * x + m[5] * y + m[9] * z, Z = m[2] * x + m[6] * y + m[10] * z, d = Math.hypot(X, Y, Z) || 1;
        arr[i * size] = X / d, arr[i * size + 1] = Y / d, arr[i * size + 2] = Z / d, size > 3 && (arr[i * size + 3] = v[3]);
      } else for (let c = 0; c < size; c++) arr[i * size + c] = v[c];
    out.attrs[s] = { arr, size };
  }
  let ix = prim.getIndices()?.getArray(), idx = out.index = ix ? Uint32Array.from(ix) : Uint32Array.from({ length: n }, (_, i) => i);
  if (mirrored) for (let i = 0; i < idx.length; i += 3) {
    let t = idx[i];
    idx[i] = idx[i + 1], idx[i + 1] = t;
  }
  return out;
}
function pick(g, index) {
  let map = new Int32Array(g.n).fill(-1), back = [], idx = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) {
    let o = index[i];
    map[o] < 0 && (map[o] = back.length, back.push(o)), idx[i] = map[o];
  }
  let take = (a, s) => {
    let o = new a.constructor(back.length * s);
    for (let i = 0; i < back.length; i++) for (let c = 0; c < s; c++) o[i * s + c] = a[back[i] * s + c];
    return o;
  }, pos = take(g.pos, 3), box = empty();
  for (let i = 0; i < pos.length; i += 3) grow(box, pos[i], pos[i + 1], pos[i + 2]);
  return { ...g, n: back.length, index: idx, pos, box, attrs: Object.fromEntries(Object.entries(g.attrs).map(([k, a]) => [k, { size: a.size, arr: take(a.arr, a.size) }])) };
}
function* split(g, size) {
  if (g.box[3] - g.box[0] <= size * WHOLE && g.box[5] - g.box[2] <= size * WHOLE) {
    yield [key2((g.box[0] + g.box[3]) / 2, (g.box[2] + g.box[5]) / 2, size), g];
    return;
  }
  let lists = /* @__PURE__ */ new Map();
  for (let i = 0; i < g.index.length; i += 3) {
    let [a, b, c] = [g.index[i] * 3, g.index[i + 1] * 3, g.index[i + 2] * 3], k = key2((g.pos[a] + g.pos[b] + g.pos[c]) / 3, (g.pos[a + 2] + g.pos[b + 2] + g.pos[c + 2]) / 3, size);
    lists.has(k) || lists.set(k, []), lists.get(k).push(g.index[i], g.index[i + 1], g.index[i + 2]);
  }
  for (let [k, l] of lists) yield [k, pick(g, l)];
}
var print = (g) => `${g.material?.getName() ?? ""}|${Object.entries(g.attrs).map(([k, a]) => k + a.size + a.arr.constructor.name).sort()}`;
function join_(list) {
  let n = list.reduce((s, g) => s + g.n, 0), first = list[0], out = { n, material: first.material, pos: new Float32Array(n * 3), index: new Uint32Array(list.reduce((s, g) => s + g.index.length, 0)), attrs: {}, box: empty() };
  for (let [k, a] of Object.entries(first.attrs)) out.attrs[k] = { size: a.size, arr: new a.arr.constructor(n * a.size) };
  let v = 0, i = 0;
  for (let g of list) {
    out.pos.set(g.pos, v * 3);
    for (let k in out.attrs) out.attrs[k].arr.set(g.attrs[k].arr, v * out.attrs[k].size);
    for (let x of g.index) out.index[i++] = x + v;
    v += g.n, both(out.box, g.box);
  }
  return out;
}
var merge = (list) => {
  let by = /* @__PURE__ */ new Map();
  for (let g of list) {
    let k = print(g);
    by.has(k) ? by.get(k).push(g) : by.set(k, [g]);
  }
  return [...by.values()].map(join_);
}, triangles = (list) => list.reduce((s, g) => s + g.index.length / 3, 0), lighter = (g, error, share2 = 0) => {
  let [index] = MeshoptSimplifier.simplify(g.index, g.pos, 3, Math.floor(g.index.length / 3 * share2) * 3, error, ["ErrorAbsolute", "Permissive", "Prune"]);
  return index.length ? pick(g, index) : null;
};
async function pack(list, at, { doc = new Document(), shapes } = {}) {
  let buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer(), scene = doc.createScene(), materials = new Map(doc.getRoot().listMaterials().map((m) => [m.getName(), m]));
  doc.getRoot().setDefaultScene(scene), doc.createExtension(KHRMeshQuantization).setRequired(!0), doc.createExtension(EXTMeshoptCompression).setRequired(!0).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  let look = (m) => {
    let name = m?.getName?.() ?? m ?? "";
    return materials.has(name) || materials.set(name, doc.createMaterial(name)), materials.get(name);
  }, add = (parent, g) => {
    let [remap, count] = MeshoptEncoder.reorderMesh(g.index, !0, !0), order = new Uint32Array(count);
    remap.forEach((to, from2) => {
      to < count && (order[to] = from2);
    });
    let mid = [0, 1, 2].map((k) => (g.box[k] + g.box[k + 3]) / 2), half = Math.max(...[0, 1, 2].map((k) => (g.box[k + 3] - g.box[k]) / 2), 1e-4), prim = doc.createPrimitive().setMaterial(look(g.material)), put = (name, type, Type, norm, f) => {
      let s = { VEC2: 2, VEC3: 3, VEC4: 4 }[type], arr = new Type(count * s);
      for (let i = 0; i < count; i++) for (let c = 0; c < s; c++) arr[i * s + c] = f(order[i], c);
      prim.setAttribute(name, doc.createAccessor().setType(type).setArray(arr).setNormalized(norm).setBuffer(buffer));
    };
    put("POSITION", "VEC3", Int16Array, !0, (i, c) => Math.round((g.pos[i * 3 + c] - mid[c]) / half * 32767));
    for (let [k, { arr, size }] of Object.entries(g.attrs))
      k === "NORMAL" || k === "TANGENT" ? put(k, `VEC${size}`, Int8Array, !0, (i, c) => Math.round(arr[i * size + c] * 127)) : k.startsWith("COLOR") ? put(k, `VEC${size}`, Uint8Array, !0, (i, c) => Math.round(Math.min(1, Math.max(0, arr[i * size + c])) * 255)) : put(k, `VEC${size}`, arr.constructor, !1, (i, c) => arr[i * size + c]);
    prim.setIndices(doc.createAccessor().setType("SCALAR").setArray(count > 65535 ? g.index : Uint16Array.from(g.index)).setBuffer(buffer));
    let node = doc.createNode(g.name ?? "").setMesh(doc.createMesh(g.name ?? "").addPrimitive(prim)).setTranslation([mid[0] - at[0], mid[1], mid[2] - at[1]]).setScale([half, half, half]);
    parent.addChild(node);
  };
  for (let g of list) add(scene, g);
  for (let [name, { meshes, ...more }] of shapes ?? []) {
    let node = doc.createNode(name).setExtras(more);
    scene.addChild(node);
    for (let g of meshes) add(node, g);
  }
  return { doc, scene };
}
var bytes = async (doc) => (await open2()).writeBinary(doc);
async function colours(textures) {
  let out = /* @__PURE__ */ new Map();
  if (!textures.length) return out;
  let browser;
  try {
    browser = await launch({ width: 64, height: 64 });
    let tab = await browser.tab();
    for (let t of textures) {
      let url = `data:${t.getMimeType()};base64,${Buffer.from(t.getImage()).toString("base64")}`, got = await tab.run(`(async()=>{const i=await createImageBitmap(await (await fetch(${JSON.stringify(url)})).blob(),{resizeWidth:32,resizeHeight:32,resizeQuality:'high'}),c=new OffscreenCanvas(32,32).getContext('2d');c.drawImage(i,0,0);return btoa(String.fromCharCode(...c.getImageData(0,0,32,32).data))})()`).catch(() => null);
      got && out.set(t, Buffer.from(got, "base64"));
    }
  } catch {
  } finally {
    await browser?.stop();
  }
  return out;
}
var linear = (v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
function painted(g, looks) {
  let m = g.material;
  if (m && m.getAlphaMode() === "BLEND") return null;
  let f = m?.getBaseColorFactor() ?? [1, 1, 1, 1], t = m?.getBaseColorTexture(), px = t && looks.get(t), glow = m?.getEmissiveFactor() ?? [0, 0, 0], uv = g.attrs.TEXCOORD_0, own = g.attrs.COLOR_0, move = m?.getBaseColorTextureInfo()?.getExtension("KHR_texture_transform"), S = move?.getScale() ?? [1, 1], O = move?.getOffset() ?? [0, 0], n = g.index.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), w = (i) => (i % 32 + 32) % 32, k = 0;
  for (let i = 0; i < n; i += 3) {
    let c = [0, 0, 0], sum2 = 0;
    if (px && uv) for (let [a, b] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2], [0.45, 0.45], [0.1, 0.8], [0.8, 0.1]]) {
      let U = (x) => uv.arr[g.index[i] * uv.size + x] * (1 - a - b) + uv.arr[g.index[i + 1] * uv.size + x] * a + uv.arr[g.index[i + 2] * uv.size + x] * b, p = (w(Math.floor((U(1) * S[1] + O[1]) * 32)) * 32 + w(Math.floor((U(0) * S[0] + O[0]) * 32))) * 4, q = px[p + 3] / 255;
      for (let j = 0; j < 3; j++) c[j] += linear(px[p + j] / 255) * q;
      sum2 += q;
    }
    if (!(px && uv && sum2 < 1))
      for (let e = 0; e < 3; e++, k++) {
        let v = g.index[i + e];
        for (let j = 0; j < 3; j++)
          pos[k * 3 + j] = g.pos[v * 3 + j], col[k * 3 + j] = (sum2 ? c[j] / sum2 : 1) * f[j] * (own ? own.arr[v * own.size + j] : 1) + glow[j] * 0.2;
      }
  }
  return k ? { n: k, pos: pos.slice(0, k * 3), col: col.slice(0, k * 3) } : null;
}
function coarse(list, error) {
  let n = list.reduce((s, g2) => s + g2.n, 0);
  if (!n) return null;
  let pos = new Float32Array(n * 3), col = new Float32Array(n * 3), index = new Uint32Array(list.reduce((s, g2) => s + (g2.index?.length ?? g2.n), 0)), seen = /* @__PURE__ */ new Map(), v = 0, k = 0;
  for (let g2 of list) for (let i = 0; i < (g2.index?.length ?? g2.n); i++) {
    let j = (g2.index ? g2.index[i] : i) * 3, id = `${Math.round(g2.pos[j] * 100)},${Math.round(g2.pos[j + 1] * 100)},${Math.round(g2.pos[j + 2] * 100)},${Math.round(g2.col[j] * 24)},${Math.round(g2.col[j + 1] * 24)},${Math.round(g2.col[j + 2] * 24)}`, at = seen.get(id);
    at === void 0 && (at = v++, seen.set(id, at), pos.set(g2.pos.subarray(j, j + 3), at * 3), col.set(g2.col.subarray(j, j + 3), at * 3)), index[k++] = at;
  }
  let [out] = MeshoptSimplifier.simplify(index.subarray(0, k), pos.subarray(0, v * 3), 3, 0, error, ["ErrorAbsolute", "Permissive", "Prune"]);
  if (!out.length) return null;
  let g = pick({ n: v, pos: pos.subarray(0, v * 3), attrs: { COLOR_0: { size: 3, arr: col.subarray(0, v * 3) } }, box: null }, out);
  return { ...g, col: g.attrs.COLOR_0.arr, material: "wide", name: "wide" };
}
var corner = (id, s) => id.split("_").map((v) => v * s), tight = (b) => b.map((v, i) => i < 3 ? Math.floor(v * 100) / 100 : Math.ceil(v * 100) / 100);
async function widen(sectors, { looks, shapes, size, save: save2 }) {
  let paint = await colours([...new Set(looks.map((m) => m.getBaseColorTexture()).filter(Boolean))]), wide = [], span = Math.max(1, ...sectors.map((s) => Math.max(...s.id.split("_").map((v) => Math.abs(+v + 0.5) + 0.5)))) * size * 2, baked = new Map([...shapes].filter(([, s]) => s.big > 2.5).map(([k, s]) => [k, (s.far?.length ? s.far : s.meshes).map((g) => painted(g, paint)).filter(Boolean)])), tiles = /* @__PURE__ */ new Map();
  for (let s of sectors) {
    let list = s.far.map((g) => painted(g, paint)).filter(Boolean);
    for (let p of s.props) for (let g of baked.get(p.shape) ?? []) {
      let m = compose(p.position, p.rotation, p.scale ?? [1, 1, 1]), pos = new Float32Array(g.pos.length);
      for (let i = 0; i < pos.length; i += 3) pos.set(point(m, g.pos[i], g.pos[i + 1], g.pos[i + 2]), i);
      list.push({ ...g, pos });
    }
    let id = key2(...corner(s.id, size).map((v) => v + 1e-6), size * 2), t = tiles.get(id) ?? { list: [], box: empty() };
    t.list.push(...list), both(t.box, s.box), tiles.set(id, t);
  }
  for (let S = size * 2; ; S *= 2) {
    let level = { size: S, sectors: [] }, next = /* @__PURE__ */ new Map();
    for (let [id, { list, box }] of tiles) {
      let g = coarse(list, S / 400);
      level.sectors.push({ id, box, ...g ? { ...await save2(`wide/${S}_${id}.glb`, await bytes((await pack([g], corner(id, S))).doc)), triangles: g.index.length / 3 } : {} });
      let up = key2(...corner(id, S).map((v) => v + 1e-6), S * 2), t = next.get(up) ?? { list: [], box: empty() };
      g && t.list.push(g), both(t.box, box), next.set(up, t);
    }
    if (wide.push(level), tiles = next, S >= span || level.sectors.length === 1) return wide;
  }
}
var saver = (out) => async (name, data) => (await writeFile3(join5(out, name), data), { file: name, bytes: data.length ?? Buffer.byteLength(data) });
async function widenWorld(file, { say = () => {
} } = {}) {
  let read3 = await open2(), out = dirname2(file), world = JSON.parse(await readFile5(file, "utf8"));
  if (world.format !== "sectors") throw new Error(`${file} is not a world made of sectors.`);
  let load2 = async (name, [x, z] = [0, 0]) => {
    let d = await read3.read(join5(out, name)), list = [];
    return (d.getRoot().getDefaultScene() ?? d.getRoot().listScenes()[0]).traverse((n) => {
      for (let p of n.getMesh()?.listPrimitives() ?? []) {
        let m = [...n.getWorldMatrix()];
        m[12] += x, m[14] += z;
        let g = flatten(p, m);
        g && list.push(g);
      }
    }), { d, list };
  }, kit = (await read3.read(join5(out, world.kit))).getRoot(), looks = kit.listMaterials(), named = new Map(looks.map((m) => [m.getName(), m])), shapes = /* @__PURE__ */ new Map();
  for (let n of (kit.getDefaultScene() ?? kit.listScenes()[0]).listChildren()) if (!n.getName().startsWith("look:")) {
    let meshes = [];
    n.traverse((c) => {
      for (let p of c.getMesh()?.listPrimitives() ?? []) {
        let g = flatten(p, c.getWorldMatrix());
        g && meshes.push(g);
      }
    });
    let b = meshes.reduce((b2, g) => both(b2, g.box), empty());
    shapes.set(n.getName(), { meshes, big: Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]) });
  }
  for (let [k, s] of shapes) s.far = shapes.get(`${k}-far`)?.meshes;
  let sectors = [];
  say(`Reading ${world.sectors.length} sectors...`);
  for (let s of world.sectors) {
    let g = s.far ?? s.near, list = g ? (await load2(g.file, corner(s.id, world.size))).list : [];
    for (let x of list) x.material = named.get(x.material?.getName()) ?? x.material;
    sectors.push({ id: s.id, box: s.box, far: list, props: s.data ? JSON.parse(await readFile5(join5(out, s.data.file), "utf8")).props ?? [] : [] });
  }
  return await rm4(join5(out, "wide"), { recursive: !0, force: !0 }), await mkdir3(join5(out, "wide"), { recursive: !0 }), say("Building the wide world..."), world.wide = await widen(sectors, { looks, shapes, size: world.size, save: saver(out) }), await writeFile3(file, JSON.stringify(world)), { world };
}
async function cut2(file, out, { size = 64, say = () => {
} } = {}) {
  if (!(size >= 8 && size <= 2048)) throw new Error("--size is the side of a sector in metres, from 8 to 2048.");
  let read3 = await open2(), beside = (s) => file.replace(/\.gl(b|tf)$/i, s), doc = await read3.read(file), root = doc.getRoot(), scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new Error(`${file} has no scene.`);
  let low = existsSync3(beside("-far.glb")) ? await read3.read(beside("-far.glb")) : null, lowScene = low && (low.getRoot().getDefaultScene() ?? low.getRoot().listScenes()[0]), info = scene.getExtras(), map = !!info.latitude, sectors = /* @__PURE__ */ new Map(), at = (id) => (sectors.has(id) || sectors.set(id, { id, near: [], far: [], data: { solids: [], props: [], places: [] } }), sectors.get(id)), put = (level, g) => {
    for (let [id, part] of split(g, size)) at(id)[level].push(part);
  }, alive = /* @__PURE__ */ new Set();
  for (let a of root.listAnimations()) for (let c of a.listChannels()) c.getTargetNode() && alive.add(c.getTargetNode());
  let uses = /* @__PURE__ */ new Map();
  scene.traverse((n) => {
    let m = n.getMesh();
    m && uses.set(m, (uses.get(m) ?? 0) + 1), (n.getSkin() || m?.listPrimitives().some((p) => p.listTargets().length)) && alive.add(n);
  });
  let shapes = /* @__PURE__ */ new Map(), signs = /* @__PURE__ */ new Map(), props = [], left = [], ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], inside = (n, m = ID, list = []) => {
    let mesh = n.getMesh();
    if (mesh) for (let p of mesh.listPrimitives()) {
      let g = flatten(p, m);
      g && list.push(g);
    }
    for (let c of n.listChildren()) inside(c, multiply2(m, c.getMatrix()), list);
    return list;
  }, sign = (n) => `${n.getMesh() ? root.listMeshes().indexOf(n.getMesh()) : ""}(${n.listChildren().map((c) => sign(c) + c.getMatrix().map((v) => round(v))).join()})`, shape = (n, whole) => {
    let s = whole ? sign(n) : `mesh${root.listMeshes().indexOf(n.getMesh())}`;
    if (!signs.has(s)) {
      let meshes = merge(whole ? inside(n) : n.getMesh().listPrimitives().map((p) => flatten(p, ID)).filter(Boolean)), plain = (whole ? n.getName() : n.getMesh().getName() || n.getName()).replace(/[_.]\d+$/, "") || "shape", name = plain;
      for (let i = 2; shapes.has(name); i++) name = `${plain}~${i}`;
      signs.set(s, name), shapes.set(name, { meshes, box: meshes.reduce((b, g) => both(b, g.box), empty()) });
    }
    return signs.get(s);
  }, place = (n, name) => {
    let [x, y, z] = n.getWorldTranslation(), extras = n.getExtras();
    props.push({ shape: name, kind: extras.kind ?? name.replace(/[_~]\d+$/, ""), position: [x, y, z].map((v) => round(v)), rotation: n.getWorldRotation().map((v) => round(v, 1e5)), scale: n.getWorldScale().map((v) => round(v, 1e4)), ...Object.keys(extras).some((k) => k !== "kind") ? { extras } : {} });
  }, names = new Set(lowScene?.listChildren().map((n) => n.getName())), solo = [], walk = (n, top) => {
    if (alive.has(n)) {
      left.push(n.getName() || "unnamed");
      return;
    }
    if (n.getExtras().tag === "prop") return place(n, shape(n, !0));
    let mesh = n.getMesh();
    if (mesh && uses.get(mesh) >= REPEAT && n.getWorldScale().every((v) => v > 0)) place(n, shape(n, !1));
    else if (mesh) for (let p of mesh.listPrimitives()) {
      let g = flatten(p, n.getWorldMatrix());
      g && (put("near", g), low && !names.has(top) && solo.push(g));
    }
    for (let c of n.listChildren()) walk(c, top);
  };
  say("Cutting the near world...");
  for (let n of scene.listChildren()) walk(n, n.getName());
  if (!sectors.size && !props.length) throw new Error(`${file} has nothing that can be cut into sectors.`);
  say("Building the far world...");
  let lowShapes = /* @__PURE__ */ new Map();
  if (low) {
    let plain = new Map([...shapes.keys()].map((k) => [k.replace(/~\d+$/, ""), k])), down = (n) => {
      for (let p of n.getMesh()?.listPrimitives() ?? []) {
        let g = flatten(p, n.getWorldMatrix());
        g && put("far", g);
      }
      n.listChildren().forEach(down);
    };
    for (let n of lowScene.listChildren()) plain.has(n.getName()) ? lowShapes.set(plain.get(n.getName()), merge(inside(n))) : down(n);
    for (let g of solo) {
      let l = lighter(g, 0.04);
      l && put("far", l);
    }
  }
  for (let s of sectors.values())
    s.near = merge(s.near), s.far = low ? merge(s.far) : s.near.map((g) => lighter(g, size / 500)).filter(Boolean);
  for (let [name, s] of shapes) {
    let h = Math.max(...[0, 1, 2].map((k) => s.box[k + 3] - s.box[k]));
    s.big = h, s.far = lowShapes.get(name) ?? (triangles(s.meshes) > 60 ? s.meshes.map((g) => lighter(g, h / 40)).filter(Boolean) : null);
  }
  for (let p of props) at(key2(p.position[0], p.position[2], size)).data.props.push(p);
  let solids = 0;
  if (existsSync3(beside("-solid.glb"))) for (let n of (await read3.read(beside("-solid.glb"))).getRoot().listNodes()) {
    let e = n.getExtras(), p = n.getTranslation();
    e.box && (solids++, at(key2(p[0], p[2], size)).data.solids.push({ name: n.getName(), ...e, position: p.map((v) => round(v)), rotation: n.getRotation().map((v) => round(v, 1e5)) }));
  }
  if (existsSync3(beside("-places.json"))) {
    let all = JSON.parse(await readFile5(beside("-places.json"), "utf8"));
    for (let p of Array.isArray(all) ? all : all.places ?? []) {
      let q = p.at ?? p.position ?? p.ring?.[0];
      q && at(key2(q[0], q[q.length > 2 ? 2 : 1], size)).data.places.push(p);
    }
  }
  for (let d of ["near", "far", "wide", "data"])
    await rm4(join5(out, d), { recursive: !0, force: !0 }), await mkdir3(join5(out, d), { recursive: !0 });
  let world = { format: "sectors", version: 1, size, kit: "kit.glb", levels: ["near", "far"], info, sectors: [] }, save2 = saver(out);
  say(`Writing ${sectors.size} sectors...`);
  for (let s of [...sectors.values()].sort((a, b) => a.id < b.id ? -1 : 1)) {
    let box = [...s.near, ...s.far].reduce((b, g) => both(b, g.box), empty()), entry = { id: s.id }, [x, z] = corner(s.id, size);
    for (let p of s.data.props) {
      let h = shapes.get(p.shape), m = compose(p.position, p.rotation, p.scale);
      for (let i = 0; i < 8; i++) grow(box, ...point(m, h.box[i & 1 ? 3 : 0], h.box[i & 2 ? 4 : 1], h.box[i & 4 ? 5 : 2]));
    }
    Number.isFinite(box[0]) || box.splice(0, 6, x, 0, z, x + size, 0, z + size), s.box = entry.box = tight(box);
    for (let level of ["near", "far"]) s[level].length && (entry[level] = { ...await save2(`${level}/${s.id}.glb`, await bytes((await pack(s[level], [x, z])).doc)), triangles: triangles(s[level]) });
    Object.values(s.data).some((l) => l.length) && (entry.data = await save2(`data/${s.id}.json`, JSON.stringify(s.data))), world.sectors.push(entry);
  }
  let looks = /* @__PURE__ */ new Map();
  for (let m of [...root.listMaterials(), ...low?.getRoot().listMaterials() ?? []]) looks.has(m.getName()) || looks.set(m.getName(), m);
  sectors.size > 4 && (say("Building the wide world..."), world.wide = await widen([...sectors.values()].map((s) => ({ ...s, props: s.data.props })), { looks: [...looks.values()], shapes, size, save: save2 }));
  let { scene: shelf } = await pack([], [0, 0], { doc: clear(doc), shapes: [...shapes].flatMap(([k, s]) => [[k, { meshes: s.meshes, size: round(s.big) }], ...s.far?.length ? [[`${k}-far`, { meshes: s.far }]] : []]) });
  return stock(doc, shelf, looks, map), world.kitBytes = (await save2("kit.glb", await bytes(doc))).bytes, left.length && (world.left = left), await save2("world.json", JSON.stringify(world)), { world, props: props.length, shapes: shapes.size, solids, meshes: [...uses.values()].reduce((a, b) => a + b, 0), bytes: readFileSync2(file).length, name: basename(file), left };
}
function clear(doc) {
  let r = doc.getRoot(), textures = new Set(r.listMaterials().flatMap((m) => doc.getGraph().listChildren(m)));
  for (let l of [r.listAnimations(), r.listSkins(), r.listCameras(), r.listNodes(), r.listMeshes(), r.listScenes(), r.listAccessors()]) for (let x of l) x.dispose();
  for (let t of r.listTextures()) !textures.has(t) && !doc.getGraph().listParents(t).some((p) => p.propertyType !== "Root") && t.dispose();
  return doc;
}
function stock(doc, scene, looks, map) {
  let r = doc.getRoot(), own = new Map(r.listMaterials().map((m) => [m.getName(), m])), buffer = r.listBuffers()[0];
  for (let [name, m] of looks) {
    let copy2 = own.get(name);
    if (!copy2) {
      copy2 = doc.createMaterial(name).setBaseColorFactor(m.getBaseColorFactor()).setRoughnessFactor(m.getRoughnessFactor()).setMetallicFactor(m.getMetallicFactor()).setEmissiveFactor(m.getEmissiveFactor()).setAlphaMode(m.getAlphaMode()).setDoubleSided(m.getDoubleSided());
      let t = m.getBaseColorTexture();
      t && copy2.setBaseColorTexture(doc.createTexture(t.getName()).setImage(t.getImage()).setMimeType(t.getMimeType()));
    }
    map && FLAT.has(name) && copy2.setExtras({ ...copy2.getExtras(), cast: !1 });
    let flat = (type, n) => doc.createAccessor().setType(type).setArray(new Float32Array(n)).setBuffer(buffer);
    scene.addChild(doc.createNode(`look:${name}`).setMesh(doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute("POSITION", flat("VEC3", 9)).setAttribute("NORMAL", flat("VEC3", 9).setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]))).setAttribute("TEXCOORD_0", flat("VEC2", 6)).setMaterial(copy2))));
  }
}

// src/install.mjs
import { existsSync as existsSync4 } from "node:fs";
import { copyFile, mkdir as mkdir4 } from "node:fs/promises";
import { join as join6, resolve as resolve2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var FILES = ["sectors.js", "three.js", "pilot.js", "kimpact.js"], from = fileURLToPath2(new URL("../web/", import.meta.url));
async function install(folder) {
  if (!folder || !existsSync4(folder)) throw new Error("Where are the sources of the game? Give a folder that exists, like src.");
  let to = join6(resolve2(folder), "ferret");
  await mkdir4(to, { recursive: !0 });
  for (let f of FILES) await copyFile(join6(from, f), join6(to, f));
  return `Written to ${to}: ${FILES.join(", ")}. The game needs three.js r160 or newer.`;
}

// src/cli.mjs
var HELP = `ferret: finds what slows a game down and proves that a fix helped

  hunt <address or folder>   play the game, find the slow parts, try cures in the running game
  check                      after a change: old and new version side by side
  check --first              the same, against the very first version
  keep                       accept the change: the next check compares with it
  cut <model.glb>            cut a big map into sectors that load around the player, with lighter versions for the distance
        --out <folder>       where to write (default: a folder next to the model)      --size 64  side of a sector in metres
  cut <world.json>           add the far distance to a world that is already in sectors
  install <source folder>    copy the modules for three.js into <source folder>/ferret: sectors, choice of drawing mode
  frames <log> [<log>]       read frame logs of any other game (PresentMon, CapFrameX, MangoHud)

A folder with project.godot is played in Godot 4 (set FERRET_GODOT if it is not found).

Options for hunt:  --route <file.json>  what the player does (kept for check)
                   --phone              phone screen and a 4 times slower processor
                   --size 1280x720      window size      --scale 2  pixels per point
                   --spots 3            places on the route where cures are tried
                   --show               open a visible window
                   --isolate            headers for games that need shared memory
Set FERRET_BROWSER to use a certain browser.`;
async function withGame(game, show, work) {
  let local = !/^https?:/.test(game.target), site = local ? await serve(game.target, { isolate: game.isolate }) : null, browser = await launch({ show, ...game.view });
  try {
    return await work(browser, { ...game, url: site?.url ?? game.target, route: readRoute(game.routeFile) });
  } finally {
    await browser.stop(), site?.stop();
  }
}
function summary({ world: w, props, shapes, solids, meshes, bytes: bytes2, name, left }, out) {
  let sum2 = (k, f) => w.sectors.reduce((s, x) => s + (x[k]?.[f] ?? 0), 0), xs = w.sectors.map((s) => s.id.split("_").map(Number)), span = (i) => (Math.max(...xs.map((x) => x[i])) - Math.min(...xs.map((x) => x[i])) + 1) * w.size, near = sum2("near", "triangles"), lines = [
    `${name}: ${mb(bytes2)}, ${num(meshes)} meshes. Now ${w.sectors.length} sectors of ${w.size} m on ${num(span(0))} x ${num(span(1))} m in ${out}`,
    `  in full       ${num(near)} triangles, ${mb(sum2("near", "bytes"))}`,
    `  light         ${num(sum2("far", "triangles"))} triangles, ${mb(sum2("far", "bytes"))}`,
    ...(w.wide ?? []).map((l) => `  ${`${l.size} m tiles`.padEnd(13)} ${num(l.sectors.reduce((s, x) => s + (x.triangles ?? 0), 0))} triangles in ${l.sectors.length} files`),
    `  shared        ${shapes} shapes that repeat (${num(props)} places) and all textures, ${mb(w.kitBytes)}`
  ];
  return solids ? lines.push(`  collision     ${num(solids)} boxes`) : lines.push("  No collision boxes were found next to the model. The game has to bring its own ground."), left.length && lines.push(`Left out, because it moves by itself. Keep loading it as before: ${[...new Set(left)].slice(0, 8).join(", ")}`), near < 4e5 && bytes2 < 15e6 && Math.max(span(0), span(1)) < 400 && lines.push("This map is small. Loading it whole is simpler and just as fast, sectors are not worth it here."), lines.join(`
`);
}
async function main(argv, say = console.log) {
  let { values: o, positionals: [cmd, target, second] } = parseArgs({ args: argv, allowPositionals: !0, options: { route: { type: "string" }, phone: { type: "boolean" }, size: { type: "string" }, scale: { type: "string" }, spots: { type: "string" }, seconds: { type: "string" }, show: { type: "boolean" }, isolate: { type: "boolean" }, out: { type: "string" }, first: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean" } } });
  if (o.help || !["hunt", "check", "keep", "frames", "cut", "install"].includes(cmd))
    return say(HELP), o.help || !cmd ? 0 : 1;
  if (cmd === "install")
    return say(await install(target)), 0;
  if (cmd === "cut") {
    if (!target || !existsSync5(target)) throw new Error("Which map? Give a .glb or .gltf file, or a world.json.");
    if (/\.json$/i.test(target)) {
      let { world: w } = await widenWorld(resolve3(target), { say });
      return say(`Done: ${w.wide.map((l) => `${l.sectors.length} tiles of ${l.size} m`).join(", ")}`), 0;
    }
    let out = resolve3(o.out ?? target.replace(/\.gl(b|tf)$/i, "-world")), size = Number(o.size ?? 64), r2 = await cut2(resolve3(target), out, { size, say });
    return say(summary(r2, out)), 0;
  }
  let old = await load("game.json");
  if (cmd === "frames")
    return say(await frameLogs(target, second)), 0;
  if (cmd === "keep" && old?.godot) {
    if (!await has("godot-after/project.godot")) throw new Error("Nothing was checked yet.");
    return await keepGodot(), say("Kept. The next check compares with this version."), 0;
  }
  if (cmd === "keep") {
    if (!await has("after/index.json")) throw new Error("Nothing was checked yet.");
    return await copy("after", "before"), say("Kept. The next check compares with this version."), 0;
  }
  if (cmd === "check") {
    if (!old) throw new Error("Run hunt first.");
    let from2 = o.first ? "first" : "before";
    if (old.godot) {
      let [A3, B3] = await checkGodot({ ...old, route: readRoute(old.routeFile) }, say, from2), browser = await launch({});
      try {
        let c2 = await judge(browser, A3, B3);
        await save("check.json", c2), say(`
${explain(c2)}`);
      } finally {
        await browser.stop();
      }
      return 0;
    }
    let c = await withGame(old, o.show ?? old.show, (b, g) => check(b, g, say, { from: from2 }));
    return await save("check.json", c), say(`
${explain(c)}`), 0;
  }
  let game = { ...target ? {} : old };
  if (target && (game.target = /^https?:/.test(target) ? target : /^localhost[:/]/.test(target) ? `http://${target}` : resolve3(target)), !game.target) throw new Error("Which game? Give its address, like http://localhost:5173, or the folder with index.html.");
  if (game.godot = !/^https?:/.test(game.target) && existsSync5(join7(game.target, "project.godot")), !game.godot && !/^https?:/.test(game.target) && !(existsSync5(game.target) && statSync(game.target).isDirectory() && existsSync5(join7(game.target, "index.html")))) throw new Error(`${game.target} has no index.html. If the game needs building, start its dev server and give the address.`);
  if (game.view = o.phone ? PHONE : game.view ?? { width: 1280, height: 720, scale: 1 }, o.size) {
    let m = o.size.match(/^(\d+)x(\d+)$/);
    if (!m) throw new Error("--size looks like 1280x720");
    game.view = { ...game.view, width: +m[1], height: +m[2] };
  }
  if (o.scale && (game.view = { ...game.view, scale: Number(o.scale) }), o.route ? game.routeFile = resolve3(o.route) : !game.routeFile && existsSync5(join7(HOME, "route.json")) && (game.routeFile = resolve3(HOME, "route.json")), game.isolate = o.isolate ?? game.isolate ?? !1, game.show = o.show ?? game.show ?? !1, game.epoch = old?.epoch ?? Date.now(), game.spots = Math.min(6, Math.max(1, Number(o.spots ?? 3))), game.seconds = Number(o.seconds ?? 90), readRoute(game.routeFile), await save("game.json", game), await drop("after", "godot-after", ...old && old.target !== game.target ? ["first", "godot-first", "before", "godot-before"] : []), game.godot) {
    let r2 = await huntGodot({ ...game, route: readRoute(game.routeFile) }, say), text2 = reportGodot(r2, game);
    return await save("hunt.txt", text2), say(`
${text2}`), 0;
  }
  let r = await withGame(game, game.show, (b, g) => hunt(b, g, say));
  await save("hunt.json", r);
  let text = report(r);
  return await save("hunt.txt", text), say(`
${text}`), software(r.facts.card) && !game.show && say(`
If this computer has a graphics card, run it once more with --show.`), 0;
}
main(process.argv.slice(2)).then((c) => {
  process.exitCode = c;
}, (e) => {
  console.error(e.message), process.exitCode = 1;
});
export {
  main
};
