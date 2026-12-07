// 집 안 모드: 사진 특징(F1) 만들기·비교. 화면과 상관없는 계산만 (indoor.js 가 가져다 씀)
// 형식은 CONTRACT.md 7절 그대로: 'F1.' + base64url(246바이트)
//   [0]=12 가로 칸, [1]=16 세로 칸, 192 밝기, 36 (3×4칸 RGB 평균), 16 색상 막대(가장 큰 칸=255)
// 사진 원본은 이 파일 밖으로 나가지 않음. 숫자 246개만 만들어 보냄.
import { bytesToB64u, b64uToBytes } from './codec.js?v=9838d97-1208002815';

export const FP_W = 12, FP_H = 16;            // 밝기 격자 (세로 3:4)
export const FP_BYTES = 246;
const CW = 3, CH = 4;                         // 색 칸
const SW = 96, SH = 128;                      // 줄여서 볼 크기 (칸마다 8×8 점)
const PREFIX = 'F1.';

// 이 값보다 무늬(밝기 차이)가 적으면 "벽만 찍혔어요" 안내 (추정값, 시험으로 정함)
export const FLAT_STD = 14;

// ---------- 원본 크기·가운데 3:4 자르기 ----------
export function sourceSize(src) {
  if (!src) return [0, 0];
  if (src.videoWidth != null && src.tagName === 'VIDEO') return [src.videoWidth, src.videoHeight];
  if (src.naturalWidth != null && src.tagName === 'IMG') return [src.naturalWidth, src.naturalHeight];
  return [src.width || 0, src.height || 0];
}
/** 가운데를 세로 3:4로 자른 영역 [x, y, w, h] */
export function cropRect(sw, sh) {
  let w = sw, h = sh;
  if (sw / sh > 3 / 4) w = sh * 3 / 4; else h = sw * 4 / 3;
  return [(sw - w) / 2, (sh - h) / 2, w, h];
}
/**
 * 가운데 3:4 를 잘라 w×h canvas 로. part = [x, y, w, h] (0~1 비율, 잘라낸 영역 안의 일부. 사진 조각용)
 */
export function cropCanvas(src, w, h, part = null) {
  const [sw, sh] = sourceSize(src);
  if (!sw || !sh) return null;
  let [x, y, cw, ch] = cropRect(sw, sh);
  if (part) { x += part[0] * cw; y += part[1] * ch; cw *= part[2]; ch *= part[3]; }
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  // 크게 줄일 때 계단 무늬가 안 생기게 두 번에 나눠 줄임
  if (cw > w * 4) {
    const mid = document.createElement('canvas');
    mid.width = w * 2; mid.height = h * 2;
    const m = mid.getContext('2d'); m.imageSmoothingEnabled = true; m.imageSmoothingQuality = 'high';
    m.drawImage(src, x, y, cw, ch, 0, 0, mid.width, mid.height);
    g.drawImage(mid, 0, 0, w, h);
  } else g.drawImage(src, x, y, cw, ch, 0, 0, w, h);
  return cv;
}

