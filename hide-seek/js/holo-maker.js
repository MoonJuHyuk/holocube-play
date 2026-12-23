// 큐브용 파일(.holo, 2판) 만들기 — 공방과 숨바꼭질 캐릭터함이 같이 씀
// 자세한 구조는 character-maker/HOLO_FORMAT.md
// 공방 character-maker/index.html 에 있던 코드를 그대로 옮김 (같은 캐릭터면 같은 바이트가 나와야 함)
// 쓰는 법: makeHolo(THREE, 캐릭터문서) → Uint8Array
//   THREE 는 각 앱이 불러온 three.js (공방 = importmap, 숨바꼭질 = voxel.js loadThree). 둘 다 0.160.0

const N = 16;                                   // 작업대 16×16×16
const AMB = 0.42, DIR = 0.58, LEVELS = 8;       // 빛: 기본 밝기 + 비추는 빛, 밝기 단계 수 (공방과 같음)
const DEFAULT_PALETTE = ['#232840', '#7ff3ff', '#ffffff', '#ff9fb3', '#ffd23f', '#ff8a3d',
  '#a0612f', '#6e3f1c', '#f2d3a0', '#ff4d5e', '#d1283f', '#5ad16a',
  '#3a8bff', '#a46bff', '#9aa3b5', '#2fd3b0'];
// 부위 (번호는 파일에 저장되므로 바꾸지 않기). sided = 왼쪽/오른쪽이 따로 움직임
const PARTS = [{}, {}, { sided: true }, { sided: true }, {}, { sided: true }];
const MOTION_IDS = ['wave', 'walk', 'jump', 'nod', 'flap', 'wag'];
// 큐브용 파일 동작 묶음: id(큐브가 고르는 번호), 장수, 초당 장수, 한 바퀴 회전 여부, 동작 반복 수
//  needMotion = 공방에서 동작(손 흔들기 등)을 고른 캐릭터에만 넣음 / big = 팔다리를 더 크게
export const CLIPS = [
  { id: 0, key: 'spin', name: '🔄 빙글 (도감)', frames: 24, fps: 12, spin: true, cycles: 2 },
  { id: 1, key: 'appear', name: '🎉 등장·폴짝', frames: 16, fps: 12, spin: false, cycles: 1, jump: true },
  { id: 2, key: 'idle', name: '💤 쉬기', frames: 16, fps: 8, spin: false, cycles: 1, sway: true, calm: true },
  { id: 3, key: 'act', name: '🙌 팔다리', frames: 16, fps: 12, spin: false, cycles: 2, big: true, needMotion: true },
];
const clipsFor = (m) => CLIPS.filter((c) => !c.needMotion || m.motions.length);
const RARITY = { common: 0, rare: 1, legend: 2 };
const to565 = (r, g, b) => ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);

const key = (x, y, z) => `${x},${y},${z}`;
const unkey = (k) => k.split(',').map(Number);
const inBounds = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < N && y < N && z < N;
const sideOf = (x) => (x < N / 2 ? -1 : 1);
const mx = (x) => N - 1 - x;

// 캐릭터 문서 → 블록·부위 지도 (공방 loadDoc 과 같은 규칙)
function prepare(d) {
  if (!d || !Array.isArray(d.voxels)) throw new Error('블록 캐릭터가 아니에요');
  const vox = new Map(), parts = new Map();
  for (const [x, y, z, c, p] of d.voxels) {
    if (!inBounds(x, y, z) || !(c >= 0 && c < 16)) continue;
    vox.set(key(x, y, z), c);
    if (p > 0 && p < PARTS.length) parts.set(key(x, y, z), p);
  }
  if (!vox.size) throw new Error('블록이 없어요');
  return {
    vox, parts,
    palette: (d.palette && d.palette.length === 16) ? [...d.palette] : [...DEFAULT_PALETTE],
    motions: Array.isArray(d.motions) ? d.motions.filter((m) => MOTION_IDS.includes(m)) : [],
    joints: (d.joints && typeof d.joints === 'object') ? { ...d.joints } : {},
    dex: d.dex || 0, rarity: d.rarity || 'common', nameEn: d.nameEn || '',
    name: String(d.name || '').trim().slice(0, 20),
    fsize: d.fsize || 200,
  };
}

