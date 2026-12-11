/* PPT Visual Art Director · web/scene.js · 45.0.0 —— data-scene → Three.js 的唯一运行时（无外部依赖；THREE 由 deck 目录内的库传入）。
   data-scene JSON 是单一事实来源（契约：schemas/deck.schema.json#/$defs/scene，字段与本文件一一对应，未知字段会被 Schema 拒绝）：
   镜头（透视 / 正交 · 焦距 · 关键帧轨迹 · 景深）、光源、PBR 材质、环境光、雾（空间透视）、DPR 与资源预算都从它读取；作者只写几何体（build）与对象运动（update(t)）。
   draw(t) 是 t 的纯函数：自然播放终点 ≡ Reduced Motion ≡ Export 由构造保证（没有随机数、时钟或累积状态；景深核为固定采样盘）。
   动态模型 Intent → Trigger → State → Update → Settle → Verify：
     Intent  = motion.intent；Trigger = motion.trigger（运行时 / 控制器）；State = idle｜live｜playing｜paused｜ended｜frozen｜released｜poster｜disposed（data-scene-state）；
     Update  = draw(t)；Settle = freeze(slide, ctx) 绘制 freeze.t 并回报 {t}（ACK）；Verify = deck.js 帧级采样（SETTLED）与导出器截图（RENDER），三者互相独立。
   生命周期：懒创建 → replay / seek / freeze / pause / play → release（可重建）→ dispose（终结）；
   预算四层（互不冒充，每一步降级后都重新实测，无效步骤如实记录在 stats.budget_log）：
     几何（max_triangles：实测可见 Mesh 三角面，含 Instanced 数量与 drawRange）｜纹理（max_textures 张数、max_texture_px 最长边：超大纹理由运行时真实缩小，张数只能由作者减少）｜
     Draw Calls（max_draw_calls：含阴影 pass，探测帧实测）｜GPU 渲染质量（max_render_px：每帧写入像素 = 主缓冲 ×（景深 2 遍）+ 阴影贴图像素；关景深 → 阴影贴图减半 → DPR=1）。
   DPR / 阴影 / 景深只降低 GPU 渲染质量，**不会**被当作三角面、纹理张数或 Draw Calls 的降级手段。无法自动优化的资源必须由作者降级接口
     author.degrade({ level, tiers, over, usage, budget }, ctx)（level 1..budget.lod_max，缺省 3；返回 true = 已降级，false / undefined = 无法再降；可返回 Promise）完成；
     仍超限：on_exceed = degrade 且声明了 poster → 降级为真实 poster；没有 poster → 保留 over_budget 记录继续渲染；on_exceed = poster → 超限即 poster；warn → 只报告。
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
  const budget = sc.budget || {}, onExceed = budget.on_exceed || 'degrade', wantDof = !!cam.dof && !ortho, LODMAX = Math.max(1, Math.min(5, Math.floor(+budget.lod_max) || 3));
  const BASE = { dprMax: Math.min(+budget.dpr_max || 2, 2), shadowSize: +budget.shadow_map || 2048 };   // 每次（重）建都从声明值出发，不继承上一次的降级结果
  const inst = { id, el, canvas, sc, seq: ++SEQ, ready: false, disposed: false, mode: 'idle', poster: false, why: null, T: 0, raf: 0, t0: 0, off: 0, resolve: null, gen: 0, epoch: 0, last: 0, st: null, R: null, S: null, C: null, env: null, ctx: null, texCache: new Map(), matCache: new Map(), building: null,
    dprMax: BASE.dprMax, shadowSize: BASE.shadowSize, dofOn: wantDof, D: null, asp: 16 / 9, posterInfo: null, posterReady: null, usage: null,
    stats: { builds: 0, releases: 0, triangles: 0, draw_calls: 0, textures: 0, texture_px: 0, render_px: 0, geometries: 0, dpr: 1, dof: cam.dof ? (ortho ? 'unsupported-ortho' : 'pending') : 'off', degraded: [], over_budget: [], budget_log: [], lod: 0 } };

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
    release(true, true);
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
    const ep = inst.epoch;                           // 异步加载完成时若实例已 release / dispose（epoch 已变），立即释放纹理，避免泄漏与写入已拆除的实例
    const p = new Promise((res, rej) => new THREE.TextureLoader().load(a.src, (t) => {
      if (ep !== inst.epoch || inst.disposed) { t.dispose(); rej(new Error('纹理加载完成时场景已释放：' + a.src)); return; }
      if (a.kind === 'color-texture') t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, inst.R ? inst.R.capabilities.getMaxAnisotropy() : 1);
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
  /* ───────── 资源预算（四层，互不冒充）─────────
     usage()  = 对场景图与渲染器的实测（可见 Mesh 三角面 / 唯一纹理 / 纹理最长边 / 探测帧 Draw Calls / 每帧写入像素），不是对声明的复述。
     overOf() = 用声明的上限判定；返回超限项名（max_*）。 */
  const imgPx = (t) => { const im = t && t.image; return im ? Math.max(im.width || im.videoWidth || 0, im.height || im.videoHeight || 0) : 0; };
  const fillPx = () => { if (!inst.R) return 0; const c = inst.R.domElement; return Math.round(c.width * c.height * (inst.dofOn && inst.D ? 2 : 1) + (inst.R.shadowMap.enabled ? inst.shadowSize * inst.shadowSize : 0)); };
  const sceneTextures = () => {
    const set = new Set(), add = (t) => { if (t && t.isTexture) set.add(t); };
    inst.S.traverse((o) => { const m = o.material; if (m) [].concat(m).forEach((x) => { if (x) Object.keys(x).forEach((k) => add(x[k])); }); });
    add(inst.S.background); return set;                     // 环境光 PMREM 为运行时内部资源，不计入作者纹理预算
  };
  const usage = () => {
    let tri = 0; const geos = new Set();
    inst.S.traverseVisible((o) => {
      if (!o.isMesh || !o.geometry) return; const g = o.geometry; geos.add(g);
      const full = g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0, dr = g.drawRange || { start: 0, count: Infinity };
      tri += Math.max(0, Math.min(full - dr.start, dr.count)) / 3 * (o.isInstancedMesh ? o.count : 1);
    });
    const texs = sceneTextures(); let px = 0; texs.forEach((t) => { px = Math.max(px, imgPx(t)); });
    return { triangles: Math.round(tri), geometries: geos.size, textures: texs.size, texture_px: px, draw_calls: inst.stats.draw_calls, render_px: fillPx() };
  };
  const probeDraw = (u) => {                         // Draw Calls 只有渲染后才知道：在 t=0 与 freeze.t 各渲一帧取最大值（author.update 是 t 的纯函数）
    let m = 0; for (const t of new Set([0, freezeT])) { if (author.update) author.update(t, inst.st, inst.ctx); render(t); m = Math.max(m, inst.stats.draw_calls); }
    u.draw_calls = m; return u;
  };
  const measureAll = () => probeDraw(usage());
  const LIMIT = { max_triangles: 'triangles', max_textures: 'textures', max_texture_px: 'texture_px', max_draw_calls: 'draw_calls', max_render_px: 'render_px' };
  const overOf = (u) => Object.keys(LIMIT).filter((k) => budget[k] != null && u[LIMIT[k]] > budget[k]);
  const TIER = { max_triangles: 'geometry', max_textures: 'texture', max_texture_px: 'texture', max_draw_calls: 'draw_calls', max_render_px: 'gpu' };
  const pick = (u, over) => Object.fromEntries(over.map((k) => [LIMIT[k], u[LIMIT[k]]]));
  const note = (tier, step, before, after, over, extra) => { const eff = over.some((k) => after[LIMIT[k]] < before[LIMIT[k]]); inst.stats.budget_log.push({ tier, step, before: pick(before, over), after: pick(after, over), effective: eff, ...extra }); return eff; };
  const shrinkTexture = (t, maxPx) => {              // 真实缩小纹理最长边（Canvas 重采样）；压缩 / 数据 / 立方 / 视频纹理无法重采样 → 返回 false 交给作者
    const im = t.image, w = im && im.width, h = im && im.height, k = w && h ? maxPx / Math.max(w, h) : 1;
    if (k >= 1 || t.isCompressedTexture || t.isDataTexture || t.isCubeTexture || t.isVideoTexture || t.isCanvasTexture) return false;
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    try { const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height); } catch (_) { return false; }
    t.image = c; t.generateMipmaps = true; t.needsUpdate = true; return [w, h, c.width, c.height];
  };
  const gpuStep = (why) => {                         // GPU 渲染质量层：每次只退一级，返回是否还有可退的级
    const g = inst.stats.degraded, before = fillPx();
    if (inst.dofOn && inst.D) { inst.dofOn = false; const D = inst.D; inst.D = null; D.rt.dispose(); D.depth.dispose(); D.mat.dispose(); D.quad.geometry.dispose(); inst.stats.dof = 'degraded'; g.push('dof-off:' + why); fit(); }
    else if (inst.shadowSize > 1024 && inst.R && inst.R.shadowMap.enabled) { inst.shadowSize = Math.max(1024, inst.shadowSize / 2); inst.S.traverse((o) => { if (o.isLight && o.shadow) { o.shadow.mapSize.set(inst.shadowSize, inst.shadowSize); if (o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; } } }); g.push('shadow-map:' + inst.shadowSize); }
    else if (inst.dprMax > 1 && inst.stats.dpr > 1) { inst.dprMax = 1; fit(); g.push('dpr:1'); }
    else return null;
    return { before, after: fillPx(), step: g[g.length - 1] };
  };
  /* 预算闭环：实测 → 判定 → 降级（逐层、逐步重测）→ 记录。返回 null（继续）或 poster 原因。必须在 inst.R / S / C / ctx 就绪、author.build 完成后调用。 */
  async function fitBudget(ep) {
    const log = inst.stats.budget_log, alive = () => ep === inst.epoch && !inst.disposed && !inst.poster && inst.S;
    let u = usage(), over = overOf(u);
    if (over.includes('max_texture_px') && onExceed !== 'warn' && onExceed !== 'poster') {      // 纹理层：运行时可真实完成（缩小到上限），在首次渲染（GPU 上传）之前
      const before = { ...u }; let n = 0, last = null;
      sceneTextures().forEach((t) => { if (imgPx(t) > budget.max_texture_px) { const r = shrinkTexture(t, budget.max_texture_px); if (r) { n++; last = r; } } });
      u = usage(); note('texture', `downscale:${n}`, before, u, ['max_texture_px'], { detail: last ? `${last[0]}×${last[1]}→${last[2]}×${last[3]}` : null }); over = overOf(u);
    }
    u = probeDraw(u); over = overOf(u); inst.usage = u;
    const res = () => over.filter((k) => TIER[k] !== 'gpu');
    if (over.length && onExceed === 'poster' && res().length) return 'over-budget:' + res().join(',');
    if (over.length && onExceed === 'degrade') {
      for (let lvl = 1; lvl <= LODMAX && res().length; lvl++) {        // 作者降级接口：几何 / 纹理张数 / Draw Calls / 作者创建的超大纹理（运行时无法缩小者）
        if (!author.degrade) { log.push({ tier: [...new Set(res().map((k) => TIER[k]))], step: 'author-degrade:missing', before: pick(u, res()), after: pick(u, res()), effective: false, why: '没有提供 author.degrade：运行时无法自动减少该类资源' }); break; }
        const before = u, ov = res(); let r;
        try { r = await author.degrade({ level: lvl, tiers: [...new Set(ov.map((k) => TIER[k]))], over: ov.slice(), usage: { ...u }, budget }, inst.ctx); } catch (e) { log.push({ tier: 'author', step: `author-degrade:L${lvl}`, effective: false, why: 'threw:' + (e && e.message) }); break; }
        if (!alive()) return null;
        if (!r) { log.push({ tier: [...new Set(ov.map((k) => TIER[k]))], step: `author-degrade:L${lvl}`, before: pick(u, ov), after: pick(u, ov), effective: false, why: 'declined' }); break; }
        u = measureAll(); over = overOf(u); inst.usage = u; inst.stats.lod = lvl; note([...new Set(ov.map((k) => TIER[k]))], `author-degrade:L${lvl}`, before, u, ov);
      }
      if (alive() && over.includes('max_draw_calls')) {                      // Draw Calls：运行时唯一能做且可实测的一步 = 关闭阴影投射（阴影 pass 的绘制会计入 Draw Calls）；没有实测下降就还原
        const cs = []; inst.S.traverse((o) => { if (o.isMesh && o.castShadow) cs.push(o); });
        if (cs.length) {
          const before = u; cs.forEach((o) => { o.castShadow = false; }); const u2 = measureAll();
          if (u2.draw_calls < before.draw_calls) { u = u2; over = overOf(u); inst.usage = u; inst.stats.degraded.push('shadow-casters-off:draw-calls'); note('draw_calls', 'shadow-casters-off', before, u, ['max_draw_calls']); }
          else { cs.forEach((o) => { o.castShadow = true; }); note('draw_calls', 'shadow-casters-off(reverted)', before, u2, ['max_draw_calls']); measureAll(); }
        }
      }
      for (let n = 0; alive() && over.includes('max_render_px') && n < 4; n++) {        // GPU 渲染质量层：只对 max_render_px 生效
        const s = gpuStep('render-px'); if (!s) break;
        u = usage(); u.draw_calls = inst.stats.draw_calls; over = overOf(u); inst.usage = u;
        inst.stats.budget_log.push({ tier: 'gpu', step: s.step, before: { render_px: s.before }, after: { render_px: s.after }, effective: s.after < s.before });
      }
    }                                                  // warn：只报告（over_budget 与 usage 照常记录），不降级、不改 poster
    if (onExceed === 'degrade' && res().length && sc.poster) { inst.stats.over_budget = over; return 'over-budget-unresolved:' + res().join(','); }   // 仍超限且声明了 poster：用真实 poster，保留超预算记录
    inst.stats.over_budget = over; return null;
  }
  const budgetReport = () => {
    const ob = inst.stats.over_budget, eff = inst.stats.budget_log.some((x) => x.effective) || inst.stats.degraded.length > 0;
    const status = inst.poster && /^over-budget/.test(inst.why || '') ? 'poster' : ob.length ? (onExceed === 'warn' ? 'warn' : 'over') : eff ? 'degraded' : 'ok';
    return { status, usage: inst.usage ? { ...inst.usage } : null, over_budget: ob.slice(), log: inst.stats.budget_log.map((x) => ({ ...x })) };
  };
  const publishBudget = () => { const b = budgetReport(); const s = inst.stats; if (inst.usage) { s.triangles = inst.usage.triangles; s.textures = inst.usage.textures; s.texture_px = inst.usage.texture_px; s.geometries = inst.usage.geometries; s.render_px = inst.usage.render_px; }
    el.setAttribute('data-scene-budget', b.status === 'ok' ? 'ok' : b.status === 'degraded' ? 'degraded' : `${b.status === 'poster' ? 'poster' : b.status === 'warn' ? 'warn' : 'over'}:${(b.over_budget.length ? b.over_budget : ['unresolved']).join(',')}`); return b; };
  const disposeTree = (S) => { if (!S) return; S.traverse((o) => { if (o.geometry) o.geometry.dispose(); const m = o.material; if (m) [].concat(m).forEach((x) => { Object.keys(x).forEach((k) => { if (x[k] && x[k].isTexture) x[k].dispose(); }); x.dispose(); }); }); };
  const onLost = (e) => { e.preventDefault(); poster('context-lost'); };

  async function ensure() {                          // 懒创建；并发调用共享同一个 Promise（禁止重复创建场景 / 重复加载资源）
    if (inst.disposed) throw new Error(`scene ${id} 已 dispose`);
    if (inst.poster) return false; if (inst.ready) return true; if (inst.building) return inst.building;
    inst.building = (async () => {
      const ep = inst.epoch; let S0 = null;
      const gone = () => inst.disposed || ep !== inst.epoch || inst.poster;     // 构建期间被 dispose / release / 降级为 poster：放弃，并释放已创建的资源
      try {
        if (forced(id)) { poster('forced-poster'); return false; }
        for (const o of [...LIVE]) if (LIVE.size >= MAX_LIVE && o !== inst && o.mode !== 'playing') o.release();
        Object.assign(inst, BASE); inst.dofOn = wantDof && inst.stats.dof !== 'unavailable'; inst.usage = null;    // 重建 = 重新走一遍预算与降级阶梯，不继承上一次的降级结果
        inst.stats.degraded = []; inst.stats.budget_log = []; inst.stats.over_budget = []; inst.stats.lod = 0;
        let R; try { R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: budget.power || 'high-performance' }); } catch (e) { poster('webgl-unavailable'); return false; }
        inst.R = R;                                   // 先登记再检查：任何失败路径都由 release() 统一释放，不留 GPU 上下文
        canvas.addEventListener('webglcontextlost', onLost);
        if (!R || !R.getContext || R.getContext().isContextLost()) { poster('webgl-unavailable'); return false; }
        R.outputColorSpace = THREE.SRGBColorSpace; R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = (sc.lighting && sc.lighting.exposure) || 1; R.info.autoReset = false;
        R.shadowMap.enabled = !!(sc.lighting && sc.lighting.key); R.shadowMap.type = THREE.PCFSoftShadowMap; R.setClearColor((sc.background && sc.background.color) || '#101114', 1);
        inst.S = S0 = new THREE.Scene(); const near = cam.near || .1, far = cam.far || 200;
        inst.C = ortho ? new THREE.OrthographicCamera(-1, 1, 1, -1, near, far) : new THREE.PerspectiveCamera(35, 16 / 9, near, far);
        if (inst.dofOn) dofSetup(); fit(); lights();
        const ctx = { THREE, scene: inst.S, camera: inst.C, renderer: R, sc, id, canvas, mat: makeMat, texture: loadTexture, budget, cameraAt: (t) => cameraAt(sc, t) };
        inst.ctx = ctx; inst.st = author.build ? await author.build(ctx) : null;
        if (gone()) { if (inst.disposed || ep !== inst.epoch) disposeTree(S0); return false; }
        const why = await fitBudget(ep);
        if (gone()) { if (inst.disposed || ep !== inst.epoch) disposeTree(S0); return false; }
        publishBudget();
        if (why) { poster(why); publishBudget(); return false; }
        inst.ready = true; inst.stats.builds++; LIVE.add(inst); el.setAttribute('data-scene-state', 'live');
        return true;
      } catch (e) { if (!inst.disposed && ep === inst.epoch) poster('build-failed:' + (e && e.message)); else disposeTree(S0); return false; }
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
    render(t);          // 预算已在 ensure() 的 fitBudget 中闭环（构建后、首个对外帧之前）；逐帧不再重复判定
        inst.last = performance.now(); return true;
  }
  function tick(now) {
    if (inst.mode !== 'playing') return;
    let t = (now - inst.t0) / 1000 + inst.off;
    if (loop && dur > 0) t = t % dur;
    else if (t >= dur) { draw(dur); if (inst.ready) inst.mode = 'ended'; inst.raf = 0; settleResolve(); return; }   // 一次性场景在终点停止渲染，不留无限循环
    draw(t); if (inst.mode === 'playing') inst.raf = requestAnimationFrame(tick);
  }
  function release(quiet, hard) {                    // 释放 GPU 资源但保留实例：下次 replay / freeze 会重建。hard（poster / dispose）才强制丢弃 WebGL 上下文；
                                                     // 软释放保留空闲上下文供同一 canvas 重建复用——forceContextLoss 之后同一 canvas 再也拿不到可用上下文（v42 的重建会因此静默落入 poster）
    stop(); const R = inst.R; inst.epoch++; if (!R && !inst.S) return;             // epoch 递增：迟到的异步纹理 / 构建回报会发现自己已过期并自行释放
    canvas.removeEventListener('webglcontextlost', onLost);
    disposeTree(inst.S);
    inst.matCache.forEach((m) => m.dispose()); inst.matCache.clear();
    inst.texCache.forEach((p) => p.then((t) => t.dispose(), () => {})); inst.texCache.clear();
    if (inst.env) { inst.env.dispose(); inst.env = null; }
    if (inst.D) { inst.D.rt.dispose(); inst.D.depth.dispose(); inst.D.mat.dispose(); inst.D.quad.geometry.dispose(); inst.D = null; }
    if (author.dispose && inst.st) { try { author.dispose(inst.st, inst.ctx); } catch (_) {} }
    if (R) { R.dispose(); if (hard) { try { R.forceContextLoss(); } catch (_) {} } }
    inst.R = inst.S = inst.C = inst.ctx = inst.st = null; inst.ready = false; inst.mode = 'idle'; LIVE.delete(inst); inst.stats.releases++; settleResolve();
    Object.assign(inst, BASE); inst.dofOn = wantDof && inst.stats.dof !== 'unavailable';   // 重建时重新走一遍降级阶梯，而不是继承上一次的降级结果
    if (!quiet && !inst.poster) el.setAttribute('data-scene-state', 'released');
  }
  function dispose() { if (inst.disposed) return; inst.disposed = true; release(true, true); REG.delete(el); el.setAttribute('data-scene-state', 'disposed'); }

  const posterAck = async (t, dead) => { await inst.posterReady; return dead() ? null : { t, fallback: 'poster', why: inst.why, poster: inst.posterInfo, budget: budgetReport() }; };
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
      inst.mode = 'frozen'; return { t, budget: budgetReport() };
    },
    dispose() { dispose(); },
  };
  inst.draw = draw; inst.release = release; inst.dispose = dispose; inst.ensure = ensure; inst.ctl = ctl;
  inst.getStats = () => ({ ...inst.stats, budget: budgetReport(), state: el.getAttribute('data-scene-state'), live: LIVE.size, mode: inst.mode, poster: inst.poster, why: inst.why, poster_info: inst.posterInfo, freeze_t: freezeT });
  REG.set(el, inst);
  el.setAttribute('data-scene-state', 'idle');
  const reg = () => window.Deck.registerMotion(el, ctl, { scene: id });
  if (window.Deck) reg(); else document.addEventListener('deck:ready', reg, { once: true });
  return inst;
}

window.Scene3D = { mount, cameraAt, kelvin, fovFromFocal, focalFromFov, cocPx, ease, get live() { return LIVE.size; }, get maxLive() { return MAX_LIVE; }, stats: (el) => (REG.get(el) ? REG.get(el).getStats() : null), instance: (el) => REG.get(el) || null, version: '45.0.0' };
})();