// ---------- 특징 만들기 ----------
/** 점 자료(RGBA, w×h, 이미 3:4로 잘린 것) → 246바이트 */
export function fingerprintBytes(data, w, h) {
  const out = new Uint8Array(FP_BYTES);
  out[0] = FP_W; out[1] = FP_H;
  const lum = new Float64Array(FP_W * FP_H), lumN = new Float64Array(FP_W * FP_H);
  const rgb = new Float64Array(CW * CH * 3), rgbN = new Float64Array(CW * CH);
  const hue = new Float64Array(16);
  // 색상 막대는 전체 색감(화이트밸런스)을 회색 기준으로 맞춘 뒤 셈 (형광등·햇빛 차이 줄이기)
  let sr = 0, sg = 0, sb = 0;
  for (let i = 0; i < w * h * 4; i += 4) { sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; }
  const gm = (sr + sg + sb) / 3 + 1, cl = (v) => Math.max(0.6, Math.min(1.6, v));
  const kr = cl(gm / (sr + 1)), kg = cl(gm / (sg + 1)), kb = cl(gm / (sb + 1));
  for (let y = 0; y < h; y++) {
    const gy = Math.min(FP_H - 1, (y * FP_H / h) | 0), cy = Math.min(CH - 1, (y * CH / h) | 0);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
      const gx = Math.min(FP_W - 1, (x * FP_W / w) | 0), cx = Math.min(CW - 1, (x * CW / w) | 0);
      const k = gy * FP_W + gx; lum[k] += 0.299 * r + 0.587 * g + 0.114 * b; lumN[k]++;
      const c = cy * CW + cx; rgb[c * 3] += r; rgb[c * 3 + 1] += g; rgb[c * 3 + 2] += b; rgbN[c]++;
      const R = r * kr, G = g * kg, B = b * kb;
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (mx > 0.15 * 255 && (mx - mn) / mx > 0.2) {
        const d = mx - mn;
        let hh = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
        if (hh < 0) hh += 6;
        hue[Math.min(15, (hh / 6 * 16) | 0)]++;
      }
    }
  }
  for (let k = 0; k < FP_W * FP_H; k++) out[2 + k] = Math.round(lum[k] / Math.max(1, lumN[k]));
  for (let c = 0; c < CW * CH; c++) for (let j = 0; j < 3; j++) out[194 + c * 3 + j] = Math.round(rgb[c * 3 + j] / Math.max(1, rgbN[c]));
  const hm = Math.max(...hue);
  for (let j = 0; j < 16; j++) out[230 + j] = hm ? Math.round(hue[j] / hm * 255) : 0;
  return out;
}

function bytesOf(source) {
  const cv = cropCanvas(source, SW, SH);
  if (!cv) return null;
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, SW, SH).data;
  return fingerprintBytes(d, SW, SH);
}
/** 사진 특징 만들기. source = video | canvas | img → 'F1.…' (약 331글자). 화면이 아직 없으면 null */
export function makeFingerprint(source) {
  const b = bytesOf(source);
  return b ? PREFIX + bytesToB64u(b) : null;
}
/** 카메라 한 장면 → 비교용 특징 (글자로 안 바꾸고 바로, 기억 안 함). 찾는 화면에서 1초에 여러 번 씀 */
export function frameFeatures(source) {
  const b = bytesOf(source);
  return b ? featuresFromBytes(b) : null;
}

// ---------- 특징 풀기 (+ 비교에 쓰는 값 미리 계산) ----------
const cache = new Map();
export function parseFingerprint(fp) {
  if (fp && typeof fp === 'object' && fp.L) return fp;              // 이미 푼 것
  if (typeof fp !== 'string' || !fp.startsWith(PREFIX)) return null;
  if (cache.has(fp)) return cache.get(fp);
  let b;
  try { b = b64uToBytes(fp.slice(PREFIX.length)); } catch (e) { return null; }
  const f = featuresFromBytes(b);
  if (!f) return null;
  if (cache.size > 200) cache.clear();
  cache.set(fp, f);
  return f;
}
function featuresFromBytes(b) {
  if (b.length < FP_BYTES || b[0] !== FP_W || b[1] !== FP_H) return null;
  const L = new Float32Array(FP_W * FP_H);
  for (let k = 0; k < L.length; k++) L[k] = b[2 + k];
  let m = 0; for (const v of L) m += v; m /= L.length;
  let s = 0; for (const v of L) s += (v - m) ** 2;
  const std = Math.sqrt(s / L.length);
  const f = { L, mean: m, std, rgb: b.slice(194, 230), hue: b.slice(230, 246) };
  f.edge = edgeHist(L);
  f.chroma = chromaOf(f.rgb);
  f.hueN = normHist(f.hue);
  return f;
}
/** 무늬가 너무 없는 사진인지 (흰 벽·천장 등) */
export function isFlat(fp) { const f = parseFingerprint(fp); return !f || f.std < FLAT_STD; }