// 한글 이름 그림 (2026-12-23): 큐브는 영어 글자만 쓸 수 있어서, 이름을 흑백 그림으로 만들어 .holo 끝에 붙임
// 모양: 'NAMB' + 가로(2) + 세로(2) + 줄마다 (가로+7)/8 바이트, 왼쪽 칸이 높은 비트, 1 = 글자
// 이름이 없거나 그림 도구(canvas)가 없으면 null
export const NAME_MAX_W = 260, NAME_MAX_H = 34;
export function nameBitmap(name) {
  if (!name || typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
  let px = 30;
  ctx.font = `bold ${px}px ${FONT}`;
  while (px > 12 && ctx.measureText(name).width > NAME_MAX_W - 4) { px -= 1; ctx.font = `bold ${px}px ${FONT}`; }
  const tw = Math.min(NAME_MAX_W, Math.ceil(ctx.measureText(name).width) + 4);
  cv.width = tw; cv.height = NAME_MAX_H;
  ctx.font = `bold ${px}px ${FONT}`;                 // 크기를 바꾸면 글꼴 설정이 지워져서 다시
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, tw, NAME_MAX_H);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  ctx.fillText(name, tw / 2, NAME_MAX_H / 2 + 1);
  const px4 = ctx.getImageData(0, 0, tw, NAME_MAX_H).data;
  // 위아래 빈 줄 잘라 내기
  let y0 = NAME_MAX_H, y1 = -1;
  for (let y = 0; y < NAME_MAX_H; y++) for (let x = 0; x < tw; x++) if (px4[(y * tw + x) * 4] > 128) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (y1 < 0) return null;
  const h = y1 - y0 + 1, rowB = (tw + 7) >> 3;
  const out = new Uint8Array(8 + rowB * h);
  out.set([78, 65, 77, 66], 0);                      // 'NAMB'
  out[4] = tw & 255; out[5] = tw >> 8; out[6] = h & 255; out[7] = h >> 8;
  for (let y = 0; y < h; y++) for (let x = 0; x < tw; x++)
    if (px4[((y + y0) * tw + x) * 4] > 128) out[8 + y * rowB + (x >> 3)] |= 0x80 >> (x & 7);
  return out;
}

// 블록 색칠 셰이더. mode 0: 색 번호를 빨강 값에 기록 / 1: 밝기만(회색)
function voxMaterial(T, mode, rgb, lightDir) {
  return new T.ShaderMaterial({
    uniforms: { uColor: { value: new T.Vector3(...rgb) }, uMode: { value: mode },
      uL: { value: lightDir }, uAmb: { value: AMB }, uDir: { value: DIR } },
    vertexShader: `varying vec3 vN;
      void main() {
        vN = normalize(mat3(modelViewMatrix * instanceMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `uniform vec3 uColor; uniform int uMode; uniform vec3 uL; uniform float uAmb, uDir;
      varying vec3 vN;
      void main() {
        float f = uAmb + uDir * max(dot(normalize(vN), uL), 0.0);
        if (uMode == 0) gl_FragColor = vec4(uColor, 1.0);
        else if (uMode == 1) gl_FragColor = vec4(vec3(f), 1.0);
        else gl_FragColor = vec4(uColor * f, 1.0);
      }`,
  });
}

// 부위·쪽마다 관절 위치. 직접 찍은 게 없으면 다른 부위와 맞닿은 블록들의 가운데
function computeJoints(T, m) {
  const groups = new Map();
  for (const [k, p] of m.parts) {
    const [x] = unkey(k);
    const s = PARTS[p].sided ? sideOf(x) : 0;
    const g = `${p},${s}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(k);
  }
  const res = new Map();
  for (const [g, keys] of groups) {
    const [p, s] = g.split(',').map(Number);
    const man = m.joints[p];
    if (man) {
      let [x, y, z] = man;
      if (s && sideOf(x) !== s) x = mx(x);
      res.set(g, new T.Vector3(x + 0.5, y + 0.5, z + 0.5));
      continue;
    }
    const set = new Set(keys), touch = [];
    for (const k of keys) {
      const [x, y, z] = unkey(k);
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        const nk = key(x + dx, y + dy, z + dz);
        if (m.vox.has(nk) && !set.has(nk)) { touch.push([x, y, z]); break; }
      }
    }
    let pts = touch;
    if (pts.length && (p === 2 || p === 5)) {  // 팔·날개는 닿은 곳 중 맨 위 = 어깨
      const top = Math.max(...pts.map((v) => v[1]));
      pts = pts.filter((v) => v[1] === top);
    }
    if (!pts.length) {                         // 떨어져 있으면 맨 위층
      const top = Math.max(...keys.map((k) => unkey(k)[1]));
      pts = keys.map(unkey).filter((v) => v[1] === top);
    }
    const c = pts.reduce((a, v) => a.add(new T.Vector3(...v)), new T.Vector3()).divideScalar(pts.length);
    res.set(g, c.addScalar(0.5));
  }
  return res;
}

