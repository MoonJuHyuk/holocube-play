// 야외 모드 계산 도우미 (화면·인터넷과 상관없는 순수 계산만. 그래서 따로 시험하기 쉬움)
// outdoor.js 가 가져다 씀. 위치는 이 폰 안에서만 계산하고 어디로도 보내지 않음.

const R_EARTH = 6371008.8;                 // 지구 평균 반지름(m)
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** 두 점 사이 거리(m). 하버사인 공식. a, b = {lat, lng} */
export function distanceM(a, b) {
  if (!a || !b) return NaN;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** a 에서 b 쪽 방위각(도). 북=0, 동=90, 시계 방향, 0 이상 360 미만 */
export function bearingDeg(a, b) {
  const p1 = rad(a.lat), p2 = rad(b.lat), dL = rad(b.lng - a.lng);
  const y = Math.sin(dL) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dL);
  return norm360(deg(Math.atan2(y, x)));
}

/** a 에서 방위각 brg 쪽으로 m 미터 간 점 (시험·구역 그리기용) */
export function destination(a, brg, m) {
  const d = m / R_EARTH, t = rad(brg), p1 = rad(a.lat), l1 = rad(a.lng);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: deg(p2), lng: ((deg(l2) + 540) % 360) - 180 };
}

/** 각도를 0~360 으로 */
export function norm360(d) { return ((d % 360) + 360) % 360; }
/** 각도를 -180~180 으로 (오른쪽 +, 왼쪽 −) */
export function norm180(d) { const x = norm360(d); return x > 180 ? x - 360 : x; }

/** 거리 → 단계 0~3. th = {OUT_STAGE1_M, OUT_STAGE2_M, OUT_STAGE3_M} */
export function stageFor(m, th) {
  if (!Number.isFinite(m) || m < 0) return 0;
  if (m <= th.OUT_STAGE3_M) return 3;
  if (m <= th.OUT_STAGE2_M) return 2;
  if (m <= th.OUT_STAGE1_M) return 1;
  return 0;
}

export const DIR8 = ['앞', '오른쪽 앞', '오른쪽', '오른쪽 뒤', '뒤', '왼쪽 뒤', '왼쪽', '왼쪽 앞'];
/** 상대 각도(내가 보는 쪽 = 0, 오른쪽 +) → 8방향 말 */
export function dir8(relDeg) {
  if (!Number.isFinite(relDeg)) return '';
  return DIR8[Math.round(norm360(relDeg) / 45) % 8];
}

/**
 * 폰 기울기(deviceorientation 의 alpha·beta·gamma, 절대 방위일 때) → 나침반 방향(도, 북=0)
 * 폰을 세워 들면 뒤 카메라가 보는 쪽, 눕혀 들면 폰 윗변이 가리키는 쪽.
 * (W3C 회전 행렬 R = Rz(alpha)·Rx(beta)·Ry(gamma) 로 기기 축을 땅 기준으로 바꿈)
 */
export function headingFromEuler(alpha, beta, gamma) {
  if (alpha == null || !Number.isFinite(alpha)) return null;
  const a = rad(alpha), b = rad(beta || 0), g = rad(gamma || 0);
  const cX = Math.cos(b), sX = Math.sin(b), cY = Math.cos(g), sY = Math.sin(g), cZ = Math.cos(a), sZ = Math.sin(a);
  // 뒤 카메라 방향 = 기기 −Z 축 → (동, 북) 성분
  let e = -(cY * sZ * sX + cZ * sY), n = cZ * cY * sX - sZ * sY;
  if (Math.hypot(e, n) < 0.35) { e = -cX * sZ; n = cZ * cX; }      // 거의 눕힘 → 윗변(+Y) 방향
  if (Math.hypot(e, n) < 1e-6) return null;
  return norm360(deg(Math.atan2(e, n)));
}