// 가장자리 방향 막대: 2×2 구역 × 8방향 (밝기 격자에서 Sobel)
function edgeHist(L) {
  const H = new Float32Array(32);
  let tot = 0;
  for (let y = 1; y < FP_H - 1; y++) for (let x = 1; x < FP_W - 1; x++) {
    const p = (xx, yy) => L[yy * FP_W + xx];
    const gx = (p(x + 1, y - 1) + 2 * p(x + 1, y) + p(x + 1, y + 1)) - (p(x - 1, y - 1) + 2 * p(x - 1, y) + p(x - 1, y + 1));
    const gy = (p(x - 1, y + 1) + 2 * p(x, y + 1) + p(x + 1, y + 1)) - (p(x - 1, y - 1) + 2 * p(x, y - 1) + p(x + 1, y - 1));
    const mag = Math.hypot(gx, gy);
    if (mag < 8) continue;
    let a = Math.atan2(gy, gx); if (a < 0) a += Math.PI; if (a >= Math.PI) a -= Math.PI;   // 방향만 (0~180°)
    const bin = Math.min(7, (a / Math.PI * 8) | 0);
    const reg = (y < FP_H / 2 ? 0 : 2) + (x < FP_W / 2 ? 0 : 1);
    H[reg * 8 + bin] += mag; tot += mag;
  }
  const n = H.map((v) => (tot ? v / tot : 0));
  n.total = tot;
  return n;
}
// 색 칸: 밝기와 전체 색감(화이트밸런스) 차이를 빼고 비교하려고 "칸 색 ÷ 전체 평균 색"
function chromaOf(rgb) {
  const n = CW * CH, out = new Float32Array(n * 3);
  let mr = 0, mg = 0, mb = 0;
  for (let c = 0; c < n; c++) { mr += rgb[c * 3]; mg += rgb[c * 3 + 1]; mb += rgb[c * 3 + 2]; }
  mr = mr / n + 4; mg = mg / n + 4; mb = mb / n + 4;
  const my = (mr + mg + mb) / 3;
  for (let c = 0; c < n; c++) {
    const r = (rgb[c * 3] + 4) / mr, g = (rgb[c * 3 + 1] + 4) / mg, b = (rgb[c * 3 + 2] + 4) / mb;
    const s = r + g + b;
    out[c * 3] = r / s; out[c * 3 + 1] = g / s;                         // 색 비율
    out[c * 3 + 2] = Math.log((rgb[c * 3] + rgb[c * 3 + 1] + rgb[c * 3 + 2]) / 3 + 4) - Math.log(my);   // 밝기 (전체 대비)
  }
  return out;
}
function normHist(hv) {
  let s = 0; for (const v of hv) s += v;
  const out = new Float32Array(hv.length);
  if (s) for (let i = 0; i < hv.length; i++) out[i] = hv[i] / s;
  out.sum = s;
  return out;
}

