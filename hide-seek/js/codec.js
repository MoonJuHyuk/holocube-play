// 캐릭터 압축·풀기 (게임 방 쪽지로 보내려고 작게 만들기)
// 결과는 "H1." + base64url 글자. 자세한 구조는 CONTRACT.md "캐릭터 압축 형식"
//
// 블록 적는 방법 두 가지 중 작은 쪽을 자동으로 고름:
//   0 = 목록: 블록마다 x4·y4·z4 + 색4 + 부위3 = 19비트
//   1 = 칸 지도: 16×16×16 칸이 찼는지 4096비트(512바이트) + 찬 칸마다 색4 + 부위3 = 7비트

export const MOTION_IDS = ['wave', 'walk', 'jump', 'nod', 'flap', 'wag'];   // 공방 MOTIONS 순서
const RARITY = ['common', 'rare', 'legend'];
const PREFIX = 'H1.';

// ---------- base64url ----------
export function bytesToB64u(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uToBytes(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

// ---------- 비트 쓰기·읽기 (큰 자리 먼저) ----------
class BitWriter {
  constructor() { this.bytes = []; this.cur = 0; this.n = 0; }
  write(v, bits) {
    for (let i = bits - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | ((v >> i) & 1); this.n++;
      if (this.n === 8) { this.bytes.push(this.cur); this.cur = 0; this.n = 0; }
    }
  }
  done() { if (this.n) { this.bytes.push(this.cur << (8 - this.n)); this.cur = 0; this.n = 0; } return this.bytes; }
}
class BitReader {
  constructor(u8, pos) { this.u8 = u8; this.pos = pos; this.bit = 0; }
  read(bits) {
    let v = 0;
    for (let i = 0; i < bits; i++) {
      const b = (this.u8[this.pos] >> (7 - this.bit)) & 1;
      v = (v << 1) | b;
      if (++this.bit === 8) { this.bit = 0; this.pos++; }
    }
    return v;
  }
}

const hexToRgb = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const idx = (x, y, z) => (y * 16 + z) * 16 + x;

// 공방 문서(holocube-voxel) → 블록 목록 정리 (범위 밖·겹친 것 빼고, 순서 고정)
function cleanVoxels(doc) {
  const m = new Map();
  for (const v of doc.voxels || []) {
    const [x, y, z, c, p = 0] = v;
    if (![x, y, z].every((a) => Number.isInteger(a) && a >= 0 && a < 16)) continue;
    if (!(c >= 0 && c < 16)) continue;
    m.set(idx(x, y, z), [x, y, z, c | 0, p > 0 && p < 8 ? p | 0 : 0]);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
}

// 캐릭터 문서 → 압축 글자
export function encodeChar(doc) {
  if (!doc || doc.format !== 'holocube-voxel') throw new Error('블록 캐릭터가 아니에요');
  if ((doc.size || 16) > 16) throw new Error('16칸보다 큰 캐릭터는 아직 못 보내요');
  const vox = cleanVoxels(doc);
  if (vox.length > 4096) throw new Error('블록이 너무 많아요');
  const enc = new TextEncoder();
  const name = enc.encode(String(doc.name || '').slice(0, 20)).slice(0, 60);
  const nameEn = enc.encode(String(doc.nameEn || '').replace(/[^\x20-\x7e]/g, '').slice(0, 15));
  const pal = Array.from({ length: 16 }, (_, i) => hexToRgb((doc.palette || [])[i]));
  const motions = (doc.motions || []).reduce((m, id) => { const i = MOTION_IDS.indexOf(id); return i < 0 ? m : m | (1 << i); }, 0);
  const joints = Object.entries(doc.joints || {})
    .map(([p, j]) => [Number(p), ...(j || [])])
    .filter(([p, x, y, z]) => p > 0 && p < 8 && [x, y, z].every((a) => Number.isInteger(a) && a >= 0 && a < 16));

  const head = [1, 0,
    (doc.original === false ? 0 : 1) | (Math.max(0, RARITY.indexOf(doc.rarity)) << 1),
    Math.max(0, Math.min(255, doc.dex | 0)), 16];
  pal.forEach((c) => head.push(...c));
  head.push(motions, joints.length);
  joints.forEach(([p, x, y, z]) => head.push(p, (x << 4) | y, z));
  head.push(name.length, ...name, nameEn.length, ...nameEn, vox.length & 255, vox.length >> 8);

  // 방법 0: 목록
  const wl = new BitWriter();
  for (const [x, y, z, c, p] of vox) { wl.write(x, 4); wl.write(y, 4); wl.write(z, 4); wl.write(c, 4); wl.write(p, 3); }
  const listBits = wl.done();
  // 방법 1: 칸 지도
  const map = new Uint8Array(512);
  for (const [x, y, z] of vox) { const i = idx(x, y, z); map[i >> 3] |= 0x80 >> (i & 7); }
  const wg = new BitWriter();
  for (const [, , , c, p] of vox) { wg.write(c, 4); wg.write(p, 3); }
  const gridBits = [...map, ...wg.done()];

  const useGrid = gridBits.length < listBits.length;
  head[1] = useGrid ? 1 : 0;
  return PREFIX + bytesToB64u(Uint8Array.from([...head, ...(useGrid ? gridBits : listBits)]));
}

// 압축 글자 → 캐릭터 문서 (공방 .json 과 같은 모양)
export function decodeChar(str) {
  if (typeof str !== 'string' || !str.startsWith(PREFIX)) throw new Error('캐릭터 글자가 아니에요');
  const u8 = b64uToBytes(str.slice(PREFIX.length));
  if (u8[0] !== 1) throw new Error('모르는 압축 판 번호');
  const mode = u8[1], flags = u8[2], dex = u8[3];
  let o = 5;
  const palette = [];
  for (let i = 0; i < 16; i++, o += 3) palette.push(rgbToHex(u8[o], u8[o + 1], u8[o + 2]));
  const mbits = u8[o++];
  const motions = MOTION_IDS.filter((_, i) => mbits & (1 << i));
  const nj = u8[o++], joints = {};
  for (let i = 0; i < nj; i++, o += 3) joints[u8[o]] = [u8[o + 1] >> 4, u8[o + 1] & 15, u8[o + 2]];
  const dec = new TextDecoder();
  const nl = u8[o++]; const name = dec.decode(u8.subarray(o, o + nl)); o += nl;
  const el = u8[o++]; const nameEn = dec.decode(u8.subarray(o, o + el)); o += el;
  const count = u8[o] | (u8[o + 1] << 8); o += 2;
  const voxels = [];
  const push = (x, y, z, c, p) => voxels.push(p ? [x, y, z, c, p] : [x, y, z, c]);
  if (mode === 0) {
    const r = new BitReader(u8, o);
    for (let i = 0; i < count; i++) push(r.read(4), r.read(4), r.read(4), r.read(4), r.read(3));
  } else {
    const cells = [];
    for (let i = 0; i < 4096; i++) if (u8[o + (i >> 3)] & (0x80 >> (i & 7))) cells.push(i);
    const r = new BitReader(u8, o + 512);
    for (const i of cells) { const x = i & 15, z = (i >> 4) & 15, y = i >> 8; push(x, y, z, r.read(4), r.read(3)); }
  }
  return { format: 'holocube-voxel', version: 2, name, nameEn, dex, rarity: RARITY[(flags >> 1) & 3] || 'common',
    original: !!(flags & 1), size: 16, palette, motions, joints, voxels };
}

// 캐릭터 이름표(key): 압축 글자의 지문. 같은 캐릭터면 어느 폰에서나 같음. 예 "c1a2b3c4d"
export function charKey(docOrStr) {
  const s = typeof docOrStr === 'string' ? docOrStr : encodeChar(docOrStr);
  let hsh = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { hsh ^= s.charCodeAt(i); hsh = Math.imul(hsh, 0x01000193) >>> 0; }
  return 'c' + hsh.toString(16).padStart(8, '0');
}

// 두 문서가 같은 캐릭터인지 (시험용): 블록·색·부위·동작·관절·이름
export function sameChar(a, b) {
  const norm = (d) => JSON.stringify({ v: cleanVoxels(d), p: (d.palette || []).map((x) => String(x).toLowerCase()),
    m: [...(d.motions || [])].sort(), j: Object.keys(d.joints || {}).sort().map((k) => [k, d.joints[k]]),
    n: d.name || '', e: d.nameEn || '', x: d.dex | 0, r: d.rarity || 'common', o: d.original !== false });
  return norm(a) === norm(b);
}
