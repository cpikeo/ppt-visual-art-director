/* PPT Visual Art Director · web/scene.js · 42.0.0 —— data-scene → Three.js 的唯一运行时（无外部依赖；THREE 由 deck 目录内的库传入）。
   data-scene JSON 是单一事实来源（契约：schemas/deck.schema.json#/$defs/scene，字段与本文件一一对应，未知字段会被 Schema 拒绝）：
   镜头（透视 / 正交 · 焦距 · 关键帧轨迹 · 景深）、光源、PBR 材质、环境光、雾（空间透视）、DPR 与资源预算都从它读取；作者只写几何体（build）与对象运动（update(t)）。
   draw(t) 是 t 的纯函数：自然播放终点 ≡ Reduced Motion ≡ Export 由构造保证（没有随机数、时钟或累积状态；景深核为固定采样盘）。
   动态模型 Intent → Trigger → State → Update → Settle → Verify：
     Intent  = motion.intent；Trigger = motion.trigger（运行时 / 控制器）；State = idle｜live｜playing｜paused｜ended｜frozen｜released｜poster｜disposed（data-scene-state）；
     Update  = draw(t)；Settle = freeze(slide, ctx) 绘制 freeze.t 并回报 {t}（ACK）；Verify = deck.js 帧级采样（SETTLED）与导出器截图（RENDER），三者互相独立。
   生命周期：懒创建 → replay / seek / freeze / pause / play → release（可重建）→ dispose（终结）；
   降级阶梯（budget.on_exceed = degrade，缺省）：关景深 → 阴影贴图减半 → DPR 降到 1 → 仍超预算则报告 over_budget；on_exceed = poster 则直接降级为 poster。
   WebGL 不可用 / 上下文丢失 / 构建失败 / 预算超限 → 真实 poster（<img>，已 decode 并回报尺寸，不是隐藏 canvas）。
   URL ?scene-poster（或 ?scene-poster=id1,id2）强制 poster：用于真实验证降级链路。
   用法：Scene3D.mount(el, THREE, { build(ctx) { …建几何体，返回 state… }, update(t, state, ctx) { …只依赖 t… } });
   el = 带 data-scene 的 <canvas> 或其容器。返回实例；已通过 Deck.registerMotion 逐场景注册 {pause, play, replay, seek, freeze}。 */