// 동작 자세. t: 0~1 (한 동작 주기). 부위·쪽마다 회전(축, 각도)과 몸 전체 높이(dy)
function pose(AX, motions, t, clip) {
  const rot = {}, has = (mm) => motions.includes(mm);
  const S = Math.sin(2 * Math.PI * t), S2 = Math.sin(4 * Math.PI * t);
  const calm = clip.calm ? 0.5 : clip.big ? 1.4 : 1;   // 쉬기 = 절반, 팔다리 = 1.4배
  const wk = clip.big ? 1.3 : 1;
  let dy = 0;
  const set = (p, s, axis, ang) => { rot[`${p},${s}`] = [axis, ang]; };
  if (has('walk') && !clip.calm) {
    for (const s of [-1, 1]) { set(3, s, AX.x, s * 0.55 * wk * S); set(2, s, AX.x, -s * 0.45 * wk * S); }
    dy += 0.35 * Math.abs(S);
  }
  if (has('wave')) set(2, 1, AX.z, 2.0 + 0.35 * S2 * calm);              // 오른쪽(+x) 팔을 들고 흔들기
  if (has('flap')) for (const s of [-1, 1]) set(5, s, AX.z, s * 0.6 * S2 * calm);
  if (has('nod')) set(1, 0, AX.x, 0.28 * S * calm);
  if (has('wag')) set(4, 0, AX.y, 0.55 * S2 * calm);
  if ((has('jump') && !clip.calm) || clip.jump) {
    const up = Math.max(0, S);
    dy += 3 * up;
    if (!has('wave') && !has('walk')) for (const s of [-1, 1]) set(2, s, AX.z, s * 0.9 * up);
  }
  return { rot, dy };
}
// 한 장면의 블록 위치 행렬들 (모델 좌표, 회전 전)
function frameMatrices(T, AX, m, joints, t, clip) {
  const { rot, dy } = pose(AX, m.motions, t, clip);
  const mats = new Map(), mm = new T.Matrix4(), tmp = new T.Matrix4();
  const partM = new Map();
  for (const [g, j] of joints) {
    const r = rot[g];
    if (!r) continue;
    const M = new T.Matrix4().makeTranslation(j.x, j.y, j.z)
      .multiply(tmp.makeRotationAxis(r[0], r[1])).multiply(new T.Matrix4().makeTranslation(-j.x, -j.y, -j.z));
    partM.set(g, M);
  }
  for (const k of m.vox.keys()) {
    const [x, y, z] = unkey(k);
    const p = m.parts.get(k) || 0;
    const g = `${p},${PARTS[p].sided ? sideOf(x) : 0}`;
    mm.makeTranslation(x + 0.5, y + 0.5 + dy, z + 0.5);
    const M = partM.get(g);
    if (M) mm.multiplyMatrices(new T.Matrix4().makeTranslation(0, dy, 0).multiply(M), new T.Matrix4().makeTranslation(x + 0.5, y + 0.5, z + 0.5));
    mats.set(k, mm.clone());
  }
  return mats;
}
function bounds(m) {
  const mn = [N, N, N], mxv = [-1, -1, -1];
  for (const k of m.vox.keys()) {
    const p = unkey(k);
    for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i]); mxv[i] = Math.max(mxv[i], p[i]); }
  }
  return { mn, mxv };
}
// 색 번호마다 InstancedMesh 하나
function buildGroup(T, m, box, matFor) {
  const g = new T.Group();
  const lists = Array.from({ length: 16 }, () => []);
  for (const k of m.vox.keys()) lists[m.vox.get(k)].push(k);
  const m4 = new T.Matrix4();
  lists.forEach((list, gi) => {
    if (!list.length) return;
    const mesh = new T.InstancedMesh(box, matFor(gi), list.length);
    list.forEach((k, i) => { const [x, y, z] = unkey(k); mesh.setMatrixAt(i, m4.makeTranslation(x + 0.5, y + 0.5, z + 0.5)); });
    mesh.userData.keys = list;
    g.add(mesh);
  });
  return g;
}
// 색표 (0번 = 검정, 그다음 색마다 밝기 8단계)
function holoPalette(T, palette) {
  const pal = [0];
  palette.forEach((hx) => {
    const c = new T.Color(hx), [r, g, b] = [c.r, c.g, c.b].map((v) => v * 255);
    for (let l = 0; l < LEVELS; l++) {
      const k = 0.45 + 0.09 * l;
      pal.push(to565(Math.min(255, r * k) | 0, Math.min(255, g * k) | 0, Math.min(255, b * k) | 0));
    }
  });
  return pal;
}
// 장면 하나의 회전 각도와 동작 시각
function clipFrame(clip, f) {
  const u = f / clip.frames;
  const yaw = clip.spin ? u * Math.PI * 2 : clip.sway ? 0.2 * Math.sin(2 * Math.PI * u) : 0;
  return { yaw, t: (u * clip.cycles) % 1 };
}