// ---------- 비교 ----------
// 밝기 격자 상관: 조금 옮겨지거나(±1칸) 조금 가깝/멀게(±13%) 찍어도 맞게 가장 잘 맞는 것을 씀
const SCALES = [1, 1.13, 1 / 1.13];
function resample(L, s) {
  if (s === 1) return L;
  const out = new Float32Array(FP_W * FP_H);
  const cx = (FP_W - 1) / 2, cy = (FP_H - 1) / 2;
  for (let y = 0; y < FP_H; y++) for (let x = 0; x < FP_W; x++) {
    const sx = cx + (x - cx) / s, sy = cy + (y - cy) / s;
    if (sx < 0 || sy < 0 || sx > FP_W - 1 || sy > FP_H - 1) { out[y * FP_W + x] = NaN; continue; }
    const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(FP_W - 1, x0 + 1), y1 = Math.min(FP_H - 1, y0 + 1);
    const fx = sx - x0, fy = sy - y0;
    out[y * FP_W + x] = (L[y0 * FP_W + x0] * (1 - fx) + L[y0 * FP_W + x1] * fx) * (1 - fy)
      + (L[y1 * FP_W + x0] * (1 - fx) + L[y1 * FP_W + x1] * fx) * fy;
  }
  return out;
}
const EPS = 64;   // 무늬 없는 사진끼리 우연히 높게 나오지 않게 (분산에 더함)
function ncc(A, B, dx, dy) {
  let n = 0, sa = 0, sb = 0;
  for (let y = 0; y < FP_H; y++) {
    const yb = y + dy; if (yb < 0 || yb >= FP_H) continue;
    for (let x = 0; x < FP_W; x++) {
      const xb = x + dx; if (xb < 0 || xb >= FP_W) continue;
      const a = A[y * FP_W + x], b = B[yb * FP_W + xb];
      if (a !== a || b !== b) continue;      // NaN (범위 밖)
      n++; sa += a; sb += b;
    }
  }
  if (n < FP_W * FP_H * 0.55) return -1;
  const ma = sa / n, mb = sb / n;
  let cab = 0, caa = 0, cbb = 0;
  for (let y = 0; y < FP_H; y++) {
    const yb = y + dy; if (yb < 0 || yb >= FP_H) continue;
    for (let x = 0; x < FP_W; x++) {
      const xb = x + dx; if (xb < 0 || xb >= FP_W) continue;
      const a = A[y * FP_W + x], b = B[yb * FP_W + xb];
      if (a !== a || b !== b) continue;
      const da = a - ma, db = b - mb;
      cab += da * db; caa += da * da; cbb += db * db;
    }
  }
  return cab / Math.sqrt((caa + EPS * n) * (cbb + EPS * n));
}
export function structureSim(fa, fb) {
  let best = -1;
  for (const s of SCALES) {
    const B = resample(fb.L, s);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const v = ncc(fa.L, B, dx, dy) - (dx || dy ? 0.02 : 0) - (s !== 1 ? 0.02 : 0);   // 옮긴 것은 조금 깎음
      if (v > best) best = v;
    }
  }
  return Math.max(0, best);
}
function edgeSim(fa, fb) {
  if (fa.edge.total < 1 || fb.edge.total < 1) return fa.edge.total < 1 && fb.edge.total < 1 ? 0.5 : 0;
  let s = 0; for (let i = 0; i < 32; i++) s += Math.min(fa.edge[i], fb.edge[i]);
  return s;
}
function colorSim(fa, fb) {
  let d = 0;
  for (let c = 0; c < CW * CH; c++) {
    const dr = fa.chroma[c * 3] - fb.chroma[c * 3], dg = fa.chroma[c * 3 + 1] - fb.chroma[c * 3 + 1];
    const dl = fa.chroma[c * 3 + 2] - fb.chroma[c * 3 + 2];
    d += Math.hypot(dr, dg) * 6 + Math.abs(dl) * 0.8;
  }
  d /= CW * CH;
  return Math.exp(-d / 0.35);
}
function hueSim(fa, fb) {
  if (!fa.hueN.sum && !fb.hueN.sum) return 0.5;
  if (!fa.hueN.sum || !fb.hueN.sum) return 0.1;
  let s = 0; for (let i = 0; i < 16; i++) s += Math.min(fa.hueN[i], fb.hueN[i]);
  return s;
}

// 섞는 방법: 가중 기하평균 (네 가지가 모두 닮아야 높게 나옴. 하나라도 크게 다르면 낮아짐)
// 가중치는 시험 장면 20곳 × 변형 16가지로 고름 (tests/indoor-shots/fp_scores.json)
export const WEIGHTS = { structure: 0.6, edge: 0.1, color: 0.2, hue: 0.1 };
export const FLAT_CAP = 0.5;    // 무늬 없는 사진은 이 값 넘게 안 나옴 → 자동으로는 안 잡히고 확인받기로

/** 부분 점수까지 (시험·조정용) */
export function compareDetail(a, b) {
  const fa = parseFingerprint(a), fb = parseFingerprint(b);
  if (!fa || !fb) return { score: 0, structure: 0, edge: 0, color: 0, hue: 0, flat: true };
  const p = { structure: structureSim(fa, fb), edge: edgeSim(fa, fb), color: colorSim(fa, fb), hue: hueSim(fa, fb) };
  let lg = 0;
  for (const k in WEIGHTS) lg += WEIGHTS[k] * Math.log(Math.max(1e-3, p[k]));
  let s = Math.exp(lg);
  // 둘 중 하나가 무늬 없는 사진이면 깎음 (흰 벽끼리 잡히는 일 막기)
  const flat = Math.min(fa.std, fb.std) < FLAT_STD;
  if (flat) s = Math.min(s, FLAT_CAP);
  return { score: Math.max(0, Math.min(1, s)), ...p, flat };
}
/** 두 사진 특징이 얼마나 닮았나 → 0(전혀) ~ 1(똑같음). a, b = 'F1.…' 글자 (또는 parseFingerprint 결과) */
export function compareFingerprint(a, b) { return compareDetail(a, b).score; }