/** 각도를 부드럽게 따라가기 (0/360 넘어가는 곳에서도 짧은 쪽으로). k = 0~1 (클수록 빨리) */
export function smoothAngle(prev, next, k = 0.25) {
  if (prev == null || !Number.isFinite(prev)) return next;
  if (next == null || !Number.isFinite(next)) return prev;
  return norm360(prev + norm180(next - prev) * k);
}

/**
 * 카메라 화면 속 가로 위치 (0 = 왼쪽 끝, 1 = 오른쪽 끝). rel = 캐릭터 방위 − 폰 방향(도), fov = 화면 가로 시야(도)
 * 화면 밖이면 0 보다 작거나 1 보다 큼
 */
export function screenFrac(rel, fov) { return 0.5 + norm180(rel) / fov; }

/** 거리(m) → 카메라 속 캐릭터 크기 비율 (15m 쯤 0.32, 2m 안 0.8) */
export function charScale(m, far = 15) {
  const t = Math.max(0, Math.min(1, (far - m) / (far - 2)));
  return 0.32 + (0.8 - 0.32) * t;
}

/**
 * 걷는 빠르기 계산기 (m/s). GPS 가 주는 speed 가 있으면 그걸 씀.
 * speed 가 없으면(아이폰은 멈춰 있을 때 -1·null 로 오는 일이 많음) 위치로 계산하는데,
 * 서 있어도 GPS 위치가 오차만큼 이리저리 튀므로 잘못 "뛴다"고 보지 않게:
 *  - 2초 간격 두 점이 아니라, "최근 3초 위치들의 가운데"와 "약 5초 전 3초 위치들의 가운데" 사이 거리로 계산
 *    (제자리 흔들림은 여러 점을 평균하면 줄어듦)
 *  - 그 거리에서 GPS 오차 여유(오차의 0.75배, 4~15m)를 빼고 계산
 *  - 두 번 잇달아 빠를 때만 빠르다고 봄
 * 돌려줌: { push(fix) → 빠르기 | null, value }.  fix = { lat, lng, acc, t(ms), speed(m/s|null) }
 */
export function makeSpeedMeter({ window = 5000, span = 3000, maxWindow = 15000, maxJump = 12, maxAcc = 25, fastMps = 2.5, need = 2 } = {}) {
  let value = 0, hits = 0;
  const hist = [];                              // 최근 위치들 (정확한 것만)
  const mid = (ps) => {
    const n = ps.length;
    return { lat: ps.reduce((s, p) => s + p.lat, 0) / n, lng: ps.reduce((s, p) => s + p.lng, 0) / n,
      t: ps.reduce((s, p) => s + p.t, 0) / n, acc: ps.reduce((s, p) => s + p.acc, 0) / n };
  };
  return {
    get value() { return value; },
    push(fix) {
      if (fix.speed != null && Number.isFinite(fix.speed) && fix.speed >= 0) {
        value = value * 0.4 + fix.speed * 0.6; hist.length = 0; hits = 0; return value;
      }
      if (!(fix.acc <= maxAcc)) return null;
      hist.push(fix);
      while (hist.length && fix.t - hist[0].t > maxWindow) hist.shift();
      const now = hist.filter((p) => fix.t - p.t < span);
      const old = hist.filter((p) => fix.t - p.t >= window && fix.t - p.t < window + span);
      if (!old.length) return null;
      const a = mid(old), b = mid(now);
      const dt = (b.t - a.t) / 1000;
      if (dt < 2) return null;
      const d = distanceM(a, b);
      if (d / dt > maxJump) return null;           // GPS 튐 (순간이동)
      const slack = Math.max(4, Math.min(15, 0.75 * Math.min(a.acc, b.acc)));
      let v = Math.max(0, d - slack) / dt;
      hits = v > fastMps ? hits + 1 : 0;
      if (v > fastMps && hits < need) v = fastMps;   // 몇 번 잇달아 빠를 때만 믿음
      value = value * 0.4 + v * 0.6;
      return value;
    },
  };
}
