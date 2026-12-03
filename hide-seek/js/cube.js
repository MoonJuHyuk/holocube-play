// 큐브로 보내기 — 공방과 숨바꼭질 캐릭터함이 같이 씀 (같은 사이트라 저장소도 같이 씀)
// 1) 큐브 기억하기: 삼촌이 한 번 준 링크  …/hide-seek/#cube=<방 이름>&name=<별명>  (공방 주소도 됨)
//    → localStorage 'holocube.cube.v1' = { v:1, cubes:[{ topic, name }] } 에 기억, 주소창에서는 지움
//    방 이름(topic)은 비밀이라 코드에 절대 적지 않음. 링크로만 들어옴
// 2) 보내기: 캐릭터 → .holo 파일(holo-maker.js) → ntfy.sh/<방 이름> 에 첨부 파일로 PUT → 큐브가 받아 감
import { makeHolo, releaseHoloRenderer } from './holo-maker.js';
import { charKey } from './codec.js';

export const CUBE_KEY = 'holocube.cube.v1';
const NTFY = 'https://ntfy.sh';
const TOPIC_RE = /^[A-Za-z0-9_-]{8,64}$/;

// ---------- 기억한 큐브 ----------
export function listCubes() {
  try {
    const s = JSON.parse(localStorage.getItem(CUBE_KEY) || 'null');
    return s && Array.isArray(s.cubes) ? s.cubes.filter((c) => c && TOPIC_RE.test(c.topic)) : [];
  } catch (e) { return []; }
}
function writeCubes(cubes) {
  try { localStorage.setItem(CUBE_KEY, JSON.stringify({ v: 1, cubes })); return true; } catch (e) { return false; }
}
/** 큐브 기억하기 (같은 방 이름이면 별명만 바꿈). 돌려줌: 기억한 큐브 또는 null(방 이름이 이상함) */
export function saveCube(topic, name) {
  if (!TOPIC_RE.test(topic || '')) return null;
  const nm = String(name || '').trim().slice(0, 20) || '우리 큐브';
  const cubes = listCubes();
  const old = cubes.find((c) => c.topic === topic);
  if (old) old.name = nm; else cubes.push({ topic, name: nm });
  if (!writeCubes(cubes)) return null;
  return { topic, name: nm };
}
export function removeCube(topic) { writeCubes(listCubes().filter((c) => c.topic !== topic)); }

/**
 * 주소의 #cube=…&name=… 읽기 → 기억하고 주소창에서 지움. toast(글자) 로 알려 줌
 * 돌려줌: 기억한 큐브, 링크가 없으면 null
 */
export function takeCubeLink(toast) {
  const hash = location.hash || '';
  if (!/[#&]cube=/.test(hash)) return null;
  const q = new URLSearchParams(hash.slice(1));
  const cube = saveCube(q.get('cube'), q.get('name'));
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 무시 */ }
  if (toast) toast(cube ? `큐브를 기억했어요: ${cube.name}` : '큐브 연결 링크가 이상해요. 삼촌에게 다시 받아 주세요', 3500);
  return cube;
}

// ---------- 파일 이름 ----------
/** 큐브에 저장될 이름 (영문 대문자·숫자·_- 만, 15자까지). 영문 이름이 없으면 CHAR + 캐릭터 지문 6자 */
export function holoName(doc) {
  const en = String(doc.nameEn || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 15);
  if (en) return en;
  let k = '';
  try { k = charKey(doc).slice(1, 7); } catch (e) { k = '000000'; }
  return ('CHAR' + k).toUpperCase();
}

// ---------- 보내기 ----------
/**
 * 캐릭터 하나를 큐브로 보내기. THREE = 앱이 불러온 three.js
 * 돌려줌: { ok, kb, fname, err }
 */
export async function sendToCube(T, doc, cube) {
  if (!cube || !TOPIC_RE.test(cube.topic || '')) return { ok: false, err: '큐브 연결이 이상해요. 삼촌에게 링크를 다시 받아 주세요' };
  const NAME = holoName(doc);
  const fname = NAME + '.holo';
  let bytes;
  try {
    const en = String(doc.nameEn || '').replace(/[^\x20-\x7e]/g, '');
    bytes = makeHolo(T, { ...doc, nameEn: en || NAME, dex: doc.dex || 0 });
  } catch (e) {
    return { ok: false, err: '큐브용 파일을 만들지 못했어요: ' + e.message };
  } finally {
    releaseHoloRenderer(T);
  }
  const kb = Math.round(bytes.length / 1024);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, kb, fname, err: '인터넷이 안 돼요. 와이파이를 확인해 주세요' };
  let res;
  try {
    res = await fetch(NTFY + '/' + cube.topic, { method: 'PUT', body: bytes, headers: { Filename: fname } });
  } catch (e) {
    return { ok: false, kb, fname, err: '인터넷이 안 돼요. 와이파이를 확인하고 다시 눌러 주세요' };
  }
  if (res.ok) return { ok: true, kb, fname };
  const err = res.status === 429 ? '너무 자주 보냈어요. 잠시 뒤에 다시 보내 주세요'
    : res.status === 413 ? '캐릭터 파일이 너무 커요'
    : res.status >= 500 ? '보내는 곳(ntfy)이 잠깐 아파요. 잠시 뒤에 다시 보내 주세요'
    : `큐브로 못 보냈어요 (번호 ${res.status})`;
  return { ok: false, kb, fname, err };
}

/**
 * 버튼 하나로 보내기 (두 앱이 같이 씀)
 * opts: getThree() → three.js (없으면 null), toast(글자, ms), choose(cubes) → 고른 큐브 또는 null,
 *       noCube() → 기억한 큐브가 없을 때 안내, btn → 보내는 동안 끌 버튼
 */
export async function cubeSendFlow(doc, { getThree, toast, choose, noCube, btn } = {}) {
  const cubes = listCubes();
  if (!cubes.length) { noCube ? noCube() : toast('삼촌에게 받은 큐브 연결 링크를 한 번 열어 주세요', 4000); return { ok: false, err: 'no-cube' }; }
  const cube = cubes.length === 1 ? cubes[0] : await choose(cubes);
  if (!cube) return { ok: false, err: 'cancel' };
  if (btn) btn.disabled = true;
  try {
    toast('큐브로 보내는 중…', 60000);
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));   // 알림이 먼저 보이게
    const T = await getThree();
    if (!T) { toast('3D 도구를 못 불러왔어요. 인터넷을 확인해 주세요', 4000); return { ok: false, err: 'no-three' }; }
    const r = await sendToCube(T, doc, cube);
    toast(r.ok ? `보냈어요! 큐브를 보세요 (약 ${r.kb}KB)` : r.err, r.ok ? 4000 : 5000);
    return r;
  } finally {
    if (btn) btn.disabled = false;
  }
}
