// 큐브로 보내기 — 공방과 숨바꼭질 캐릭터함이 같이 씀 (같은 사이트라 저장소도 같이 씀)
// 1) 큐브 기억하기: 삼촌이 한 번 준 링크  …/hide-seek/#cube=<방 이름>&name=<별명>  (공방 주소도 됨)
//    또는 큐브 화면의 QR(…/hide-seek/#cube=<방 이름>, 별명 없음)을 앱 안 QR 읽기로 찍기 (홈 화면 앱은
//    브라우저와 저장소가 따로라서 링크를 열면 브라우저에만 기억됨 → 앱에서는 QR 찍기)
//    → localStorage 'holocube.cube.v1' = { v:1, cubes:[{ topic, name }] } 에 기억, 주소창에서는 지움
//    방 이름(topic)은 비밀이라 코드에 절대 적지 않음. 링크로만 들어옴
// 2) 보내기: 캐릭터 → .holo 파일(holo-maker.js) → Firebase cubefile/<방 이름> 에 { d:base64 } (소포)
//    + cube/<방 이름> 에 { f:파일 이름, k:소포 번호, n:바이트 } (알림) → 큐브가 소포를 받아 저장하고 둘 다 지움 (2026-12-21, ntfy.sh 첨부 대신. 큐브 프로그램도 같이 바뀜)
import { makeHolo, releaseHoloRenderer } from './holo-maker.js?v=3234dca-1223211042';
import { charKey } from './codec.js?v=3234dca-1223211042';
import { startCamera } from './camera.js?v=3234dca-1223211042';
import { makeReader, setQrHandler } from './qr-read.js?v=3234dca-1223211042';
import { fbPush } from './fb.js?v=3234dca-1223211042';                    // Firebase 저장소 cube/<토픽> (2026-12-21, ntfy.sh 대신)

export const CUBE_KEY = 'holocube.cube.v1';
const TOPIC_RE = /^[A-Za-z0-9_-]{8,64}$/;

// .holo 바이트 → base64 글자 (Firebase 에는 글자로 넣음, 큐브가 다시 바이트로 풂)
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
// 보내기 실패 → 아이가 읽을 글자
function sendErr(e, verb) {
  const done = verb === '지우' ? '못 지웠어요' : '못 보냈어요';
  if (e && e.timeout) return `인터넷이 느려서 ${done}. 다시 눌러 주세요`;
  const st = e && e.status;
  if (!st) return '인터넷이 안 돼요. 와이파이를 확인하고 다시 눌러 주세요';
  if (st === 429) return '너무 자주 눌렀어요. 잠시 뒤에 다시 해 주세요';
  if (st >= 500) return '보내는 곳(저장소)이 잠깐 아파요. 잠시 뒤에 다시 해 주세요';
  if (st === 401 || st === 403) return '큐브 연결이 이상해요. 큐브 QR 을 다시 찍어 주세요';
  return `큐브${verb === "지우" ? "에서" : "로"} ${done} (번호 ${st})`;
}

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
  const nm = String(name || '').trim().slice(0, 20) || defaultCubeName(topic);
  const cubes = listCubes();
  const old = cubes.find((c) => c.topic === topic);
  if (old) old.name = nm; else cubes.push({ topic, name: nm });
  if (!writeCubes(cubes)) return null;
  return { topic, name: nm };
}
export function removeCube(topic) { writeCubes(listCubes().filter((c) => c.topic !== topic)); }
/** 별명이 없을 때: 방 이름 맨 끝 '-' 뒤 글자로 "큐브 1" (짧을 때만), 아니면 "우리 큐브" */
export function defaultCubeName(topic) {
  const t = String(topic || ''), i = t.lastIndexOf('-'), tail = i >= 0 ? t.slice(i + 1) : '';
  return tail && tail.length <= 6 ? '큐브 ' + tail : '우리 큐브';
}

