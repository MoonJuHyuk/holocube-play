// 시작 틀: "새로"를 누르면 고를 수 있는 기본 몸 모양 (모두 오리지널 모양)
// 블록은 코드로 만들고, 부위(머리·몸·팔·다리·날개·꼬리)를 미리 칠해 둬서 움직임이 바로 됨
// 좌표: x 왼→오른(0~15, 7.5 기준 좌우 대칭), y 아래→위, z 뒤→앞(앞 = 큐브에서 처음 보이는 쪽)
// 색 번호는 공방 기본 색표 순서:
//  0 남색 1 하늘 2 흰 3 분홍 4 노랑 5 주황 6 갈색 7 진갈색 8 살구 9 빨강 10 진빨강 11 초록 12 파랑 13 보라 14 회색 15 청록
// 부위 번호: 0 몸통 1 머리 2 팔 3 다리 4 꼬리 5 날개 (공방 PARTS 순서, 바꾸지 않기)

const N = 16;
const BODY = 0, HEAD = 1, ARM = 2, LEG = 3, TAIL = 4, WING = 5;

function maker() {
  const m = new Map();
  const k = (x, y, z) => `${x},${y},${z}`;
  const ok = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < N && y < N && z < N;
  const api = {
    set(x, y, z, c, p = BODY) { if (ok(x, y, z)) m.set(k(x, y, z), [c, p]); },
    has: (x, y, z) => m.has(k(x, y, z)),
    get: (x, y, z) => m.get(k(x, y, z)),
    del: (x, y, z) => m.delete(k(x, y, z)),
    // 상자 채우기 (양 끝 포함)
    box(x0, x1, y0, y1, z0, z1, c, p) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) api.set(x, y, z, c, p);
    },
    // 둥근 덩어리 (가운데 cx,cy,cz 는 칸 경계 기준. cx=8 이면 좌우 대칭)
    ball(cx, cy, cz, rx, ry, rz, c, p) {
      for (let x = 0; x < N; x++) for (let y = 0; y < N; y++) for (let z = 0; z < N; z++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry, dz = (z + 0.5 - cz) / rz;
        if (dx * dx + dy * dy + dz * dz <= 1) api.set(x, y, z, c, p);
      }
    },
    // (x,y) 줄에서 가장 앞(가장 큰 z) 블록
    frontZ(x, y) { for (let z = N - 1; z >= 0; z--) if (m.has(k(x, y, z))) return z; return -1; },
    backZ(x, y) { for (let z = 0; z < N; z++) if (m.has(k(x, y, z))) return z; return -1; },
    leftX(y, z) { for (let x = 0; x < N; x++) if (m.has(k(x, y, z))) return x; return -1; },
    // 앞면에 색 칠하기 (눈·코 등). 부위는 그대로
    face(x, y, c, out = 0) {
      const z = api.frontZ(x, y);
      if (z < 0) return;
      if (out) { const p = m.get(k(x, y, z))[1]; for (let i = 1; i <= out; i++) api.set(x, y, z + i, c, p); }
      else m.get(k(x, y, z))[0] = c;
    },
    voxels: () => [...m].map(([key, [c, p]]) => { const [x, y, z] = key.split(',').map(Number); return p ? [x, y, z, c, p] : [x, y, z, c]; }),
  };
  return api;
}
const mx = (x) => N - 1 - x;
// 왼쪽 상자를 놓으면 오른쪽에도 똑같이 (x0~x1 → 거울 위치)
const boxM = (v, x0, x1, y0, y1, z0, z1, c, p) => { v.box(x0, x1, y0, y1, z0, z1, c, p); v.box(mx(x1), mx(x0), y0, y1, z0, z1, c, p); };

// 1) 동그란 몸 — 하늘색 공 몸에 짧은 팔, 넓적한 흰 발, 머리 위 노란 새싹
//    (2026-12-01: 분홍 몸+빨간 발이 기존 게임 캐릭터와 닮아 보여 색·발·새싹으로 바꿈)
function round() {
  const v = maker();
  v.ball(8, 7, 8, 4.7, 4.9, 4.3, 1, BODY);                   // 하늘색 몸 (y 2~11)
  boxM(v, 1, 2, 6, 7, 7, 8, 1, ARM);                          // 짧은 팔 (몸 옆에 붙음)
  boxM(v, 4, 6, 0, 1, 6, 10, 2, LEG);                         // 넓적한 발 (흰색)
  v.set(7, 12, 8, 4, BODY); v.set(8, 12, 8, 4, BODY);         // 새싹 줄기 (노랑)
  v.set(6, 13, 8, 4, BODY); v.set(9, 13, 8, 4, BODY);         // 새싹 잎
  for (const x of [5, 10]) { v.face(x, 8, 0); v.face(x, 9, 0); }   // 눈
  v.face(7, 6, 0); v.face(8, 6, 0);                           // 입 (남색)
  for (const x of [4, 11]) v.face(x, 6, 3);                   // 볼(분홍 점)
  return { voxels: v.voxels(), motions: ['jump', 'wave'] };
}

