#!/usr/bin/env node

// src/cli.mjs
import { existsSync as existsSync3, statSync } from "node:fs";
import { join as join5, resolve as resolve2 } from "node:path";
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
  let send = (method, params = {}, sessionId) => dead ? Promise.reject(dead) : new Promise((resolve3, reject) => {
    let id = ++last;
    waiting.set(id, { resolve: resolve3, reject, method }), child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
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
var ferret_page_default = '(()=>{var Q=globalThis,S={now:performance.now.bind(performance),raf:Q.requestAnimationFrame.bind(Q),setTimeout:Q.setTimeout.bind(Q),clearTimeout:Q.clearTimeout.bind(Q),random:Math.random},Qe=1e3/60,F={begin:[],end:[],sync:[],redraw:null},X={count:0,live:[],errors:[],trying:!1,broke:null},ea=0,Wa=49734321,wa=1e6,pa=new Map,ja=new Map,Ze=()=>{let a=Wa+=1831565813;return a=Math.imul(a^a>>>15,a|1),a^=a+Math.imul(a^a>>>7,a|61),((a^a>>>14)>>>0)/4294967296},ce=(a,...b)=>{try{typeof a=="function"?a.apply(Q,b):a?.handleEvent?.(...b)}catch(e){if(X.broke=e,X.trying)return!1;X.errors.length<20&&X.errors.push(String(e?.stack??e).slice(0,400)),S.setTimeout(()=>{throw e})}return!0},ne=new MessageChannel,re=[];ne.port1.onmessage=()=>re.shift()?.();var Ta=()=>new Promise(a=>{re.push(a),ne.port2.postMessage(0)}),fe=a=>new Promise(b=>S.setTimeout(b,a));function he({mode:a,epoch:b}){if(a==="live"){let d=0;Q.requestAnimationFrame=t=>S.raf(r=>{r!==d&&(X.live.push([r,0]),d=r,X.count++);let i=S.now();try{t(r)}finally{X.live[X.live.length-1][1]+=S.now()-i}});return}let e=Q.Date;e.now=()=>Math.floor(b+ea),Q.Date=new Proxy(e,{construct:(d,t,r)=>Reflect.construct(d,t.length?t:[b+ea],r),apply:()=>new e(b+ea).toString()}),performance.now=()=>ea,Math.random=Ze,Q.requestAnimationFrame=d=>(ja.set(++wa,d),wa),Q.cancelAnimationFrame=d=>{ja.delete(d)};let n=d=>(t,r=0,...i)=>{if(typeof t!="function")return S.setTimeout(t,r);let l=Math.max(1,+r||0);return pa.set(++wa,{at:ea+l,every:d?Math.max(l,4):0,f:t,a:i}),wa},c=d=>{pa.delete(Number(d))||S.clearTimeout(d)};Q.setTimeout=n(!1),Q.setInterval=n(!0),Q.clearTimeout=c,Q.clearInterval=c,Q.requestIdleCallback=d=>Q.setTimeout(()=>d({didTimeout:!1,timeRemaining:()=>8}),1),Q.cancelIdleCallback=c}function $e(a){for(let b=0;b<5e3;b++){let e,n=null;for(let[c,d]of pa)d.at<=a&&(!n||d.at<n.at)&&(n=d,e=c);if(!n)break;ea=Math.max(ea,n.at),n.every?n.at=ea+n.every:pa.delete(e),ce(n.f,...n.a)}ea=a}async function Oa(a=!1){let b=Wa,e=[];for(let t of F.begin)t();let n=S.now();if(a||$e(ea+Qe),a&&F.redraw)F.redraw();else for(let[t,r]of ja)e.push(r),ja.delete(t);for(let t of e)ce(t,ea)||ja.set(++wa,t);let c=S.now();for(let t of F.sync){let r=t();r&&await r}let d=S.now();for(let t of F.end)t();return a&&(Wa=b),X.count++,await Ta(),[c-n,d-n]}var aa=globalThis,Ua=new Set,va=new Map,Ja=a=>{let b={since:S.now()};Ua.add(b);let e=()=>Ua.delete(b);return a.then(e,e),a},ha=(a,b)=>{for(let e of b){let n=a?.[e];typeof n=="function"&&(a[e]=function(...c){let d=n.apply(this,c);return d?.then?Ja(d):d})}};function ie(){ha(aa,["fetch","createImageBitmap"]),ha(aa.Response?.prototype,["arrayBuffer","blob","json","text"]),ha(aa.Blob?.prototype,["arrayBuffer","text"]),ha(aa.WebAssembly,["compile","instantiate","compileStreaming","instantiateStreaming"]),ha(aa.HTMLImageElement?.prototype,["decode"]),ha(aa.BaseAudioContext?.prototype,["decodeAudioData"]),ha(aa.FontFace?.prototype,["load"]);let a=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...e){return Ja(new Promise(n=>this.addEventListener("loadend",n,{once:!0}))),a.apply(this,e)};let b=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src");if(Object.defineProperty(HTMLImageElement.prototype,"src",{...b,set(e){e&&Ja(new Promise(n=>{this.addEventListener("load",n,{once:!0}),this.addEventListener("error",n,{once:!0})})),b.set.call(this,e)}}),aa.Worker){let e=aa.Worker.prototype.postMessage;aa.Worker=class extends aa.Worker{constructor(...n){super(...n),va.set(this,{owed:0,silent:0}),this.addEventListener("message",()=>{let c=va.get(this);c.owed=0,c.silent=0})}},aa.Worker.prototype.postMessage=function(...n){let c=va.get(this);return c&&(c.owed=S.now()),e.apply(this,n)}}}var Ra=()=>{let a=S.now(),b=0;for(let e of Ua)a-e.since<15e3?b++:Ua.delete(e);for(let e of va.values())e.owed&&e.silent<5&&(a-e.owed<60?b++:(e.owed=0,e.silent++));return b};async function ge(a=15e3){for(let b=S.now();Ra()&&S.now()-b<a;)await Ta(),Ra()&&await fe(1)}var R={trial:null,list:null,who:null,shadow:!1,playing:!1},D={draws:0,triangles:0,copies:0,programs:0,uniforms:0,uploads:0,stalls:0,skipped:0},Ea=()=>{for(let a in D)D[a]=0},P={stalls:new Map,hitches:[],shaderMs:0,shaders:0},da=()=>{for(let a of(new Error().stack??"").split(`\n`).slice(2))if(!a.includes("ferret://"))return a.trim().replace(/^at /,"");return""};var oe=36160,eb=36009,me=36008,Ka=3089,ma=3553,bb=33084,Fa=35887,za=35051,db=35052,tb={33321:1,33323:2,36194:2,32854:2,32855:2,33189:2,33325:2,34842:8,34843:8,34836:16,34837:16,33328:8,36013:8,6403:1,6409:1,6406:1,6410:2},na=new Map,se=new WeakMap,cb=0,Z=a=>{if(!a)return 0;let b=se.get(a);return b||se.set(a,b=++cb),b},le=new FinalizationRegistry(([a,b])=>a.delete(b));function G(a){let b=na.get(a);return b||na.set(a,b={gl:a,two:typeof WebGL2RenderingContext<"u"&&a instanceof WebGL2RenderingContext,program:null,fb:null,vao:null,unit:0,units:[],buffers:{},scissor:!1,box:null,pass:-1,passFb:void 0,drew:!1,textures:new Map,memory:new Map,targets:new WeakMap}),b}var nb=a=>tb[a]??([33776,33777,37492,37493,37494,37495,36196].includes(a)?.5:a>=33778&&a<=33779||a>=36492&&a<=36495||a>=37488&&a<=37853?1:4),oa=(a,b,e)=>a*b*nb(e),E=(a,b,e)=>{for(let n of[].concat(b))if(a?.[n]){let c=a[n];a[n]=e(c,n)}},ca=(a,b)=>a===4?b/3:a===5||a===6?Math.max(0,b-2):0;function ba(a,b,e,n,c){let d=G(a),t=D.draws++;d.drew=!0,D.triangles+=b*e,e>1&&(D.copies+=e),d.passFb!==d.fb&&(d.passFb=d.fb,d.pass++);let{trial:r,list:i}=R;if(!r&&!i)return n.apply(a,c);let l=R.who??{key:`${Z(d.program)}/${Z(d.vao)}`,label:""},m={i:t,tris:b*e,copies:e,pass:d.pass,target:Z(d.fb),shadow:R.shadow||d.fb!==null&&d.targets.get(d.fb)?.color===!1,program:Z(d.program),key:l.key,label:l.label};if(i){let f=a.getParameter(2978);i.push({...m,w:f[2],h:f[3],textures:d.units.flat().filter(Boolean).map(Z)})}if(r?.skip?.(m)){D.skipped++;return}if(r?.ask&&d.two&&!a.getQuery(Fa,34917)){let f=a.createQuery();a.beginQuery(Fa,f),n.apply(a,c),a.endQuery(Fa),r.ask.push([a,f,m]);return}return n.apply(a,c)}var rb=(a,b)=>function(...e){if(!R.playing||b==="readPixels"&&G(this).buffers[za])return a.apply(this,e);let n=S.now(),c=a.apply(this,e),d=S.now()-n,t=`${b} ${da()}`,r=P.stalls.get(t)??{name:b,n:0,ms:0};return r.n++,r.ms+=d,P.stalls.set(t,r),D.stalls++,c},Ya=(a,b,e)=>function(...n){if(!R.playing)return b.apply(this,n);let c=S.now(),d=b.apply(this,n),t=S.now()-c;return t>2&&P.hitches.length<400&&P.hitches.push({frame:X.count,ms:t,what:a,size:e?.(n,this)??"",from:da()}),d};function fb(a,b){let e=(t,r)=>{let i=G(t),l=i.units[i.unit]?.[r===ma?0:1];return l?i.textures.get(Z(l)):null},n=(t,r)=>{let i=e(t,r);i&&(i.filled=!0)},c=(t,r,i,l,m,f)=>{t&&(t.faces[r]=i,t.w=l,t.h=m,t.format=f,t.fresh=!0)};E(a,"createTexture",t=>function(){let r=t.call(this),i=G(this);return r&&(i.textures.set(Z(r),{id:Z(r),faces:{},w:0,h:0,mips:!1,uses:0,fresh:!0,ref:new WeakRef(r),from:da()}),le.register(r,[i.textures,Z(r)])),r}),E(a,"deleteTexture",t=>function(r){return G(this).textures.delete(Z(r)),t.call(this,r)}),E(a,"activeTexture",t=>function(r){return G(this).unit=r-33984,t.call(this,r)}),E(a,"bindTexture",t=>function(r,i){let l=G(this),m=l.units[l.unit]??=[null,null];if(m[r===ma?0:1]=i,m[r===ma?1:0]=null,i){let f=l.textures.get(Z(i));f&&(f.uses++,f.target=r)}return t.call(this,r,i)}),E(a,"texImage2D",t=>Ya("texture upload",function(...r){if(r[1]===0){let i=r[5];(r.length<9||r[8])&&n(this,r[0]),r.length>=9?c(e(this,r[0]),r[0],oa(r[3],r[4],r[2]),r[3],r[4],r[2]):i&&c(e(this,r[0]),r[0],oa(i.videoWidth||i.naturalWidth||i.width||0,i.videoHeight||i.naturalHeight||i.height||0,r[2]),i.videoWidth||i.naturalWidth||i.width,i.videoHeight||i.naturalHeight||i.height,r[2])}else{let i=e(this,r[0]);i&&(i.mips=!0)}return D.uploads++,t.apply(this,r)},r=>r.length>=9?`${r[3]}x${r[4]}`:`${r[5]?.width??"?"}x${r[5]?.height??"?"}`)),E(a,"texSubImage2D",t=>Ya("texture upload",function(...r){return n(this,r[0]),D.uploads++,t.apply(this,r)},r=>r.length>=9?`${r[4]}x${r[5]}`:`${r[6]?.width??"?"}x${r[6]?.height??"?"}`)),E(a,"compressedTexImage2D",t=>function(...r){if(r[1]===0){let i=e(this,r[0]);c(i,r[0],r[6]?.byteLength??r[6]??0,r[3],r[4],"compressed")}else{let i=e(this,r[0]);i&&(i.mips=!0)}return t.apply(this,r)}),E(a,"texStorage2D",t=>function(r,i,l,m,f){let j=e(this,r);return c(j,r,oa(m,f,l)*(r===34067?6:1),m,f,l),j&&(j.mips=i>1),t.call(this,r,i,l,m,f)}),E(a,"texStorage3D",t=>function(r,i,l,m,f,j){let U=e(this,r);return c(U,r,oa(m,f,l)*j,m,f,l),U&&(U.mips=i>1),t.call(this,r,i,l,m,f,j)}),E(a,"texImage3D",t=>function(...r){return r[1]===0&&c(e(this,r[0]),r[0],oa(r[3],r[4],r[2])*r[5],r[3],r[4],r[2]),t.apply(this,r)}),E(a,"generateMipmap",t=>function(r){let i=e(this,r);return i&&(i.mips=!0),t.call(this,r)}),E(a,"bindBuffer",t=>function(r,i){return G(this).buffers[r]=i,t.call(this,r,i)}),E(a,"bufferData",t=>Ya("geometry upload",function(...r){let i=G(this),l=i.buffers[r[0]],m=typeof r[1]=="number"?r[1]:r[4]?r[4]*(r[1].BYTES_PER_ELEMENT??1):r[1]?.byteLength??0;return l&&(i.memory.has(Z(l))||le.register(l,[i.memory,Z(l)]),i.memory.set(Z(l),m)),D.uploads++,t.apply(this,r)},r=>`${((r[1]?.byteLength??r[1])/1e6).toFixed(1)} MB`)),E(a,"bufferSubData",t=>function(...r){return D.uploads++,t.apply(this,r)}),E(a,"deleteBuffer",t=>function(r){return G(this).memory.delete(Z(r)),t.call(this,r)}),E(a,["bindRenderbuffer"],t=>function(r,i){return G(this).render=i,t.call(this,r,i)});let d=t=>r=>function(...i){let l=G(this),m=t?i[1]:1,[f,j,U]=i.slice(t?2:1);return l.render&&l.memory.set(Z(l.render),oa(j,U,f)*Math.max(1,m)),r.apply(this,i)};E(a,"renderbufferStorage",d(!1)),E(a,"renderbufferStorageMultisample",d(!0)),E(a,"deleteRenderbuffer",t=>function(r){return G(this).memory.delete(Z(r)),t.call(this,r)})}function hb(a){fb(a),E(a,"bindFramebuffer",c=>function(d,t){return(d===oe||d===eb)&&(G(this).fb=t),c.call(this,d,t)}),E(a,["framebufferTexture2D","framebufferRenderbuffer","framebufferTextureLayer"],c=>function(...d){let t=G(this);if(t.fb&&d[0]!==me){let r=t.targets.get(t.fb)??{color:!1};d[1]>=36064&&d[1]<=36079&&(r.color=!0),t.targets.set(t.fb,r)}return c.apply(this,d)}),E(a,"useProgram",c=>function(d){let t=G(this);return t.program!==d&&(t.program=d,D.programs++),c.call(this,d)}),E(a,"bindVertexArray",c=>function(d){return G(this).vao=d,c.call(this,d)}),E(a,["enable","disable"],(c,d)=>function(t){if(!(t===Ka&&(G(this).scissor=d==="enable",R.trial?.pixel)))return c.call(this,t)}),E(a,"scissor",c=>function(...d){if(G(this).box=d,!R.trial?.pixel)return c.apply(this,d)});for(let c of Object.getOwnPropertyNames(a))/^uniform(Matrix)?\\d/.test(c)&&E(a,c,d=>function(...t){return D.uniforms++,d.apply(this,t)});E(a,"drawArrays",c=>function(...d){return ba(this,ca(d[0],d[2]),1,c,d)}),E(a,"drawElements",c=>function(...d){return ba(this,ca(d[0],d[1]),1,c,d)}),E(a,"drawRangeElements",c=>function(...d){return ba(this,ca(d[0],d[3]),1,c,d)}),E(a,"drawArraysInstanced",c=>function(...d){return ba(this,ca(d[0],d[2]),d[3],c,d)}),E(a,"drawElementsInstanced",c=>function(...d){return ba(this,ca(d[0],d[1]),d[4],c,d)}),E(a,["readPixels","finish","getError","getTexParameter","getBufferSubData","checkFramebufferStatus"],rb);let e=c=>function(...d){let t=S.now(),r=c.apply(this,d),i=S.now()-t;return P.shaderMs+=i,R.playing&&i>2&&P.hitches.push({frame:X.count,ms:i,what:"shader build",size:"",from:da()}),r};E(a,["compileShader","getShaderParameter","getShaderInfoLog","getProgramInfoLog","getProgramParameter"],e),E(a,"linkProgram",c=>{let d=e(c);return function(t){return P.shaders++,d.call(this,t)}});let n=new WeakSet;E(a,"getExtension",c=>function(d){let t=c.call(this,d),r=this,i=t&&Object.getPrototypeOf(t);if(!t||n.has(i))return t;n.add(i);let l=(m,f,j,U,L,C)=>{let J=0;for(let V=0;V<j;V++)J+=ca(U,m[f+V])*(L?L[C+V]:1);return J};return E(i,"drawArraysInstancedANGLE",m=>function(...f){return ba(r,ca(f[0],f[2]),f[3],m.bind(this),f)}),E(i,"drawElementsInstancedANGLE",m=>function(...f){return ba(r,ca(f[0],f[1]),f[4],m.bind(this),f)}),E(i,"bindVertexArrayOES",m=>function(f){return G(r).vao=f,m.call(this,f)}),E(i,"multiDrawArraysWEBGL",m=>function(...f){return ba(r,l(f[3],f[4],f[5],f[0]),1,m.bind(this),f)}),E(i,"multiDrawElementsWEBGL",m=>function(...f){return ba(r,l(f[1],f[2],f[6],f[0]),1,m.bind(this),f)}),E(i,"multiDrawElementsInstancedWEBGL",m=>function(...f){return ba(r,l(f[1],f[2],f[8],f[0],f[6],f[7]),1,m.bind(this),f)}),E(i,"multiDrawArraysInstancedWEBGL",m=>function(...f){return ba(r,l(f[3],f[4],f[7],f[0],f[5],f[6]),1,m.bind(this),f)}),t})}var ue={};function ye(){for(let a of["WebGLRenderingContext","WebGL2RenderingContext"]){let b=globalThis[a]?.prototype;b&&(ue[a]={readPixels:b.readPixels,bindFramebuffer:b.bindFramebuffer,bindBuffer:b.bindBuffer,enable:b.enable,disable:b.disable,scissor:b.scissor,bindTexture:b.bindTexture,getError:b.getError},hb(b))}F.begin.push(()=>{for(let a of na.values())if(a.pass=-1,a.passFb=void 0,a.drew=!1,R.trial?.pixel){let b=Ca(a);b.enable.call(a.gl,Ka),b.scissor.call(a.gl,0,0,1,1),a.squeezed=!0}}),F.sync.push(()=>{for(let a of na.values())a.drew&&Xa(a,1,1)}),F.end.push(()=>{for(let a of na.values())if(a.squeezed){let b=Ca(a);b[a.scissor?"enable":"disable"].call(a.gl,Ka);let e=a.box??[0,0,a.gl.drawingBufferWidth,a.gl.drawingBufferHeight];b.scissor.call(a.gl,...e),a.squeezed=!1}})}var Ca=a=>ue[a.two?"WebGL2RenderingContext":"WebGLRenderingContext"];function Xa(a,b,e){let{gl:n}=a,c=Ca(a),d=new Uint8Array(b*e*4),t=a.two?me:oe,r=n.getParameter(a.two?36010:36006),i=a.two?a.buffers[za]:null;return c.bindFramebuffer.call(n,t,null),i&&c.bindBuffer.call(n,za,null),c.readPixels.call(n,0,0,b,e,6408,5121,d),i&&c.bindBuffer.call(n,za,i),c.bindFramebuffer.call(n,t,r),d}var Ia=()=>[...na.values()].filter(a=>a.gl.drawingBufferWidth>1&&!a.gl.isContextLost()).sort((a,b)=>b.drew-a.drew||b.gl.drawingBufferWidth*b.gl.drawingBufferHeight-a.gl.drawingBufferWidth*a.gl.drawingBufferHeight)[0];function Va(a,b,e){let n=a.textures.get(b)?.ref.deref(),c=Ca(a);if(!n)return;let d=a.gl.getParameter(32873),t=a.buffers[db];c.bindTexture.call(a.gl,ma,n),a.gl.texParameteri(ma,bb,e),c.bindTexture.call(a.gl,ma,d)}var ra=a=>Object.values(a.faces).reduce((b,e)=>b+e,0)*(a.mips?4/3:1);function ke(a){let b=[...a.textures.values()];return{textures:b.length,textureBytes:b.reduce((e,n)=>e+ra(n),0),others:a.memory.size,otherBytes:[...a.memory.values()].reduce((e,n)=>e+n,0)}}var Sa=new Map,ta=null,Ma=globalThis.CanvasRenderingContext2D?.prototype,Ba={},ib=a=>{let b=Sa.get(a);return b||Sa.set(a,b={ctx:a,drew:!1}),b};function gb(a,b,e,n,c){if(![b,e,n,c].every(Number.isFinite))return!1;let d=a.getTransform(),t=4+(a.shadowBlur||0)*2+a.lineWidth*Math.hypot(d.a,d.b),r=[],i=[];for(let[l,m]of[[b,e],[b+n,e],[b,e+c],[b+n,e+c]])r.push(d.a*l+d.c*m+d.e),i.push(d.b*l+d.d*m+d.f);return Math.max(...r)<-t||Math.min(...r)>a.canvas.width+t||Math.max(...i)<-t||Math.min(...i)>a.canvas.height+t}var qa=new Map;function sb(a,b,e){let n=`${Math.ceil(b)}x${Math.ceil(e)}`,c=qa.get(a);c||qa.set(a,c=new Map);let d=c.get(n);if(!d){d=new OffscreenCanvas(Math.ceil(b),Math.ceil(e));let t=d.getContext("2d");t.imageSmoothingQuality="high",t.drawImage(a,0,0,d.width,d.height),c.set(n,d)}return d}var je=()=>qa.clear();function lb(a,b,e){return function(...n){let c=ib(this),d=D.draws++;c.drew=!0;let{trial:t,list:r}=R;if(!t&&!r)return b.apply(this,n);let i=this.shadowBlur>0&&!/^rgba\\(.*, 0\\)$/.test(this.shadowColor),l=this.filter&&this.filter!=="none",m=e?.(n),f={i:d,kind:a,tris:0,copies:1,key:a,label:"",glow:i,filter:l,pass:0,target:this.canvas.isConnected?0:1};if(f.hidden=!!m&&!l&&gb(this,...m),a==="picture"){let C=n[0],J=n.length>5?n[3]:C.naturalWidth||C.videoWidth||C.width,V=n.length>5?n[4]:C.naturalHeight||C.videoHeight||C.height,K=this.getTransform(),W=m[2]*Math.hypot(K.a,K.b),h=m[3]*Math.hypot(K.c,K.d);if(f.waste=W&&h?J*V/Math.max(1,W*h):1,f.size=`${J}x${V}`,f.shown=`${Math.round(W)}x${Math.round(h)}`,f.source=(C.src??C.id??"").slice(-80),t?.fit&&n.length===5&&f.waste>4&&W>=1&&h>=1)return b.call(this,sb(C,W,h),...m)}if(r&&r.push({...f,from:da()}),t?.skip?.(f)||t?.hidden&&f.hidden){D.skipped++;return}let j=this.shadowBlur,U=this.filter;t?.glow&&i&&(this.shadowBlur=0),t?.filter&&l&&(this.filter="none");let L=b.apply(this,n);return t?.glow&&i&&(this.shadowBlur=j),t?.filter&&l&&(this.filter=U),L}}function Ie(){if(!Ma)return;let a=(b,e,n)=>{for(let c of b)Ma[c]=lb(e,Ba[c]=Ma[c],n)};a(["drawImage"],"picture",b=>b.length===3?[b[1],b[2],b[0].naturalWidth||b[0].videoWidth||b[0].width,b[0].naturalHeight||b[0].videoHeight||b[0].height]:b.length===5?b.slice(1):b.slice(5)),a(["fillRect","strokeRect","clearRect"],"rectangle",b=>b),a(["fill","stroke"],"shape"),a(["fillText","strokeText"],"text"),a(["putImageData"],"raw pixels"),Ba.getImageData=Ma.getImageData,Ma.getImageData=function(...b){if(!R.playing)return Ba.getImageData.apply(this,b);let e=S.now(),n=Ba.getImageData.apply(this,b),c=`getImageData ${da()}`,d=P.stalls.get(c)??{name:"getImageData",n:0,ms:0};return d.n++,d.ms+=S.now()-e,P.stalls.set(c,d),D.stalls++,n},F.begin.push(()=>{for(let b of Sa.values())b.drew=!1}),F.sync.push(()=>{let b=Pa();if(!b?.drew)return;if(!ta){let d=new OffscreenCanvas(1,1).getContext("webgl");if(!d)return;ta=d,d.bindTexture(3553,d.createTexture()),d.bindFramebuffer(36160,d.createFramebuffer())}let e=R.trial,n=R.list,c=R.playing;R.trial=R.list=null,R.playing=!1,ta.texImage2D(3553,0,6408,6408,5121,b.ctx.canvas),ta.framebufferTexture2D(36160,36064,3553,ta.getParameter(32873),0),ta.readPixels(0,0,1,1,6408,5121,new Uint8Array(4)),R.trial=e,R.list=n,R.playing=c})}var Me=()=>{let a=ta?.getExtension("WEBGL_debug_renderer_info");return a?ta.getParameter(a.UNMASKED_RENDERER_WEBGL):""},Ne=a=>a===ta,Pa=()=>[...Sa.values()].filter(a=>a.ctx.canvas.isConnected).sort((a,b)=>b.ctx.canvas.width*b.ctx.canvas.height-a.ctx.canvas.width*a.ctx.canvas.height)[0],xe=a=>{let{width:b,height:e}=a.ctx.canvas,n=new OffscreenCanvas(b,e),c=n.getContext("2d",{willReadFrequently:!0});return c.drawImage(a.ctx.canvas,0,0),c.getImageData(0,0,b,e).data};var ve=globalThis,Na=new WeakMap,Ga=new Set,pe=new WeakMap,xa=new WeakMap,Ha=new Map,fa=null,Qa="",Oe=-1,ob=0,Da=!1,_=(a,b,e)=>{let n=ve[a]?.prototype;n?.[b]&&(n[b]=e(n[b]))},mb=(a,b)=>{let e=pe.get(a);return e||pe.set(a,e=a.label||`${b} ${++ob}`),e};function Ue(){if(!ve.GPUDevice)return;_("GPU","requestAdapter",b=>async function(e){let n=await b.call(this,e),c=n?.info;return c&&(Qa=[c.vendor,c.architecture,c.description].filter(Boolean).join(" ")),n});for(let b of["configure","getCurrentTexture"])_("GPUCanvasContext",b,e=>function(...n){return fa=this.canvas,e.apply(this,n)});_("GPUDevice","createTexture",b=>function(e){let n=b.call(this,e),c=e.size,[d,t,r]=Symbol.iterator in c?[...c,1,1]:[c.width,c.height??1,c.depthOrArrayLayers??1];return Ha.set(n,{bytes:d*t*r*(/bc1|etc2-rgb8unorm|bc4/.test(e.format)?.5:/bc|astc|etc|r8/.test(e.format)?1:/rgba16|rg32/.test(e.format)?8:/rgba32/.test(e.format)?16:4)*(e.sampleCount??1)*((e.mipLevelCount??1)>1?4/3:1),w:d,h:t,label:e.label??"",texture:!0}),n}),_("GPUDevice","createBuffer",b=>function(e){let n=b.call(this,e);return Ha.set(n,{bytes:e.size,label:e.label??""}),n});for(let b of["GPUTexture","GPUBuffer"])_(b,"destroy",e=>function(){return Ha.delete(this),e.call(this)});_("GPUDevice","createRenderPipeline",b=>function(e){let n=S.now(),c=b.call(this,e),d=S.now()-n;return P.shaders++,P.shaderMs+=d,R.playing&&P.hitches.push({frame:X.count,ms:d,what:"shader build",size:"",from:da()}),c}),_("GPUCommandEncoder","beginRenderPass",b=>function(e){let n=b.call(this,e),c=[...e.colorAttachments??[]].some(Boolean);return Na.set(n,{index:++Oe,shadow:!c,label:e.label||(c?"":"depth only"),pipeline:null}),n}),_("GPURenderPassEncoder","setPipeline",b=>function(e){let n=Na.get(this);return n&&n.pipeline!==e&&(n.pipeline=e,D.programs++),b.call(this,e)});let a=(b,e,n)=>_(b,e,c=>function(...d){let t=Na.get(this);if(!t)return c.apply(this,d);Da=!0;let r=D.draws++,i=d[1]??1,l=n?d[0]/3:0;if(D.triangles+=l*i,i>1&&(D.copies+=i),R.trial||R.list){let m=R.who??{key:mb(t.pipeline??this,"pipeline"),label:""},f={i:r,tris:l*i,copies:i,pass:t.index,target:t.index,passLabel:t.label,shadow:t.shadow,key:m.key,label:m.label,textures:[]};if(R.list?.push(f),R.trial?.skip?.(f)){D.skipped++;return}}return c.apply(this,d)});a("GPURenderPassEncoder","draw",!0),a("GPURenderPassEncoder","drawIndexed",!0),a("GPURenderPassEncoder","drawIndirect"),a("GPURenderPassEncoder","drawIndexedIndirect");for(let b of["draw","drawIndexed"])_("GPURenderBundleEncoder",b,e=>function(...n){let c=xa.get(this)??{draws:0,tris:0};return c.draws++,c.tris+=n[0]/3*(n[1]??1),xa.set(this,c),e.apply(this,n)});_("GPURenderBundleEncoder","finish",b=>function(e){let n=b.call(this,e);return xa.set(n,xa.get(this)),n}),_("GPURenderPassEncoder","executeBundles",b=>function(e){Da=!0;for(let n of e){let c=xa.get(n);c&&(D.draws+=c.draws,D.triangles+=c.tris)}if(!R.trial?.skip?.({i:-1,bundle:!0,tris:0,key:"bundle",pass:Na.get(this)?.index,shadow:Na.get(this)?.shadow}))return b.call(this,e)}),_("GPUQueue","submit",b=>function(e){return Ga.add(this),b.call(this,e)});for(let b of["writeBuffer","writeTexture","copyExternalImageToTexture"])_("GPUQueue",b,e=>function(...n){return D.uploads++,e.apply(this,n)});F.begin.push(()=>{Oe=-1,Da=!1}),F.sync.push(()=>Da&&Ga.size?Promise.all([...Ga].map(b=>b.onSubmittedWorkDone())):null)}var Re=()=>{let a=0,b=0,e=0,n=0;for(let c of Ha.values())c.texture?(a++,b+=c.bytes):(e++,n+=c.bytes);return{textures:a,textureBytes:b,others:e,otherBytes:n}};function Ee(){let a=new OffscreenCanvas(fa.width,fa.height),b=a.getContext("2d",{willReadFrequently:!0});return b.drawImage(fa,0,0),b.getImageData(0,0,a.width,a.height).data}var Y={version:"",scenes:new Set,renderers:new Set,scene:null,camera:null,calls:[],deep:0},ga=a=>{let b=a;for(let e=0;b&&e<4;e++,b=b.parent)if(b.name)return b===a?b.name:`${a.type} in ${b.name}`;return a.geometry?.name||`${a.type} (${a.geometry?.type??"?"})`},Ce=new WeakMap,ub=0,ia=a=>{let b=Ce.get(a);return b||Ce.set(a,b=++ub),b};function De(){let a=globalThis.__THREE_DEVTOOLS__??=new EventTarget;a.addEventListener("register",b=>{Y.version=b.detail.revision}),a.addEventListener("observe",b=>{let e=b.detail;if(e.isScene)Y.scenes.add(e);else if(e.isWebGLRenderer||e.isWebGPURenderer||e.isRenderer){Y.renderers.add(e);let n=e.renderBufferDirect,c=e.render,d=e.shadowMap?.render;n&&(e.renderBufferDirect=function(t,r,i,l,m,f){let j=R.who;(R.trial||R.list)&&(R.who={key:`${ia(i)}/${ia(l)}`,label:ga(m)});try{return n.call(this,t,r,i,l,m,f)}finally{R.who=j}}),e.render=function(t,r,...i){(t?.isScene&&!r?.isOrthographicCamera||!Y.scene)&&(Y.scene=t,Y.camera=r,Y.renderer=e),Y.deep||Y.calls.push([e,this.getRenderTarget?.()??null,t,r]),Y.deep++;try{return c.call(this,t,r,...i)}finally{Y.deep--}},d&&(e.shadowMap.render=function(...t){R.shadow=!0;try{return d.apply(this,t)}finally{R.shadow=!1}})}})}function He(){let a=Y.calls.slice();return a.length?()=>{for(let[b,e,n,c]of a)b.setRenderTarget?.(e),b.render(n,c);a.at(-1)[0].setRenderTarget?.(null)}:null}var sa=()=>{let a=[];return Y.scene?.traverseVisible(b=>{b.isMesh&&b.geometry?.attributes?.position&&a.push(b)}),a},Be=new WeakMap;function yb(a){let b=Be.get(a);if(b)return b;let e=2166136261,n=c=>{let d=new Uint8Array(c.buffer,c.byteOffset,c.byteLength),t=Math.max(1,d.length>>14);for(let r=0;r<d.length;r+=t)e=Math.imul(e^d[r],16777619)};for(let c of Object.keys(a.attributes).sort()){let d=a.attributes[c];if(d.isInterleavedBufferAttribute||!d.array)return`one ${ia(a)}`;n(d.array)}return a.index&&n(a.index.array),Be.set(a,b=`${Object.keys(a.attributes).sort()}|${a.attributes.position.count}|${a.index?.count}|${a.drawRange.start}|${a.drawRange.count}|${e}`),b}function Le(a){if(Array.isArray(a))return`list ${ia(a)}`;let b=[a.type];for(let e in a){if(/^(uuid|name|id|version|userData|_.*)$/.test(e))continue;let n=a[e];n==null||typeof n=="function"||b.push(e+":"+(typeof n!="object"?n:n.isTexture?`t${ia(n.source??n)}${n.repeat?.x},${n.repeat?.y},${n.offset?.x},${n.offset?.y},${n.wrapS},${n.colorSpace}`:n.isColor?n.getHex():n.toArray?n.toArray():e==="uniforms"?ia(n):JSON.stringify(n,(c,d)=>typeof d=="object"&&d?.isTexture?ia(d):d)))}return a.onBeforeCompile&&!/^onBeforeCompile\\(\\s*\\/?/.test(String(a.onBeforeCompile))&&b.push(String(a.onBeforeCompile)),b.join("|")}var We=a=>!a.isSkinnedMesh&&!a.isInstancedMesh&&!a.isBatchedMesh&&!a.morphTargetInfluences?.length&&!Array.isArray(a.material)&&a.children.every(b=>!b.isLight),Te=a=>a.matrixWorld.elements.join(),ua=new Map;function Je(){for(let a of sa())ua.has(a)||ua.set(a,{at:Te(a),moved:!1})}function Fe(){for(let[a,b]of ua)!b.moved&&Te(a)!==b.at&&(b.moved=!0)}function kb(a){let b=new Map;for(let e of sa())if(We(e)){let n=`${yb(e.geometry)}#${Le(e.material)}#${e.castShadow}${e.receiveShadow}${e.renderOrder}${e.layers.mask}`;b.set(n,[...b.get(n)??[],e])}return[...b.values()].filter(e=>e.length>=a).sort((e,n)=>n.length-e.length)}var Za=a=>new Set(a).size,$a=(a,b)=>{let e=Object.getPrototypeOf(a);for(;e&&!Object.hasOwn(e,b);)e=Object.getPrototypeOf(e);return e?.constructor},_a=a=>{for(let b of[a?.index,...Object.values(a?.attributes??{})]){let e=b&&$a(b,"setUsage");if(e&&b.array)return e}for(let b of sa())if(b.geometry!==a&&b.geometry.index)return $a(b.geometry.index,"setUsage")};function Ye(a,b){let e=Object.getPrototypeOf(a);for(;!Object.hasOwn(Object.getPrototypeOf(e),"traverseVisible");)e=Object.getPrototypeOf(e);let n=new e.constructor(b,a.material);return Object.assign(n,{frustumCulled:!1,castShadow:a.castShadow,receiveShadow:a.receiveShadow,renderOrder:a.renderOrder,matrixAutoUpdate:!1,name:`ferret ${ga(a)}`}),n.layers.mask=a.layers.mask,n}function wb(a){let b=new Float32Array(a.length*16);a.forEach((n,c)=>{n.updateWorldMatrix(!0,!1),n.matrixWorld.toArray(b,c*16)});let e=new(_a(a[0].geometry))(b,16);return e.isInstancedBufferAttribute=!0,e.meshPerAttribute=1,Object.assign(Ye(a[0],a[0].geometry),{isInstancedMesh:!0,instanceMatrix:e,instanceColor:null,morphTexture:null,previousInstanceMatrix:null,count:a.length,boundingBox:null,boundingSphere:null,computeBoundingSphere(){let n=this.geometry;n.boundingSphere||n.computeBoundingSphere(),this.boundingSphere=n.boundingSphere.clone(),this.boundingSphere.radius=1e6}})}function jb(a){let b=a[0].geometry,e=Object.keys(b.attributes),n=new($a(b,"setAttribute")),c=_a(b),d=a.reduce((j,U)=>j+U.geometry.attributes.position.count,0),t=new Uint32Array(a.reduce((j,U)=>j+(U.geometry.index?.count??U.geometry.attributes.position.count),0)),r={};for(let j of e)r[j]=new Float32Array(d*b.attributes[j].itemSize);let i=0,l=0,m=a[0].position.clone(),f=a[0].matrixWorld.clone();for(let j of a){j.updateWorldMatrix(!0,!1);let U=j.geometry.attributes,L=U.position.count;f.copy(j.matrixWorld).invert().transpose();for(let C of e)for(let J=0;J<L;J++){let V=U[C],K=V.itemSize;if(C==="position")m.fromBufferAttribute(V,J).applyMatrix4(j.matrixWorld),m.toArray(r[C],(i+J)*3);else if(C==="normal"||C==="tangent")m.fromBufferAttribute(V,J).transformDirection(C==="normal"?f:j.matrixWorld),m.toArray(r[C],(i+J)*K),K===4&&(r[C][(i+J)*4+3]=V.getW(J));else for(let W=0;W<K;W++)r[C][(i+J)*K+W]=V.getComponent(J,W)}if(j.geometry.index)for(let C=0;C<j.geometry.index.count;C++)t[l++]=i+j.geometry.index.getX(C);else for(let C=0;C<L;C++)t[l++]=i+C;i+=L}for(let j of e)n.setAttribute(j,new c(r[j],b.attributes[j].itemSize));return n.setIndex(new c(t,1)),n}var Se=(a,b,e)=>({begin(){for(let n of b)n.ferretMask=n.layers.mask,n.layers.mask=0;for(let n of e)a.add(n)},end(){for(let n of b)n.layers.mask=n.ferretMask,delete n.ferretMask;for(let n of e)a.remove(n)}});function Ke(){let a=[],{scene:b,renderer:e}=Y;if(!b)return a;let n=kb(6),c=new Set;if(n.length&&!e.isWebGPURenderer){let l=n.slice(0,40);l.flat().forEach(f=>c.add(f));let m=null;a.push({id:"instancing",kind:"cure",title:"Draw repeated objects with one InstancedMesh each",what:l.slice(0,8).map(f=>({name:ga(f[0]),objects:f.length,geometries:Za(f.map(j=>j.geometry)),materials:Za(f.map(j=>j.material)),moving:f.filter(j=>ua.get(j)?.moved).length})),objects:l.flat().length,into:l.length,settle:3,begin(){m??=l.map(wb),this.x=Se(b,l.flat(),m),this.x.begin()},end(){this.x.end()},done(){m?.forEach(f=>f.dispatchEvent({type:"dispose"}))}})}if(!e.isWebGPURenderer){let l=new Map;for(let f of sa())if(We(f)&&!c.has(f)&&!ua.get(f)?.moved&&!f.material.transparent&&Object.values(f.geometry.attributes).every(j=>j.array||j.data)&&f.geometry.attributes.position.count<6e4&&f.matrixWorld.determinant()>0&&f.geometry.drawRange.count===1/0){let j=`${Le(f.material)}#${Object.entries(f.geometry.attributes).map(([U,L])=>U+L.itemSize+L.normalized)}#${f.castShadow}${f.receiveShadow}${f.renderOrder}${f.layers.mask}`;l.set(j,[...l.get(j)??[],f])}let m=[...l.values()].filter(f=>f.length>3).sort((f,j)=>j.length-f.length).slice(0,30);if(m.length){let f=null;a.push({id:"merging",kind:"cure",title:"Join standing objects that share a material",what:m.slice(0,8).map(j=>({name:ga(j[0]),objects:j.length,materials:Za(j.map(U=>U.material))})),objects:m.flat().length,into:m.length,settle:3,begin(){f??=m.map(j=>Ye(j[0],jb(j))),this.x=Se(b,m.flat(),f),this.x.begin()},end(){this.x.end()},done(){f?.forEach(j=>j.geometry.dispose())}})}}let d=[];b.traverseVisible(l=>{l.isLight&&d.push(l)});let t=e.shadowMap,r=d.filter(l=>l.castShadow);if(t?.enabled&&t.autoUpdate&&r.length){let l=sa().filter(f=>f.castShadow),m=l.filter(f=>ua.get(f)?.moved||f.isSkinnedMesh);a.push({id:"still-shadows",kind:"cure",title:"Redraw shadows only when something moves",assume:m.length?"moving":"still",what:[{lights:r.length,sizes:r.map(f=>`${f.shadow.mapSize.x}x${f.shadow.mapSize.y}`).join(", "),casters:l.length,moving:m.length,movers:m.slice(0,5).map(ga).join(", ")}],settle:2,begin(){t.autoUpdate=!1},end(){t.autoUpdate=!0}})}let i=d.filter(l=>l.isPointLight||l.isSpotLight);return i.length>1&&a.push({id:"small-lights",kind:"cost",title:`${i.length} point and spot lights`,what:[{lights:i.length}],settle:4,begin(){i.forEach(l=>{l.visible=!1})},end(){i.forEach(l=>{l.visible=!0})}}),a}function Xe(a,b=8){let e=new Map;for(let n of sa()){let c=n.geometry,d=(c.index?.count??0)/3;if(d<3e3||!c.attributes.position.array||c.attributes.position.isInterleavedBufferAttribute&&!c.attributes.position.data||c.drawRange.count!==1/0||c.groups.length>1)continue;let t=e.get(c)??{g:c,n:d,copies:0,name:ga(n)};t.copies+=n.isInstancedMesh?n.count:1,e.set(c,t)}return[...e.values()].sort((n,c)=>c.n*c.copies-n.n*n.copies).slice(0,b).map(({g:n,n:c,copies:d,name:t})=>{let r=n.index,i=n.attributes.position,l=i.count,m=null,f=j=>{if(!m){m=new Float32Array(l*3);for(let L=0;L<l;L++)m[L*3]=i.getX(L),m[L*3+1]=i.getY(L),m[L*3+2]=i.getZ(L)}let[U]=a.simplify(new Uint32Array(r.array),m,3,Math.floor(c*j)*3,1);return new(_a(n))(l>65535?U:new Uint16Array(U),1)};return{name:t,triangles:c,copies:d,use(j){return n.index=j===1?r:f(j),n.index.count/3}}})}function Ve(a){let b=new Map,e=Y.renderer?.properties;if(!e)return b;for(let n of sa())for(let c of[].concat(n.material))for(let d in c){let t=c[d];if(t?.isTexture){let r=e.get(t)?.__webglTexture;if(r&&!b.has(a(r))){let i=t.image?.currentSrc||t.image?.src||"";b.set(a(r),`${t.name||(i.startsWith("blob:")||i.startsWith("data:")?"":i.split("/").pop())||`${d} of ${c.name||ga(n)}`}`)}}}return b}var qe=()=>{let a=0,b=0;return Y.scene?.traverse(e=>{a++,e.isMesh&&b++}),Y.version?{version:Y.version,objects:a,meshes:b,pixelRatio:Y.renderer?.getPixelRatio?.()??0}:null};function la(a,b,e,n){let c=e>>1,d=n>>1,t=16,r=Math.ceil(c/t),i=new Float32Array(r*Math.ceil(d/t)),l=new Uint16Array(i.length),m=0;for(let U=0;U<d;U++)for(let L=0;L<c;L++){let C=(U*2*e+L*2)*4,J=C+e*4,V=0;for(let W=0;W<3;W++){let h=Math.abs(a[C+W]+a[C+4+W]+a[J+W]+a[J+4+W]-b[C+W]-b[C+4+W]-b[J+W]-b[J+4+W])/4;h>V&&(V=h)}V>12&&m++;let K=Math.floor(U/t)*r+Math.floor(L/t);i[K]+=V,l[K]++}let f=0,j=0;for(let U=0;U<i.length;U++)l[U]>60&&i[U]/l[U]>f&&(f=i[U]/l[U],j=U);return{changed:m/(c*d||1),worst:f,x:(j%r+.5)*t*2,y:(Math.floor(j/r)+.5)*t*2}}var ya=(a,b={changed:0,worst:0})=>a.worst<=Math.max(6,b.worst*1.3+2)&&a.changed<=b.changed+.0015;var La=(function(){var a="b9H79Tebbbe;veC9Geueu9Geub9Gbb9Gsuuuuuuuuuuuu99uueu9Gvuuuuub9Gruuuuuuub9Gouuuuuue999Gvuuuuueu9Gzuuuuuuuuuuu99uuuub9Gquuuuuuu99uueu9GPuuuuuuuuuuu99uueu9Gquuuuuuuu99ueu9Gruuuuuu99eu9Gwuuuuuu99ueu9Giuuue999GDuuuuuuuuueu9Gkuuuuuuuu99uub9Gluuuueu9Gluuuub9Giuuueui3EdilvorlwDiqkrxmPszdHObAAbeAlve9Weiiviebeoweuecj:Gdkr:Sdmo9TW9T9VV95dbH9F9F939H79T9F9J9H229F9Jt9VV7bbz9TW79O9V9Wt9F79P9T9W29P9M95bw8E9TW79O9V9Wt9F79P9T9W29P9M959x9Pt9OcttV9P9I91tW7bD8A9TW79O9V9Wt9F79P9T9W29P9M959x9Pt9O9v9W9K9HtWbqQ9TW79O9V9Wt9F79P9T9W29P9M959t29V9W9W95bkX9TW79O9V9Wt9F79P9T9W29P9M959qV919UWbmQ9TW79O9V9Wt9F79P9T9W29P9M959q9V9P9Ut7bPX9TW79O9V9Wt9F79P9T9W29P9M959t9J9H2WbsP9TW79O9V9Wt9FVW9TW79Obza9TW79O9V9Wt9F9V9Wt9P9T9P96W9wWVtW94SWt9J9O9sW9T9H9WbA59TW79O9V9Wt9F9NW9UWV9HtW9q9V79Pt9P9V9U9sW9T9H9WbCl79IV9RbXDwebcekdKYq:p:1dElbzOk:Q:tekYue99iuQ99eui99Due99xue9:w998Jjjjjbcj;sb9Rgs8Kjjjjbcbhzasc:Cefcbc;Kbz:xjjjb8AdnabaeSmbabaeadcdtz:wjjjb8AkdnamcdGTmbalcrfci4cbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egecdtfaHBdbasaecefBd;8ecbhlcbhednadTmbabheadhOinaHaeydbci4fcb86bbaeclfheaOcufgOmbkcbhlabheadhOinaHaeydbgAci4fgCaCRbbgCceaAcrGgAtV86bbaCcu7aA4ceGalfhlaeclfheaOcufgOmbkcualcdtalcFFFFi0Ehekaecbyd;y:L:cjbHjjjjbbhzasc:Cefasyd;8egecdtfazBdbasaecefBd;8ealcd4alfhOcehHinaHgecethHaeaO6mbkcbhXcuaecdtgOaecFFFFi0Ecbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egAcdtfaHBdbasaAcefBd;8eaHcFeaOz:xjjjbhQdnadTmbaecufhLcbhKindndnaQabaKcdtfgYydbgAc:v;t;h;Ev2aLGgOcdtfgCydbgHcuSmbceheinazaHcdtfydbaASmdaOaefhHaecefheaQaHaLGgOcdtfgCydbgHcu9hmbkkazaXcdtfaABdbaCaXBdbaXhHaXcefhXkaYaHBdbaKcefgKad9hmbkkaQcbyd;C:L:cjbH:bjjjbbasasyd;8ecufBd;8ekcbh8AcualcefgecdtaecFFFFi0Ecbyd;y:L:cjbHjjjjbbhKasc:Cefasyd;8egecdtfaKBdbasaKBdNeasaecefBd;8ecuadcitadcFFFFe0Ecbyd;y:L:cjbHjjjjbbhEasc:Cefasyd;8egecdtfaEBdbasaEBd:yeasaecefBd;8eascNefabadalcbz:cjjjbcualcdtgealcFFFFi0Eg3cbyd;y:L:cjbHjjjjbbhHasc:Cefasyd;8egOcdtfaHBdbasaOcefBd;8ea3cbyd;y:L:cjbHjjjjbbhXasc:Cefasyd;8egOcdtfaXBdbasaOcefBd;8eaHaXaialavazasc:Cefz:djjjbalcbyd;y:L:cjbHjjjjbbh5asc:Cefasyd;8egOcdtfa5BdbasaOcefBd;8ea3cbyd;y:L:cjbHjjjjbbhOasc:Cefasyd;8egAcdtfaOBdbasaAcefBd;8ea3cbyd;y:L:cjbHjjjjbbhAasc:Cefasyd;8egCcdtfaABdbasaCcefBd;8eaOcFeaez:xjjjbh8EaAcFeaez:xjjjbh8FdnalTmbindnaKa8AgAcefg8AcdtfydbgCaKaAcdtgefydbgOSmbaCaO9RhYaEaOcitfhaa8Faefhha8EaefhLcbhCindndnaaaCcitfydbgQaA9hmbaLaABdbahaABdbxekdnaKaQcdtggfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheinaeydbaASmdaecwfheaOcufgOmbkka8FagfgeaAaQaeydbcuSEBdbaLaQaAaLydbcuSEBdbkaCcefgCaY9hmbkka8Aal9hmbkaHhOaXhAa8EhQa8FhCcbheindndnaeaOydbgL9hmbdnaeaAydbgL9hmbaQydbhLdnaCydbgYcu9hmbaLcu9hmba5aefcb86bbxikdnaYcuSmbaLcuSmbaeaYSmbaHaYcdtfydbaHaLcdtfydb9hmba5aefcd86bbxika5aefhadnaeaYSmbaeaLSmbaace86bbxikaacv86bbxdkdnaeaXaLcdtgYfydb9hmbdnaCydbgacuSmbaeaaSmbaQydbggcuSmbaeagSmba8FaYfydbghcuSmbahaLSmba8EaYfydbgYcuSmbaYaLSmbaHaacdtfydbgLaHaYcdtfydb9hmbaLaHagcdtfydbgYSmbaYaHahcdtfydb9hmba5aefcd86bbxika5aefcv86bbxdka5aefcv86bbxeka5aefa5aLfRbb86bbkaOclfhOaAclfhAaQclfhQaCclfhCalaecefge9hmbkdnamcaGTmbcbh8Jindndna5a8Jfg8KRbbg8Lc9:fPlbeebekdndndnaHa8Jcdtfydbgea8J9hmbcbhYcbh8MaqTmednazTmbcbh8Ma8JheinaqazaecdtgefydbfRbbce4a8MVceGh8MaXaefydbgea8J9hmbxikkcbh8Ma8JheinaqaefRbbce4a8MVceGh8MaXaecdtfydbgea8J9hmbxdkka5aefRbbhexeka8JheindnaKaecdtg8AfgeclfydbgOaeydbgeSmbaOae9RhgaEaecitfhhaHa8AfhacbhLinahaLcitfydbgQhednindnaKaecdtgCfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheaaydbhAdninaHaeydbcdtfydbaASmeaecwfheaOcufgOTmdxbkkcbhexdkaXaCfydbgeaQ9hmbkcehekaYaeVhYaLcefgLag9hmbkkaXa8Afydbgea8J9hmbka8LclciaYceGEa8MEheka8Kae86bbka8Jcefg8Jal9hmbkkdnaqTmbdndnazTmbazheaHhOalhAindnaqaeydbfRbbceGTmba5aOydbfcv86bbkaeclfheaOclfhOaAcufgAmbxdkkaqheaHhOalhAindnaeRbbceGTmba5aOydbfcv86bbkaecefheaOclfhOaAcufgAmbkkaHhealhAa5hOindna5aeydbfRbbcv9hmbaOcv86bbkaeclfheaOcefhOaAcufgAmbkkamceGTmba5healhOindndnaeRbbcufPlbeebekaecv86bbkaecefheaOcufgOmbkkcbh8Ncualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbh8Kasc:Cefasyd;8egecdtfa8KBdbasaecefBd;8eascbBd:qeas9cb83i1ea8Kaialavazasc1efz:ejjjbhydndnaDmbcbh8PcbhaxekcbhaawhecbhOindnaeIdbJbbbb9ETmbasaacdtfaOBdbaacefhakaeclfheaDaOcefgO9hmbkcuaaal2gecdtaecFFFFi0Ecbyd;y:L:cjbHjjjjbbh8Pasc:Cefasyd;8egecdtfa8PBdbasaecefBd;8ealTmbdnaambcbhaxekarcd4hgdnazTmbaacdthhcbhLa8PhYinaoazaLcdtfydbag2cdtfhQasheaYhOaahAinaOaQaeydbcdtgCfIdbawaCfIdbNUdbaeclfheaOclfhOaAcufgAmbkaYahfhYaLcefgLal9hmbxdkkaacdthhcbhLa8PhYinaoaLag2cdtfhQasheaYhOaahAinaOaQaeydbcdtgCfIdbawaCfIdbNUdbaeclfheaOclfhOaAcufgAmbkaYahfhYaLcefgLal9hmbkkcualc8S2gOalc;D;O;f8U0EgCcbyd;y:L:cjbHjjjjbbheasc:Cefasyd;8egAcdtfaeBdbasaAcefBd;8eaecbaOz:xjjjbhIcbh8RcbhgdnaaTmbcbh8NaCcbyd;y:L:cjbHjjjjbbhgasc:Cefasyd;8egecdtfagBdbasaecefBd;8eagcbaOz:xjjjb8Acuaaal2gecltgOaecFFFFb0Ecbyd;y:L:cjbHjjjjbbh8Rasc:Cefasyd;8egecdtfa8RBdbasaecefBd;8ea8RcbaOz:xjjjb8AamcjjjjdGTmbcualcltgealcFFFFb0Ecbyd;y:L:cjbHjjjjbbh8Nasc:Cefasyd;8egOcdtfa8NBdbasaOcefBd;8ea8Ncbaez:xjjjb8AkdnadTmbcbhQabhOina8KaOclfydbgLcx2fgeIdba8KaOydbgYcx2fgAIdbg8S:tgRa8KaOcwfydbghcx2fgCIdlaAIdlg8U:tg8VNaeIdla8U:tg8WaCIdba8S:tg8XN:tg8Ya8YNa8WaCIdwaAIdwg8Z:tg80NaeIdwa8Z:tg8Wa8VN:tg81a81Na8Wa8XNaRa80N:tg80a80NMMg8V:rhBa8Yh8Xa80h8Wa81hRdna8VJbbbb9EgATmba8YaB:vh8Xa80aB:vh8Wa81aB:vhRkaIaHaYcdtfydbgCc8S2fgeaRaB:rg8VaRNNg83aeIdbMUdbaea8Wa8Va8WNgUNg85aeIdlMUdlaea8Xa8Va8XNg86Ng87aeIdwMUdwaeaRaUNgUaeIdxMUdxaea86aRNg88aeIdzMUdzaea8Wa86Ng89aeIdCMUdCaeaRa8Va8Xa8ZNaRa8SNa8Ua8WNMM:mg8:Ng86NgRaeIdKMUdKaea8Wa86Ng8WaeId3MUd3aea8Xa86Ng8XaeIdaMUdaaea86a8:Ng86aeId8KMUd8Kaea8VaeIdyMUdyaIaHaLcdtfydbgLc8S2fgea83aeIdbMUdbaea85aeIdlMUdlaea87aeIdwMUdwaeaUaeIdxMUdxaea88aeIdzMUdzaea89aeIdCMUdCaeaRaeIdKMUdKaea8WaeId3MUd3aea8XaeIdaMUdaaea86aeId8KMUd8Kaea8VaeIdyMUdyaIaHahcdtfydbgYc8S2fgea83aeIdbMUdbaea85aeIdlMUdlaea87aeIdwMUdwaeaUaeIdxMUdxaea88aeIdzMUdzaea89aeIdCMUdCaeaRaeIdKMUdKaea8WaeId3MUd3aea8XaeIdaMUdaaea86aeId8KMUd8Kaea8VaeIdyMUdydna8NTmbdnaATmba8YaB:vh8Ya80aB:vh80a81aB:vh81ka8NaCcltfgeaBJbbbZNgRa80Ng8VaeIdlMUdlaeaRa8YNg8WaeIdwMUdwaeaRa81Ng8XaeIdbMUdbaeaRa8S:ma81Na8Ua80N:ta8Za8YN:tNgRaeIdxMUdxa8NaLcltfgea8VaeIdlMUdlaea8WaeIdwMUdwaea8XaeIdbMUdbaeaRaeIdxMUdxa8NaYcltfgea8VaeIdlMUdlaea8WaeIdwMUdwaea8XaeIdbMUdbaeaRaeIdxMUdxkaOcxfhOaQcifgQad6mbkkdnalTmbJq;x8J88J;n;m;m89J:v:;;w8ZamczGEamc;abGEh80cbhOaHhCazhQaIhea8KhAindnaOaCydb9hmbaOhLdnazTmbaQydbhLka80hRdnaqTmbJbbjZa80aqaLfRbbclGEhRkaecxfgLaLIdbJbbbbMUdbaeczfgLaLIdbJbbbbMUdbaecCfgLaLIdbJbbbbMUdbaeaRaecyfgLIdbg8YNgRaeIdbMUdbaeclfgYaRaYIdbMUdbaecwfgYaRaYIdbMUdbaecKfgYaYIdbaAIdbg8WaRN:tUdbaAcwfIdbh8Vaec3fgYaYIdbaRaAclfIdbg8XN:tUdbaecafgYaYIdbaRa8VN:tUdbaec8KfgYIdbh81aLa8YaRMUdbaYa81aRa8Va8VNa8Wa8WNa8Xa8XNMMNMUdbkaCclfhCaQclfhQaec8SfheaAcxfhAalaOcefgO9hmbkkdnadTmbcbh8AabhLinaba8AcdtfhYcbheindna5aLaefydbgCfRbbgOTmba5aYaec:G:G:cjbfydbcdtfydbgQfRbbcFeGgATmbdnaOclSghmbaOci6mbaAclSmbaAcd0mekdnaOcd0mba8EaCcdtfydbaQ9hmekdnaAcd0mba8FaQcdtfydbaC9hmekdndnahmbaAcl9hmekaOciSmeaAciSmekJbbbZJbbbZJbbacaAcdSEaOcdSEhUdna8KaYaec:K:G:cjbfydbcdtfydbcx2fgOIdwa8KaCcx2fgAIdwg86:tg8Sa8KaQcx2fghIdwa86:tg8Xa8XNahIdbaAIdbg8U:tg80a80NahIdlaAIdlg8Z:tg8Va8VNMMg81Na8Xa8Sa8XNaOIdba8U:tg83a80Na8VaOIdla8Z:tg85NMMg8WN:tg8Ya8YNa83a81Na80a8WN:tgRaRNa85a81Na8Va8WN:tg8Wa8WNMMgBJbbbb9ETmba8YaB:rgB:vh8Ya8WaB:vh8WaRaB:vhRkaUa81:rNgBa8Ya86NaRa8UNa8Za8WNMM:mg81Ng87a81Nh88a80a85Na8Va83N:tg81a81Na8Va8SNa8Xa85N:tg8Va8VNa8Xa83Na80a8SN:tg8Xa8XNMMg83:rh80a8Ya87Nh85a8Wa87Nh89aRa87Nh87a8WaBa8YNg8SNh8:a8SaRNhZaRaBa8WNgnNhca8Ya8SNh8Ya8WanNh8WaRaBaRNNh8Sdna83Jbbbb9ETmba81a80:vh81a8Xa80:vh8Xa8Va80:vh8VkaIaHaCcdtfydbc8S2fgOaOIdba8Sa8VaUa80:rNgRa8VNNMg80MUdbaOa8Wa8XaRa8XNg8SNMg83aOIdlMUdlaOa8Ya81aRa81Ng8WNMg8YaOIdwMUdwaOaca8Va8SNMg8SaOIdxMUdxaOaZa8Wa8VNMgUaOIdzMUdzaOa8:a8Xa8WNMg8WaOIdCMUdCaOa87a8VaRa81a86Na8Va8UNa8Za8XNMMg86:mNgRNMg8VaOIdKMUdKaOa89a8XaRNMg8XaOId3MUd3aOa85a81aRNMg81aOIdaMUdaaOa88a86aRN:tgRaOId8KMUd8KaOaBaOIdyMUdyaIaHaQcdtfydbc8S2fgOa80aOIdbMUdbaOa83aOIdlMUdlaOa8YaOIdwMUdwaOa8SaOIdxMUdxaOaUaOIdzMUdzaOa8WaOIdCMUdCaOa8VaOIdKMUdKaOa8XaOId3MUd3aOa81aOIdaMUdaaOaRaOId8KMUd8KaOaBaOIdyMUdykaeclfgecx9hmbkaLcxfhLa8Acifg8Aad6mbkkdnamcjeGTmbalTmbcbh9cindnaKa9cgecdtgOfydbghaKaecefg9ccdtfydbg8M9pmba8Kaecx2fhDaIaHaOfydbgCc8S2fh8AindnaHaEahcitfgeydbgLcdtfydbg8JaC0mbaeydlh8LcuhAaLheindnaKaecdtgYfgeclfydbgOaeydbgeSmbaOae9RhOaEaecitfheindnaHaeydbcdtfydbaC9hmbaAcu9hhQaLhAaQmbaeclfydbhAkaecwfheaOcufgOmbkkaXaYfydbgeaL9hmbkaAaLSmbaAcuSmba8KaLcx2fgeIdbaDIdbg81:tgRa8Ka8Lcx2fgOIdlaDIdlg80:tg8XNaeIdla80:tg8VaOIdba81:tg8YN:tg86a8KaAcx2fgAIdba81:tg8Za8VNaAIdla80:tg83aRN:tg8SNa8VaOIdwaDIdwgB:tg8UNaeIdwaB:tg8Wa8XN:tg85a83a8WNaAIdwaB:tg87a8VN:tgUNa8Wa8YNaRa8UN:tg88a87aRNa8Za8WN:tg89NMMa86a86Na85a85Na88a88NMM:rJ:A:z9z:;Na8Sa8SNaUaUNa89a89NMM:rN9Gmbdna8Ua8Wa8WNaRaRNa8Va8VNMMg8SNa8Wa8Ua8WNa8YaRNa8Va8XNMMg86N:tg8Ua8UNa8Ya8SNaRa86N:tg8Ya8YNa8Xa8SNa8Va86N:tg86a86NMMg8XJbbbb9ETmba8Ua8X:rg8X:vh8Ua86a8X:vh86a8Ya8X:vh8Yka8S:rg8Xa8UaBNa8Ya81Na80a86NMM:mgUNg85aUNhUa8Ua85Nh88a86a85Nh89a8Ya85Nh8:a86a8Xa8UNg85NhZa85a8YNhna8Ya8Xa86NgcNhJa8Ua85Nh8Ua86acNh86a8Ya8Xa8YNNh85dna87a8SNa8Wa87a8WNa8ZaRNa8Va83NMMg8YN:tg8Wa8WNa8Za8SNaRa8YN:tgRaRNa83a8SNa8Va8YN:tg8Va8VNMMg8YJbbbb9ETmba8Wa8Y:rg8Y:vh8Wa8Va8Y:vh8VaRa8Y:vhRka8Aa8AIdba85aRa8XaRNNMg8SMUdba8Aa86a8Va8Xa8VNg8ZNMg86a8AIdlMUdla8Aa8Ua8Wa8Xa8WNg8YNMg8Ua8AIdwMUdwa8AaJaRa8ZNMg8Za8AIdxMUdxa8Aana8YaRNMg83a8AIdzMUdza8AaZa8Va8YNMg85a8AIdCMUdCa8Aa8:aRa8Xa8WaBNaRa81Na80a8VNMMg81:mNg8YNMgRa8AIdKMUdKa8Aa89a8Va8YNMg8Va8AId3MUd3a8Aa88a8Wa8YNMg8Wa8AIdaMUdaa8AaUa81a8YN:tg8Ya8AId8KMUd8Ka8Aa8Xa8XMg8Xa8AIdyMUdyaIa8Jc8S2fgea8SaeIdbMUdbaea86aeIdlMUdlaea8UaeIdwMUdwaea8ZaeIdxMUdxaea83aeIdzMUdzaea85aeIdCMUdCaeaRaeIdKMUdKaea8VaeId3MUd3aea8WaeIdaMUdaaea8YaeId8KMUd8Kaea8XaeIdyMUdykahcefgha8M9hmbkka9cal9hmbkkdnadTmbaaTmbcbhYinJbbbbh80a8KabaYcdtfgeclfydbgLcx2fgOIdwa8Kaeydbghcx2fgAIdwg8Z:tg8Va8VNaOIdbaAIdbg83:tg8Wa8WNaOIdlaAIdlg85:tg8Xa8XNMMg8Sa8Kaecwfydbg8Acx2fgeIdwa8Z:tg8YNa8Va8YNa8WaeIdba83:tg81Na8XaeIdla85:tgBNMMgRa8VN:tJbbbbJbbjZa8Sa8Ya8YNa81a81NaBaBNMMg8UNaRaRN:tg86:va86Jbbbb9BEg86Nh88a8Ua8VNaRa8YN:ta86Nh89a8SaBNaRa8XN:ta86Nh8:a8Ua8XNaRaBN:ta86NhZa8Sa81NaRa8WN:ta86Nhna8Ua8WNaRa81N:ta86Nhca8WaBNa8Xa81N:tgRaRNa8Xa8YNa8VaBN:tgRaRNa8Va81Na8Wa8YN:tgRaRNMM:rJbbbZNhRa8Pahaa2g8JcdtfhOa8Pa8Aaa2g8McdtfhAa8PaLaa2gDcdtfhCa8Z:mhJa85:mh9ea83:mhTascjdfheaahQJbbbbhBJbbbbh86Jbbbbh8SJbbbbh8UJbbbbh8ZJbbbbh83Jbbbbh85Jbbbbh87JbbbbhUinaecwfaRa89aCIdbaOIdbg8Y:tg8XNa88aAIdba8Y:tg81NMg8VNUdbaeclfaRaZa8XNa8:a81NMg8WNUdbaeaRaca8XNana81NMg8XNUdbaecxfaRaJa8VNa9ea8WNa8YaTa8XNMMMg8YNUdbaRa8Va8WNNa8ZMh8ZaRa8Va8XNNa8UMh8UaRa8Wa8XNNa8SMh8SaRa8Ya8YNNaUMhUaRa8Va8YNNa87Mh87aRa8Wa8YNNa85Mh85aRa8Xa8YNNa83Mh83aRa8Va8VNNa86Mh86aRa8Wa8WNNaBMhBaRa8Xa8XNNa80Mh80aOclfhOaCclfhCaAclfhAaeczfheaQcufgQmbkagahc8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdyagaLc8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdyaga8Ac8S2fgea80aeIdbMUdbaeaBaeIdlMUdlaea86aeIdwMUdwaea8SaeIdxMUdxaea8UaeIdzMUdzaea8ZaeIdCMUdCaea83aeIdKMUdKaea85aeId3MUd3aea87aeIdaMUdaaeaUaeId8KMUd8KaeaRaeIdyMUdya8Ra8JcltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8RaDcltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8Ra8McltfhLcbhOaahCinaLaOfgeascjdfaOfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbkaYcifgYad6mbkkcbhAdndnamcwGgSmbJbbbbh86cbh9hcbh9icbh6xekcbh9ha3cbyd;y:L:cjbHjjjjbbh6asc:Cefasyd;8egecdtfa6BdbasaecefBd;8ecua6alabadaHz:fjjjbgCcltaCcjjjjiGEcbyd;y:L:cjbHjjjjbbh9iasc:Cefasyd;8egecdtfa9iBdbasaecefBd;8ea9iaCa6a8Kalz:gjjjbJFFuuh86aCTmba9iheaChOinaeIdbgRa86a86aR9EEh86aeclfheaOcufgOmbkaCh9hkdnalTmbaKclfheaKydbhCa5hOalhQcbhAincbaeydbgLaC9RaORbbcpeGEaAfhAaOcefhOaeclfheaLhCaQcufgQmbkaAce4hAkcuadaA9Rcifg9kcx2a9kc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbh0asc:Cefasyd;8egecdtfa0BdbasaecefBd;8ecua9kcdta9kcFFFFi0Ecbyd;y:L:cjbHjjjjbbh9masc:Cefasyd;8egecdtfa9mBdbasaecefBd;8ea3cbyd;y:L:cjbHjjjjbbh9nasc:Cefasyd;8egecdtfa9nBdbasaecefBd;8ealcbyd;y:L:cjbHjjjjbbh9oasc:Cefasyd;8egecdtfa9oBdbasaecefBd;8eaxaxNayJbbjZamclGEg9pa9pN:vh87JbbbbhUdnadak9nmbdna9kci6mbamcjdGh9qaaclth9ra0cwfh9sJbbbbh85JbbbbhUinascNefabadalaHz:cjjjbabh8Acbh3cbh9tinaba9tcdtfh8McbheindnaHa8AaefydbgAcdtghfydbgCaHa8Maec:W:G:cjbfydbcdtfydbgOcdtg8JfydbgQSmba5aOfRbbgYco2a5aAfRbbgLfRb;a:G:cjbg8LaLco2aYfgDRb;a:G:cjbg9cVcFeGTmbdnaQaC9nmbaDRb;W:G:cjbcFeGmekdnaLcufcFeGce0mbaYTmba8EahfydbaO9hmekdnaLTmbaYcufcFeGce0mba8Fa8JfydbaA9hmeka0a3cx2fgCaOaAa9ccFeGgQEBdlaCaAaOaQEBdbaCaQa8LGcb9hBdwa3cefh3kaeclfgecx9hmbkdna9tcifg9tad9pmba8Acxfh8Aa3cifa9k9nmekka3TmdcbhDinaIaHa0aDcx2fghydbgLcdtgCfydbg8Jc8S2fgeIdwa8KahydlgYcx2fgOIdwg8WNaeIdzaOIdbg8XNaeIdaMgRaRMMa8WNaeIdlaOIdlg8YNaeIdCa8WNaeId3MgRaRMMa8YNaeIdba8XNaeIdxa8YNaeIdKMgRaRMMa8XNaeId8KMMM:lhRJbbbbJbbjZaeIdyg8V:va8VJbbbb9BEh8Vdndnahydwg8MmbJFFuuhBxekJbbbbJbbjZaIaHaYcdtfydbc8S2fgeIdyg81:va81Jbbbb9BEaeIdwa8KaLcx2fgOIdwg81NaeIdzaOIdbg80NaeIdaMgBaBMMa81NaeIdlaOIdlgBNaeIdCa81NaeId3Mg81a81MMaBNaeIdba80NaeIdxaBNaeIdKMg81a81MMa80NaeId8KMMM:lNhBka8VaRNh80dnaaTmbagaLc8S2fgAIdwa8WNaAIdza8XNaAIdaMgRaRMMa8WNaAIdla8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8PaYaa2gQcdtfhOa8RaLaa2g8AcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEh8Sdndna8MmbJbbbbhRxekagaYc8S2fgAIdwa8KaLcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Pa8AcdtfhOa8RaQcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEhRka80a8SMh80aBaRMhBdndndna5aLfRbbc9:fPibeedkdna8Fa8Ea8EaCfydbaYSEaXaCfydbgQcdtfydbgCcu9hmbaXaYcdtfydbhCkagaQc8S2fgAIdwa8KaCcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8PaCaa2g8AcdtfhOa8RaQaa2g8JcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEh8Sdndna8MmbJbbbbhRxekagaCc8S2fgAIdwa8KaQcx2fgeIdwg8WNaAIdzaeIdbg8XNaAIdaMgRaRMMa8WNaAIdlaeIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Pa8JcdtfhOa8Ra8AcltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaR:lgRa81aRa819DEaRa9qEhRka80a8SMh80aBaRMhBxdkaXaCfydbgCaLSmbaHaYcdtfydbh8Aindndna8EaCcdtgQfydbgecuSmbaHaecdtfydba8ASmekdna8FaQfydbgecuSmbaHaecdtfydba8ASmekaYhekagaCc8S2fgAIdwa8Kaecx2fgOIdwg8WNaAIdzaOIdbg8XNaAIdaMgRaRMMa8WNaAIdlaOIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Paeaa2cdtfhOa8RaCaa2cltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbka80aR:lgRa81aRa819DEaRa9qEMh80aXaQfydbgCaL9hmbkkdna5aYfRbbgeciSmbaecl9hmeka8MTmbaXaYcdtfydbgCaYSmbindndna8EaCcdtgQfydbgecuSmbaHaecdtfydba8JSmekdna8FaQfydbgecuSmbaHaecdtfydba8JSmekaLhekagaCc8S2fgAIdwa8Kaecx2fgOIdwg8WNaAIdzaOIdbg8XNaAIdaMgRaRMMa8WNaAIdlaOIdlg8YNaAIdCa8WNaAId3MgRaRMMa8YNaAIdba8XNaAIdxa8YNaAIdKMgRaRMMa8XNaAId8KMMMhRa8Paeaa2cdtfhOa8RaCaa2cltfheaAIdyh81aahAinaOIdbg8Va8Va81NaecxfIdba8WaecwfIdbNa8XaeIdbNa8YaeclfIdbNMMMg8Va8VM:tNaRMhRaOclfhOaeczfheaAcufgAmbkaBaR:lgRa81aRa819DEaRa9qEMhBaXaQfydbgCaY9hmbkkahaBa80aBa809DgeEUdwahaLaYaea8Mcb9hGgeEBdlahaYaLaeEBdbaDcefgDa39hmbkascjdfcbcj;qbz:xjjjb8Aa9shea3hOinascjdfaeydbcA4cF8FGgAcFAaAcFA6EcdtfgAaAydbcefBdbaecxfheaOcufgOmbkcbhecbhOinascjdfaefgAydbhCaAaOBdbaCaOfhOaeclfgecj;qb9hmbkcbhea9shOinascjdfaOydbcA4cF8FGgAcFAaAcFA6EcdtfgAaAydbgAcefBdba9maAcdtfaeBdbaOcxfhOa3aecefge9hmbkadak9RgAci9Uh9udnalTmbcbhea9nhOinaOaeBdbaOclfhOalaecefge9hmbkkcbh9va9ocbalz:xjjjbh9caAcO9Uh9wa9uce4h9tcbh8Lcbh8Mdnina0a9ma8Mcdtfydbcx2fg8JIdwgRa879Emea8La9u9pmeJFFuuh8Vdna9ta39pmba0a9ma9tcdtfydbcx2fIdwJbb;aZNh8VkdnaRa8V9ETmbaRaU9ETmba8La9w0mdkdna9caHa8JydlgDcdtg9xfg8AydbgAfg9yRbba9caHa8Jydbghcdtg9zfydbgefg9ARbbVmba5ahfRbbh9BdndnaKaecdtfgOclfydbgCaOydbgOSmbaCaO9RhCa8KaAcx2fhLa8Kaecx2fhYaEaOcitfheindna9naeydbcdtfydbgOaASmba9naeclfydbcdtfydbgQaASmbaOaQSmba8KaQcx2fgQIdba8KaOcx2fgOIdbg8W:tgRaYIdlaOIdlg8X:tg80NaQIdla8X:tg8VaYIdba8W:tgBN:tg8YaRaLIdla8X:tg8SNa8VaLIdba8W:tg8UN:tg8XNa8VaYIdwaOIdwg81:tg8ZNaQIdwa81:tg8Wa80N:tg80a8VaLIdwa81:tg83Na8Wa8SN:tg8VNa8WaBNaRa8ZN:tg81a8Wa8UNaRa83N:tgRNMMa8Ya8YNa80a80Na81a81NMMa8Xa8XNa8Va8VNaRaRNMMN:rJbbj8:N9FmikaecwfheaCcufgCmbkkdndna9Bc99fcFeGce0mba9na9zfaDBdbaXa9zfydbgeahSmeina8AydbhAdndna8EaecdtgOfydbgecuSmbaHaecdtfydbaASmekdna8FaOfydbgecuSmbaHaecdtfydbaASmekaDheka9naOfaeBdbaXaOfydbgeah9hmbxdkkdndna9BcFeGcdSmbaDhexekdna8Fa8Ea8Ea9zfydbaDSEaXa9zfydbghcdtfydbgecu9hmbaXa9xfydbheka9na9zfaDBdbka9nahcdtfaeBdbka9Ace86bba9yce86bba8JIdwgRaUaUaR9DEhUa9vcefh9vcecda9BcFeGceSEa8Lfh8Lxeka9tcefh9tka8Mcefg8Ma39hmbkka9vTmddnalTmbcbhLcbhhindna9nahcdtgefydbgAahSmbaHaAcdtfydbh8AdnahaHaefydb9hg8JmbaIa8Ac8S2fgeaIahc8S2fgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxaeaOIdzaeIdzMUdzaeaOIdCaeIdCMUdCaeaOIdKaeIdKMUdKaeaOId3aeId3MUd3aeaOIdaaeIdaMUdaaeaOId8KaeId8KMUd8KaeaOIdyaeIdyMUdya8NTmba8Na8Acltfgea8NahcltfgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxkaaTmbagaAc8S2fgeagahc8S2g8MfgOIdbaeIdbMUdbaeaOIdlaeIdlMUdlaeaOIdwaeIdwMUdwaeaOIdxaeIdxMUdxaeaOIdzaeIdzMUdzaeaOIdCaeIdCMUdCaeaOIdKaeIdKMUdKaeaOId3aeId3MUd3aeaOIdaaeIdaMUdaaeaOId8KaeId8KMUd8KaeaOIdyaeIdyMUdya9raA2hYa8RhOaahCinaOaYfgeaOaLfgAIdbaeIdbMUdbaeclfgQaAclfIdbaQIdbMUdbaecwfgQaAcwfIdbaQIdbMUdbaecxfgeaAcxfIdbaeIdbMUdbaOczfhOaCcufgCmbka8JmbJbbbbJbbjZaIa8MfgeIdygR:vaRJbbbb9BEaeIdwa8Ka8Acx2fgOIdwgRNaeIdzaOIdbg8VNaeIdaMg8Wa8WMMaRNaeIdlaOIdlg8WNaeIdCaRNaeId3MgRaRMMa8WNaeIdba8VNaeIdxa8WNaeIdKMgRaRMMa8VNaeId8KMMM:lNgRa85a85aR9DEh85kaLa9rfhLahcefghal9hmbkcbhOa8EheindnaeydbgAcuSmbdnaOa9naAcdtgCfydbgA9hmbcuhAa8EaCfydbgCcuSmba9naCcdtfydbhAkaeaABdbkaeclfhealaOcefgO9hmbkcbhOa8FheindnaeydbgAcuSmbdnaOa9naAcdtgCfydbgA9hmbcuhAa8FaCfydbgCcuSmba9naCcdtfydbhAkaeaABdbkaeclfhealaOcefgO9hmbkka85aUaaEh85cbhOabhecbhAindnaHa9naeydbcdtfydbgLcdtfydbgCaHa9naeclfydbcdtfydbgYcdtfydbgQSmbaCaHa9naecwfydbcdtfydbg8AcdtfydbghSmbaQahSmbabaOcdtfgCaLBdbaCcwfa8ABdbaCclfaYBdbaOcifhOkaecxfheaAcifgAad6mbkdndnaSmbaOhdxekdnaOak0mbaOhdxekdna86a859FmbaOhdxekJFFuuh86cbhdabhecbhAindna9ia6aeydbgCcdtfydbcdtfIdbgRa859ETmbaeclf8Pdbh9CabadcdtfgQaCBdbaQclfa9C83dbaRa86a86aR9EEh86adcifhdkaecxfheaAcifgAaO6mbkkadak0mbxdkkascNefabadalaHz:cjjjbkdndnadak0mbadhYxekdnaSmbadhYxekdna86a879FmbadhYxekcehQina86Jbb;aZNgRa87aRa879DEh8WJbbbbhRdna9hTmba9ihea9hhOinaeIdbg8VaRa8Va8W9FEaRa8VaR9EEhRaeclfheaOcufgOmbkkJFFuuh86cbhYabhecbhOindna9ia6aeydbgAcdtfydbcdtfIdbg8Va8W9ETmbaeclf8Pdbh9CabaYcdtfgCaABdbaCclfa9C83dba8Va86a86a8V9EEh86aYcifhYkaecxfheaOcifgOad6mbkdnaQaYad9hVceGmbadhYxdkaRaUaUaR9DEhUaYak9nmecbhQaYhda86a879FmbkkdnamcjjjjdGTmba9ocbalz:xjjjbh8AdnaYTmbabheaYhOina8AaeydbgAfce86bba8AaHaAcdtfydbfce86bbaeclfheaOcufgOmbkkascNefabaYalaHz:cjjjbdndnalTmbcbhCindna8AaCfRbbTmbdna5aCfRbbPlbeebekdnaHaCcdtgLfydbgeaCSmba8KaCcx2fgOa8Kaecx2fgeydwBdwaOae8Pdb83dbxekaIaCc8S2fgQIdygnanJL:3;rUNgRMh87aQIdwgxaRMh8SaQIdlg9DaRMh8UaQIdbg9EaRMh81aQIdag9FaRa8KaCcx2fg8JIdwg88N:th8ZaQId3g9GaRa8JIdlg89N:th83aQIdKg9Ha8JIdbg8:aRN:th80JbbbbhZaQIdCg9IJbbbbMh85aQIdzg9JJbbbbMhBaQIdxg9KJbbbbMh86dndnaaTmbaChAinJbbbba87agaAc8S2fgOIdygR:vaRJbbbb9BEhRa8RaAaa2cltfheaOIdaa87Na8ZMh8ZaOId3a87Na83Mh83aOIdKa87Na80Mh80aOIdCa87Na85Mh85aOIdza87NaBMhBaOIdxa87Na86Mh86aOIdwa87Na8SMh8SaOIdla87Na8UMh8UaOIdba87Na81Mh81aahOina8ZaecwfIdbg8VaecxfIdbg8YNaRN:th8Za83aeclfIdbg8Wa8YNaRN:th83a85a8Wa8VNaRN:th85a81aeIdbg8Xa8XNaRN:th81a80a8Xa8YNaRN:th80aBa8Xa8VNaRN:thBa86a8Xa8WNaRN:th86a8Sa8Va8VNaRN:th8Sa8Ua8Wa8WNaRN:th8UaeczfheaOcufgOmbkaXaAcdtfydbgAaC9hmbka8NTmba8NaCcltfgeIdxhTaeIdwhcaeIdlhJaeIdbhRxekJbbbbhTJbbbbhcJbbbbhJJbbbbhRkaBa81:vg8Wa80Na8Z:ta85aBa86a81:vg8VN:tg8Za8Ua86a8VN:tg8Y:vg8Xa8Va80Na83:tg8UN:th83acaRa8WN:taJaRa8VN:tg86a8XN:tg85a8SaBa8WN:ta8Za8XN:tgB:vg8S:mh8Za86a8Y:vgc:mhJdnJbbbbaRaRa81:vg9eN:ta86acN:ta85a8SN:tg86:la87J:983:g81NgR9ETmba8Za83NaJa8UNa9ea80NaT:tMMa86:vhZka81:laR9ETmba8Y:laR9ETmbaB:laR9ETmba9e:maZNa8W:ma8ZaZNa83aB:vMgBNa8V:maJaZNa8X:maBNa8Ua8Y:vMMg85Na80:ma81:vMMMh87aKaLfgeclfydbgOaeydbge9RhhaEaecitfhLJbbbbhRdnaOaeSg8MmbJbbbbhRaLheahhAina8Kaeclfydbcx2fgOIdwa88:tg8Va8VNaOIdba8::tg8Va8VNaOIdla89:tg8Va8VNMMg8Va8Kaeydbcx2fgOIdwa88:tg8Wa8WNaOIdba8::tg8Wa8WNaOIdla89:tg8Wa8WNMMg8WaRaRa8W9DEgRaRa8V9DEhRaecwfheaAcufgAmbkaR:rgRaRNhRkaBa88:tg8Va8VNa87a8::tg8Va8VNa85a89:tg8Va8VNMMaR9EmbaQId8KhZdna8Mmbina8KaLclfydbcx2fgeIdba8KaLydbcx2fgOIdbg8W:tgRa89aOIdlg8X:tg80NaeIdla8X:tg8Va8:a8W:tg86N:tg8YaRa85a8X:tg8SNa8Va87a8W:tg8UN:tg8XNa8Va88aOIdwg81:tg8ZNaeIdwa81:tg8Wa80N:tg80a8VaBa81:tg83Na8Wa8SN:tg8VNa8Wa86NaRa8ZN:tg81a8Wa8UNaRa83N:tgRNMMa8Ya8YNa80a80Na81a81NMMa8Xa8XNa8Va8VNaRaRNMMN:rJbbj8:N9FmdaLcwfhLahcufghmbkkJbbbbJbbjZan:vanJbbbb9BEgRaxaBNa9Ja87Na9FMg8Va8VMMaBNa9Da85Na9IaBNa9GMg8Va8VMMa85Na9Ea87Na9Ka85Na9HMg8Va8VMMa87NaZMMM:lNaRaxa88Na9Ja8:Na9FMg8Va8VMMa88Na9Da89Na9Ia88Na9GMg8Va8VMMa89Na9Ea8:Na9Ka89Na9HMg8Va8VMMa8:NaZMMM:lNJbb;aZNJ:983:g81M9Emba8JaBUdwa8Ja85Udla8Ja87UdbkaCcefgCal9hmbkdnaambcbhaxdkcbhQindna8AaQfRbbTmbaHaQcdtgefydbaQ9hmba5aQfhhaXaefh8Ja8KaQcx2fhAa8PaQaa2cdtfh8McbhEincuhCdnahRbbc99fcFeGce0mbaQhCa8JydbgeaQSmba8PaEcdtgOfhLa8MaOfIdbhRaQhCinaChOcuhCdnaLaeaa2cdtfIdbaR9CmbaOcuSmbaOhCagaec8S2fIdyagaOc8S2fIdy9ETmbaehCkaXaecdtfydbgeaQ9hmbkka8PaEcdtfhLa8RaEcltfhKaQheinaLaeaa2cdtfJbbbbJbbjZagaeaCaCcuSEgOc8S2fIdygR:vaRJbbbb9BEaKaOaa2cltfgOIdwaAIdwNaOIdbaAIdbNaOIdlaAIdlNMMaOIdxMNUdbaXaecdtfydbgeaQ9hmbkaEcefgEaa9hmbkkaQcefgQal9hmbxdkkaambcbhakaiavaoarawaaala8Ka8Pazasayasc1efa5a8Aaqz:hjjjbkdnamcjjjjlGTmbazmbaYTmbabhecbhLina5aeydbgAfRbbc3thQaecwfgXydbhHcjjjj94hCdna8EaAcdtgEfydbaeclfgKydbgOSmbcjjjj94cba8FaOcdtfydbaASEhCkaeaQaCVaAVBdba5aOfRbbc3thacjjjj94hCcjjjj94hQdna8EaOcdtfydbaHSmbcjjjj94cba8FaHcdtfydbaOSEhQkaKaaaQVaOVBdba5aHfRbbc3thOdna8EaHcdtfydbaASmbcjjjj94cba8FaEfydbaHSEhCkaXaOaCVaHVBdbaecxfheaLcifgLaY6mbkkdnazTmbaYTmbaYheinabazabydbcdtfydbBdbabclfhbaecufgembkkdnaPTmbaPa9paU:rNUdbkdnasyd;8egHTmbaHcdtasc:Ceffc98fheinaeydbcbyd;C:L:cjbH:bjjjbbaec98fheaHcufgHmbkkascj;sbf8KjjjjbaYk;Yieouabydlhvabydbclfcbaicdtz:xjjjbhoadci9UhrdnadTmbdnalTmbaehwadhDinaoalawydbcdtfydbcdtfgqaqydbcefBdbawclfhwaDcufgDmbxdkkaehwadhDinaoawydbcdtfgqaqydbcefBdbawclfhwaDcufgDmbkkdnaiTmbcbhDaohwinawydbhqawaDBdbawclfhwaqaDfhDaicufgimbkkdnadci6mbinaecwfydbhwaeclfydbhDaeydbhidnalTmbalawcdtfydbhwalaDcdtfydbhDalaicdtfydbhikavaoaicdtfgqydbcitfaDBdbavaqydbcitfawBdlaqaqydbcefBdbavaoaDcdtfgqydbcitfawBdbavaqydbcitfaiBdlaqaqydbcefBdbavaoawcdtfgwydbcitfaiBdbavawydbcitfaDBdlawawydbcefBdbaecxfhearcufgrmbkkabydbcbBdbk:todDue99aicd4aifhrcehwinawgDcethwaDar6mbkcuaDcdtgraDcFFFFi0Ecbyd;y:L:cjbHjjjjbbhwaoaoyd9GgqcefBd9GaoaqcdtfawBdbawcFearz:xjjjbhkdnaiTmbalcd4hlaDcufhxcbhminamhDdnavTmbavamcdtfydbhDkcbadaDal2cdtfgDydlgwawcjjjj94SEgwcH4aw7c:F:b:DD2cbaDydbgwawcjjjj94SEgwcH4aw7c;D;O:B8J27cbaDydwgDaDcjjjj94SEgDcH4aD7c:3F;N8N27axGhwamcdthPdndndnavTmbakawcdtfgrydbgDcuSmeadavaPfydbal2cdtfgsIdbhzcehqinaqhrdnadavaDcdtfydbal2cdtfgqIdbaz9CmbaqIdlasIdl9CmbaqIdwasIdw9BmlkarcefhqakawarfaxGgwcdtfgrydbgDcu9hmbxdkkakawcdtfgrydbgDcuSmbadamal2cdtfgsIdbhzcehqinaqhrdnadaDal2cdtfgqIdbaz9CmbaqIdlasIdl9CmbaqIdwasIdw9BmikarcefhqakawarfaxGgwcdtfgrydbgDcu9hmbkkaramBdbamhDkabaPfaDBdbamcefgmai9hmbkkakcbyd;C:L:cjbH:bjjjbbaoaoyd9GcufBd9GdnaeTmbaiTmbcbhDaehwinawaDBdbawclfhwaiaDcefgD9hmbkcbhDaehwindnaDabydbgrSmbawaearcdtfgrydbBdbaraDBdbkabclfhbawclfhwaiaDcefgD9hmbkkk;:odvuv998Jjjjjbca9Rgocbyd1:G:cjbBdKaocb8Pdj:G:cjb83izaocbydN:G:cjbBdwaocb8Pd:m:G:cjb83ibdnadTmbaicd4hrdnabmbdnalTmbcbhwinaealawcdtfydbar2cdtfhDcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkawcefgwad9hmbxikkarcdthwcbhDincbhiinaoczfaifgqaeaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkaeawfheaDcefgDad9hmbxdkkdnalTmbcbhwinabawcx2fgiaealawcdtfydbar2cdtfgDIdbUdbaiaDIdlUdlaiaDIdwUdwcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkawcefgwad9hmbxdkkarcdthlcbhwaehDinabawcx2fgiaeawar2cdtfgqIdbUdbaiaqIdlUdlaiaqIdwUdwcbhiinaoczfaifgqaDaifIdbgkaqIdbgxaxak9EEUdbaoaifgqakaqIdbgxaxak9DEUdbaiclfgicx9hmbkaDalfhDawcefgwad9hmbkkJbbbbaoIdbaoIdzgx:tgkakJbbbb9DEgkaoIdlaoIdCgm:tgPaPak9DEgkaoIdwaoIdKgP:tgsasak9DEhsdnabTmbadTmbJbbbbJbbjZas:vasJbbbb9BEhkinabakabIdbax:tNUdbabclfgoakaoIdbam:tNUdbabcwfgoakaoIdbaP:tNUdbabcxfhbadcufgdmbkkdnavTmbavaPUdwavamUdlavaxUdbkask:WlewudnaeTmbcbhvabhoinaoavBdbaoclfhoaeavcefgv9hmbkkdnaiTmbcbhrinadarcdtfhwcbhDinalawaDcdtgvyd:G:G:cjbcdtfydbcdtfydbhodnalawavfydbcdtfydbgqabaqcdtfgkydbgvSmbinakabavgqcdtfgxydbgvBdbaxhkaqav9hmbkkdnaoabaocdtfgkydbgvSmbinakabavgocdtfgxydbgvBdbaxhkaoav9hmbkkdnaqaoSmbabaqaoaqao0Ecdtfaqaoaqao6EBdbkaDcefgDci9hmbkarcifgrai6mbkkdnaembcbskcbhxindnalaxcdtgvfydbax9hmbaxhodnaxabavfgDydbgvSmbaDhqinaqabavgocdtfgkydbgvBdbakhqaoav9hmbkkaDaoBdbkaxcefgxae9hmbkcbhkabhvcbhoindndnaoalydbgq9hmbdnaoavydbgq9hmbavakBdbakcefhkxdkavabaqcdtfydbBdbxekavabaqcdtfydbBdbkalclfhlavclfhvaeaocefgo9hmbkakk;jiilud99euabcbaecltz:xjjjbhvdnalTmbadhoaihralhwinarcwfIdbhDarclfIdbhqavaoydbcltfgkarIdbakIdbMUdbakaqakIdlMUdlakaDakIdwMUdwakakIdxJbbjZMUdxaoclfhoarcxfhrawcufgwmbkkdnaeTmbavhkaehrinakcxfgoIdbhDaocbBdbakakIdbJbbbbJbbjZaD:vaDJbbbb9BEgDNUdbakclfgoaDaoIdbNUdbakcwfgoaDaoIdbNUdbakczfhkarcufgrmbkkdnalTmbinavadydbcltfgkaicwfIdbakIdw:tgDaDNaiIdbakIdb:tgDaDNaiclfIdbakIdl:tgDaDNMMgDakIdxgqaqaD9DEUdxadclfhdaicxfhialcufglmbkkdnaeTmbavcxfhkinabakIdbUdbakczfhkabclfhbaecufgembkkk:moerudnaoTmbaecd4hzdnavTmbaicd4hHavcdthOcbhAindnaPaAfRbbTmbaAhednaDTmbaDaAcdtfydbhekdnasTmbasaefRbbceGmekdnamaAfRbbcvSmbabaeaz2cdtfgiaraAcx2fgCIdbakNaxIdbMUdbaiaCIdlakNaxIdlMUdlaiaCIdwakNaxIdwMUdwkadaeaH2cdtfhXaqheawhiavhCinaXaeydbcdtgQfaiIdbalaQfIdb:vUdbaeclfheaiclfhiaCcufgCmbkkawaOfhwaAcefgAao9hmbxdkkdnasmbcbheaDhiindnaPaefRbbTmbaehCdnaDTmbaiydbhCkamaefRbbcvSmbabaCaz2cdtfgCarIdbakNaxIdbMUdbaCarclfIdbakNaxIdlMUdlaCarcwfIdbakNaxIdwMUdwkaiclfhiarcxfhraoaecefge9hmbxdkkdnaDTmbindnaPRbbTmbasaDydbgefRbbceGmbamRbbcvSmbabaeaz2cdtfgearIdbakNaxIdbMUdbaearclfIdbakNaxIdlMUdlaearcwfIdbakNaxIdwMUdwkaPcefhPaDclfhDamcefhmarcxfhraocufgombxdkkazcdthicbheindnaPaefRbbTmbasaefRbbceGmbamaefRbbcvSmbabarIdbakNaxIdbMUdbabclfarclfIdbakNaxIdlMUdbabcwfarcwfIdbakNaxIdwMUdbkarcxfhrabaifhbaoaecefge9hmbkkk8MbabaeadaialavcbcbcbcbcbaoarawaDz:bjjjbk8MbabaeadaialavaoarawaDaqakaxamaPz:bjjjbkRbababaeadaialavaoarawaDaqakaxcjjjjdVamz:bjjjbk:vgoque99due99duq998Jjjjjbc;Wb9Rgq8Kjjjjbcbhkaqcxfcbc;Kbz:xjjjb8Aaqcualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbgxBdxaqceBd2axaialavcbcbz:ejjjb8AaqcualcdtalcFFFFi0Egmcbyd;y:L:cjbHjjjjbbgiBdzaqcdBd2dndnJFF959eJbbjZawJbbjZawJbbjZ9DE:vawJ9VO:d869DEgw:lJbbb9p9DTmbaw:OhPxekcjjjj94hPkadci9Uhsarco9UhzdndnaombaPcd9imekdnalTmbaPcuf:YhwdnaoTmbcbhvaihHaxhOindndnaoavfRbbceGTmbavcjjjjlVhAxekdndnaOclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcqthAdndnaOcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXVhAdndnaOIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXcCtVhAkaHaABdbaHclfhHaOcxfhOalavcefgv9hmbxdkkaxhvaihOalhHindndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcCthAdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqtaAVhAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaOaAaXVBdbavcxfhvaOclfhOaHcufgHmbkkadTmbcbhkaehvcbhOinakaiavclfydbcdtfydbgHaiavcwfydbcdtfydbgA9haiavydbcdtfydbgXaH9haXaA9hGGfhkavcxfhvaOcifgOad6mbkkarci9UhQdndnaz:Z:rJbbbZMgw:lJbbb9p9DTmbaw:Ohvxekcjjjj94hvkaQ:ZhLcbhKc:bwhzdninakaQ9pmeazaP9Rcd9imeavazcufgOavaO9iEaPcefavaP9kEhYdnalTmbaYcuf:YhwdnaoTmbcbhOaihHaxhvindndnaoaOfRbbceGTmbaOcjjjjlVhAxekdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcqthAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXVhAdndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaAaXcCtVhAkaHaABdbaHclfhHavcxfhvalaOcefgO9hmbxdkkaxhvaihOalhHindndnavIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhAxekcjjjj94hAkaAcCthAdndnavclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqtaAVhAdndnavcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaOaAaXVBdbavcxfhvaOclfhOaHcufgHmbkkcbhOdnadTmbaehvcbhHinaOaiavclfydbcdtfydbgAaiavcwfydbcdtfydbgX9haiavydbcdtfydbgraA9haraX9hGGfhOavcxfhvaHcifgHad6mbkkdnas:ZgCaL:taY:Ygwaz:Y:tg8ANak:ZgEaO:Zg3:tNaEaL:tawaP:Y:tg5Na3aC:tNMg8EJbbbb9BmbaCaE:ta5a8Aa3aL:tNNNa8E:vawMhwkdndnaOaQ0mbaOhkaYhPxekaOhsaYhzkdndnaKcl0mbdnawJbbbZMgw:lJbbb9p9DTmbaw:Ohvxdkcjjjj94hvxekaPazfcd9ThvkaKcefgKcs9hmbkkdndndnakmbJbbjZhwcbhOcdhvaDmexdkalcd4alfhHcehOinaOgvcethOavaH6mbkaqcuavcdtavcFFFFi0Ecbyd;y:L:cjbHjjjjbbgYBdCaqciBd2aqamcbyd;y:L:cjbHjjjjbbgzBdKaqclBd2dnalTmbaPcuf:YhwdnaoTmbcbhOaihAaxhHindndnaoaOfRbbceGTmbaOcjjjjlVhXxekdndnaHclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcqthXdndnaHcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaXarVhXdndnaHIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaXarcCtVhXkaAaXBdbaAclfhAaHcxfhHalaOcefgO9hmbxdkkaxhOaihHalhAindndnaOIdbawNJbbbZMgC:lJbbb9p9DTmbaC:OhXxekcjjjj94hXkaXcCthXdndnaOclfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkarcqtaXVhXdndnaOcwfIdbawNJbbbZMgC:lJbbb9p9DTmbaC:Ohrxekcjjjj94hrkaHaXarVBdbaOcxfhOaHclfhHaAcufgAmbkkaqcuaYavazaialz:mjjjbgXc8S2gvaXc;D;O;f8U0Ecbyd;y:L:cjbHjjjjbbgiBd3aqcvBd2aicbavz:xjjjbhOdnadTmbcbhraehiinaxaiclfydbgocx2fgvIdbaxaiydbgPcx2fgHIdbg3:tgCaxaicwfydbgYcx2fgAIdlaHIdlg8A:tgwNavIdla8A:tgEaAIdba3:tg8EN:tgLaLNaEaAIdwaHIdwg5:tg8FNavIdwa5:tgEawN:tgwawNaEa8ENaCa8FN:tgCaCNMMg8E:rhEJbbnnJbbjZazaPcdtfydbgvazaocdtfydbgASavazaYcdtfydbgoSGgHEh8Fdna8EJbbbb9ETmbaLaE:vhLaCaE:vhCawaE:vhwkaOavc8S2fgvavIdbawa8FaE:rNgEawNNg8FMUdbavaCaEaCNgaNghavIdlMUdlavaLaEaLNg8ENggavIdwMUdwavawaaNgaavIdxMUdxava8EawNg8JavIdzMUdzavaCa8ENg8EavIdCMUdCavawaEaLa5Nawa3Na8AaCNMM:mg8ANg3NgwavIdKMUdKavaCa3NgCavId3MUd3avaLa3NgLavIdaMUdaava3a8ANg3avId8KMUd8KavaEavIdyMUdydnaHmbaOaAc8S2fgva8FavIdbMUdbavahavIdlMUdlavagavIdwMUdwavaaavIdxMUdxava8JavIdzMUdzava8EavIdCMUdCavawavIdKMUdKavaCavId3MUd3avaLavIdaMUdaava3avId8KMUd8KavaEavIdyMUdyaOaoc8S2fgva8FavIdbMUdbavahavIdlMUdlavagavIdwMUdwavaaavIdxMUdxava8JavIdzMUdzava8EavIdCMUdCavawavIdKMUdKavaCavId3MUd3avaLavIdaMUdaava3avId8KMUd8KavaEavIdyMUdykaicxfhiarcifgrad6mbkkcbhAaqcuaXcdtgvaXcFFFFi0Egicbyd;y:L:cjbHjjjjbbgHBdaaqcoBd2aqaicbyd;y:L:cjbHjjjjbbgiBd8KaqcrBd2aHcFeavz:xjjjbhPdnalTmbazhHinJbbbbJbbjZaOaHydbgrc8S2fgvIdygw:vawJbbbb9BEavIdwaxcwfIdbgwNavIdzaxIdbgCNavIdaMgLaLMMawNavIdlaxclfIdbgLNavIdCawNavId3MgwawMMaLNavIdbaCNavIdxaLNavIdKMgwawMMaCNavId8KMMM:lNhwdndnaParcdtgvfgrydbcuSmbaiavfIdbaw9ETmekaraABdbaiavfawUdbkaHclfhHaxcxfhxalaAcefgA9hmbkkdndnaXmbJbbbbhwxekJbbbbhwinaiIdbgCawawaC9DEhwaiclfhiaXcufgXmbkaw:rhwkakcd4akfhOcehiinaigvcethiavaO6mbkcbhOaqcuavcdtgiavcFFFFi0Ecbyd;y:L:cjbHjjjjbbgHBdyaHcFeaiz:xjjjbhXdnadTmbavcufhrcbhkcbhxindnazaeaxcdtfgvydbcdtfydbgiazavclfydbcdtfydbgOSmbaiazavcwfydbcdtfydbgvSmbaOavSmbaPavcdtfydbhAdndnaPaOcdtfydbgvaPaicdtfydbgi9pmbavaA9pmbaAhlaihoavhAxekdnaAai9pmbaAav9pmbaihlavhoxekavhlaAhoaihAkabakcx2fgvaABdbavcwfaoBdbavclfalBdbdnaXaoc:3F;N8N2alc:F:b:DD27aAc;D;O:B8J27arGgOcdtfgvydbgicuSmbcehHinaHhvdnabaicx2fgiydbaA9hmbaiydlal9hmbaiydwaoSmikavcefhHaXaOavfarGgOcdtfgvydbgicu9hmbkkavakBdbakcefhkkaxcifgxad6mbkakci2hOkcwhvaDTmekaDawUdbkavcdthvaqcxfc98fhiinaiavfydbcbyd;C:L:cjbH:bjjjbbavc98fgvmbkaqc;Wbf8KjjjjbaOk:0iewuabcFeaecdtz:xjjjbhbdnalmbcbskaecufhvdndnaiTmbcbhocbhrindndndnabaiarcdtgwfydbgDcm4aD7c:v;t;h;Ev2gecs4ae7avGgqcdtfgkydbgxcuSmbceheinaiaxcdtgxfydbaDSmdaqaefhxaecefheabaxavGgqcdtfgkydbgxcu9hmbkkakarBdbaoheaocefhoxekadaxfydbhekadawfaeBdbarcefgral9hmbxdkkcbhocbhDindnabaDcm4aD7c:v;t;h;Ev2gecs4ae7avGgqcdtfgkydbgxcuSmbaxaDSmbceheinabaqaefavGgqcdtfgkydbgxcuSmeaecefheaxaD9hmbkkdndnaxcu9hmbakaDBdbaoheaocefhoxekadaxcdtfydbhekadaDcdtfaeBdbaDcefgDal9hmbkkaok:3ldrue9:8Jjjjjbc;Wb9Rgr8Kjjjjbcbhwarcxfcbc;Kbz:xjjjb8AdnabaeSmbabaeadcdtz:wjjjb8AkarcualcdtalcFFFFi0EgDcbyd;y:L:cjbHjjjjbbgqBdxarceBd2aqcbaialavcbarcxfz:djjjbcualcx2alc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbhkarcxfaryd2gxcdtfakBdbaraxcefgmBd2akaialavcbcbz:ejjjb8AarcxfamcdtfaDcbyd;y:L:cjbHjjjjbbgiBdbaraxcdfgvBd2arcxfavcdtfcuaialaeadaqz:fjjjbgecltaecjjjjiGEcbyd;y:L:cjbHjjjjbbgqBdbaqaeaiakalz:gjjjbaxcifhkdnadTmbaoaoNhocbhwabhlcbheindnaqaialydbgvcdtfydbcdtfIdbao9ETmbalclf8PdbhPabawcdtfgDavBdbaDclfaP83dbawcifhwkalcxfhlaecifgead6mbkkdnakTmbaxcdtarcxffcwfhlinalydbcbyd;C:L:cjbH:bjjjbbalc98fhlakcufgkmbkkarc;Wbf8Kjjjjbawk;lOoDud99oue99vuv998Jjjjjbc;Wb9Rgw8KjjjjbdndnarmbcbhDxekawcxfcbc;Kbz:xjjjb8Aawcuadcx2adc;v:Q;v:Qe0Ecbyd;y:L:cjbHjjjjbbgqBdxawceBd2aqaeadaicbcbz:ejjjb8AawcuadcdtadcFFFFi0Egkcbyd;y:L:cjbHjjjjbbgxBdzawcdBd2adcd4adfhecehiinaigmcethiamae6mbkcbhPawcuamcdtgsamcFFFFi0Ecbyd;y:L:cjbHjjjjbbgzBdCawciBd2dndnar:ZgH:rJbbbZMgO:lJbbb9p9DTmbaO:Ohixekcjjjj94hikamcufhAc:bwhCcbhXadhQcbhLinaiaCcufgeaiae9iEaPcefaiaP9kEhDdndnadTmbaDcuf:YhOaqhiaxheadhKindndnaiIdbaONJbbbZMgY:lJbbb9p9DTmbaY:Oh8Axekcjjjj94h8Aka8AcCth8AdndnaiclfIdbaONJbbbZMgY:lJbbb9p9DTmbaY:OhExekcjjjj94hEkaEcqta8AVh8AdndnaicwfIdbaONJbbbZMgY:lJbbb9p9DTmbaY:OhExekcjjjj94hEkaea8AaEVBdbaicxfhiaeclfheaKcufgKmbkazcFeasz:xjjjbh3cbh5cbh8Eindna3axa8Ecdtfydbg8Acm4a8A7c:v;t;h;Ev2gics4ai7aAGgKcdtfgEydbgecuSmbaea8ASmbcehiina3aKaifaAGgKcdtfgEydbgecuSmeaicefhiaea8A9hmbkkaEa8ABdba5aecuSfh5a8Ecefg8Ead9hmbxdkkazcFeasz:xjjjb8Acbh5kdnaQ:ZgYaH:taD:YgOaC:Y:tg8FNaX:Zgaa5:Zgh:tNaaaH:taOaP:Y:tggNahaY:tNMg8JJbbbb9BmbaYaa:taga8FahaH:tNNNa8J:vaOMhOkaPaDa5ar0geEhPaXa5aeEhXdna5arSmbaDaCaeEgCaP9Rcd9imbdndnaLcl0mbdnaOJbbbZMgO:lJbbb9p9DTmbaO:Ohixdkcjjjj94hixekaPaCfcd9Thika5aQaeEhQaLcefgLcs9hmekkdndnaXmbcihicbhDxekawakcbyd;y:L:cjbHjjjjbbg8ABdKawclBd2aPcuf:YhYdnadTmbaqhiaxheadhKindndnaiIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:OhExekcjjjj94hEkaEcCthEdndnaiclfIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:Oh3xekcjjjj94h3ka3cqtaEVhEdndnaicwfIdbaYNJbbbZMgO:lJbbb9p9DTmbaO:Oh3xekcjjjj94h3kaeaEa3VBdbaicxfhiaeclfheaKcufgKmbkkawcuazama8Aaxadz:mjjjbgDc32giaDc;j:KM;jb0Ecbyd;y:L:cjbHjjjjbbgeBd3awcvBd2aecbaiz:xjjjbh3avcd4hxdnadTmbdnalTmbaxcdth8Ea8AhEaqhealhKadhAina3aEydbc32fgiaeIdbaiIdbMUdbaiaeclfIdbaiIdlMUdlaiaecwfIdbaiIdwMUdwaiaKIdbaiIdxMUdxaiaKclfIdbaiIdzMUdzaiaKcwfIdbaiIdCMUdCaiaiIdKJbbjZMUdKaEclfhEaecxfheaKa8EfhKaAcufgAmbxdkka8AhKaqheadhEina3aKydbc32fgiaeIdbaiIdbMUdbaiaeclfIdbaiIdlMUdlaiaecwfIdbaiIdwMUdwaiaiIdxJbbbbMUdxaiaiIdzJbbbbMUdzaiaiIdCJbbbbMUdCaiaiIdKJbbjZMUdKaKclfhKaecxfheaEcufgEmbkkdnaDTmba3hiaDheinaiaiIdbJbbbbJbbjZaicKfIdbgO:vaOJbbbb9BEgONUdbaiclfgKaOaKIdbNUdbaicwfgKaOaKIdbNUdbaicxfgKaOaKIdbNUdbaiczfgKaOaKIdbNUdbaicCfgKaOaKIdbNUdbaic3fhiaecufgembkkcbhEawcuaDcdtgCaDcFFFFi0Egicbyd;y:L:cjbHjjjjbbgeBdaawcoBd2awaicbyd;y:L:cjbHjjjjbbg8EBd8KaecFeaCz:xjjjbh5dnadTmbaoJbbjZJbbjZaY:vaPceSENgOaONhYaxcdthxalheinaYaecN:H:cjbalEgKIdwa3a8AydbgAc32fgiIdC:tgOaONaKIdbaiIdx:tgOaONaKIdlaiIdz:tgOaONMMNaqcwfIdbaiIdw:tgOaONaqIdbaiIdb:tgOaONaqclfIdbaiIdl:tgOaONMMMhOdndna5aAcdtgifgKydbcuSmba8EaifIdbaO9ETmekaKaEBdba8EaifaOUdbka8Aclfh8AaqcxfhqaeaxfheadaEcefgE9hmbkkaba5aCz:wjjjb8Acrhikaicdthiawcxfc98fheinaeaifydbcbyd;C:L:cjbH:bjjjbbaic98fgimbkkawc;Wbf8KjjjjbaDk:Pdidui99ducbhi8Jjjjjbca9Rglcbyd1:G:cjbBdKalcb8Pdj:G:cjb83izalcbydN:G:cjbBdwalcb8Pd:m:G:cjb83ibdndnaembJbbjFhvJbbjFhoJbbjFhrxekadcd4cdthwincbhdinalczfadfgDabadfIdbgvaDIdbgoaoav9EEUdbaladfgDavaDIdbgoaoav9DEUdbadclfgdcx9hmbkabawfhbaicefgiae9hmbkalIdwalIdK:thralIdlalIdC:thoalIdbalIdz:thvkJbbbbavavJbbbb9DEgvaoaoav9DEgvararav9DEk:H8Modui99lud99Aus998Jjjjjbcji9RgD8KjjjjbcbhqaDcxfcbc;Kbz:xjjjb8AaDcbBdwaD9cb83ibaDcbyd;i:L:cjbBd1eaDcb8Pd;a:L:cjb83ijeaDcbyd;u:L:cjbBd94aDcb8Pd;m:L:cjb83i9WdndnavmbJbbjFhkJbbjFhxJbbjFhmxekaocd4cdthPalhsincbhzinaDcjefazfgHasazfIdbgkaHIdbgxaxak9EEUdbaDc;WbfazfgHakaHIdbgxaxak9DEUdbazclfgzcx9hmbkasaPfhsaqcefgqav9hmbkaDId94aDId1e:thmaDIdtaDId:ee:thxaDId9WaDIdje:thkkJbbbbhOdnar:YgAJq;x8J88MaA:vJbbbbakakJbbbb9DEgkaxaxak9DEgkamamak9DENgxJbbbb9Bmbarc9:f:Yax:vhOkaDcCfhCaDcxfcxfhXcbhzinaDazfaDcjefazfIdbgkaxaDc;WbfazfIdbak:t:tJbbb:;NMUdbazclfgzcx9hmbkcbhQaDarar2gLar2gzcbyd;y:L:cjbHjjjjbbgHBdxaDceBd2aHcbazz:xjjjbgKcbcbadaialaoaraOaDawz:rjjjbcdhYaDcuaLcdtaLcFFFFi0Eg8Acbyd;y:L:cjbHjjjjbbgEBdzaDcdBd2aDcjefcbarz:xjjjb8Acbh3dnaLTmbdnarcb9kmbaKhzaEhHaLhsincbh3aHcbcuazaDcjefarz:AjjjbEBdbazarfhzaHclfhHascufgsmbxdkkaKhPcbh3cbhvindndnaKavar2faDcjefarz:AjjjbTmbcbhHaPhzarhsinazaHazRbbgqfgHcbaqE86bbazcefhzascufgsmbkaEavcdtfa3BdbaHa3fh3xekaEavcdtfcuBdbkaParfhPavcefgvaL9hmbkkdnabTmbaDcua3cotgza3cFFF8F0Ecbyd;y:L:cjbHjjjjbbgQBdCcihYaDciBd2aQcbazz:xjjjb8AaXhCkdnawceGmbaCa8Acbyd;y:L:cjbHjjjjbbg5BdbaDaYcefgzBd2aDcxfazcdtfaLcbyd;y:L:cjbHjjjjbbgzBdbaDaYcdfgYBd2azcbaLz:xjjjbh8EarcufhXdnarci9imbarc9:fhCararcef2aKfcefh8Aceh8Fina8Far2hPa8AhvcehqindnaEaqaPfcdtfydbcuSmbavhzaChHinazazRbbgscuasE86bbazcefhzaHcufgHmbkkavarfhvaqcefgqaX9hmbka8AaLfh8Aa8Fcefg8FaX9hmbkkarce9imbcbh8Acbhqcbhvina8EaqfhscbhzindnasazfgHRbbmbaHce86bba5a8AcdtfaqazfBdba8Acefh8Akarazcefgz9hmbkaqarfhqavcefgvar9hmbka8ATmbaKcefhaaKc9:fhharc9:fhgarci9ih8Jina8Ea5a8Acufg8Acdtfydbgvfcb86bbavar2hPdna8JmbaEavcdtfydbcuSmbaKaPfhHaghqindnaHcefgzRbbgscFe9hmbaHRbbmbcbhskazas86bbazhHaqcufgqmbkaharavcef2fhzaXhsindnazRbbgHcFe9hmbazcefRbbmbcbhHkazaH86bbazcufhzascufgsce9kmbkkaaaPfh8Kavavar9Ug8Lar29Rh8FcbhCindnaCceScuaCEa8Ffgzce9imbazaX9ombcuaCciSaCcdSEa8LfgHce9imbaHaX9ombaEaHar2azfg8McdtfydbcuSmba8Jmbaaa8Mar2fhzcbhqa8KhsaghvinazazRbbgHcbaHaHcFeSEasRbbEgP86bbascefhsazcefhzaPaH7aqVhqavcufgvmbkaqcFeGTmba8Ea8MfgzRbbmbazce86bba5a8Acdtfa8MBdba8Acefh8AkaCcefgCcl9hmbka8AmbkkdnaQTmbaKaEaQadaialaoaraOaDawz:rjjjba3TmbJbbjZaO:vhkawcjjjjlGhPdnawcdGTmbJbbnnaOaON:vh8NakJbbbZNhyaQhzinazczfgsIdbg8PazcCfIdbgx:vhmazcxfgqIdbgIax:vhAazcwfgvIdbg8Rax:vh8SakazydbgHcFrG:ZNhRakaHcq4cFrG:ZNh8UakaHcC4cFrG:ZNh8VdnaxJ:p;c;188Ng8WazcKfIdbMg8X:laxJ:983:g81Ngx9ETmba8Wazc3fIdbMazc8KfIdbg8Ya8Ya8X:vg8YN:tg8Z:lax9ETmba8WazcafIdbMazcyfIdbg8Wa8Wa8X:vg80N:tazc8SfIdba8Wa8YN:tg8Wa8Wa8Z:vg8WN:tg81:lax9ETmba8PJ:p;c;188NazcUfIdb:ta80a8RJ:p;c;188Nazc8WfIdb:tg8PN:ta8WaIJ:p;c;188Nazc80fIdb:ta8Ya8PN:tgIN:ta81:vgxam:tg8Ra8RNa8Pa8X:va8YaIa8Z:va8WaxN:tg8XN:ta80axN:tg8Wa8S:tg8Ya8YNa8XaA:tg8Ya8YNMMa8N9DTmbaxaRaxaR9EEgxakaRMgmaxam9DEhma8Xa8Ua8Xa8U9EEgxaka8UMgAaxaA9DEhAa8Wa8Va8Wa8V9EEgxaka8VMg8Saxa8S9DEh8SkdnaPTmbayaRMhmaya8UMhAaya8VMh8SkasamUdbaqaAUdbava8SUdbazc;abfhza3cufg3mbxdkkdnaPTmbakJbbbZNhxaQhzinazczfaxakazydbgHcFrG:ZNMUdbazcxfaxakaHcq4cFrG:ZNMUdbazcwfaxakaHcC4cFrG:ZNMUdbazc;abfhza3cufg3mbxdkkaQcCfhzinazc98fgHaHIdbazIdbgk:vUdbazc94fgHaHIdbak:vUdbazctfgHaHIdbak:vUdbazc;abfhza3cufg3mbkkcbhsdndnarcd9imbarcufh3aEarcdtfhadnabmbaKcefg8Mararcefgz2fh8JaKazfhba8MaLfh8Ecbhscbh8Kina8Kar2h8La8Mheabh8Aa8Eh8Fa8Jh5cbhXindnaEaXa8LfgqcdtgzfgHclfydbaHydbGaaazfgzydbGazclfydbGcuSmbclcbaKaqar2fgzarfRbbEazRbbcb9hVczcbazaLfgzRbbEVc;abcbazarfRbbEVhPaehza8AhHa8Fhqa5hva3hQindnaPclcbaHRbbEazRbbcb9hVczcbaqRbbEVc;abcbavRbbEVgPcetVgCTmbaCcFeSmbasaCRb;W;p:cjbfhskazcefhzaHcefhHaqcefhqavcefhvaQcufgQmbkkaearfhea8Aarfh8Aa8Farfh8Fa5arfh5aXcefgXa39hmbka8MaLfh8MabaLfhba8EaLfh8Ea8JaLfh8Ja8Kcefg8Ka39hmbxdkkJbbjZaO:vgkakJk;x8J88NNh8RawcdGh8EaDIdwhkaDIdlhxaDIdbhmcbhscbhPinaPar2h8KcbhvindnaEava8KfgqcdtgzfgHclfydbaHydbGaaazfgzydbGazclfydbGcuSmbcbh8AclcbaKaqar2fgYarfRbbEaYRbbcb9hVczcbaYaLfg8JRbbEVc;abcba8JarfRbbEVh8Lindna8LclcbaYa8Ag8Mcefg8AfgzarfRbbEazRbbcb9hVczcba8Ja8AfgzRbbEVc;abcbazarfRbbEVg8LcetVgCTmbaCcFeSmbcbhqdndndnaCRb;W;n:cjbcufPdebdka8ETmeaCcC2gz8Ve;W:L:cjbcltaz8Ve;Y:L:cjbcsGVh8FaKa8Mfh5cxhzaDcjefhHinaHaQaEa8Faz4gqce4ceGavfaqcd4ceGaPfar2fgXcdtfydbcotfa5aqceGfaXar2fRbbcotfcnfBdbaHclfhHazc98fgzc989hmbkaDydjegzIdyaDyd:megHIdyMaDyd:eegqIdyaDyd1egXIdyMMg8XaqIdwaXIdwMJbbbZNgANazIdUaHIdUMaqIdUaXIdUMMg8WMg8Sa8SMazIdaaHIdaMaqIdaaXIdaMMg8YaqIdzaXIdzMJbbbZNg8SNMa8SNazId8SaHId8SMaqId8SaXId8SMMgRa8SNazId80aHId80MaqId80aXId80MMg8UMg8Sa8SMazId3aHId3MaqId3aXId3MMg8VaqIdxaXIdxMJbbbZNg8SNMa8SNazId8KaHId8KMaqId8KaXId8KMMg8Za8SNazId8WaHId8WMaqId8WaXId8WMMg80Mg8Sa8SMazIdKaHIdKMaqIdKaXIdKMMgyaANMaANazId88aHId88MaqId88aXId88MMg8PMMM:lgIa8RazIdCaHIdCMaqIdCaXIdCMMN9Ea8XazIdwaHIdwMJbbbZNgANa8WMg8Sa8SMa8YazIdzaHIdzMJbbbZNg8SNMa8SNaRa8SNa8UMg8Sa8SMa8VazIdxaHIdxMJbbbZNg8SNMa8SNa8Za8SNa80Mg8Sa8SMayaANMaANa8PMMM:laIJ;d;1UZN9DGhqxekaKa8Mfh8FcbhzcrhHindnaCaz4ceGTmba8FazceGfazce4ceGavfazcd4aPfar2fgqar2fRbbgXcFeSmbaQaEaqcdtfydbcotfaXcotfc9efRbbaH4ceGTmbcbhqxdkaHcufhHcehqazcefgzcw9hmbkkaCcC2aqcq2fgH8Ve;W:L:cjbgzTmbaHc;Y:L:cjbfhqaKa8MfhCabasc8K2fhHindnasae9pmbaHaQaEazcD4ceGavfazcq4ceGaPfar2fgXcdtfydbcotfaCazcw4ceGfaXar2fRbbcotfgXc9ifIdbamMUdbaHclfaXc9mfIdbaxMUdbaHcwfaXc9qfIdbakMUdbaHcxfamaQaEazcv4ceGavfazco4ceGaPfar2fgXcdtfydbcotfaCazcl4ceGfaXar2fRbbcotfgXc9ifIdbMUdbaHczfaxaXc9mfIdbMUdbaHcCfakaXc9qfIdbMUdbaHcKfamaQaEazce4ceGavfazcd4ceGaPfar2fgXcdtfydbcotfaCazceGfaXar2fRbbcotfgzc9ifIdbMUdbaHc3faxazc9mfIdbMUdbaHcafakazc9qfIdbMUdbkaHc8KfhHascefhsaq8Vebhzaqcdfhqazmbkka8Aa39hmbkkavcefgva39hmbkaPcefgPa39hmbkaDyd2gYTmekaYcdtaDcxffc98fhzinazydbcbyd;C:L:cjbH:bjjjbbazc98fhzaYcufgYmbkkaDcjif8Kjjjjbask;Kxmiue99due99euz99eui99eud99dud99oudnalTmbaocd4hkaqcdGhxarc99fhqarcethmawawMhPcbhsindndnawavaiascdtfgoclfydbak2cdtfgzIdwgHavaoydbak2cdtfgOIdwgA:tgCaCNazIdbgXaOIdbgQ:tgLaLNazIdlgKaOIdlgY:tg8Aa8ANMMgEavaocwfydbak2cdtfgoIdwg3aA:tg5a5NaoIdbg8EaQ:tg8Fa8FNaoIdlgaaY:tghahNMMggaEag9EEgEa3aH:tgHaHNa8EaX:tgHaHNaaaK:tgHaHNMMgHaEaH9EE:rNgHaHMgH:lJbbb9p9DTmbaH:Ohoxekcjjjj94hokdnaLahNa8Aa8FN:tgHaHNa8Aa5NaCahN:tgXaXNaCa8FNaLa5N:tgKaKNMMg3Jbbbb9BmbJbbjZhEdnaoceaoce9kEgoamaoam9iEg8Jcd9imbJbbjZa8J:Z:vhEkarcb9imbaAaDIdw:th8KaYaDIdl:th8LaQaDIdb:th8Ma8Jcba8Jcb9kEh8NdnadTmbaHJbbjZa3:rgA:vgQNg3aAa8Jcefa8Jcdf2:Y:vgANh8EaKaQNgKaANhyaXaQNgXaXaANNh8PcbhIina8Jcba8Jcb9kEcefh8RaEaI:ZNgQaCNa8KMhgaQa8ANa8LMh8SaQaLNa8MMhRcbhzindndnaPaEaz:ZNgQahNa8SMgYNgH:lJbbb9p9DTmbaH:OhOxekcjjjj94hOkaOce91goaqaoaq6Eh8UdndnaPaQa5NagMgHNga:lJbbb9p9DTmbaa:Oh8Vxekcjjjj94h8Vka8Ua8Vce91goaqaoaq6Eg8Wcefar2fcefgoar2h8XdndnaPaQa8FNaRMgQNga:lJbbb9p9DTmbaa:Oh8Yxekcjjjj94h8Ykadaeaocdtfydbcotfaba8Yce91goaqaoaq6Eg8Zfa8XfcefRbbcotfgocnfa8Ucqta8ZcCtVa8WVBdbaoc9efg8Ua8URbbcea8YceGaOcetcdGVa8VcdtclGVtV86bbaoc9ifgOaQaANaOIdbMUdbaoc9mfgOaYaANaOIdbMUdbaoc9qfgOaHaANaOIdbMUdbaoc9ufgOaAaOIdbMUdbdnaxTmbaoc9yfgOa8PaOIdbMUdbaoc9CfgOaKayNaOIdbMUdbaoc9GfgOa3a8ENaOIdbMUdbaoc9KfgOaXayNaOIdbMUdbaoc9OfgOaXa8ENaOIdbMUdbaoc2fgOaKa8ENaOIdbMUdbaoc9WfgOaXaAa3aHNaXaQNaKaYNMMgY:mNgQNaOIdbMUdbaoctfgOaKaQNaOIdbMUdbaoc94fgOa3aQNaOIdbMUdbaoc98fgoaoIdbaYaQN:tUdbka8Razcefgz9hmbka8Jcufh8JaIa8NShoaIcefhIaoTmbxdkkcbh8Vina8Jcba8Jcb9kEcefh8UaEa8V:ZNgAaCNa8KMhYaAa8ANa8LMhHaAaLNa8MMhXcbhoindndnaPaEao:ZNgAahNaHMNgQ:lJbbb9p9DTmbaQ:Ohzxekcjjjj94hzkazce91gzaqazaq6EhzdndnaPaAa5NaYMNgQ:lJbbb9p9DTmbaQ:OhOxekcjjjj94hOkazaOce91gOaqaOaq6Ecefar2fcefar2hzdndnaPaAa8FNaXMNgA:lJbbb9p9DTmbaA:OhOxekcjjjj94hOkabaOce91gOaqaOaq6Efazfcefce86bba8Uaocefgo9hmbka8Jcufh8Ja8Va8NShoa8Vcefh8VaoTmbkkascifgsal6mbkkk:Nvezu8Jjjjjbcjd9Rgb8Kjjjjbcbheabcbcjdz:xjjjbhdc:W:H:cjbhbinabRbbgicC2glabcqf8Veb87e;4:L:cjbalabcdfgv8Peb83e;W:L:cjbaiabcefRbb86b;W;n:cjbadaifce86bbalavabcxfceaetc:F:d;avGEgi8Peb83e;6:L:cjbalai8Vew87e:c:M:cjbabcQfhbaecefgecK9hmbkcbhoinc;Y:L:cjbhrcbhvindnadavfgwRbbce9hmbavcC2c;W:L:cjbfhDcbhbcehqavc;W;n:cjbfhkinabcitc:G:H:cjbfhlcbhbcbheinaeavab4ceGalabfRbbtVheabcefgbcw9hmbkdnadaecFeGgxfgmRbbmbaxcC2c;W:L:cjbfhPcbhbcehsindnaDabcq2gif8VebgbTmbaraifheaPaifhiinaialabcl4csGfRbbcltalabcw4csGfRbbcwtValabcsGfRbbV87ebaicdfhiae8VebhbaecdfheabmbkkcehbasceGhecbhsaembkamce86bbaxakRbb86b;W;n:cjbkcehbaqceGhlcbhqalmbkawcd86bbkarcCfhravcefgvcjd9hmbkaocefgoci9hmbkcbhic;W:L:cjbhvincuhlavhbinalcefhlab8Vebheabcdfhbaembkaial86b;W;p:cjbavcCfhvaicefgicjd9hmbkadcjdf8Kjjjjbk9DeeuabcFeaicdtz:xjjjbhlcbhbdnadTmbindnalaeydbcdtfgiydbcu9hmbaiabBdbabcefhbkaeclfheadcufgdmbkkabk;Bidqui998Jjjjjbc;Wb9Rgl8Kjjjjbalcxfcbc;Kbz:xjjjb8Aadcd4adfhvcehoinaogrcethoarav6mbkalcuarcdtgoarcFFFFi0Ecbyd;y:L:cjbHjjjjbbgvBdxavcFeaoz:xjjjbhwdnadTmbaicd4hDarcufhqcbhkindndnawcbaeakaD2cdtfgrydlgiaicjjjj94SEgocH4ao7c:F:b:DD2cbarydbgxaxcjjjj94SEgocH4ao7c;D;O:B8J27cbarydwgmamcjjjj94SEgrcH4ar7c:3F;N8N27aqGgvcdtfgrydbgocuSmbam::hPai::hsax::hzcehiinaihrdnaeaoaD2cdtfgiIdbaz9CmbaiIdlas9CmbaiIdwaP9BmikarcefhiawavarfaqGgvcdtfgrydbgocu9hmbkkarakBdbakhokabakcdtfaoBdbakcefgkad9hmbkkalydxcbyd;C:L:cjbH:bjjjbbalc;Wbf8Kjjjjbk9teiucbcbyd;G:L:cjbgeabcifc98GfgbBd;G:L:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaik;LeeeudndnaeabVciGTmbabhixekdndnadcz9pmbabhixekabhiinaiaeydbBdbaiclfaeclfydbBdbaicwfaecwfydbBdbaicxfaecxfydbBdbaeczfheaiczfhiadc9Wfgdcs0mbkkadcl6mbinaiaeydbBdbaeclfheaiclfhiadc98fgdci0mbkkdnadTmbinaiaeRbb86bbaicefhiaecefheadcufgdmbkkabk;aeedudndnabciGTmbabhixekaecFeGc:b:c:ew2hldndnadcz9pmbabhixekabhiinaialBdbaicxfalBdbaicwfalBdbaiclfalBdbaiczfhiadc9Wfgdcs0mbkkadcl6mbinaialBdbaiclfhiadc98fgdci0mbkkdnadTmbinaiae86bbaicefhiadcufgdmbkkabk9teiucbcbyd;G:L:cjbgeabcrfc94GfgbBd;G:L:cjbdndnabZbcztgd9nmbcuhiabad9RcFFifcz4nbcuSmekaehikaikTeeucbabcbyd;G:L:cjbge9Rcifc98GaefgbBd;G:L:cjbdnabZbcztge9nmbabae9RcFFifcz4nb8Akk6eiucbhidnadTmbdninabRbbglaeRbbgv9hmeaecefheabcefhbadcufgdmbxdkkalav9Rhikaikk;0vdbcj:Gdk;yvFFuuFFuuFFuuFFuFFFuFFFuFbbbbbbbbebbbdbbbbbbbebbbebbbdbbbbbbbbbbbeeeeeebebbeebbebbebbbeeebbbbebbbbbbbbbbbbbbbbbbbeeeeeeebebbbeeebbeebbbbbebbbbbebebbbbbbbbbbbbbbbdiorbelvlbodveribbbbbbbbbbbbbbbbbbbbbbebbbbbbbbbbbbbbbbbbbbbibbbbbbbbbbbbbbbbbbbbbobbbbbbbbbbbbbbbbbbbbbrbaebbbbbbbbbbbbbbbbbbsd8We8YbbbbbbbhiaebbbbbbQe8Ke9cebbbbbbbbbbbbbbbbLb8KebbbbbbbbbbbbbbbbbbKbbbbbbbbbbbbbbbbbbbbbYeJbilbbbbbbbbbbbbbbbbEe80e8WlbbbbbbzlAbbbbbbb5eJdnibbbbbbai8Kbbbbbbb8Ee9ce8Ylcibbbb8Yebbbbbbbb8FdOlAdbbbbbb80e8Ylbbbbbb88eTi8KiJv8Jlbbbbbbbbbbbb89e9td8Kv9qibbbbndlvaibbbbZd8Li8KvbbbbbbJdTibbbbbb9Pe81b9GvoiBvbbbbbbbbbbbb9Re9JbvoWibbbbvibbbbbbbb9VeWi9Gvbbbbbb8WvBbbbbbbb9:b9ceBvbbbbbbbbbbbbbbbbubWibbbbbbbbbbbbbbbbbb;Wd9hvSrbbbbbbWl9NvbbbbbbFbbbbbbbbbbbbbbbbbbbbbFFuuFFuuFFuuFFuFFFuFFFuFbc;y:Ldkxebbbdbbb;W:Obb",b=new Uint8Array([32,0,65,2,1,106,34,33,3,128,11,4,13,64,6,253,10,7,15,116,127,5,8,12,40,16,19,54,20,9,27,255,113,17,42,67,24,23,146,148,18,14,22,45,70,69,56,114,101,21,25,63,75,136,108,28,118,29,73,115]);if(typeof WebAssembly!="object")return{supported:!1};var e,n=WebAssembly.instantiate(c(a),{}).then(function(h){e=h.instance,e.exports.__wasm_call_ctors()});function c(h){for(var s=new Uint8Array(h.length),o=0;o<h.length;++o){var k=h.charCodeAt(o);s[o]=k>96?k-97:k>64?k-39:k+4}for(var w=0,o=0;o<h.length;++o)s[w++]=s[o]<60?b[s[o]]:(s[o]-60)*64+s[++o];return s.buffer.slice(0,w)}function d(h){if(!h)throw new Error("Assertion failed")}function t(h){return new Uint8Array(h.buffer,h.byteOffset,h.byteLength)}function r(h,s,o,k){var w=e.exports.sbrk,I=w(o*4),O=w(o*k*4),x=new Uint8Array(e.exports.memory.buffer);x.set(t(s),O),h(I,O,o,k*4),x=new Uint8Array(e.exports.memory.buffer);var z=new Uint32Array(o);return new Uint8Array(z.buffer).set(x.subarray(I,I+o*4)),w(I-w(0)),z}function i(h,s,o){var k=e.exports.sbrk,w=k(s.length*4),I=k(o*4),O=new Uint8Array(e.exports.memory.buffer),x=t(s);O.set(x,w);var z=h(I,w,s.length,o);O=new Uint8Array(e.exports.memory.buffer);var p=new Uint32Array(o);new Uint8Array(p.buffer).set(O.subarray(I,I+o*4)),k(w-k(0));for(var g=0;g<s.length;++g)s[g]=p[s[g]];return[p,z]}function l(h){for(var s=0,o=0;o<h.length;++o){var k=h[o];s=s<k?k:s}return s}function m(h,s,o,k,w,I,O,x,z){var p=e.exports.sbrk,g=p(4),M=p(o*4),N=p(w*I),y=p(o*4),v=new Uint8Array(e.exports.memory.buffer);v.set(t(k),N),v.set(t(s),y);var u=h(M,y,o,N,w,I,O,x,z,g);v=new Uint8Array(e.exports.memory.buffer);var A=new Uint32Array(u);t(A).set(v.subarray(M,M+u*4));var B=new Float32Array(1);return t(B).set(v.subarray(g,g+4)),p(g-p(0)),[A,B[0]]}function f(h,s,o,k,w,I,O,x,z,p,g,M,N){var y=e.exports.sbrk,v=y(4),u=y(o*4),A=y(w*I),B=y(w*x),H=y(z.length*4),T=y(o*4),q=p?y(w):0,$=new Uint8Array(e.exports.memory.buffer);$.set(t(k),A),$.set(t(O),B),$.set(t(z),H),$.set(t(s),T),p&&$.set(t(p),q);var ka=h(u,T,o,A,w,I,B,x,H,z.length,q,g,M,N,v);$=new Uint8Array(e.exports.memory.buffer);var de=new Uint32Array(ka);t(de).set($.subarray(u,u+ka*4));var te=new Float32Array(1);return t(te).set($.subarray(v,v+4)),y(v-y(0)),[de,te[0]]}function j(h,s,o,k,w,I,O,x,z,p,g,M,N){var y=e.exports.sbrk,v=y(4),u=y(w*I),A=y(w*x),B=y(z.length*4),H=y(o*4),T=p?y(w):0,q=new Uint8Array(e.exports.memory.buffer);q.set(t(k),u),q.set(t(O),A),q.set(t(z),B),q.set(t(s),H),p&&q.set(t(p),T);var $=h(H,o,u,w,I,A,x,B,z.length,T,g,M,N,v);q=new Uint8Array(e.exports.memory.buffer),t(s).set(q.subarray(H,H+$*4)),t(k).set(q.subarray(u,u+w*I)),t(O).set(q.subarray(A,A+w*x));var ka=new Float32Array(1);return t(ka).set(q.subarray(v,v+4)),y(v-y(0)),[$,ka[0]]}function U(h,s,o,k){var w=e.exports.sbrk,I=w(o*k),O=new Uint8Array(e.exports.memory.buffer);O.set(t(s),I);var x=h(I,o,k);return w(I-w(0)),x}function L(h,s,o,k,w,I,O,x){var z=e.exports.sbrk,p=z(x*4),g=z(o*k),M=w?z(o*I):0,N=new Uint8Array(e.exports.memory.buffer);N.set(t(s),g),w&&N.set(t(w),M);var y=h(p,g,o,k,M,I,O,x);N=new Uint8Array(e.exports.memory.buffer);var v=new Uint32Array(y);return t(v).set(N.subarray(p,p+y*4)),z(p-z(0)),v}function C(h,s,o,k,w,I,O,x,z){var p=e.exports.sbrk,g=p(4),M=p(o*4),N=p(w*I),y=p(o*4),v=O?p(w):0,u=new Uint8Array(e.exports.memory.buffer);u.set(t(k),N),u.set(t(s),y),O&&u.set(t(O),v);var A=h(M,y,o,N,w,I,v,x,z,g);u=new Uint8Array(e.exports.memory.buffer);var B=new Uint32Array(A);t(B).set(u.subarray(M,M+A*4));var H=new Float32Array(1);return t(H).set(u.subarray(g,g+4)),p(g-p(0)),[B,H[0]]}function J(h,s,o,k,w,I,O){var x=e.exports.sbrk,z=x(o*4),p=x(w*I),g=x(o*4),M=new Uint8Array(e.exports.memory.buffer);M.set(t(k),p),M.set(t(s),g);var N=h(z,g,o,p,w,I,O);M=new Uint8Array(e.exports.memory.buffer);var y=new Uint32Array(N);return t(y).set(M.subarray(z,z+N*4)),x(z-x(0)),y}function V(h,s,o,k,w,I){var O=e.exports.sbrk,x=O(o.byteLength),z=O(s.byteLength),p=new Uint8Array(e.exports.memory.buffer);p.set(t(o),x),p.set(t(s),z);var g=o.byteLength/k,M=h(0,0,z,s.length,x,g,k,w,I),N=O(M*9*4),y=h(N,M,z,s.length,x,g,k,w,I);d(y<=M),p=new Uint8Array(e.exports.memory.buffer);var v=new Float32Array(y*9);return t(v).set(p.subarray(N,N+v.byteLength)),O(x-O(0)),v}var K={LockBorder:1,Sparse:2,ErrorAbsolute:4,Prune:8,Regularize:16,Permissive:32,RegularizeLight:64,PreserveFolds:128,ErrorClamped:256,_InternalDebug:1<<30},W={Shell:1,Solve:2,Thicken:0,_InternalDebug:1<<30};return{ready:n,supported:!0,compactMesh:function(h){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0);var s=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),o=i(e.exports.meshopt_optimizeVertexFetchRemap,s,l(h)+1);if(h!==s)for(var k=0;k<s.length;++k)h[k]=s[k];return o},generatePositionRemap:function(h,s){return d(h instanceof Float32Array),d(h.length%s==0),d(s>=3),r(e.exports.meshopt_generatePositionRemap,h,h.length/s,s)},simplify:function(h,s,o,k,w,I){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0),d(s instanceof Float32Array),d(s.length%o==0),d(o>=3),d(k>=0&&k<=h.length),d(k%3==0),d(w>=0);for(var O=0,x=0;x<(I?I.length:0);++x)d(I[x]in K),O|=K[I[x]];var z=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),p=m(e.exports.meshopt_simplify,z,h.length,s,s.length/o,o*4,k,w,O);return p[0]=h instanceof Uint32Array?p[0]:new h.constructor(p[0]),p},simplifyWithAttributes:function(h,s,o,k,w,I,O,x,z,p){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0),d(s instanceof Float32Array),d(s.length%o==0),d(o>=3),d(k instanceof Float32Array),d(k.length==w*(s.length/o)),d(w>=0),d(O==null||O instanceof Uint8Array),d(O==null||O.length==s.length/o),d(x>=0&&x<=h.length),d(x%3==0),d(z>=0),d(Array.isArray(I)),d(w>=I.length),d(I.length<=32);for(var g=0;g<I.length;++g)d(I[g]>=0);for(var M=0,g=0;g<(p?p.length:0);++g)d(p[g]in K),M|=K[p[g]];var N=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),y=f(e.exports.meshopt_simplifyWithAttributes,N,h.length,s,s.length/o,o*4,k,w*4,new Float32Array(I),O,x,z,M);return y[0]=h instanceof Uint32Array?y[0]:new h.constructor(y[0]),y},simplifyWithUpdate:function(h,s,o,k,w,I,O,x,z,p){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0),d(s instanceof Float32Array),d(s.length%o==0),d(o>=3),d(k instanceof Float32Array),d(k.length==w*(s.length/o)),d(w>=0),d(O==null||O instanceof Uint8Array),d(O==null||O.length==s.length/o),d(x>=0&&x<=h.length),d(x%3==0),d(z>=0),d(Array.isArray(I)),d(w>=I.length),d(I.length<=32);for(var g=0;g<I.length;++g)d(I[g]>=0);for(var M=0,g=0;g<(p?p.length:0);++g)d(p[g]in K),M|=K[p[g]];var N=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),y=j(e.exports.meshopt_simplifyWithUpdate,N,h.length,s,s.length/o,o*4,k,w*4,new Float32Array(I),O,x,z,M);if(h!==N)for(var g=0;g<y[0];++g)h[g]=N[g];return y},getScale:function(h,s){return d(h instanceof Float32Array),d(h.length%s==0),d(s>=3),U(e.exports.meshopt_simplifyScale,h,h.length/s,s*4)},simplifyPoints:function(h,s,o,k,w,I){return d(h instanceof Float32Array),d(h.length%s==0),d(s>=3),d(o>=0&&o<=h.length/s),k?(d(k instanceof Float32Array),d(k.length%w==0),d(w>=3),d(h.length/s==k.length/w),L(e.exports.meshopt_simplifyPoints,h,h.length/s,s*4,k,w*4,I||0,o)):L(e.exports.meshopt_simplifyPoints,h,h.length/s,s*4,void 0,0,0,o)},simplifySloppy:function(h,s,o,k,w,I){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0),d(s instanceof Float32Array),d(s.length%o==0),d(o>=3),d(k==null||k instanceof Uint8Array),d(k==null||k.length==s.length/o),d(w>=0&&w<=h.length),d(w%3==0),d(I>=0);var O=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),x=C(e.exports.meshopt_simplifySloppy,O,h.length,s,s.length/o,o*4,k,w,I);return x[0]=h instanceof Uint32Array?x[0]:new h.constructor(x[0]),x},simplifyPrune:function(h,s,o,k){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0),d(s instanceof Float32Array),d(s.length%o==0),d(o>=3),d(k>=0);var w=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h),I=J(e.exports.meshopt_simplifyPrune,w,h.length,s,s.length/o,o*4,k);return I=h instanceof Uint32Array?I:new h.constructor(I),I},remesh:function(h,s,o,k,w){d(h instanceof Uint32Array||h instanceof Int32Array||h instanceof Uint16Array||h instanceof Int16Array),d(h.length%3==0),d(s instanceof Float32Array),d(s.length%o==0),d(o>=3),d(k>=4&&k<=256);for(var I=0,O=0;O<(w?w.length:0);++O)d(w[O]in W),I|=W[w[O]];var x=h.BYTES_PER_ELEMENT==4?h:new Uint32Array(h);return V(e.exports.meshopt_remesh,x,s,o*4,k,I)}}})();var ae=!1,Pe=null,ee=()=>{let a=Ia(),b=Pa(),e=c=>c.width*c.height;return[a?.drew&&{kind:"WebGL",w:a.gl.drawingBufferWidth,h:a.gl.drawingBufferHeight,read(){return Xa(a,this.w,this.h)},c:a},b?.drew&&{kind:"canvas 2D",w:b.ctx.canvas.width,h:b.ctx.canvas.height,read:()=>xe(b)},fa&&{kind:"WebGPU",w:fa.width,h:fa.height,read:Ee}].filter(Boolean).sort((c,d)=>e({width:d.w,height:d.h})-e({width:c.w,height:c.h}))[0]};F.end.push(()=>{if(ae){let a=ee();Pe=a&&{w:a.w,h:a.h,kind:a.kind,data:a.read()},ae=!1}});var Aa=a=>{let b=[...a].sort((n,c)=>n-c),e=b.length>>1;return b.length?b.length%2?b[e]:(b[e-1]+b[e])/2:0};async function Ge({seconds:a=60}={}){let b=S.now(),e=()=>a*1e3-(S.now()-b),n=!0,c=async(g=null)=>{R.trial=g,Ea(),X.broke=null;try{let M=(await Oa(n))[1];if(X.broke)throw X.broke;return M}finally{R.trial=null}},d={},t=async(g=null)=>(ae=!0,await c(g),Pe),r=async()=>{R.list=[];let g=await c(),M=R.list;return R.list=null,{list:M,ms:g,now:{...D}}};F.redraw=null;let i=He();Y.calls.length=0;let l=await r();if(!l.list.length&&i&&(F.redraw=i,l=await r(),l.list.length||(F.redraw=null)),l.list.length||(n=!1,l=await r()),!l.list.length)return{nothing:!0};for(let g=0;g<3;g++)await c();let m=await t(),f={changed:0,worst:0};if(!m)return{nothing:!0};let j=async()=>{f.changed=f.worst=0,m=await t();for(let g=0;g<3;g++){let M=la(m.data,(await t()).data,m.w,m.h);f.changed=Math.max(f.changed,M.changed),f.worst=Math.max(f.worst,M.worst)}};await j(),f.worst>3&&n&&i&&!F.redraw&&(F.redraw=i,await c(),l=await r(),l.list.length?await j():(F.redraw=null,l=await r()));let U=f.worst>8,L=Aa([await c(),await c(),await c(),await c(),await c()]),C=L>80?4:L>25?6:L>8?12:30;async function J(g){let M=[],N=async H=>{for(let T=0;T<H;T++)await c(g.during)},y=await c(d),v=null;for(let H=0;H<C;H++){g.begin&&(g.begin(),await N(g.settle??2));let T=g.begin?Aa([await c(g.during??d),await c(g.during??d),await c(g.during??d)]):await c(g.during);if(H===0&&g.kind==="cure"&&(v=await t(g.during),v={w:v.w,h:v.h,data:v.data}),g.begin){g.end();for(let $=0;$<(g.settle??2);$++)await c()}let q=g.begin?Aa([await c(d),await c(d),await c(d)]):await c(d);M.push((y+q)/2-T),y=q}let u=Aa(M),A=1.4826*Aa(M.map(H=>Math.abs(H-u)))/Math.sqrt(M.length),B={id:g.id,kind:g.kind,title:g.title,what:g.what,assume:g.assume,objects:g.objects,into:g.into,gain:u,error:2.5*A,sure:Math.abs(u)>2.5*A&&Math.abs(u)>L*.02};if(v){let H=await t(),T=H.w===v.w&&H.h===v.h?la(H.data,v.data,H.w,H.h):{changed:1,worst:255};B.picture={...T,same:!U&&ya(T,f)}}return B}let V=[],K=[],W=async g=>{if(e()<0)return K.push(`${g.title}: no time left`),null;try{let M=await J(g);return V.push(M),M}catch(M){try{g.end?.()}catch{}return K.push(`${g.title}: ${M.message}`),null}finally{g.done?.()}};X.trying=!0;let h=g=>g.label?g.label.replace(/[\\s_.-]*\\d+$/,"")||g.label:g.key,{list:s}=l,o=m.kind==="canvas 2D",k=Ia(),w=(g,M)=>g.reduce((N,y)=>N+M(y),0),I=(g,M,N,y)=>W({id:g,kind:"cost",title:M,what:y,during:{skip:N}});if(await I("drawing","Everything that is drawn",()=>!0),o){for(let u of new Set(s.map(A=>A.kind)))await I(`2d-${u}`,`Drawing: ${u}`,A=>A.kind===u,[{draws:s.filter(A=>A.kind===u).length}]);let g=u=>{let A=new Map;for(let B of u)A.set(B.from,(A.get(B.from)??0)+1);return[...A].sort((B,H)=>H[1]-B[1]).slice(0,4).map(([B,H])=>({at:B,draws:H}))},M=s.filter(u=>u.glow),N=s.filter(u=>u.filter),y=s.filter(u=>u.hidden),v=s.filter(u=>u.waste>4);M.length&&await W({id:"glow",kind:"cost",title:"Glow and soft shadows (shadowBlur)",what:g(M),during:{glow:!0}}),N.length&&await W({id:"filter",kind:"cost",title:"Canvas filters",what:g(N),during:{filter:!0}}),y.length&&await W({id:"hidden",kind:"cure",title:"Skip what lies outside the canvas",objects:y.length,what:g(y),during:{hidden:!0}}),v.length&&(await W({id:"fit",kind:"cure",title:"Use pictures in the size they are shown",objects:v.length,what:[...new Map(v.map(u=>[u.source+u.size,{name:u.source,size:u.size,shown:u.shown,at:u.from}])).values()].slice(0,6),during:{fit:!0}}),je())}else{k?.drew&&await W({id:"pixels",kind:"cost",title:"Filling pixels",during:{pixel:!0}});let g=s.filter(u=>u.shadow);g.length&&await I("shadows","Shadow pass",u=>u.shadow,[{draws:g.length,triangles:w(g,u=>u.tris)}]);let M=new Map;for(let u of s)u.shadow||M.set(u.pass,[...M.get(u.pass)??[],u]);if(M.size>1)for(let[u,A]of[...M].slice(0,14))await I(`pass-${u}`,A[0].passLabel||`${A.length===1&&A[0].tris<=2?"Full-screen effect":"Pass"}${A[0].w?` ${A[0].w}x${A[0].h}`:""}${A[0].target?"":" to the screen"}`,B=>B.pass===u,[{draws:A.length,triangles:w(A,B=>B.tris)}]);let N=new Map;for(let u of s){let A=N.get(h(u))??{key:h(u),name:u.label?h(u):"",draws:0,triangles:0,shadowDraws:0};A.draws++,A.triangles+=u.tris,u.shadow&&A.shadowDraws++,N.set(A.key,A)}let y=[...N.values()],v=[...new Set([...[...y].sort((u,A)=>A.triangles-u.triangles).slice(0,5),...[...y].sort((u,A)=>A.draws-u.draws).slice(0,4)])];if(y.length>1)for(let u of v)await I(`object-${u.key}`,u.name||`Shader and geometry ${u.key}`,A=>h(A)===u.key,[{draws:u.draws,shadowDraws:u.shadowDraws,triangles:u.triangles}]);if(k?.two&&k.drew){let u=[];await c({ask:u});for(let B=0;B<4;B++)await c();let A=new Map;for(let[B,H,T]of u)B.getQueryParameter(H,34919)&&!B.getQueryParameter(H,34918)&&A.set(T.i,T),B.deleteQuery(H);if(A.size&&u.length===s.length){let B=[...A.values()],H=new Map;for(let T of B)T.shadow||H.set(h(T),(H.get(h(T))??0)+1);await W({id:"hidden",kind:"cure",title:"Skip objects that never reach the picture",objects:B.length,what:[{draws:B.length,of:s.length,inShadowPass:B.filter(T=>T.shadow).length,triangles:w(B,T=>T.tris),names:[...H].sort((T,q)=>q[1]-T[1]).slice(0,6).map(([T,q])=>`${T}${q>1?` x${q}`:""}`)}],during:{skip:T=>A.has(T.i)}})}}if(Y.scene)for(let u of Ke())await W(u)}let O=[],x=[];if(!o&&k?.two&&k.drew&&!U){let g=Ve(Z),M=new Set(s.flatMap(y=>y.textures)),N=[...k.textures.values()].filter(y=>M.has(y.id)&&y.target===3553&&y.mips&&Math.min(y.w,y.h)>=256&&ra(y)>5e5).sort((y,v)=>ra(v)-ra(y)).slice(0,24);for(let y of N){let v=0;for(;v<3&&Math.min(y.w,y.h)>>v+1>=64&&e()>0;){Va(k,y.id,v+1),await c();let u=await t();Va(k,y.id,0),await c();let A=la((await t()).data,u.data,u.w,u.h);if(!ya(A,f))break;v++}O.push({id:y.id,name:g.get(y.id)??"",from:y.from,w:y.w,h:y.h,bytes:ra(y),level:v})}}if(!o&&Y.scene&&La.supported&&!U){await La.ready;let g=Xe(La);for(let N of g)try{let y=1;for(let v of[.5,.25,.1]){if(e()<0)break;N.use(v),await c(),await c();let u=await t();N.use(1),await c();let A=la((await t()).data,u.data,u.w,u.h);if(!ya(A,f))break;y=v}x.push({name:N.name,triangles:N.triangles,copies:N.copies,share:y}),N.share=y}catch(y){N.use(1),K.push(`${N.name}: ${y.message}`)}let M=g.filter(N=>N.share<1);M.length&&await W({id:"lighter",kind:"cure",title:"Lighter versions of heavy models",objects:M.length,what:M.map(N=>({name:N.name,triangles:N.triangles,enough:Math.round(N.triangles*N.share),copies:N.copies})),settle:3,begin(){M.forEach(N=>N.use(N.share))},end(){M.forEach(N=>N.use(1))}})}X.trying=!1;let z=!!F.redraw;F.redraw=null;let p=await r();return{kind:m.kind,w:m.w,h:m.h,hold:n,still:z,restless:U,base:L,noise:f,draws:s.length,triangles:w(s,g=>g.tris),programs:l.now.programs,uniforms:l.now.uniforms,passes:new Set(s.map(g=>g.pass)).size,trials:V,textures:O,models:x,failed:K,restored:p.list.length===s.length}}var be=globalThis.__ferretConfig;if(be&&globalThis.top===globalThis){let{mode:a}=be,b=a==="step";he(be),b&&(ie(),Mb()),ye(),Ie(),Ue(),De();let e=0;if(!b){let c=()=>{!e&&D.draws?e=S.now():e||S.raf(c)};S.raf(c)}Object.defineProperty(globalThis,"__ferret",{value:{async play(c){let d=[];for(let t=0;t<c;t++){await ge(),Ea(),Y.calls.length=0;let[r,i]=await Oa();Fe(),d.push([+r.toFixed(3),+i.toFixed(3),D.draws,Math.round(D.triangles),D.uploads,D.stalls,D.programs,D.uniforms])}return d},busy:()=>Ra(),start(){R.playing=!0,Je(),P.hitches.length=0},survey:Ge,look:(c,d)=>{(document.pointerLockElement??document.querySelector("canvas")??document.body).dispatchEvent(new MouseEvent("mousemove",{bubbles:!0,movementX:c,movementY:d,view:window}))},async settle(){for(let c of document.getAnimations?.()??[])try{c.pause(),c.currentTime=0}catch{}await new Promise(c=>S.raf(()=>S.raf(c)))},live:()=>({first:e,frames:X.live,draws:D.draws}),facts(){let c=ee(),d=Ia(),t=d?.gl.getExtension("WEBGL_debug_renderer_info"),r=[...na.values()].filter(f=>!Ne(f.gl)).map(ke),i=[...r,Re()],l=f=>i.reduce((j,U)=>j+U[f],0),m=d?[...d.textures.values()].filter(f=>f.filled&&f.w*f.h>65536&&f.uses<=2&&Object.keys(f.faces).length).map(f=>({w:f.w,h:f.h,bytes:ra(f),from:f.from})):[];return{kind:c?.kind??"",w:c?.w??0,h:c?.h??0,dpr:devicePixelRatio,card:t?d.gl.getParameter(t.UNMASKED_RENDERER_WEBGL):Qa||Me(),three:qe(),textures:l("textures"),textureBytes:l("textureBytes"),others:l("others"),otherBytes:l("otherBytes"),idle:m,stalls:[...P.stalls].map(([f,j])=>({from:f,...j})).sort((f,j)=>j.ms-f.ms).slice(0,5),hitches:P.hitches,shaders:P.shaders,shaderMs:P.shaderMs,errors:X.errors,iframe:!c&&document.querySelector("iframe")?.src||"",frames:X.count}}},enumerable:!1})}globalThis.__ferretCompare&&(globalThis.__ferretDiff={difference:la,same:ya});function Mb(){let a=null,b=()=>document.dispatchEvent(new Event("pointerlockchange"));Object.defineProperty(Document.prototype,"pointerLockElement",{configurable:!0,get:()=>a}),Element.prototype.requestPointerLock=function(){return a=this,b(),Promise.resolve()},Document.prototype.exitPointerLock=function(){a=null,b()}}})();\n';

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
  }, run2.picture = async () => (await tab.run("__ferret.settle()"), (await tab.send("Page.captureScreenshot", { format: "png" })).data), run2.facts = () => tab.run("__ferret.facts()"), run2.heap = async () => (await tab.send("HeapProfiler.collectGarbage"), (await tab.send("Runtime.getHeapUsage")).usedSize), run2.close = () => tab.close(), run2;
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
};
async function functions(nodes, weights, textOf) {
  let byId = new Map(nodes.map((n) => [n.id, n])), up = /* @__PURE__ */ new Map(), maps = /* @__PURE__ */ new Map();
  for (let n of nodes) for (let c of n.children ?? []) up.set(typeof c == "object" ? c.id : c, n.id);
  let ours = (n) => n.callFrame.url.startsWith("ferret:") || !n.callFrame.url || n.callFrame.url.startsWith("native"), here = process.cwd().replace(/\\/g, "/").replace(/^\//, "") + "/", place = async (f) => {
    maps.has(f.url) || maps.set(f.url, await mapFor(f.url, textOf(f.url)));
    let at = maps.get(f.url)?.(f.lineNumber, f.columnNumber);
    return at ? { file: at.file.replace(/^(\.\.\/)+/, "").replace(/^webpack:\/\/\/?/, "").replace(here, ""), line: at.line } : { file: short(f.url), line: f.lineNumber + 1 };
  }, out = /* @__PURE__ */ new Map(), garbage = 0;
  for (let [id, w] of weights) {
    let n = byId.get(id);
    if (!n) continue;
    if (n.callFrame.functionName === "(garbage collector)") {
      garbage += w;
      continue;
    }
    for (; n && ours(n); ) n = byId.get(up.get(n.id));
    if (!n) continue;
    let seen = /* @__PURE__ */ new Set(), self = !0;
    for (let m = n; m; m = byId.get(up.get(m.id))) {
      if (ours(m)) continue;
      let f = m.callFrame, k = `${f.url}:${f.lineNumber}:${f.columnNumber}`;
      if (seen.has(k)) {
        self = !1;
        continue;
      }
      seen.add(k);
      let r = out.get(k) ?? { name: f.functionName || "(unnamed)", f, self: 0, total: 0 };
      r.total += w, self && (r.self += w), out.set(k, r), self = !1;
    }
  }
  let list = [...out.values()].sort((a, b) => b.self - a.self), keep2 = /* @__PURE__ */ new Set([...list.slice(0, 30), ...[...list].sort((a, b) => b.total - a.total).slice(0, 30)]), done = [];
  for (let r of keep2) {
    let p = await place(r.f);
    done.push({ name: r.name, self: r.self, total: r.total, at: `${p.file}:${p.line}`, library: LIBRARY.test(p.file) });
  }
  return { list: done, garbage };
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
    let { first, frames: frames2 } = await run2.tab.run("__ferret.live()"), part = frames2.slice(before + 1), gaps = part.slice(1).map((f, i) => f[0] - part[i][0]).filter((g) => g > 0), files = [...run2.net.values()].filter((r) => r.done && r.status < 400), from = Math.min(...files.map((f) => f.at));
    result.lost = [...run2.net.values()].filter((r) => r.status >= 400 && !/favicon\.ico/.test(r.url)).map((r) => r.url), result.live = { firstPicture: first, ready, fps: gaps.length > 5 ? 1e3 / median(gaps) : part.length / route.seconds, low: gaps.length > 5 ? 1e3 / share(gaps, 0.99) : 0, stutters: gaps.filter((g) => g > Math.max(50, median(gaps) * 2.5)).length, seconds: route.seconds, errors: run2.errors }, result.load = { bytes: files.reduce((s, f) => s + f.bytes, 0), files: files.length, biggest: files.sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((f) => ({ url: f.url, bytes: f.bytes, from: (f.at - from) * 1e3, took: (f.end - f.at) * 1e3 })) };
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
      marks.push({ heap: await run2.heap(), graphics: f.textureBytes + f.otherBytes, things: f.textures + f.others });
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
    result.scripts = { perFrame: mean(frames.slice(a).map((f) => f[0])), garbage: scripts.garbage / n, functions: scripts.list.map((f) => ({ ...f, self: f.self / n, total: f.total / n })), allocated: [...h.weights.values()].reduce((x, y) => x + y, 0) / n, makers: made.list.map((f) => ({ ...f, self: f.self / n, total: f.total / n })).sort((x, y) => y.self - x.self).slice(0, 6) }, facts = await run2.facts();
    let steps = [half - 30, run2.length - half].map((f) => f / 60), growing = (k) => {
      let [p, q, r] = marks.map((m) => m[k]), a2 = (q - p) / steps[0], b = (r - q) / steps[1];
      return a2 > 0 && b > a2 / 3 && r - p > (k === "things" ? 10 : 1e5) ? b : 0;
    }, much = (v) => v > 1e5 ? v : 0;
    result.memory = { heap: marks.at(-1).heap, heapPerSecond: much(growing("heap")), graphicsPerSecond: growing("graphics"), thingsPerSecond: growing("things") }, result.facts = facts, result.errors = run2.errors;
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
      await run2.play(at), await save(`spots/${at}.png`, Buffer.from(await run2.picture(), "base64")).catch(() => {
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
async function check(browser, game, say, { from = "before" } = {}) {
  let old = await recording(from);
  if (!old) throw new Error("There is nothing to compare with yet. Run hunt first, then change the game.");
  let A = [], B = [], record = recorder(game.url), before = { url: old.url, replay: old };
  say("Before and after take turns:");
  let a = async (p) => {
    A.push(await once(browser, game, before, p)), say(`  before  ${ms(A.at(-1).mean)} per frame`);
  }, after = { record }, b = async (p) => {
    if (B.push(await once(browser, game, after, p)), after.record) {
      await record.save("after");
      let r = await recording("after");
      after = { url: r.url, replay: r };
    }
    say(`  after   ${ms(B.at(-1).mean)} per frame`);
  };
  await a(!0), await b(!0), await b(!1), await a(!0);
  for (let i = 0; i < 2; i++) {
    let s = stats(A, B)("mean");
    if (Math.abs(s.change) > s.noise * 1.5 || s.noise < 0.03) break;
    await a(!1), await b(!1);
  }
  let download = { before: await (async (files) => {
    let m = /* @__PURE__ */ new Set(), n = 0;
    for (let f of files.values()) m.has(f.name) || (m.add(f.name), n += Buffer.from(await old.body(f.name), "base64").length);
    return n;
  })(old.files), after: [...record.bodies.values()].reduce((s, x) => s + x.length, 0) };
  return download.change = download.after / download.before - 1, judge(browser, A, B, download);
}
var stats = (A, B) => (k) => {
  let x = A.map((r) => r[k]), y = B.map((r) => r[k]), p = median(x), q = median(y), noise = Math.max((Math.max(...x) - Math.min(...x)) / p, (Math.max(...y) - Math.min(...y)) / q, 0.01) || 0.01;
  return { before: p, after: q, change: p ? q / p - 1 : 0, noise };
};
async function judge(browser, A, B, download = null) {
  let stat3 = stats(A, B), time = stat3("mean"), slow = stat3("slow"), script = stat3("script"), clear = (s, least = 0.03) => Math.abs(s.change) > Math.max(least, s.noise) ? Math.sign(s.change) : 0, exact = { draws: stat3("draws"), triangles: stat3("triangles"), graphics: stat3("graphics") }, calm = await comparePictures(browser, A[0].shots.map((s, i) => [s, A[1].shots[i]])), pics = await comparePictures(browser, A[0].shots.map((s, i) => [s, B[0].shots[i], !0])), sheets = [], picture = "same";
  for (let [i, p] of pics.entries()) {
    let n = calm[i];
    p.same = p.worst <= Math.max(6, n.worst * 1.3 + 2) && p.changed <= n.changed + 15e-4, sheets.push(await save(`check/${i + 1}.jpg`, Buffer.from(p.sheet, "base64"))), delete p.sheet, p.same || (picture = "changed");
  }
  let restless = calm.some((n) => n.worst > 12), faster = clear(time) < 0, slower = clear(time) > 0 || clear(slow, 0.15) > 0 && !(clear(time) < 0), lighter = [exact.graphics.change, download?.change ?? 0].some((c) => c < -0.03), heavier = [exact.graphics.change, download?.change ?? 0].some((c) => c > 0.1), broken = B[0].errors.filter((e) => !A[0].errors.includes(e));
  return { verdict: broken.length || slower && !lighter ? "UNDO" : slower || heavier && faster ? "TRADE" : !faster && !lighter ? "UNDO" : picture === "changed" ? "LOOK" : "KEEP", time, slow, script, exact, download, picture, pictures: pics, restless, broken, sheets, missing: A[0].missing, card: B[0].facts.card, runs: A.length + B.length };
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
  return t.id === "instancing" || t.id === "merging" ? [`${num(t.objects)} objects become ${t.into} draws`, ...w.map((g) => `${g.name}: ${g.objects} objects${g.geometries > 1 ? `, ${g.geometries} identical copies of the geometry` : ""}${g.materials > 1 ? `, ${g.materials} identical copies of the material` : ""}${g.moving ? `, ${g.moving} of them move` : ""}`)] : t.id === "still-shadows" ? w.map((g) => `${g.lights} light${g.lights > 1 ? "s" : ""} with shadow maps ${g.sizes}, ${g.casters} casters, ${g.moving ? `${g.moving} moved on the route (${g.movers}). Shadows can only rest while nothing moves` : "none moved on the route"}`) : t.id === "hidden" && w[0]?.of ? [`${w[0].draws} of ${w[0].of} draws${w[0].inShadowPass ? `, ${w[0].inShadowPass} of them in the shadow pass` : ""}, ${num(w[0].triangles)} triangles`, ...w[0].names.length ? [`Mostly: ${w[0].names.join(", ")}`] : []] : t.id === "lighter" ? w.map((m) => `${m.name}: ${num(m.triangles)} triangles, ${num(m.enough)} look the same${m.copies > 1 ? `, used ${m.copies} times` : ""}`) : t.id === "fit" ? w.map((p) => `${cut(p.name || "picture")} is ${p.size}, shown as ${p.shown} (${cut(p.at, 70)})`) : w.map((d) => [d.draws && `${num(d.draws)} draws`, d.shadowDraws && `${num(d.shadowDraws)} of them for shadows`, d.triangles && `${num(d.triangles)} triangles`, d.at && `from ${cut(d.at, 100)}`].filter(Boolean).join(", ")).filter(Boolean);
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
  line(), line("SCRIPTS (per frame; own time includes browser calls made directly)");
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
    m.heapPerSecond && item(`Script memory kept growing after cleaning: ${mb(m.heapPerSecond)} per second`), (m.graphicsPerSecond || m.thingsPerSecond) && item(`Graphics memory kept growing: ${mb(m.graphicsPerSecond)} and ${m.thingsPerSecond.toFixed(1)} textures or buffers per second. Something is made again and again and never freed`);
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
  let t = r.frames.map((f) => f[0]), col = (i) => median(r.frames.map((f) => f[i])), secs = game.route.seconds / 2, grow = (k) => {
    let a = (r.middle[k] - r.start[k]) / secs, b = (r.end[k] - r.middle[k]) / secs;
    return a > 0 && b > a / 3 ? b : 0;
  };
  return { ...r, errors, mean: mean(t), median: median(t), slow: share(t, 0.99), process: col(1), physics: col(2), draws: col(3), primitives: col(4), grow: { nodes: grow("nodes"), orphans: grow("orphans"), memory: grow("memory"), graphics: grow("graphics") } };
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
async function checkGodot(game, say, from) {
  let old = resolve(HOME, `godot-${from}`);
  if (!existsSync2(join4(old, "project.godot"))) throw new Error("There is nothing to compare with yet. Run hunt first, then change the game.");
  await stat2(old);
  let A = [], B = [], a = async (n) => {
    A.push(await run(old, game, { name: `before${n}` })), say(`  before  ${ms(A.at(-1).mean)} per frame`);
  }, b = async (n) => {
    B.push(await run(game.target, game, { name: `after${n}` })), say(`  after   ${ms(B.at(-1).mean)} per frame`);
  };
  say("Before and after take turns:"), await a(1), await b(1), await b(2), await a(2), await keep(game.target, "godot-after");
  let one = async (r) => ({ mean: r.mean, slow: r.slow, script: 0, draws: r.draws, triangles: r.primitives, graphics: r.end.graphics, errors: r.errors, facts: { card: r.card }, missing: 0, shots: await Promise.all(r.pictures.map((p) => readFile3(p, "base64"))) });
  return Promise.all([A, B].map((l) => Promise.all(l.map(one))));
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

// src/cli.mjs
var HELP = `ferret: finds what slows a game down and proves that a fix helped

  hunt <address or folder>   play the game, find the slow parts, try cures in the running game
  check                      after a change: old and new version side by side
  check --first              the same, against the very first version
  keep                       accept the change: the next check compares with it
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
async function main(argv, say = console.log) {
  let { values: o, positionals: [cmd, target, second] } = parseArgs({ args: argv, allowPositionals: !0, options: { route: { type: "string" }, phone: { type: "boolean" }, size: { type: "string" }, scale: { type: "string" }, spots: { type: "string" }, seconds: { type: "string" }, show: { type: "boolean" }, isolate: { type: "boolean" }, first: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean" } } });
  if (o.help || !["hunt", "check", "keep", "frames"].includes(cmd))
    return say(HELP), o.help || !cmd ? 0 : 1;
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
    let from = o.first ? "first" : "before";
    if (old.godot) {
      let [A, B] = await checkGodot({ ...old, route: readRoute(old.routeFile) }, say, from), browser = await launch({});
      try {
        let c2 = await judge(browser, A, B);
        await save("check.json", c2), say(`
${explain(c2)}`);
      } finally {
        await browser.stop();
      }
      return 0;
    }
    let c = await withGame(old, o.show ?? old.show, (b, g) => check(b, g, say, { from }));
    return await save("check.json", c), say(`
${explain(c)}`), 0;
  }
  let game = { ...target ? {} : old };
  if (target && (game.target = /^https?:/.test(target) ? target : /^localhost[:/]/.test(target) ? `http://${target}` : resolve2(target)), !game.target) throw new Error("Which game? Give its address, like http://localhost:5173, or the folder with index.html.");
  if (game.godot = !/^https?:/.test(game.target) && existsSync3(join5(game.target, "project.godot")), !game.godot && !/^https?:/.test(game.target) && !(existsSync3(game.target) && statSync(game.target).isDirectory() && existsSync3(join5(game.target, "index.html")))) throw new Error(`${game.target} has no index.html. If the game needs building, start its dev server and give the address.`);
  if (game.view = o.phone ? PHONE : game.view ?? { width: 1280, height: 720, scale: 1 }, o.size) {
    let m = o.size.match(/^(\d+)x(\d+)$/);
    if (!m) throw new Error("--size looks like 1280x720");
    game.view = { ...game.view, width: +m[1], height: +m[2] };
  }
  if (o.scale && (game.view = { ...game.view, scale: Number(o.scale) }), o.route ? game.routeFile = resolve2(o.route) : !game.routeFile && existsSync3(join5(HOME, "route.json")) && (game.routeFile = resolve2(HOME, "route.json")), game.isolate = o.isolate ?? game.isolate ?? !1, game.show = o.show ?? game.show ?? !1, game.epoch = old?.epoch ?? Date.now(), game.spots = Math.min(6, Math.max(1, Number(o.spots ?? 3))), game.seconds = Number(o.seconds ?? 90), readRoute(game.routeFile), await save("game.json", game), await drop("after", "godot-after", ...old && old.target !== game.target ? ["first", "godot-first", "before", "godot-before"] : []), game.godot) {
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