(function () {
'use strict';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const EASE = { linear: (x) => x, in: (x) => x * x * x, out: (x) => 1 - Math.pow(1 - x, 3), io: (x) => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  soft: (x) => x * x * x * (x * (x * 6 - 15) + 10), hold: (x) => (x >= 1 ? 1 : 0) };   // soft = smootherstep（镜头推进起止更柔）；hold = 停顿到下一关键帧才跳变
const ease = (name, x) => (EASE[name] || EASE.io)(clamp(x, 0, 1));
const lerp = (a, b, k) => a + (b - a) * k;
const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const SENSOR_H = 24;   // 等效全画幅 36×24：焦距按画面高度换算垂直视场角
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const numOrNull = (v) => (v != null && v !== '' && isFinite(+v) ? +v : null);

/* 焦距(mm) ↔ 垂直 FOV(°)：Schema camera.focal_mm 与 camera.fov 同时给出时必须一致（Python 用同一公式核对） */
const fovFromFocal = (mm) => 2 * Math.atan(SENSOR_H / (2 * mm)) * 180 / Math.PI;
const focalFromFov = (deg) => SENSOR_H / (2 * Math.tan(deg * Math.PI / 360));
/* 色温(K) → sRGB hex（Tanner Helland 近似，1000–12000 K）。lighting.*.color 缺省时由 color_temp_k 推导，整稿色温有单一来源 */
function kelvin(k) {
  const t = clamp(k, 1000, 12000) / 100; let r, g, b;
  r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const h = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return '#' + h(r) + h(g) + h(b);
}
/* 薄透镜弥散圈（像素）：c = f² / (N·(s − f)) · |z − s| / z（传感器上 mm）→ 按传感器高度换算为画面像素。
   f = 焦距 mm，N = 光圈 f 值，s = 对焦距离，z = 物距（同一世界单位 = 米）。景深强度因此由真实镜头参数决定，而不是任意模糊半径。 */
function cocPx(focalMm, fStop, focusM, z, heightPx) {
  const f = focalMm / 1000, s = Math.max(focusM, f * 1.01), c = (f * f) / (fStop * (s - f)) * Math.abs(z - s) / Math.max(z, 1e-4);
  return c * 1000 / SENSOR_H * heightPx;
}

/* 镜头轨迹采样（纯函数）。camera.path = [{t, position, target?, fov?|focal_mm?, focus_m?, ease?}]，t 单调递增；无 path 时返回静态镜头。
   motion = orbit：以 target 为圆心在方位角上走弧线（不是直线穿模）；其余（dolly / pan / rack）线性插值。t 超出范围取端点，故 freeze.t ≥ 末关键帧 t 即终态。
   返回 { position, target, fov, focal_mm, focus_m }：focus_m 缺省 = 机位到目标的距离（自动对焦在主体上）；rack 焦点转移由关键帧 focus_m 表达。 */
function cameraAt(sc, t) {
  const c = (sc && sc.camera) || {}, P = Array.isArray(c.path) && c.path.length ? c.path : null, D = c.dof || {};
  const fov0 = c.fov != null ? c.fov : c.focal_mm != null ? fovFromFocal(c.focal_mm) : 35;
  const base = { position: c.position || [0, 0, 8], target: c.target || [0, 0, 0], fov: fov0, focus: D.focus_m != null ? D.focus_m : null };
  const fin = (o) => ({ position: o.position, target: o.target, fov: o.fov, focal_mm: focalFromFov(o.fov), focus_m: o.focus != null ? o.focus : dist3(o.position, o.target) });
  if (!P) return fin({ ...base, position: base.position.slice(), target: base.target.slice() });
  const kf = (k) => k.fov != null ? k.fov : k.focal_mm != null ? fovFromFocal(k.focal_mm) : fov0;
  const K = P.map((k) => ({ t: k.t, position: k.position || base.position, target: k.target || base.target, fov: kf(k), focus: k.focus_m != null ? k.focus_m : base.focus, ease: k.ease }));
  if (t <= K[0].t) return fin({ ...K[0], position: K[0].position.slice(), target: K[0].target.slice() });
  const L = K[K.length - 1]; if (t >= L.t) return fin({ ...L, position: L.position.slice(), target: L.target.slice() });
  let i = 0; while (i < K.length - 2 && t > K[i + 1].t) i++;
  const a = K[i], b = K[i + 1], k = ease(b.ease || a.ease || (sc.motion && sc.motion.easing) || 'io', (t - a.t) / (b.t - a.t || 1));
  const target = lerp3(a.target, b.target, k); let position;
  if (c.motion === 'orbit') {
    const ra = [a.position[0] - a.target[0], a.position[1] - a.target[1], a.position[2] - a.target[2]], rb = [b.position[0] - b.target[0], b.position[1] - b.target[1], b.position[2] - b.target[2]];
    const th0 = Math.atan2(ra[0], ra[2]), th1 = Math.atan2(rb[0], rb[2]); let d = th1 - th0; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const r = lerp(Math.hypot(ra[0], ra[2]), Math.hypot(rb[0], rb[2]), k), th = th0 + d * k;
    position = [target[0] + r * Math.sin(th), target[1] + lerp(ra[1], rb[1], k), target[2] + r * Math.cos(th)];
  } else position = lerp3(a.position, b.position, k);
  const fa = a.focus, fb = b.focus;
  return fin({ position, target, fov: lerp(a.fov, b.fov, k), focus: fa != null && fb != null ? lerp(fa, fb, k) : fa != null ? fa : fb });
}

const REG = new WeakMap();          // el → 实例：同一元素只会有一个场景实例（禁止重复创建）
const LIVE = new Set();             // 持有 GPU 资源的实例
const DOF_DPR_MAX = 1.5;            // 景深场景的像素比上限
const MAX_LIVE = 6;                 // 浏览器通常限制 ~16 个 WebGL 上下文；超过上限时 release 最久未用且未在播放的实例
let SEQ = 0;
const forced = (id) => { try { const v = new URLSearchParams(location.search).get('scene-poster'); if (v == null) return false; return v === '' || v.split(',').includes(id); } catch (_) { return false; } };
const reducedMotion = () => { try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; } };

function mount(el, THREE, author = {}) {
  if (!el || !THREE) throw new TypeError('Scene3D.mount(el, THREE, {build, update})');
  if (REG.has(el)) return REG.get(el);
  let sc; try { sc = JSON.parse(el.getAttribute('data-scene')); } catch (e) { throw new Error('data-scene 不是合法 JSON：' + e.message); }
  const id = String(sc.id), canvas = el.matches('canvas') ? el : el.querySelector('canvas');
  if (!canvas) throw new Error(`scene ${id}：没有 <canvas>`);
  const cam = sc.camera || {}, ortho = cam.projection === 'orthographic';
  const dur = +(sc.motion && sc.motion.duration_s) || 0, loop = !!(sc.motion && sc.motion.loop);
  const freezeT = sc.freeze && typeof sc.freeze.t === 'number' ? sc.freeze.t : numOrNull(el.dataset.freezeT) != null ? +el.dataset.freezeT : dur;   // freeze.t ＞ data-freeze-t ＞ 动画终点
  const budget = sc.budget || {}, onExceed = budget.on_exceed || 'degrade', wantDof = !!cam.dof && !ortho;
  const inst = { id, el, canvas, sc, seq: ++SEQ, ready: false, disposed: false, mode: 'idle', poster: false, why: null, T: 0, raf: 0, t0: 0, off: 0, resolve: null, gen: 0, last: 0, st: null, R: null, S: null, C: null, env: null, ctx: null, texCache: new Map(), matCache: new Map(), building: null,
    dprMax: Math.min(+budget.dpr_max || 2, 2), shadowSize: +budget.shadow_map || 2048, dofOn: wantDof, D: null, asp: 16 / 9, posterInfo: null, posterReady: null, checked: false,
    stats: { builds: 0, releases: 0, triangles: 0, draw_calls: 0, textures: 0, geometries: 0, dpr: 1, dof: cam.dof ? (ortho ? 'unsupported-ortho' : 'pending') : 'off', degraded: [], over_budget: [] } };

  const stop = () => { if (inst.raf) cancelAnimationFrame(inst.raf); inst.raf = 0; if (inst.mode === 'playing') inst.mode = 'paused'; };
  const settleResolve = () => { const r = inst.resolve; inst.resolve = null; if (r) r(); };
  const info = (img, error) => ({ src: sc.poster || null, loaded: !!(img && img.complete && img.naturalWidth > 0 && !error), natural: img ? [img.naturalWidth, img.naturalHeight] : null, error: error || null });
  /* poster：WebGL 不可用 / 上下文丢失 / 构建失败 / 预算超限 / 强制 → 真实图片（与 canvas 同盒）。img 带 data-scene-for，供运行时与导出器按场景 id 取证；
     posterReady 在图片 decode 完成（或失败）后落定，freeze 会等它，所以 ACK 不会早于图片加载。 */
  const poster = (why) => {
    if (inst.poster) return; inst.poster = true; inst.why = why; stop();
    let img = el.querySelector('img.dk-scene-poster');
    if (!img && sc.poster) {
      const cs = getComputedStyle(canvas), self = el === canvas;
      img = new Image(); img.className = 'dk-scene-poster'; img.alt = sc.role || id; img.decoding = 'async'; img.setAttribute('data-scene-for', id);
      img.style.cssText = 'object-fit:cover;display:block;' + (self
        ? `position:${cs.position === 'static' ? 'relative' : cs.position};left:${cs.left};top:${cs.top};right:${cs.right};bottom:${cs.bottom};width:${canvas.clientWidth || canvas.width}px;height:${canvas.clientHeight || canvas.height}px;margin:${cs.margin};z-index:${cs.zIndex};transform:${cs.transform};border-radius:${cs.borderRadius}`
        : 'position:absolute;inset:0;width:100%;height:100%');
      img.src = sc.poster; if (self) canvas.after(img); else el.appendChild(img);
    } else if (img) img.setAttribute('data-scene-for', id);
    inst.posterReady = !img ? Promise.resolve((inst.posterInfo = info(null, 'no-poster-declared')))
      : (img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = rej; })).then(() => (inst.posterInfo = info(img)), (e) => (inst.posterInfo = info(img, String((e && e.message) || 'decode-failed'))));
    canvas.style.visibility = 'hidden'; el.setAttribute('data-scene-state', 'poster'); el.setAttribute('data-scene-why', why);
    try { console.warn(`[scene ${id}] 降级为 poster：${why}`); } catch (_) {}      // 声明过的降级是 warn，不是运行时错误；由导出器逐场景取证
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
    const p = new Promise((res, rej) => new THREE.TextureLoader().load(a.src, (t) => {
      if (a.kind === 'color-texture') t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, inst.R ? inst.R.capabilities.getMaxAnisotropy() : 1);
      const px = Math.max(t.image.width || 0, t.image.height || 0); if (budget.max_texture_px && px > budget.max_texture_px) inst.stats.over_budget.push('max_texture_px:' + assetId);
      res(t); }, undefined, () => rej(new Error('纹理加载失败：' + a.src))));
    inst.texCache.set(assetId, p); return p;
  };
  const lights = () => {
    const L = sc.lighting || {}, S = inst.S, T = new THREE.Vector3(...(cam.target || [0, 0, 0])), D = 14;
    const col = (l, d) => l.color || (l.color_temp_k ? kelvin(l.color_temp_k) : d);
    const dl = (l, d, shadow) => {                  // dir = 光线行进方向（从光源指向场景）
      const x = new THREE.DirectionalLight(col(l, d), l.intensity != null ? l.intensity : 1), v = new THREE.Vector3(...(l.dir || [-1, -1, -1])).normalize();
      x.position.copy(T).addScaledVector(v, -D); x.target.position.copy(T); S.add(x, x.target);
      if (shadow) { x.castShadow = true; x.shadow.mapSize.set(inst.shadowSize, inst.shadowSize); x.shadow.radius = L.shadow_softness != null ? L.shadow_softness : 3; x.shadow.bias = -0.0004; const q = x.shadow.camera; q.left = -10; q.right = 10; q.top = 10; q.bottom = -10; q.near = 1; q.far = 45; }
      return x;
    };
    if (L.key) dl(L.key, '#fff4e6', true); if (L.fill) dl(L.fill, '#dfe8ff', false); if (L.rim) dl(L.rim, '#ffffff', false);
    if (L.ambient) S.add(new THREE.AmbientLight(L.ambient.color || '#ffffff', L.ambient.intensity != null ? L.ambient.intensity : .2));
    if (L.env && L.env.kind === 'gradient') { inst.env = gradientEnv(L.env); S.environment = inst.env.texture; S.environmentIntensity = L.env.intensity != null ? L.env.intensity : 1; }
    if (L.contact_shadow) { const g = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: L.contact_shadow_opacity != null ? L.contact_shadow_opacity : .35 })); g.rotation.x = -Math.PI / 2; g.position.y = L.ground_y || 0; g.receiveShadow = true; g.name = 'contact-shadow'; S.add(g); }
    const F = sc.fog;                               // 空间透视：雾色缺省 = 背景色，远景自然溶入背景（而不是硬边 + 色温断层）
    if (F) S.fog = new THREE.Fog(F.color || (sc.background && sc.background.color) || '#101114', F.near != null ? F.near : 10, F.far != null ? F.far : 40);
  };
  const dofSetup = () => {                          // 景深：渲染到带深度纹理的目标，再以固定采样盘按薄透镜 CoC 做散景；任何一步失败 = 关闭景深（stats.dof = unavailable），不影响主体渲染
    const d = cam.dof || {};
    try {
      const depth = new THREE.DepthTexture(2, 2); depth.type = THREE.UnsignedIntType;
      const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: true, depthTexture: depth, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      const mat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false,
        uniforms: { tC: { value: rt.texture }, tD: { value: depth }, near: { value: inst.C.near }, far: { value: inst.C.far }, focus: { value: 8 }, focal: { value: 50 }, fstop: { value: d.f_stop || 2.8 }, hpx: { value: 720 }, maxBlur: { value: d.max_blur_px != null ? d.max_blur_px : 14 }, texel: { value: new THREE.Vector2(1, 1) } },
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: `uniform sampler2D tC,tD;uniform float near,far,focus,focal,fstop,hpx,maxBlur;uniform vec2 texel;varying vec2 vUv;
          float vz(float d){float z=d*2.-1.;return 2.*near*far/(far+near-z*(far-near));}
          float coc(float z){float f=focal/1000.,s=max(focus,f*1.01);return min(maxBlur,(f*f)/(fstop*(s-f))*abs(z-s)/max(z,1e-4)*1000./24.*hpx);}
          void main(){float z=vz(texture2D(tD,vUv).x),c=coc(z);vec4 acc=texture2D(tC,vUv);float w=1.;
            if(c>.5){for(int i=0;i<20;i++){float a=float(i)*2.39996323,r=sqrt((float(i)+.5)/20.)*c;vec2 uv=vUv+vec2(cos(a),sin(a))*r*texel;
              float cs=coc(vz(texture2D(tD,uv).x));float k=clamp(cs-r+1.,0.,1.);acc+=texture2D(tC,uv)*k;w+=k;}}
            gl_FragColor=vec4(acc.rgb/w,1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }` });
      const scene = new THREE.Scene(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; scene.add(quad);
      inst.D = { rt, depth, mat, scene, quad, cam: new THREE.Camera() }; inst.stats.dof = 'on';
    } catch (e) { inst.D = null; inst.dofOn = false; inst.stats.dof = 'unavailable'; }
  };
  const fit = () => {
    const w = Math.max(2, canvas.clientWidth || canvas.width || 1280), h = Math.max(2, canvas.clientHeight || canvas.height || 720), dpr = Math.min(window.devicePixelRatio || 1, inst.dprMax, inst.dofOn && inst.D ? DOF_DPR_MAX : 9);   // 景深是逐像素散景核：像素比上限固定（确定性的性能边界，不按机器计时调整，以免终态帧因机器而异）
    inst.stats.dpr = dpr; inst.R.setPixelRatio(dpr); inst.R.setSize(w, h, false); inst.asp = w / h;
    if (inst.D) { inst.D.rt.setSize(Math.round(w * dpr), Math.round(h * dpr)); inst.D.mat.uniforms.hpx.value = h * dpr; inst.D.mat.uniforms.texel.value.set(1 / (w * dpr), 1 / (h * dpr)); }
  };
  const degrade = (why) => {                        // 降级阶梯：每次只退一级并记录；返回是否还有可退的级
    const g = inst.stats.degraded;
    if (inst.dofOn && inst.D) { inst.dofOn = false; g.push('dof-off:' + why); inst.stats.dof = 'degraded'; }
    else if (inst.shadowSize > 1024 && inst.R && inst.R.shadowMap.enabled) { inst.shadowSize = Math.max(1024, inst.shadowSize / 2); inst.S.traverse((o) => { if (o.isLight && o.shadow) { o.shadow.mapSize.set(inst.shadowSize, inst.shadowSize); if (o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; } } }); g.push('shadow-map:' + inst.shadowSize); }
    else if (inst.dprMax > 1) { inst.dprMax = 1; fit(); g.push('dpr:1'); }
    else return false;
    return true;
  };
  const measure = () => {
    let tri = 0; const geos = new Set(); inst.S.traverse((o) => { if (o.isMesh && o.geometry) { geos.add(o.geometry); const g = o.geometry; tri += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
    inst.stats.triangles = Math.round(tri); inst.stats.geometries = geos.size; inst.stats.textures = inst.texCache.size;
    const over = inst.stats.over_budget.filter((x) => /^max_texture_px/.test(x));
    if (budget.max_triangles && tri > budget.max_triangles) over.push('max_triangles');
    if (budget.max_textures && inst.texCache.size > budget.max_textures) over.push('max_textures');
    inst.stats.over_budget = over; el.setAttribute('data-scene-budget', over.length ? 'over:' + over.join(',') : 'ok');
    return over;
  };
  const onLost = (e) => { e.preventDefault(); poster('context-lost'); };

  async function ensure() {                          // 懒创建；并发调用共享同一个 Promise（禁止重复创建场景 / 重复加载资源）
    if (inst.disposed) throw new Error(`scene ${id} 已 dispose`);
    if (inst.poster) return false; if (inst.ready) return true; if (inst.building) return inst.building;
    inst.building = (async () => {
      try {
        if (forced(id)) { poster('forced-poster'); return false; }
        for (const o of [...LIVE]) if (LIVE.size >= MAX_LIVE && o !== inst && o.mode !== 'playing') o.release();
        let R; try { R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: budget.power || 'high-performance' }); } catch (e) { poster('webgl-unavailable'); return false; }
        if (!R || !R.getContext || R.getContext().isContextLost()) { poster('webgl-unavailable'); return false; }
        inst.R = R; R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = (sc.lighting && sc.lighting.exposure) || 1; R.info.autoReset = false;
        R.shadowMap.enabled = !!(sc.lighting && sc.lighting.key); R.shadowMap.type = THREE.PCFSoftShadowMap; R.setClearColor((sc.background && sc.background.color) || '#101114', 1);
        inst.S = new THREE.Scene(); const near = cam.near || .1, far = cam.far || 200;
        inst.C = ortho ? new THREE.OrthographicCamera(-1, 1, 1, -1, near, far) : new THREE.PerspectiveCamera(35, 16 / 9, near, far);
        if (inst.dofOn) dofSetup(); fit(); lights();
        const ctx = { THREE, scene: inst.S, camera: inst.C, renderer: R, sc, id, canvas, mat: makeMat, texture: loadTexture, budget, cameraAt: (t) => cameraAt(sc, t) };
        inst.ctx = ctx; inst.st = author.build ? await author.build(ctx) : null;
        if (inst.disposed) return false;
        const over = measure();
        if (over.length && onExceed === 'poster') { poster('over-budget:' + over.join(',')); return false; }
        inst.ready = true; inst.stats.builds++; LIVE.add(inst); el.setAttribute('data-scene-state', 'live');
        canvas.addEventListener('webglcontextlost', onLost); return true;
      } catch (e) { poster('build-failed:' + (e && e.message)); return false; }
      finally { inst.building = null; }
    })();
    return inst.building;
  }

  function render(t) {
    const k = cameraAt(sc, t), C = inst.C; C.position.set(...k.position);
    if (ortho) {                                     // 正交：画面高度 = ortho_height，缺省按“同一透视镜头在目标距离处的取景高度”推导，故 dolly 在正交里表现为推近/拉远（缩放）
      const hh = (cam.ortho_height || 2 * dist3(k.position, k.target) * Math.tan(k.fov * Math.PI / 360)) / 2; C.left = -hh * inst.asp; C.right = hh * inst.asp; C.top = hh; C.bottom = -hh;
    } else { C.fov = k.fov; C.aspect = inst.asp; }
    C.updateProjectionMatrix(); C.lookAt(...k.target);
    inst.R.info.reset();
    if (inst.dofOn && inst.D) {
      const u = inst.D.mat.uniforms; u.near.value = C.near; u.far.value = C.far; u.focus.value = k.focus_m; u.focal.value = k.focal_mm;
      inst.R.setRenderTarget(inst.D.rt); inst.R.render(inst.S, C); inst.R.setRenderTarget(null); inst.R.render(inst.D.scene, inst.D.cam);
    } else inst.R.render(inst.S, C);
    inst.stats.draw_calls = inst.R.info.render.calls - (inst.dofOn && inst.D ? 1 : 0);
  }
  function draw(t) {                                 // 纯函数：同一个 t 得到同一帧；没有随机数、时钟或累积状态
    if (!inst.ready || inst.poster) return false;
    inst.T = t; if (author.update) author.update(t, inst.st, inst.ctx);
    render(t);
    if (!inst.checked) {                             // 首帧后核对 draw call 预算（构建期无法得知）；超限则沿降级阶梯退一级并重画
      inst.checked = true;
      if (budget.max_draw_calls && inst.stats.draw_calls > budget.max_draw_calls) {
        inst.stats.over_budget.push('max_draw_calls'); el.setAttribute('data-scene-budget', 'over:' + inst.stats.over_budget.join(','));
        if (onExceed === 'poster') { poster('over-budget:max_draw_calls'); return false; }
        if (onExceed === 'degrade') { while (inst.stats.draw_calls > budget.max_draw_calls && degrade('draw-calls')) render(t); }
      }
    }
    inst.last = performance.now(); return true;
  }
  function tick(now) {
    if (inst.mode !== 'playing') return;
    let t = (now - inst.t0) / 1000 + inst.off;
    if (loop && dur > 0) t = t % dur;
    else if (t >= dur) { draw(dur); if (inst.ready) inst.mode = 'ended'; inst.raf = 0; settleResolve(); return; }   // 一次性场景在终点停止渲染，不留无限循环
    draw(t); if (inst.mode === 'playing') inst.raf = requestAnimationFrame(tick);
  }
  function release(quiet) {                          // 释放 GPU 资源但保留实例：下次 replay / freeze 会重建
    stop(); const R = inst.R; if (!R && !inst.S) return;
    canvas.removeEventListener('webglcontextlost', onLost);
    if (inst.S) inst.S.traverse((o) => { if (o.geometry) o.geometry.dispose(); const m = o.material; if (m) [].concat(m).forEach((x) => { Object.keys(x).forEach((k) => { if (x[k] && x[k].isTexture) x[k].dispose(); }); x.dispose(); }); });
    inst.matCache.forEach((m) => m.dispose()); inst.matCache.clear();
    inst.texCache.forEach((p) => p.then((t) => t.dispose(), () => {})); inst.texCache.clear();
    if (inst.env) { inst.env.dispose(); inst.env = null; }
    if (inst.D) { inst.D.rt.dispose(); inst.D.depth.dispose(); inst.D.mat.dispose(); inst.D.quad.geometry.dispose(); inst.D = null; }
    if (author.dispose && inst.st) { try { author.dispose(inst.st, inst.ctx); } catch (_) {} }
    if (R) { R.dispose(); try { R.forceContextLoss(); } catch (_) {} }
    inst.R = inst.S = inst.C = inst.ctx = inst.st = null; inst.ready = false; inst.checked = false; inst.mode = 'idle'; LIVE.delete(inst); inst.stats.releases++; settleResolve();
    inst.dofOn = wantDof && inst.stats.dof !== 'unavailable';   // 重建时重新走一遍降级阶梯，而不是继承上一次的降级结果
    if (!quiet && !inst.poster) el.setAttribute('data-scene-state', 'released');
  }
  function dispose() { if (inst.disposed) return; inst.disposed = true; release(true); REG.delete(el); el.setAttribute('data-scene-state', 'disposed'); }

  const posterAck = async (t, dead) => { await inst.posterReady; return dead() ? null : { t, fallback: 'poster', why: inst.why, poster: inst.posterInfo }; };
  const ctl = {
    pause() { if (inst.mode === 'playing') { inst.off = inst.T; stop(); } },
    play() { if (inst.mode === 'paused' && inst.ready) { inst.mode = 'playing'; inst.t0 = performance.now(); inst.off = inst.T; inst.raf = requestAnimationFrame(tick); } },
    async replay() {                                 // 返回 Promise = 自然播放完成（运行时用它判定页面静止）
      const gen = ++inst.gen; stop(); settleResolve();
      if (!(await ensure()) || gen !== inst.gen) return;
      inst.off = 0; inst.T = 0;
      if (reducedMotion()) { draw(freezeT); if (inst.ready) inst.mode = 'frozen'; return; }       // Reduced Motion：直接落到终态帧，不播放
      draw(0);
      if (!inst.ready || !(dur > 0)) { if (inst.ready) inst.mode = 'ended'; return; }
      inst.mode = 'playing'; inst.t0 = performance.now(); inst.raf = requestAnimationFrame(tick);
      return new Promise((res) => { inst.resolve = res; });
    },
    async seek(t) {                                  // 时间定位：停在 t 帧（纯函数），返回 {t}；之后 play() 从该处继续
      const gen = ++inst.gen; stop(); settleResolve();
      if (!(await ensure()) || gen !== inst.gen) return null;
      const tt = clamp(+t || 0, 0, dur > 0 ? dur : Math.max(+t || 0, 0)); draw(tt); inst.off = tt; if (inst.ready) inst.mode = 'paused'; return { t: tt };
    },
    async freeze(slide, ctx = {}) {                  // 绘制 freeze.t 帧并回报所绘的 t（ACK）；signal 被 abort 后放弃绘制并不回报
      const gen = ++inst.gen, sig = ctx.signal; stop(); settleResolve();
      const t = ctx.t != null ? ctx.t : freezeT, dead = () => (sig && sig.aborted) || gen !== inst.gen;
      if (dead()) return null;
      const ok = await ensure(); if (dead()) return null;
      if (!ok) { if (inst.poster) return posterAck(t, dead); throw new Error(`scene ${id} 无法创建`); }   // poster 已 decode：回报加载结果，ACK 不早于图片就绪
      draw(t); if (inst.poster) return posterAck(t, dead);                                            // 首帧预算判定改为 poster
      inst.mode = 'frozen'; return { t };
    },
    dispose() { dispose(); },
  };
  inst.draw = draw; inst.release = release; inst.dispose = dispose; inst.ensure = ensure; inst.ctl = ctl;
  inst.getStats = () => ({ ...inst.stats, state: el.getAttribute('data-scene-state'), live: LIVE.size, mode: inst.mode, poster: inst.poster, why: inst.why, poster_info: inst.posterInfo, freeze_t: freezeT });
  REG.set(el, inst);
  el.setAttribute('data-scene-state', 'idle');
  const reg = () => window.Deck.registerMotion(el, ctl, { scene: id });
  if (window.Deck) reg(); else document.addEventListener('deck:ready', reg, { once: true });
  return inst;
}

window.Scene3D = { mount, cameraAt, kelvin, fovFromFocal, focalFromFov, cocPx, ease, get live() { return LIVE.size; }, get maxLive() { return MAX_LIVE; }, stats: (el) => (REG.get(el) ? REG.get(el).getStats() : null), instance: (el) => REG.get(el) || null, version: '42.0.0' };
})();
