// 블록 캐릭터 3D 그리기 (공방 character-maker/index.html 의 빛·부위·동작 코드를 가져와 씀)
// - 배경이 투명해서 카메라 화면 위에 겹쳐 그릴 수 있음
// - 3D 도구(three.js)는 처음 쓸 때 인터넷에서 불러옴. 못 불러오면 간단한 2D 그림으로 대신 그림
// - 그림판(WebGL)은 하나만 만들어 여러 화면이 나눠 씀 (폰은 WebGL 개수 제한이 있어서)

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const N = 16;
const AMB = 0.42, DIR = 0.58;                      // 공방과 같은 빛
const DEFAULT_PALETTE = ['#232840', '#7ff3ff', '#ffffff', '#ff9fb3', '#ffd23f', '#ff8a3d',
  '#a0612f', '#6e3f1c', '#f2d3a0', '#ff4d5e', '#d1283f', '#5ad16a',
  '#3a8bff', '#a46bff', '#9aa3b5', '#2fd3b0'];
// 부위 (공방과 같은 번호). sided = 왼쪽/오른쪽 따로
export const PARTS = [
  { name: '몸통' }, { name: '머리' }, { name: '팔', sided: true },
  { name: '다리', sided: true }, { name: '꼬리' }, { name: '날개', sided: true },
];
export const MOTIONS = [
  { id: 'wave', name: '손 흔들기' }, { id: 'walk', name: '걷기' }, { id: 'jump', name: '점프' },
  { id: 'nod', name: '끄덕끄덕' }, { id: 'flap', name: '날개 퍼덕' }, { id: 'wag', name: '꼬리 살랑' },
];

let T = null, loading = null, failed = false;
// three.js 불러오기 (한 번만). 실패하면 null
export function loadThree() {
  if (!loading) loading = import(THREE_URL)
    .then((m) => { T = m; T.ColorManagement.enabled = false; return T; })
    .catch((e) => { console.warn('3D 도구를 못 불러옴 → 2D로 그림', e); failed = true; return null; });
  return loading;
}

// ---------- 캐릭터 준비 (블록·부위·관절) ----------
const sideOf = (x) => (x < N / 2 ? -1 : 1);
const mx = (x) => N - 1 - x;
const k3 = (x, y, z) => `${x},${y},${z}`;

function prepare(doc) {
  const palette = (doc.palette && doc.palette.length === 16) ? doc.palette : DEFAULT_PALETTE;
  const vox = [], seen = new Set();
  for (const v of doc.voxels || []) {
    const [x, y, z, c, p = 0] = v;
    if (!(x >= 0 && y >= 0 && z >= 0 && x < N && y < N && z < N) || !(c >= 0 && c < 16)) continue;
    const key = k3(x, y, z); if (seen.has(key)) continue; seen.add(key);
    const part = p > 0 && p < PARTS.length ? p : 0;
    vox.push({ x, y, z, c, p: part, g: `${part},${PARTS[part].sided ? sideOf(x) : 0}` });
  }
  const motions = (doc.motions || []).filter((m) => MOTIONS.some((x) => x.id === m));
  const joints = computeJoints(vox, seen, doc.joints || {});
  // 돌 때 가운데 (쉬는 자세 기준), 크기는 모든 동작 자세를 넣어 계산
  let mn = [N, N, N], mxv = [-1, -1, -1];
  for (const v of vox) [v.x, v.y, v.z].forEach((a, i) => { mn[i] = Math.min(mn[i], a); mxv[i] = Math.max(mxv[i], a); });
  if (!vox.length) { mn = [0, 0, 0]; mxv = [0, 0, 0]; }
  const cx = (mn[0] + mxv[0] + 1) / 2, cz = (mn[2] + mxv[2] + 1) / 2;
  const model = { doc, palette, vox, motions, joints, cx, cz, cy: 0, r: 5 };
  let rh = 0, y0 = Infinity, y1 = -Infinity;
  for (const clip of [{}, { jump: true }]) for (let f = 0; f < 12; f++) {
    for (const q of positions(model, f / 12, clip)) {
      rh = Math.max(rh, Math.hypot(q[0] - cx, q[2] - cz) + 0.87);
      y0 = Math.min(y0, q[1] - 0.87); y1 = Math.max(y1, q[1] + 0.87);
    }
    if (!motions.length) break;
  }
  if (!vox.length) { y0 = 0; y1 = 1; }
  model.cy = (y0 + y1) / 2;
  model.r = Math.max(4, 1.04 * Math.max(rh, (y1 - y0) / 2));
  return model;
}

