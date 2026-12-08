/* PPT Visual Art Director · web/scene.js · 41.0.0 —— data-scene → Three.js 的唯一运行时（无外部依赖；THREE 由 deck 目录内的库传入）。
   职责缺口（v41 之前）：Schema 里的 camera / lighting / material 只是“记录”，没有任何代码消费它们，镜头、光、材质与脚本各自为政。
   现在 data-scene JSON 是单一事实来源：镜头轨迹、光源、PBR 材质、环境光、DPR 与资源预算都从它读取，
   作者只写几何体（build）与对象运动（update(t)）。draw(t) 是 t 的纯函数：自然播放终点 ≡ Reduced Motion ≡ Export 由构造保证，而不是靠人对齐。
   生命周期：懒创建 → replay / freeze / pause / play → release（可重建）→ dispose（终结）；WebGL 不可用 / 上下文丢失 → 真实 poster 降级。
   用法：
     Scene3D.mount(el, THREE, { build(ctx) { …建几何体，返回 state… }, update(t, state, ctx) { …只依赖 t… } });
   el = 带 data-scene 的 <canvas> 或其容器。返回实例；已通过 Deck.registerMotion 逐场景注册。 */
(function () {
'use strict';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const EASE = { linear: (x) => x, in: (x) => x * x * x, out: (x) => 1 - Math.pow(1 - x, 3), io: (x) => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2) };
const ease = (name, x) => (EASE[name] || EASE.io)(clamp(x, 0, 1));
const lerp = (a, b, k) => a + (b - a) * k;
const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const SENSOR_H = 24;   // 等效全画幅 36×24：焦距按画面高度换算垂直视场角

/* 焦距(mm) ↔ 垂直 FOV(°)：Schema camera.focal_mm 与 camera.fov 同时给出时必须一致（Python 用同一公式核对） */
const fovFromFocal = (mm) => 2 * Math.atan(SENSOR_H / (2 * mm)) * 180 / Math.PI;
/* 色温(K) → sRGB hex（Tanner Helland 近似，1000–12000 K）。lighting.*.color 缺省时由 color_temp_k 推导，整稿色温有单一来源 */
function kelvin(k) {
  const t = clamp(k, 1000, 12000) / 100; let r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const h = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return '#' + h(r) + h(g) + h(b);
}

/* 镜头轨迹采样（纯函数）。camera.path = [{t, position, target?, fov?, ease?}]，t 单调递增；无 path 时返回静态镜头。
   motion = orbit：以 target 为圆心在方位角上走弧线（不是直线穿模）；其余（dolly / pan / rack）线性插值。t 超出范围取端点，故 freeze.t ≥ 末关键帧 t 即终态。 */
function cameraAt(sc, t) {
  const c = (sc && sc.camera) || {}, P = Array.isArray(c.path) && c.path.length ? c.path : null;
  const fov0 = c.fov != null ? c.fov : c.focal_mm != null ? fovFromFocal(c.focal_mm) : 35;
  const base = { position: c.position || [0, 0, 8], target: c.target || [0, 0, 0], fov: fov0 };
  if (!P) return base;
  const K = P.map((k) => ({ t: k.t, position: k.position || base.position, target: k.target || base.target, fov: k.fov != null ? k.fov : fov0, ease: k.ease }));
  if (t <= K[0].t) return { position: K[0].position.slice(), target: K[0].target.slice(), fov: K[0].fov };
  const L = K[K.length - 1]; if (t >= L.t) return { position: L.position.slice(), target: L.target.slice(), fov: L.fov };
  let i = 0; while (i < K.length - 2 && t > K[i + 1].t) i++;
  const a = K[i], b = K[i + 1], k = ease(b.ease || a.ease || 'io', (t - a.t) / (b.t - a.t || 1));
  const target = lerp3(a.target, b.target, k); let position;
  if (c.motion === 'orbit') {
    const ra = [a.position[0] - a.target[0], a.position[1] - a.target[1], a.position[2] - a.target[2]], rb = [b.position[0] - b.target[0], b.position[1] - b.target[1], b.position[2] - b.target[2]];
    const th0 = Math.atan2(ra[0], ra[2]), th1 = Math.atan2(rb[0], rb[2]); let d = th1 - th0; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const r = lerp(Math.hypot(ra[0], ra[2]), Math.hypot(rb[0], rb[2]), k), th = th0 + d * k;
    position = [target[0] + r * Math.sin(th), target[1] + lerp(ra[1], rb[1], k), target[2] + r * Math.cos(th)];
  } else position = lerp3(a.position, b.position, k);
  return { position, target, fov: lerp(a.fov, b.fov, k) };
}

const REG = new WeakMap();          // el → 实例：同一元素只会有一个场景实例（禁止重复创建）
const LIVE = new Set();             // 持有 GPU 资源的实例
const MAX_LIVE = 6;                 // 浏览器通常限制 ~16 个 WebGL 上下文；超过上限时 release 最久未用且未在播放的实例
let SEQ = 0;

function mount(el, THREE, author = {}) {
  if (!el || !THREE) throw new TypeError('Scene3D.mount(el, THREE, {build, update})');
  if (REG.has(el)) return REG.get(el);
  let sc; try { sc = JSON.parse(el.getAttribute('data-scene')); } catch (e) { throw new Error('data-scene 不是合法 JSON：' + e.message); }
  const id = String(sc.id), canvas = el.matches('canvas') ? el : el.querySelector('canvas');
  if (!canvas) throw new Error(`scene ${id}：没有 <canvas>`);
  const dur = +(sc.motion && sc.motion.duration_s) || 0, loop = !!(sc.motion && sc.motion.loop), freezeT = sc.freeze && typeof sc.freeze.t === 'number' ? sc.freeze.t : dur;
  const budget = sc.budget || {}, dprMax = Math.min(+budget.dpr_max || 2, 2);
  const inst = { id, el, canvas, sc, seq: ++SEQ, ready: false, disposed: false, mode: 'idle', poster: false, why: null, T: 0, raf: 0, t0: 0, off: 0, resolve: null, gen: 0, last: 0, st: null, R: null, S: null, C: null, env: null, ctx: null, texCache: new Map(), matCache: new Map(), building: null,
    stats: { builds: 0, releases: 0, triangles: 0, draw_calls: 0, textures: 0, geometries: 0, dpr: 1, over_budget: [] } };

  const stop = () => { if (inst.raf) cancelAnimationFrame(inst.raf); inst.raf = 0; if (inst.mode === 'playing') inst.mode = 'paused'; };
  const settleResolve = () => { const r = inst.resolve; inst.resolve = null; if (r) r(); };
  const poster = (why) => {                         // WebGL 不可用 / 上下文丢失 / 构建失败 → 真实 poster（图片，不是空白 canvas）
    if (inst.poster) return; inst.poster = true; inst.why = why; stop();
    let img = el.querySelector('img.dk-scene-poster');
    if (!img && sc.poster) { img = new Image(); img.className = 'dk-scene-poster'; img.alt = sc.role || id; img.decoding = 'async'; img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover'; img.src = sc.poster; (canvas.parentElement || el).appendChild(img); }
    canvas.style.visibility = 'hidden'; el.setAttribute('data-scene-state', 'poster'); el.setAttribute('data-scene-why', why);
    release(true);
  };

  const gradientEnv = (env) => {                    // 程序化环境光（lighting.env.kind = gradient）：天顶 / 地平 / 地面三段渐变，给金属提供可信的反射对象
    const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, env.top || '#cfd8e3'); gr.addColorStop(.5, env.horizon || '#8a8f98'); gr.addColorStop(.52, env.bottom || '#2a2a2e'); gr.addColorStop(1, env.bottom || '#2a2a2e'); g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
    const tx = new THREE.CanvasTexture(c); tx.mapping = THREE.EquirectangularReflectionMapping; tx.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.PMREMGenerator(inst.R); const rt = pm.fromEquirectangular(tx); tx.dispose(); pm.dispose(); return rt;
  };
  const makeMat = (name) => {
    if (inst.matCache.has(name)) return inst.matCache.get(name);
    const spec = (sc.material || []).find((m) => m.target === name) || { surface: 'default', roughness: .8 };
    const phys = spec.transmission > 0 || spec.clearcoat > 0, M = phys ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const o = { color: spec.base_color || '#b8b8b8', roughness: spec.roughness != null ? spec.roughness : .8, metalness: spec.metallic != null ? spec.metallic : 0, envMapIntensity: spec.env_reflection != null ? spec.env_reflection : 1 };
    if (spec.opacity != null && spec.opacity < 1) { o.transparent = true; o.opacity = spec.opacity; }
    if (spec.emissive) { o.emissive = spec.emissive.color || '#ffffff'; o.emissiveIntensity = spec.emissive.intensity != null ? spec.emissive.intensity : 1; }
    if (spec.transmission > 0) { o.transmission = spec.transmission; o.thickness = spec.thickness != null ? spec.thickness : .5; o.ior = spec.ior || 1.5; }
    if (spec.clearcoat > 0) { o.clearcoat = spec.clearcoat; o.clearcoatRoughness = spec.clearcoat_roughness != null ? spec.clearcoat_roughness : .1; }
    const m = new M(o); m.name = name; inst.matCache.set(name, m); return m;
  };
  const loadTexture = (assetId) => {                // assets[]：按 id 引用，实例内只加载一次；id 不存在 = 明确报错，不静默回退
    if (inst.texCache.has(assetId)) return inst.texCache.get(assetId);
    const a = (sc.assets || []).find((x) => x.id === assetId); if (!a) throw new Error(`scene ${id}：assets[] 中没有 ${assetId}`);
    const p = new Promise((res, rej) => new THREE.TextureLoader().load(a.src, (t) => { if (a.kind === 'color-texture') t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, inst.R ? inst.R.capabilities.getMaxAnisotropy() : 1); res(t); }, undefined, () => rej(new Error('纹理加载失败：' + a.src))));
    inst.texCache.set(assetId, p); return p;
  };
  const lights = () => {
    const L = sc.lighting || {}, S = inst.S, T = new THREE.Vector3(...((sc.camera && sc.camera.target) || [0, 0, 0])), D = 14;
    const col = (l, d) => l.color || (l.color_temp_k ? kelvin(l.color_temp_k) : d);
    const dl = (l, d, shadow) => {                  // dir = 光线行进方向（从光源指向场景）
      const x = new THREE.DirectionalLight(col(l, d), l.intensity != null ? l.intensity : 1), v = new THREE.Vector3(...(l.dir || [-1, -1, -1])).normalize();
      x.position.copy(T).addScaledVector(v, -D); x.target.position.copy(T); S.add(x, x.target);
      if (shadow) { x.castShadow = true; x.shadow.mapSize.set(2048, 2048); x.shadow.radius = L.shadow_softness != null ? L.shadow_softness : 3; x.shadow.bias = -0.0004; const q = x.shadow.camera; q.left = -10; q.right = 10; q.top = 10; q.bottom = -10; q.near = 1; q.far = 45; }
      return x;
    };
    if (L.key) dl(L.key, '#fff4e6', true); if (L.fill) dl(L.fill, '#dfe8ff', false); if (L.rim) dl(L.rim, '#ffffff', false);
    if (L.ambient) S.add(new THREE.AmbientLight(L.ambient.color || '#ffffff', L.ambient.intensity != null ? L.ambient.intensity : .2));
    if (L.env && L.env.kind === 'gradient') { inst.env = gradientEnv(L.env); S.environment = inst.env.texture; S.environmentIntensity = L.env.intensity != null ? L.env.intensity : 1; }
    if (L.contact_shadow) { const g = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: L.contact_shadow_opacity != null ? L.contact_shadow_opacity : .35 })); g.rotation.x = -Math.PI / 2; g.position.y = L.ground_y || 0; g.receiveShadow = true; g.name = 'contact-shadow'; S.add(g); }
  };
  const fit = () => {
    const w = Math.max(2, canvas.clientWidth || canvas.width || 1280), h = Math.max(2, canvas.clientHeight || canvas.height || 720), dpr = Math.min(window.devicePixelRatio || 1, dprMax);
    inst.stats.dpr = dpr; inst.R.setPixelRatio(dpr); inst.R.setSize(w, h, false); inst.C.aspect = w / h; inst.C.updateProjectionMatrix();
  };
  const measure = () => {
    let tri = 0; const geos = new Set(); inst.S.traverse((o) => { if (o.isMesh && o.geometry) { geos.add(o.geometry); const g = o.geometry; tri += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
    inst.stats.triangles = Math.round(tri); inst.stats.geometries = geos.size; inst.stats.textures = inst.texCache.size;
    const over = []; if (budget.max_triangles && tri > budget.max_triangles) over.push('max_triangles'); inst.stats.over_budget = over;
    el.setAttribute('data-scene-budget', over.length ? 'over:' + over.join(',') : 'ok');
  };
  const onLost = (e) => { e.preventDefault(); poster('context-lost'); };

  async function ensure() {                          // 懒创建；并发调用共享同一个 Promise（禁止重复创建场景 / 重复加载资源）
    if (inst.disposed) throw new Error(`scene ${id} 已 dispose`);
    if (inst.poster) return false; if (inst.ready) return true; if (inst.building) return inst.building;
    inst.building = (async () => {
      try {
        for (const o of [...LIVE]) if (LIVE.size >= MAX_LIVE && o !== inst && o.mode !== 'playing') o.release();
        let R; try { R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: budget.power || 'high-performance' }); } catch (e) { poster('webgl-unavailable'); return false; }
        if (!R || !R.getContext || R.getContext().isContextLost()) { poster('webgl-unavailable'); return false; }
        inst.R = R; R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = (sc.lighting && sc.lighting.exposure) || 1;
        R.shadowMap.enabled = !!(sc.lighting && sc.lighting.key); R.shadowMap.type = THREE.PCFSoftShadowMap; R.setClearColor((sc.background && sc.background.color) || '#101114', 1);
        inst.S = new THREE.Scene(); inst.C = new THREE.PerspectiveCamera(35, 16 / 9, (sc.camera && sc.camera.near) || .1, (sc.camera && sc.camera.far) || 200); fit(); lights();
        const ctx = { THREE, scene: inst.S, camera: inst.C, renderer: R, sc, id, canvas, mat: makeMat, texture: loadTexture, budget };
        inst.ctx = ctx; inst.st = author.build ? await author.build(ctx) : null;
        if (inst.disposed) return false;
        measure(); inst.ready = true; inst.stats.builds++; LIVE.add(inst); el.setAttribute('data-scene-state', 'live');
        canvas.addEventListener('webglcontextlost', onLost); return true;
      } catch (e) { poster('build-failed:' + (e && e.message)); try { console.error(e); } catch (_) {} return false; }
      finally { inst.building = null; }
    })();
    return inst.building;
  }

  function draw(t) {                                 // 纯函数：同一个 t 得到同一帧；没有随机数、时钟或累积状态
    if (!inst.ready || inst.poster) return false;
    inst.T = t; if (author.update) author.update(t, inst.st, inst.ctx);
    const k = cameraAt(sc, t); inst.C.position.set(...k.position); inst.C.fov = k.fov; inst.C.updateProjectionMatrix(); inst.C.lookAt(...k.target);
    inst.R.render(inst.S, inst.C); inst.stats.draw_calls = inst.R.info.render.calls; inst.last = performance.now(); return true;
  }
  function tick(now) {
    if (inst.mode !== 'playing') return;
    let t = (now - inst.t0) / 1000 + inst.off;
    if (loop && dur > 0) t = t % dur;
    else if (t >= dur) { draw(dur); inst.mode = 'ended'; inst.raf = 0; settleResolve(); return; }   // 一次性场景在终点停止渲染，不留无限循环
    draw(t); inst.raf = requestAnimationFrame(tick);
  }
  function release(quiet) {                          // 释放 GPU 资源但保留实例：下次 replay / freeze 会重建
    stop(); const R = inst.R; if (!R && !inst.S) return;
    canvas.removeEventListener('webglcontextlost', onLost);
    if (inst.S) inst.S.traverse((o) => { if (o.geometry) o.geometry.dispose(); const m = o.material; if (m) [].concat(m).forEach((x) => { Object.keys(x).forEach((k) => { if (x[k] && x[k].isTexture) x[k].dispose(); }); x.dispose(); }); });
    inst.matCache.forEach((m) => m.dispose()); inst.matCache.clear();
    inst.texCache.forEach((p) => p.then((t) => t.dispose(), () => {})); inst.texCache.clear();
    if (inst.env) { inst.env.dispose(); inst.env = null; }
    if (author.dispose && inst.st) { try { author.dispose(inst.st, inst.ctx); } catch (_) {} }
    if (R) { R.dispose(); try { R.forceContextLoss(); } catch (_) {} }
    inst.R = inst.S = inst.C = inst.ctx = inst.st = null; inst.ready = false; inst.mode = 'idle'; LIVE.delete(inst); inst.stats.releases++; settleResolve();
    if (!quiet && !inst.poster) el.setAttribute('data-scene-state', 'released');
  }
  function dispose() { if (inst.disposed) return; inst.disposed = true; release(true); REG.delete(el); el.setAttribute('data-scene-state', 'disposed'); }

  const ctl = {
    pause() { if (inst.mode === 'playing') { inst.off = inst.T; stop(); } },
    play() { if (inst.mode === 'paused' && inst.ready) { inst.mode = 'playing'; inst.t0 = performance.now(); inst.off = inst.T; inst.raf = requestAnimationFrame(tick); } },
    async replay() {                                  // 返回 Promise = 自然播放完成（运行时用它判定页面静止）
      const gen = ++inst.gen; stop(); settleResolve();
      if (!(await ensure()) || gen !== inst.gen) return;
      inst.off = 0; inst.T = 0; draw(0);
      if (!(dur > 0)) { inst.mode = 'ended'; return; }
      inst.mode = 'playing'; inst.t0 = performance.now(); inst.raf = requestAnimationFrame(tick);
      return new Promise((res) => { inst.resolve = res; });
    },
    async freeze(slide, ctx = {}) {                   // 绘制 freeze.t 帧并回报所绘的 t；signal 被 abort 后放弃绘制并不回报
      const gen = ++inst.gen, sig = ctx.signal; stop(); settleResolve();
      const t = ctx.t != null ? ctx.t : freezeT, dead = () => (sig && sig.aborted) || gen !== inst.gen;
      if (dead()) return null;
      const ok = await ensure(); if (dead()) return null;
      if (!ok) { if (inst.poster) return { t, fallback: 'poster' }; throw new Error(`scene ${id} 无法创建`); }
      draw(t); inst.mode = 'frozen'; return { t };
    },
    dispose() { dispose(); },
  };
  inst.draw = draw; inst.release = release; inst.dispose = dispose; inst.ensure = ensure; inst.ctl = ctl;
  inst.getStats = () => ({ ...inst.stats, state: el.getAttribute('data-scene-state'), live: LIVE.size, mode: inst.mode, poster: inst.poster, why: inst.why });
  REG.set(el, inst);
  el.setAttribute('data-scene-state', 'idle');
  const reg = () => window.Deck.registerMotion(el, ctl, { scene: id });
  if (window.Deck) reg(); else document.addEventListener('deck:ready', reg, { once: true });
  return inst;
}

window.Scene3D = { mount, cameraAt, kelvin, fovFromFocal, ease, get live() { return LIVE.size; }, get maxLive() { return MAX_LIVE; }, stats: (el) => (REG.get(el) ? REG.get(el).getStats() : null), instance: (el) => REG.get(el) || null, version: '41.0.0' };
})();