/** 글자(주소·QR 글자)에서 #cube=…(&name=…) 찾기 → { topic, name } 또는 null(큐브 링크가 아님) */
export function parseCubeLink(text) {
  const s = String(text || '');
  const m = /[#&?]cube=([^&#\s]*)/.exec(s);
  if (!m) return null;
  const n = /[#&?]name=([^&#\s]*)/.exec(s);
  const dec = (v) => { try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { return v; } };
  return { topic: dec(m[1]), name: n ? dec(n[1]) : '' };
}
/**
 * QR 글자 → 큐브면 기억. 돌려줌: 기억한 큐브 / false(큐브 링크인데 이상함) / null(큐브 QR 이 아님)
 * toast 를 주면 "큐브를 기억했어요" 알림
 */
export function rememberCubeText(text, toast) {
  const c = parseCubeLink(text);
  if (!c) return null;
  const cube = saveCube(c.topic, c.name);
  if (!cube) return false;
  if (toast) toast(`큐브를 기억했어요: ${cube.name}`, 3500);
  return cube;
}

/**
 * 주소의 #cube=…&name=… 읽기 → 기억하고 주소창에서 지움. toast(글자) 로 알려 줌
 * 돌려줌: 기억한 큐브, 링크가 없으면 null
 */
export function takeCubeLink(toast) {
  const c = parseCubeLink(location.hash || '');
  if (!c) return null;
  const cube = saveCube(c.topic, c.name);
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
  try {
    // 소포 보관함(cubefile)에 그림 내용 → 알림 칸(cube)에 { 파일 이름, 소포 번호 } (큐브는 작은 알림 칸만 지켜봄)
    const box = await fbPush('cubefile', cube.topic, { d: bytesToB64(bytes) }, 40000);
    await fbPush('cube', cube.topic, { f: fname, k: box.id, n: bytes.length }, 15000);
    return { ok: true, kb, fname };
  } catch (e) {
    return { ok: false, kb, fname, err: sendErr(e, '보내') };
  }
}

/**
 * 버튼 하나로 보내기 (두 앱이 같이 씀)
 * opts: getThree() → three.js (없으면 null), toast(글자, ms), choose(cubes) → 고른 큐브 또는 null,
 *       noCube() → 기억한 큐브가 없을 때 안내 창. Promise<큐브|null> (QR 을 찍어 큐브를 알게 되면 그 큐브로 이어서 보냄),
 *       btn → 보내는 동안 끌 버튼
 */
export async function cubeSendFlow(doc, { getThree, toast, choose, noCube, btn } = {}) {
  const cubes = listCubes();
  let cube = null;
  if (!cubes.length) {
    cube = noCube ? await noCube() : (toast('삼촌에게 받은 큐브 연결 링크를 한 번 열어 주세요', 4000), null);
    if (!cube) return { ok: false, err: 'no-cube' };
  } else cube = await choose(cubes);   // 하나여도 늘 고르기 창: 어디로 가는지 보이고 [📷 다른 큐브 QR 찍기]도 있음 (2026-12-23)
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

// ---------- 큐브에서 지우기 (2026-12-11) ----------
// 같은 방에 쪽지 "del 이름.holo" 를 보내면 큐브가 그 파일만 지움. 앱은 큐브 안 목록을 모르므로
// 캐릭터함에 있는 캐릭터(= 보낼 때와 같은 이름)만 지울 수 있음. 큐브에 없으면 큐브가 그냥 넘어감
/** 돌려줌: { ok, fname, err } */
export async function removeFromCube(doc, cube) {
  if (!cube || !TOPIC_RE.test(cube.topic || '')) return { ok: false, err: '큐브 연결이 이상해요. 삼촌에게 링크를 다시 받아 주세요' };
  const fname = holoName(doc) + '.holo';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, fname, err: '인터넷이 안 돼요. 와이파이를 확인해 주세요' };
  try {
    await fbPush('cube', cube.topic, { m: 'del ' + fname }, 15000);
    return { ok: true, fname };
  } catch (e) {
    return { ok: false, fname, err: sendErr(e, '지우') };
  }
}

/**
 * 버튼 하나로 큐브에서 지우기. opts: toast(글자, ms), choose(cubes) → 고른 큐브 또는 null,
 *   confirm(cube) → Promise<bool> (정말 지울지), btn → 하는 동안 끌 버튼
 */
export async function cubeRemoveFlow(doc, { toast, choose, confirm, btn } = {}) {
  const cubes = listCubes();
  if (!cubes.length) { toast('아직 큐브를 몰라요. 먼저 [🧊 큐브로 보내기]에서 큐브 QR 을 찍어 주세요', 4500); return { ok: false, err: 'no-cube' }; }
  const cube = cubes.length === 1 ? cubes[0] : await choose(cubes);
  if (!cube) return { ok: false, err: 'cancel' };
  if (confirm && !(await confirm(cube))) return { ok: false, err: 'cancel' };
  if (btn) btn.disabled = true;
  try {
    const r = await removeFromCube(doc, cube);
    toast(r.ok ? `${cube.name}에서 지웠어요 (큐브가 켜져 있으면 바로 사라져요)` : r.err, r.ok ? 4000 : 5000);
    return r;
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- 큐브 QR 찍기 창 (공방·캐릭터함 같이 씀. 모양도 여기 있음) ----------
const SCAN_CSS = `
.cqr-bg { position: fixed; inset: 0; z-index: 70; background: rgba(31, 42, 90, .72); display: flex; align-items: center; justify-content: center; padding: 12px; }
.cqr-card { background: #fff8e6; color: #1f2a5a; border: 3px solid #1f2a5a; border-radius: 16px; box-shadow: 0 6px 0 #1f2a5a;
  padding: 16px; width: min(420px, 100%); max-height: 94vh; overflow-y: auto; text-align: center; font-family: inherit; }
.cqr-card h3 { margin: 0 0 6px; font-size: 24px; }
.cqr-card p { margin: 4px 0; }
.cqr-box { position: relative; width: 100%; aspect-ratio: 1; background: #16114a; border-radius: 12px; overflow: hidden; margin: 10px 0; }
.cqr-box video { width: 100%; height: 100%; object-fit: cover; display: block; }
.cqr-box.off video { visibility: hidden; }
.cqr-aim { position: absolute; inset: 16%; border: 4px solid #7ff3ff; border-radius: 14px; }
.cqr-msg { font-weight: 800; min-height: 1.4em; }
.cqr-msg.bad { color: #d1283f; }
.cqr-note { font-size: 13px; opacity: .8; }
.cqr-btn { display: block; width: 100%; min-height: 50px; margin-top: 10px; border: 3px solid #1f2a5a; border-radius: 12px;
  background: #fff; color: #1f2a5a; font: inherit; font-weight: 800; font-size: 18px; }
.cqr-btn.cam { background: #7ff3ff; }`;
function addScanCss() {
  if (document.getElementById('cqr-css')) return;
  const st = document.createElement('style'); st.id = 'cqr-css'; st.textContent = SCAN_CSS;
  document.head.append(st);
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }

/**
 * 📷 큐브 QR 찍기: 카메라로 큐브 화면의 QR 을 읽어 큐브를 기억
 * 돌려줌: Promise<기억한 큐브 | null(닫음)>. 카메라를 못 쓰면 안내만 (링크 여는 방법은 작은 글씨로 늘 보임)
 */
export function scanCubeQr({ toast } = {}) {
  addScanCss();
  return new Promise((resolve) => {
    let cam = null, timer = 0, done = false, reading = false, wrongAt = 0;
    const bg = el('div', 'cqr-bg'), card = el('div', 'cqr-card');
    bg.id = 'cubeScan'; bg.setAttribute('role', 'dialog');
    const video = el('video'); video.setAttribute('playsinline', ''); video.muted = true; video.autoplay = true;
    const box = el('div', 'cqr-box off'); box.append(video, el('div', 'cqr-aim'));
    const msg = el('p', 'cqr-msg'); msg.id = 'cubeScanMsg';
    const again = el('button', 'cqr-btn cam', '📷 카메라 다시 켜기'); again.type = 'button'; again.hidden = true;
    const close = el('button', 'cqr-btn', '닫기'); close.type = 'button'; close.id = 'cubeScanClose';
    card.append(el('h3', '', '📷 큐브 QR 찍기'), el('p', '', '큐브 화면의 QR(와이파이 연결 뒤에 나와요)을 찍어 주세요.'),
      box, msg, again,
      el('p', 'cqr-note', '삼촌에게 받은 큐브 연결 링크를 이 앱 안에서 열어도 돼요.'), close);
    bg.append(card);
    document.body.append(bg);
    const say = (t, bad) => { msg.textContent = t; msg.className = 'cqr-msg' + (bad ? ' bad' : ''); };

    function stopCam() { clearTimeout(timer); timer = 0; if (cam) { cam.stop(); cam = null; } box.classList.add('off'); }
    function finish(v) {
      if (done) return; done = true;
      stopCam(); unhook(); document.removeEventListener('visibilitychange', onHide);
      bg.remove(); resolve(v);
    }
    // QR 글자 하나 받기 (카메라 또는 시험용 window.__qrFeed). 큐브면 true
    function onText(text) {
      if (done || !text) return false;
      const r = rememberCubeText(text, toast);
      if (r) { finish(r); return true; }
      if (Date.now() - wrongAt > 3000) {
        wrongAt = Date.now();
        say(r === false ? '큐브 QR 이 이상해요. 큐브 화면의 QR 을 다시 비춰 주세요' : '큐브 QR 이 아니에요. 큐브 화면의 QR 을 비춰 주세요', true);
      }
      return false;
    }
    const unhook = setQrHandler(onText);
    const onHide = () => { if (document.visibilityState === 'hidden') { stopCam(); again.hidden = false; } };
    document.addEventListener('visibilitychange', onHide);
    close.onclick = () => finish(null);
    bg.onclick = (e) => { if (e.target === bg) finish(null); };
    again.onclick = () => start();

    async function start() {
      if (cam || done) return;
      again.hidden = true; say('카메라 켜는 중…');
      try { cam = await startCamera(video, { facing: 'environment', width: 1280, height: 720 }); }
      catch (e) { if (done) return; say(e.message, true); again.hidden = false; return; }
      if (done) { stopCam(); return; }
      box.classList.remove('off'); say('비추는 중…');
      let read = null;
      try { read = await makeReader(); } catch (e) { read = null; }
      if (done || !cam) return;
      if (!read) { stopCam(); say('QR 읽기 도구를 못 불러왔어요. 인터넷을 확인해 주세요', true); again.hidden = false; return; }
      const tick = async () => {
        timer = 0;
        if (done || !cam) return;
        let text = null;
        if (!reading) { reading = true; try { text = await read(video); } catch (e) { text = null; } reading = false; }
        if (done || !cam) return;
        if (text && onText(text)) return;
        timer = setTimeout(tick, 200);
      };
      tick();
    }
    start();
  });
}