// 부위·쪽마다 관절 위치. 직접 찍은 게 없으면 다른 부위와 맞닿은 블록들의 가운데 (공방과 같은 규칙)
function computeJoints(vox, occupied, manual) {
  const groups = new Map();
  for (const v of vox) { if (!v.p) continue; if (!groups.has(v.g)) groups.set(v.g, []); groups.get(v.g).push(v); }
  const partOf = new Map(vox.map((v) => [k3(v.x, v.y, v.z), v.g]));
  const res = new Map();
  for (const [g, list] of groups) {
    const [p, s] = g.split(',').map(Number);
    const man = manual[p];
    if (man) {
      let [x, y, z] = man;
      if (s && sideOf(x) !== s) x = mx(x);
      res.set(g, [x + 0.5, y + 0.5, z + 0.5]); continue;
    }
    const touch = [];
    for (const v of list) {
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const nk = k3(v.x + dx, v.y + dy, v.z + dz);
        if (occupied.has(nk) && partOf.get(nk) !== g) { touch.push([v.x, v.y, v.z]); break; }
      }
    }
    let pts = touch;
    if (pts.length && (p === 2 || p === 5)) {      // 팔·날개는 닿은 곳 중 맨 위 = 어깨
      const top = Math.max(...pts.map((q) => q[1])); pts = pts.filter((q) => q[1] === top);
    }
    if (!pts.length) {                              // 떨어져 있으면 맨 위층
      const top = Math.max(...list.map((v) => v.y)); pts = list.filter((v) => v.y === top).map((v) => [v.x, v.y, v.z]);
    }
    const c = pts.reduce((a, q) => [a[0] + q[0], a[1] + q[1], a[2] + q[2]], [0, 0, 0]).map((a) => a / pts.length + 0.5);
    res.set(g, c);
  }
  return res;
}

// 동작 자세 (공방 pose 와 같음). t: 0~1 한 주기. 돌려줌: {rot: {g: [축, 각도]}, dy}
function pose(motions, t, clip) {
  const rot = {}, has = (m) => motions.includes(m);
  const S = Math.sin(2 * Math.PI * t), S2 = Math.sin(4 * Math.PI * t);
  const calm = clip.calm ? 0.5 : 1;
  let dy = 0;
  const set = (p, s, axis, ang) => { rot[`${p},${s}`] = [axis, ang]; };
  if (has('walk') && !clip.calm) {
    for (const s of [-1, 1]) { set(3, s, 'x', s * 0.55 * S); set(2, s, 'x', -s * 0.45 * S); }
    dy += 0.35 * Math.abs(S);
  }
  if (has('wave')) set(2, 1, 'z', 2.0 + 0.35 * S2 * calm);
  if (has('flap')) for (const s of [-1, 1]) set(5, s, 'z', s * 0.6 * S2 * calm);
  if (has('nod')) set(1, 0, 'x', 0.28 * S * calm);
  if (has('wag')) set(4, 0, 'y', 0.55 * S2 * calm);
  if ((has('jump') && !clip.calm) || clip.jump) {
    const up = Math.max(0, S);
    dy += 3 * up;
    if (!has('wave') && !has('walk')) for (const s of [-1, 1]) set(2, s, 'z', s * 0.9 * up);
  }
  return { rot, dy };
}
// 축 둘레로 점 돌리기
function rotAround(px, py, pz, j, axis, a) {
  const c = Math.cos(a), s = Math.sin(a);
  let x = px - j[0], y = py - j[1], z = pz - j[2];
  if (axis === 'x') [y, z] = [y * c - z * s, y * s + z * c];
  else if (axis === 'y') [x, z] = [x * c + z * s, -x * s + z * c];
  else [x, y] = [x * c - y * s, x * s + y * c];
  return [x + j[0], y + j[1], z + j[2]];
}
// 장면 하나의 블록 가운데 위치들 + 회전 [x,y,z, 축, 각도]
function positions(model, t, clip) {
  const { rot, dy } = pose(model.motions, t, clip || {});
  return model.vox.map((v) => {
    const r = rot[v.g], j = model.joints.get(v.g);
    let q = [v.x + 0.5, v.y + 0.5, v.z + 0.5];
    if (r && j) q = rotAround(q[0], q[1], q[2], j, r[0], r[1]);
    return [q[0], q[1] + dy, q[2], r && j ? r[0] : null, r && j ? r[1] : 0];
  });
}