// 그림판 (three 마다 하나만 만들어 다시 씀)
const renderers = new WeakMap();
function getRenderer(T) {
  let r = renderers.get(T);
  if (!r) { r = new T.WebGLRenderer({ antialias: false }); r.outputColorSpace = T.LinearSRGBColorSpace; renderers.set(T, r); }
  return r;
}
/** 큐브용 파일 그림판 치우기 (폰은 WebGL 개수 제한이 있어서, 다 쓰면 불러도 됨) */
export function releaseHoloRenderer(T) {
  const r = renderers.get(T);
  if (!r) return;
  renderers.delete(T);
  try { r.dispose(); r.forceContextLoss(); } catch (e) { /* 무시 */ }
}

/**
 * 캐릭터 문서(공방 .json 모양) → .holo 바이트 (Uint8Array)
 * doc.fsize(사진 크기, 기본 200), doc.nameEn(큐브에 보일 이름, 없으면 NONAME), doc.dex(도감 번호)
 */
export function makeHolo(T, doc) {
  const cmWas = T.ColorManagement.enabled;
  T.ColorManagement.enabled = false;                // 색을 바꾸지 않고 그대로 씀 (큐브와 같은 색)
  try { return build(T, prepare(doc)); }
  finally { T.ColorManagement.enabled = cmWas; }
}