// 2) 곰돌이 몸 — 둥근 머리에 귀, 몸통, 팔, 다리
function bear() {
  const v = maker();
  boxM(v, 5, 6, 0, 2, 6, 8, 6, LEG);                          // 다리
  v.ball(8, 5.5, 7.5, 3.6, 3, 2.9, 6, BODY);                  // 몸통 (y 3~7)
  for (const x of [6, 7, 8, 9]) for (const y of [4, 5, 6]) v.face(x, y, 8);   // 배(살구색)
  boxM(v, 2, 3, 4, 7, 6, 8, 6, ARM);                          // 팔
  v.ball(8, 11, 7.5, 4, 3.2, 3.4, 6, HEAD);                   // 머리 (y 8~13)
  boxM(v, 4, 5, 13, 14, 7, 8, 6, HEAD);                       // 귀
  v.set(5, 14, 8, 3, HEAD); v.set(10, 14, 8, 3, HEAD);        // 귀 안쪽 분홍
  for (const x of [7, 8]) for (const y of [9, 10]) v.face(x, y, 8, 1);   // 주둥이 (살구, 한 칸 튀어나옴)
  v.face(7, 10, 0); v.face(8, 10, 0);                          // 코
  for (const x of [5, 10]) v.face(x, 11, 0);                   // 눈
  return { voxels: v.voxels(), motions: ['walk', 'wave'] };
}

// 3) 새 몸 — 통통한 몸, 머리, 부리, 날개, 꼬리, 가는 다리
function bird() {
  const v = maker();
  v.ball(8, 5.5, 8, 4, 3.6, 3.6, 4, BODY);                    // 노란 몸 (y 2~8)
  v.ball(8, 10.5, 8.5, 3.1, 2.9, 3, 4, HEAD);                 // 머리 (y 8~13)
  for (let y = 3; y <= 7; y++) for (let z = 6; z <= 10; z++) { // 날개: 몸 옆면에 붙여서
    const x = v.leftX(y, z);
    if (x > 0 && v.get(x, y, z)[1] === BODY && !(y === 3 && (z === 6 || z === 10))) { v.set(x - 1, y, z, 5, WING); v.set(mx(x - 1), y, z, 5, WING); }
  }
  for (const x of [7, 8]) {                                   // 꼬리: 등 뒤로 올라가며 두 칸
    const z = v.backZ(x, 5);
    v.set(x, 5, z - 1, 5, TAIL); v.set(x, 6, z - 1, 5, TAIL); v.set(x, 6, z - 2, 5, TAIL); v.set(x, 7, z - 2, 5, TAIL);
  }
  for (const x of [7, 8]) v.face(x, 10, 5, 1);                 // 부리 (주황, 튀어나옴)
  for (const x of [6, 9]) v.face(x, 11, 0);                    // 눈
  boxM(v, 6, 6, 0, 1, 8, 8, 5, LEG); boxM(v, 6, 6, 0, 0, 9, 9, 5, LEG);   // 가는 다리 + 발가락
  return { voxels: v.voxels(), motions: ['flap', 'nod'] };
}

// 4) 네모 로봇 몸 — 상자 머리·몸, 안테나, 팔, 다리
function robot() {
  const v = maker();
  boxM(v, 5, 6, 0, 3, 6, 8, 14, LEG); boxM(v, 5, 6, 0, 0, 9, 9, 0, LEG);   // 다리 + 남색 발끝
  v.box(4, 11, 4, 8, 5, 9, 12, BODY);                          // 파란 몸통
  for (const x of [6, 7, 8, 9]) for (const y of [5, 6, 7]) v.face(x, y, y === 6 ? 1 : 2);   // 가슴 판
  boxM(v, 2, 3, 5, 8, 6, 8, 14, ARM); boxM(v, 2, 3, 4, 4, 6, 8, 9, ARM);   // 팔 + 빨간 손
  v.box(4, 11, 9, 13, 5, 10, 14, HEAD);                        // 회색 머리
  for (const x of [5, 6, 9, 10]) v.face(x, 11, 1);             // 눈 (하늘색)
  for (const x of [6, 7, 8, 9]) v.face(x, 10, 0);              // 입
  v.box(7, 8, 14, 14, 7, 8, 14, HEAD); v.box(7, 8, 15, 15, 7, 8, 9, HEAD);   // 안테나
  return { voxels: v.voxels(), motions: ['walk', 'nod'] };
}

export const TEMPLATES = [
  { id: 'empty', name: '빈 판', desc: '처음부터 마음대로', build: () => ({ voxels: [], motions: [] }) },
  { id: 'round', name: '동그란 몸', desc: '통통 점프 · 손 흔들기', build: round },
  { id: 'bear', name: '곰돌이 몸', desc: '걷기 · 손 흔들기', build: bear },
  { id: 'bird', name: '새 몸', desc: '날개 퍼덕 · 끄덕끄덕', build: bird },
  { id: 'robot', name: '네모 로봇 몸', desc: '걷기 · 끄덕끄덕', build: robot },
];