// ---------- 같이 쓰는 WebGL 그림판 ----------
let shared = null;
function getRenderer() {
  if (shared) return shared;
  const r = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false });
  r.outputColorSpace = T.LinearSRGBColorSpace;
  r.setPixelRatio(1);
  r.setClearColor(0x000000, 0);
  r.autoClear = false;
  shared = { r, w: 0, h: 0, box: new T.BoxGeometry(1, 1, 1) };
  return shared;
}
function ensureSize(w, h) {
  const s = getRenderer();
  if (w > s.w || h > s.h) { s.w = Math.max(w, s.w); s.h = Math.max(h, s.h); s.r.setSize(s.w, s.h, false); }
  return s;
}
// 공방의 블록 셰이더 (빛 방향은 카메라 기준으로 고정)
function voxMaterial(hex) {
  const c = new T.Color(hex);
  return new T.ShaderMaterial({
    uniforms: { uColor: { value: new T.Vector3(c.r, c.g, c.b) },
      uL: { value: new T.Vector3(-0.45, 0.7, 0.55).normalize() }, uAmb: { value: AMB }, uDir: { value: DIR } },
    vertexShader: `varying vec3 vN;
      void main() {
        vN = normalize(mat3(modelViewMatrix * instanceMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `uniform vec3 uColor; uniform vec3 uL; uniform float uAmb, uDir; varying vec3 vN;
      void main() { float f = uAmb + uDir * max(dot(normalize(vN), uL), 0.0); gl_FragColor = vec4(uColor * f, 1.0); }`,
  });
}

// 캐릭터 하나의 3D 장면
function buildScene(model) {
  const s = getRenderer();
  const scene = new T.Scene();
  const pivot = new T.Group(); scene.add(pivot);
  const holder = new T.Group(); holder.position.set(-model.cx, -model.cy, -model.cz); pivot.add(holder);
  const lists = Array.from({ length: 16 }, () => []);
  model.vox.forEach((v, i) => lists[v.c].push(i));
  const meshes = [];
  lists.forEach((list, ci) => {
    if (!list.length) return;
    const mesh = new T.InstancedMesh(s.box, voxMaterial(model.palette[ci]), list.length);
    mesh.userData.ids = list; mesh.frustumCulled = false;
    holder.add(mesh); meshes.push(mesh);
  });
  const camera = new T.PerspectiveCamera(30, 1, 0.1, 500);
  return { scene, pivot, holder, meshes, camera };
}
const _m = () => new T.Matrix4(), _axis = {};
function applyPose(sc, model, t, clip) {
  const pos = positions(model, t, clip);
  const m = _m(), r = _m();
  if (!_axis.x) { _axis.x = new T.Vector3(1, 0, 0); _axis.y = new T.Vector3(0, 1, 0); _axis.z = new T.Vector3(0, 0, 1); }
  for (const mesh of sc.meshes) {
    mesh.userData.ids.forEach((vi, i) => {
      const q = pos[vi];
      m.makeTranslation(q[0], q[1], q[2]);
      if (q[3]) m.multiply(r.makeRotationAxis(_axis[q[3]], q[4]));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}
function placeCamera(cam, model, aspect, elevDeg, zoom) {
  const fov = 30, half = T.MathUtils.degToRad(fov / 2);
  const hHalf = Math.atan(Math.tan(half) * Math.min(1, aspect));    // 좁은 쪽에 맞춤
  const dist = model.r / Math.sin(hHalf) / (zoom || 1);
  const elev = T.MathUtils.degToRad(elevDeg);
  cam.fov = fov; cam.aspect = aspect;
  cam.position.set(0, Math.sin(elev) * dist, Math.cos(elev) * dist);
  cam.lookAt(0, 0, 0); cam.updateProjectionMatrix();
}
function disposeScene(sc) { if (!sc) return; sc.meshes.forEach((m) => { m.material.dispose(); m.dispose(); }); }

// ---------- 2D 대신 그리기 (3D 도구를 못 불러왔을 때) ----------
function draw2D(ctx, w, h, model, yaw, t, clip, zoom) {
  ctx.clearRect(0, 0, w, h);
  const pos = positions(model, t, clip);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const scale = (Math.min(w, h) / (model.r * 2.2)) * (zoom || 1);
  const pts = pos.map((q, i) => {
    const x = q[0] - model.cx, z = q[2] - model.cz;
    return { i, X: x * c + z * s, Z: -x * s + z * c, Y: q[1] - model.cy };
  }).sort((a, b) => a.Z - b.Z);
  for (const p of pts) {
    const v = model.vox[p.i];
    const shade = 0.62 + 0.38 * Math.max(0, Math.min(1, (p.Z + model.r) / (2 * model.r)));
    const col = new Array(3).fill(0).map((_, k) => Math.round(parseInt(model.palette[v.c].slice(1 + k * 2, 3 + k * 2), 16) * shade));
    ctx.fillStyle = `rgb(${col.join(',')})`;
    ctx.fillRect(w / 2 + (p.X - 0.5) * scale, h / 2 - (p.Y + 0.5) * scale, scale + 0.6, scale + 0.6);
  }
}

// ---------- 움직이는 그림 (화면용) ----------
const views = new Set();
let rafId = 0, lastT = 0;
function loop(now) {
  rafId = requestAnimationFrame(loop);
  for (const v of views) v._tick(now);
  lastT = now;
}
function ensureLoop() { if (!rafId) rafId = requestAnimationFrame(loop); }
function maybeStopLoop() { if (![...views].some((v) => v.running)) { cancelAnimationFrame(rafId); rafId = 0; } }

/**
 * canvas 에 캐릭터를 그려 계속 움직이게 함.
 * opts: spin(빙글 돌기, 기본 true) · spinPeriod(한 바퀴 초, 4) · yaw(돌지 않을 때 방향, 라디안)
 *       motion(동작 재생, true) · motionPeriod(동작 한 번 초, 1) · clip('normal'|'appear'|'idle')
 *       elev(내려다보는 각도°, 12) · zoom(1) · bob(둥둥 떠 있기, false) · fps(30) · dpr(최대 2)
 * 돌려줌: view { ready, setChar, setOptions, start, stop, destroy, isHit(clientX, clientY) }
 */
export function createVoxelView(canvas, doc, opts = {}) {
  const o = Object.assign({ spin: true, spinPeriod: 4, yaw: 0, motion: true, motionPeriod: 1, clip: 'normal',
    elev: 12, zoom: 1, bob: false, fps: 30, dpr: 2 }, opts);
  const ctx = canvas.getContext('2d');
  let model = doc ? prepare(doc) : null, sc = null, last = 0, t0 = performance.now();
  const view = {
    running: false, mode: null,
    ready: null,
    setChar(d) { model = d ? prepare(d) : null; if (sc) { disposeScene(sc); sc = null; } view._build(); view.drawOnce(); },
    setOptions(p) { Object.assign(o, p); view.drawOnce(); },
    start() { view.running = true; views.add(view); ensureLoop(); return view; },
    stop() { view.running = false; maybeStopLoop(); return view; },
    destroy() { view.stop(); views.delete(view); disposeScene(sc); sc = null; ro && ro.disconnect(); },
    // 그 자리에 캐릭터가 그려져 있는지 (톡! 잡기용)
    isHit(clientX, clientY, pad = 6) {
      const b = canvas.getBoundingClientRect();
      // 누른 곳 둘레 pad(손가락 여유) 네모와 그림 네모가 겹치는 칸만 봄 → 그림 밖이어도 pad 안에 칸이 그려져 있으면 맞음
      if (clientX < b.left - pad || clientX > b.right + pad || clientY < b.top - pad || clientY > b.bottom + pad) return false;
      const x = ((clientX - b.left) / b.width) * canvas.width, y = ((clientY - b.top) / b.height) * canvas.height;
      const p = Math.round(pad * canvas.width / Math.max(1, b.width));
      const x0 = Math.max(0, Math.floor(x - p)), y0 = Math.max(0, Math.floor(y - p));
      const x1 = Math.min(canvas.width, Math.floor(x + p) + 1), y1 = Math.min(canvas.height, Math.floor(y + p) + 1);
      const w = x1 - x0, h = y1 - y0;
      if (w <= 0 || h <= 0) return false;
      const d = ctx.getImageData(x0, y0, w, h).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 20) return true;
      return false;
    },
    _build() { if (T && model && !sc) { sc = buildScene(model); } },
    _tick(now) {
      if (!view.running) return;
      if (now - last < 1000 / o.fps - 2) return;
      last = now; view.drawOnce(now);
    },
    drawOnce(now = performance.now()) {
      if (!view.mode) return;
      fit();
      const w = canvas.width, h = canvas.height;
      if (!model || !w || !h) { ctx.clearRect(0, 0, w, h); return; }
      const sec = (now - t0) / 1000;
      const yaw = o.spin ? (sec / o.spinPeriod) * Math.PI * 2 : o.yaw;
      const t = o.motion && model.motions.length || o.clip === 'appear' ? (sec / o.motionPeriod) % 1 : 0;
      const clip = o.clip === 'appear' ? { jump: true } : o.clip === 'idle' ? { calm: true } : {};
      const bobY = o.bob ? Math.sin(sec * 2.2) * 0.04 : 0;
      if (view.mode === '2d') { draw2D(ctx, w, h, model, yaw, t, clip, o.zoom); return; }
      view._build();
      const s = ensureSize(w, h);
      applyPose(sc, model, t, clip);
      sc.pivot.rotation.y = yaw;
      sc.pivot.position.y = bobY * model.r * 2;
      placeCamera(sc.camera, model, w / h, o.elev, o.zoom);
      s.r.setViewport(0, 0, w, h); s.r.setScissor(0, 0, w, h); s.r.setScissorTest(true);
      s.r.clear(); s.r.render(sc.scene, sc.camera);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(s.r.domElement, 0, s.h - h, w, h, 0, 0, w, h);
    },
  };
  // 화면 크기에 맞춰 canvas 픽셀 수 조정
  function fit() {
    if (o.size) { if (canvas.width !== o.size) { canvas.width = canvas.height = o.size; } return; }
    const dpr = Math.min(o.dpr, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (w && h && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; }
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => view.drawOnce()) : null;
  ro && ro.observe(canvas);
  view.ready = loadThree().then((m) => { view.mode = m ? '3d' : '2d'; view._build(); view.drawOnce(); return view; });
  return view;
}

/**
 * 멈춘 그림 한 장 (캐릭터함 작은 그림 등). 돌려줌: Promise<PNG dataURL> (투명 배경)
 * opts: yaw(방향, 기본 -0.5 = 살짝 옆), elev(15), t(동작 시각 0~1)
 */
export async function renderThumb(doc, size = 160, opts = {}) {
  const { yaw = -0.5, elev = 15, t = 0 } = opts;
  await loadThree();
  const model = prepare(doc);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  if (!T) { draw2D(ctx, size, size, model, yaw, t, {}, 1); return cv.toDataURL('image/png'); }
  const s = ensureSize(size, size);
  const sc = buildScene(model);
  applyPose(sc, model, t, {});
  sc.pivot.rotation.y = yaw;
  placeCamera(sc.camera, model, 1, elev, 1);
  s.r.setViewport(0, 0, size, size); s.r.setScissor(0, 0, size, size); s.r.setScissorTest(true);
  s.r.clear(); s.r.render(sc.scene, sc.camera);
  ctx.drawImage(s.r.domElement, 0, s.h - size, size, size, 0, 0, size, size);
  disposeScene(sc);
  return cv.toDataURL('image/png');
}

// 3D 도구 상태 (시험용): '3d' | '2d' | '불러오는 중'
export function voxelMode() { return T ? '3d' : failed ? '2d' : '불러오는 중'; }