function build(T, m) {
  const CL = clipsFor(m);                          // 이 캐릭터에 넣을 동작 묶음
  const S = m.fsize;
  const AX = { x: new T.Vector3(1, 0, 0), y: new T.Vector3(0, 1, 0), z: new T.Vector3(0, 0, 1) };
  const lightDir = new T.Vector3(-0.45, 0.7, 0.55).normalize();   // 왼쪽 위 앞에서 비춤
  const box = new T.BoxGeometry(1, 1, 1);
  const offRenderer = getRenderer(T);
  const rt = new T.WebGLRenderTarget(S, S);
  const joints = computeJoints(T, m);

  // 모든 장면의 블록 위치를 미리 계산하고, 그 범위에 맞춰 카메라 거리를 정함 (모든 묶음 같은 크기)
  const all = [];
  for (const clip of CL) for (let f = 0; f < clip.frames; f++) {
    const { yaw, t } = clipFrame(clip, f);
    all.push({ clip, yaw, mats: frameMatrices(T, AX, m, joints, t, clip) });
  }
  const { mn, mxv } = bounds(m);
  const cx = (mn[0] + mxv[0] + 1) / 2, cz = (mn[2] + mxv[2] + 1) / 2;   // 쉬는 자세 기준 가운데에서 돎
  let rh = 0, y0 = Infinity, y1 = -Infinity;
  const v = new T.Vector3();
  for (const fr of all) for (const mm of fr.mats.values()) {
    v.setFromMatrixPosition(mm);
    rh = Math.max(rh, Math.hypot(v.x - cx, v.z - cz) + 0.87);
    y0 = Math.min(y0, v.y - 0.87); y1 = Math.max(y1, v.y + 0.87);
  }
  const cy = (y0 + y1) / 2;
  const r = Math.max(5, 1.04 * Math.max(rh, (y1 - y0) / 2));
  const fov = 30, elev = T.MathUtils.degToRad(12);
  const dist = r / Math.sin(T.MathUtils.degToRad(fov / 2));
  const cam = new T.PerspectiveCamera(fov, 1, 0.1, 500);
  cam.position.set(0, Math.sin(elev) * dist, Math.cos(elev) * dist); cam.lookAt(0, 0, 0);

  const idMats = [], litMat = voxMaterial(T, 1, [1, 1, 1], lightDir);
  for (let i = 0; i < 16; i++) idMats.push(voxMaterial(T, 0, [(i + 1) / 255, 0, 0], lightDir));
  const sceneR = new T.Scene(); sceneR.background = new T.Color(0, 0, 0);
  const pivot = new T.Group(); sceneR.add(pivot);
  const holder = buildGroup(T, m, box, (ci) => idMats[ci]);
  holder.position.set(-cx, -cy, -cz); pivot.add(holder);

  const idBuf = new Uint8Array(S * S * 4), litBuf = new Uint8Array(S * S * 4);
  const out = CL.map(() => []);
  for (const fr of all) {
    pivot.rotation.y = fr.yaw;
    for (const mesh of holder.children) {
      mesh.userData.keys.forEach((k, i) => mesh.setMatrixAt(i, fr.mats.get(k)));
      mesh.instanceMatrix.needsUpdate = true;
    }
    offRenderer.setRenderTarget(rt);
    holder.children.forEach((mesh) => (mesh.material = idMats[m.vox.get(mesh.userData.keys[0])]));
    offRenderer.render(sceneR, cam); offRenderer.readRenderTargetPixels(rt, 0, 0, S, S, idBuf);
    holder.children.forEach((mesh) => (mesh.material = litMat));
    offRenderer.render(sceneR, cam); offRenderer.readRenderTargetPixels(rt, 0, 0, S, S, litBuf);
    const idx = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      const src = (S - 1 - y) * S;                       // 아래→위로 읽히므로 뒤집기
      for (let x = 0; x < S; x++) {
        const p = (src + x) * 4, id = idBuf[p];
        if (!id) continue;
        const lv = Math.max(0, Math.min(LEVELS - 1, Math.round(((litBuf[p] / 255 - AMB) / DIR) * (LEVELS - 1))));
        idx[y * S + x] = 1 + (id - 1) * LEVELS + lv;
      }
    }
    const rle = [];
    for (let i = 0; i < idx.length;) {
      let n = 1; while (n < 255 && i + n < idx.length && idx[i + n] === idx[i]) n++;
      rle.push(n, idx[i]); i += n;
    }
    out[CL.indexOf(fr.clip)].push(Uint8Array.from(rle));
  }
  offRenderer.setRenderTarget(null);
  rt.dispose(); idMats.forEach((mm) => mm.dispose()); litMat.dispose(); holder.children.forEach((mm) => mm.dispose()); box.dispose();

  const pal = holoPalette(T, m.palette);
  const head = 30 + pal.length * 2 + CL.length * 4;
  const nb = nameBitmap(m.name);                   // 한글 이름 그림 (없으면 null, 예전 큐브는 끝에 붙은 걸 무시)
  const total = head + out.flat().reduce((s, b) => s + 4 + b.length, 0) + (nb ? nb.length : 0);
  const buf = new ArrayBuffer(total), dv = new DataView(buf), u8 = new Uint8Array(buf);
  u8.set([72, 79, 76, 79], 0); dv.setUint8(4, 2); dv.setUint8(5, CL.length);
  dv.setUint16(6, S, true); dv.setUint16(8, S, true);
  dv.setUint8(10, m.dex | 0); dv.setUint8(11, RARITY[m.rarity] || 0);
  const nm = (m.nameEn || 'NONAME').slice(0, 15);
  for (let i = 0; i < nm.length; i++) u8[12 + i] = nm.charCodeAt(i);
  dv.setUint16(28, pal.length, true);
  pal.forEach((c, i) => dv.setUint16(30 + i * 2, c, true));
  let o = 30 + pal.length * 2;
  CL.forEach((c) => { dv.setUint8(o, c.id); dv.setUint8(o + 1, c.frames); dv.setUint8(o + 2, c.fps); dv.setUint8(o + 3, 1); o += 4; });
  for (const b of out.flat()) { dv.setUint32(o, b.length, true); o += 4; u8.set(b, o); o += b.length; }
  if (nb) u8.set(nb, o);
  return u8;
}
