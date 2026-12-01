// 친구에게 주기·받기 (QR 코드). 카톡 없이 폰끼리 캐릭터 주고받기 (2026-12-01)
// 주는 폰: 캐릭터 압축 글자를 ntfy.sh 새 토픽(GIVE_PREFIX + 6글자 코드)에 올리고 QR(= 받기 링크)과 코드를 크게 보여 줌
// 받는 폰: 뒤 카메라로 QR 읽기 또는 코드 직접 넣기 → 그 토픽을 since=all 로 한 번 읽어 캐릭터를 "받은"에 넣음
// 쪽지 형식: CONTRACT.md 12절. 쪽지에는 캐릭터와 보내는 사람 별명만 (위치 등 다른 개인정보 없음)
import { S, CODE_CHARS, h, go, topBar, toast, load, save, param, setNick } from './core.js';
import { decodeChar, charKey } from './codec.js';
import { findChar, allChars, addChar, showCaught, thumbOf, SRC_LABEL } from './charbox.js';
import { NTFY_BASE, MAX_BODY, makeRoomCode, splitParts } from './net.js';
import { startCamera, grabFrame } from './camera.js';

// 시험용 주소 설정(?ntfy)은 내 컴퓨터(localhost)에서 열었을 때만 링크에 붙임 (net.js 와 같은 규칙)
const IS_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export const GIVE_PREFIX = param('givePrefix', 'holocube-give-');   // 시험: ?givePrefix=holocube-test-xxxx-give-
export const GIVE_HOURS = 12;                                        // ntfy.sh 가 쪽지를 들고 있는 시간
const REUSE_MS = 11 * 3600 * 1000;                                   // 같은 캐릭터를 또 줄 때 11시간 안이면 아까 코드 다시 씀
const GIVE_KEY = 'holocube.give.v1';
// QR 그리기·읽기 도구 (CDN, 버전 고정). 못 불러오면 코드만 크게 / 코드 직접 넣기
const QR_GEN_SRC = ['https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js'];
const QR_READ_SRC = ['https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js',
  'https://unpkg.com/jsqr@1.4.0/dist/jsQR.js'];

// 전용 모양(css/give.css)을 한 번만 붙임
if (!document.getElementById('give-css')) {
  const l = document.createElement('link');
  l.id = 'give-css'; l.rel = 'stylesheet'; l.href = new URL('../css/give.css', import.meta.url).href;
  document.head.append(l);
}

// ---------- 코드·토픽·링크 ----------
export function giveTopic(code) { return GIVE_PREFIX + code; }

/** 받기 링크 (지금 주소 + #get=CODE). 시험 설정(givePrefix, localhost 면 ntfy 도)이 있으면 같이 붙임 */
export function giveLink(code) {
  const q = new URLSearchParams();
  for (const k of IS_LOCAL ? ['ntfy', 'givePrefix'] : ['givePrefix']) { const v = param(k); if (v != null) q.set(k, v); }
  const qs = q.toString();
  return location.origin + location.pathname + (qs ? '?' + qs : '') + '#get=' + code;
}

/** 사람이 친 글자·QR 글자 → 6글자 코드. 받기 링크를 통째로 넣어도 됨. 맞지 않으면 null */
export function normalizeGiveCode(input) {
  let s = String(input ?? '').trim();
  const m = /get=([A-Za-z0-9]+)/.exec(s);
  if (m) s = m[1];
  else if (/^https?:/i.test(s)) return null;           // 다른 주소의 QR
  s = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 6) return null;
  for (const c of s) if (!CODE_CHARS.includes(c)) return null;
  return s;
}

// ---------- ntfy 주고받기 ----------
const enc = new TextEncoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const topicUrl = (code) => NTFY_BASE.replace(/\/+$/, '') + '/' + encodeURIComponent(giveTopic(code));

// 429(너무 많음)·서버 문제면 조금 기다렸다 다시 (net.js 와 같은 생각, 횟수는 적게)
async function retry(fn) {
  const waits = [1500, 4000];
  let err;
  for (let a = 0; a <= waits.length; a++) {
    try { return await fn(); } catch (e) { err = e; if (e.fatal || a === waits.length) break; await sleep(waits[a]); }
  }
  throw err;
}
function check(r, what) {
  if (r.status === 429) throw new Error('쪽지가 너무 많아요. 잠깐 뒤에 다시 해요 (429)');
  if (r.status >= 500) throw new Error('서버가 바빠요 (' + r.status + ')');
  if (!r.ok) throw Object.assign(new Error(what + ' (' + r.status + ')'), { fatal: true });
}
const netErr = (e) => (e instanceof TypeError ? new Error('인터넷에 연결되지 않았어요') : e);

/** 캐릭터 기록을 새 코드로 올림 → 코드(6글자). 크면 net.js 와 같은 조각(part) 쪽지로 나눔 */
export async function sendGift(rec, nick) {
  const code = makeRoomCode();
  const json = JSON.stringify({ v: 1, t: 'gift', name: cleanName(nick), key: rec.key, char: rec.code });
  const bodies = enc.encode(json).length > MAX_BODY ? splitParts(json, { v: 1 }) : [json];
  try {
    for (const b of bodies) await retry(async () => {
      const r = await fetch(topicUrl(code), { method: 'POST', body: b, cache: 'no-store' });
      check(r, '올리지 못했어요');
    });
  } catch (e) { throw netErr(e); }
  return code;
}

/** 코드로 캐릭터 꺼내기 → { code(압축 글자), key, from } | null(없음)
 *  ntfy.sh 는 막 올린 쪽지를 1초쯤 늦게 내줄 때가 있어서, 못 찾으면 2초 쉬고 최대 2번 더 물어봄 */
export async function fetchGift(code) {
  for (let a = 0; a < 3; a++) {
    if (a) await sleep(2000);
    const g = await fetchGiftOnce(code);
    if (g) return g;
  }
  return null;
}
async function fetchGiftOnce(code) {
  let lines;
  try {
    lines = await retry(async () => {
      const r = await fetch(topicUrl(code) + '/json?poll=1&since=all', { cache: 'no-store' });
      check(r, '받지 못했어요');
      return (await r.text()).split('\n');
    });
  } catch (e) { throw netErr(e); }
  const gifts = [], parts = new Map();
  for (const l of lines) {
    let m, ev;
    try { m = JSON.parse(l); ev = JSON.parse(m.message); } catch (e) { continue; }
    if (!m || m.event !== 'message' || !ev || ev.v !== 1) continue;
    if (ev.t === 'gift') gifts.push(ev);
    else if (ev.t === 'part' && ev.mid && typeof ev.d === 'string') {
      const n = ev.n | 0, i = ev.i | 0;
      if (n < 1 || n > 60 || i < 0 || i >= n) continue;
      let p = parts.get(ev.mid);
      if (!p) parts.set(ev.mid, p = { n, got: new Map() });
      p.got.set(i, ev.d);
      if (p.got.size === p.n) {
        try { const w = JSON.parse([...p.got.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]).join('')); if (w && w.v === 1 && w.t === 'gift') gifts.push(w); } catch (e) { /* 깨진 조각 */ }
        parts.delete(ev.mid);
      }
    }
  }
  for (const g of gifts.reverse()) {                 // 가장 늦게 올린 것부터
    if (typeof g.char !== 'string' || g.char.length > 60000) continue;
    try {
      const doc = decodeChar(g.char);
      if (!doc || !doc.voxels || !doc.voxels.length) continue;
      return { code: g.char, key: charKey(g.char), from: cleanName(g.name) || '친구' };
    } catch (e) { /* 못 푸는 캐릭터는 건너뜀 */ }
  }
  return null;
}
function cleanName(s) { return String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 10); }

// 같은 캐릭터를 같은 별명으로 다시 줄 때는 아까 코드 다시 씀 (쪽지 아끼기)
function reuseCode(rec, nick) {
  const all = load(GIVE_KEY, {}) || {};
  const g = all[GIVE_PREFIX + '|' + rec.key + '|' + nick];
  return g && Date.now() - g.at < REUSE_MS ? g.code : null;
}
function rememberCode(rec, nick, code) {
  const all = load(GIVE_KEY, {}) || {}, now = Date.now();
  for (const k of Object.keys(all)) if (!all[k] || now - all[k].at > REUSE_MS) delete all[k];
  all[GIVE_PREFIX + '|' + rec.key + '|' + nick] = { code, at: now };
  save(GIVE_KEY, all);
}

// ---------- CDN 도구 불러오기 ----------
const libs = {};
function loadScript(srcs, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!libs[globalName]) libs[globalName] = (async () => {
    for (const src of srcs) {
      try {
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = src; s.async = true; s.crossOrigin = 'anonymous';
          s.onload = res; s.onerror = () => { s.remove(); rej(new Error('못 불러옴')); };
          document.head.append(s);
          setTimeout(() => rej(new Error('너무 오래 걸림')), 10000);
        });
        if (window[globalName]) return window[globalName];
      } catch (e) { /* 다음 주소로 */ }
    }
    libs[globalName] = null;                          // 다음에 다시 해 보게
    throw new Error('도구를 못 불러왔어요');
  })();
  return libs[globalName];
}

/** 글자 → QR 그림(canvas). 남색 칸 + 흰 바탕 + 둘레 여백 4칸 */
export async function drawQr(text) {
  const qrcode = await loadScript(QR_GEN_SRC, 'qrcode');
  const qr = qrcode(0, 'M');
  qr.addData(text); qr.make();
  const n = qr.getModuleCount(), quiet = 4, total = n + quiet * 2;
  const px = Math.max(4, Math.ceil(600 / total));      // 칸 하나 크기(그림 점). 크게 그려 두고 화면에서 줄임
  const cv = document.createElement('canvas');
  cv.width = cv.height = total * px;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#1f2a5a';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + quiet) * px, (r + quiet) * px, px, px);
  cv.className = 'give-qr-cv';
  cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'QR 코드');
  cv.dataset.text = text;
  return cv;
}

// QR 읽기: BarcodeDetector(안드로이드 크롬 등) 있으면 그것, 없으면 jsQR 로 카메라 그림을 읽음 → (video) => Promise<글자|null>
async function makeReader() {
  try {
    if ('BarcodeDetector' in window) {
      const fm = await window.BarcodeDetector.getSupportedFormats();
      if (fm.includes('qr_code')) {
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        return async (video) => { const r = await det.detect(video); return r && r[0] ? r[0].rawValue : null; };
      }
    }
  } catch (e) { /* 아래 jsQR 로 */ }
  const jsQR = await loadScript(QR_READ_SRC, 'jsQR');
  return async (video) => {
    const cv = grabFrame(video, 640);
    if (!cv) return null;
    const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
    const r = jsQR(img.data, cv.width, cv.height, { inversionAttempts: 'attemptBoth' });
    return r ? r.data : null;
  };
}

function josa(word, withB, noB) {
  const c = String(word || '').charCodeAt(String(word || '').length - 1);
  return word + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? withB : noB);
}

// ---------- 화면: 친구에게 주기 ----------
// params: { key } (없으면 주소의 ?key=)
async function renderGive(root, params = {}) {
  const key = params.key || param('key');
  let dead = false;
  root.append(topBar('친구에게 주기'));
  const rec = key ? await findChar(key).catch(() => null) : null;
  if (dead) return;
  if (!rec) {
    root.append(h('div', { class: 'card warn' }, '줄 캐릭터를 못 찾았어요. 내 캐릭터함에서 캐릭터를 눌러 [친구에게 주기]를 골라 주세요.'),
      h('button', { class: 'btn big-btn', onclick: () => go('box', {}, { replace: true }) }, '내 캐릭터함'));
    return () => { dead = true; };
  }
  const img = h('img', { alt: '' });
  thumbOf(rec).then((u) => { if (u) img.src = u; });
  const qrBox = h('div', { class: 'give-qr', id: 'giveQr' }, h('p', { class: 'give-wait' }, '준비하는 중…'));
  const codeEl = h('div', { class: 'room-code give-code', id: 'giveCode' }, '······');
  const card = h('div', { class: 'card give-card' },
    qrBox,
    h('p', { class: 'give-code-t' }, '코드'),
    codeEl,
    h('p', { class: 'give-hint' }, '친구가 [친구에게 받기]로 비추면 돼요', h('br'), `· ${GIVE_HOURS}시간 안에 ·`));
  const msg = h('div', { class: 'give-status', role: 'status' });
  const done = h('div', { class: 'row-btns' },
    h('button', { class: 'btn ghost', onclick: () => go('box', {}, { replace: true }) }, '다른 캐릭터 주기'),
    h('button', { class: 'btn', id: 'btnGiveDone', onclick: () => go('home', {}, { noHistory: true }) }, '다 했어요'));
  root.append(h('div', { class: 'give-who' }, img, h('p', {}, h('b', {}, josa(rec.name, '을', '를')), h('br'), '친구에게 줘요')), msg);

  async function start(nick) {
    msg.textContent = ''; msg.className = 'give-status';
    root.append(card, done);
    let code = reuseCode(rec, nick);
    try {
      if (!code) { code = await sendGift(rec, nick); rememberCode(rec, nick, code); }
    } catch (e) {
      if (dead) return;
      card.remove(); done.remove();
      msg.className = 'give-status bad';
      msg.replaceChildren(`올리지 못했어요: ${e.message}`, h('br'),
        h('button', { class: 'btn small', onclick: () => start(nick) }, '다시 해 보기'));
      return;
    }
    if (dead) return;
    codeEl.textContent = code;
    root.dataset.code = code;
    const link = giveLink(code);
    try {
      const cv = await drawQr(link);
      if (dead) return;
      qrBox.replaceChildren(cv);
    } catch (e) {
      if (dead) return;
      card.classList.add('noqr');
      qrBox.replaceChildren(h('p', { class: 'give-wait' }, 'QR 그림을 못 그렸어요 (인터넷 확인). 친구에게 아래 코드를 불러 주세요.'));
    }
  }

  if (S.nick) start(S.nick);
  else {
    // 별명이 없으면 먼저 묻기 (받는 친구 화면에 "○○에게서 받았어요"로 보임)
    const nick = h('input', { id: 'giveNick', class: 'input big-input', type: 'text', maxlength: 10, placeholder: '예: 민수', autocomplete: 'nickname', enterkeyhint: 'done' });
    const ok = h('button', { id: 'btnGiveNick', class: 'btn hide big-btn', onclick: () => {
      const v = nick.value.trim();
      if (!v) { toast('별명을 먼저 적어 주세요'); nick.focus(); return; }
      setNick(v); ask.remove(); start(S.nick);
    } }, 'QR 만들기');
    nick.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) ok.click(); });
    const ask = h('div', { class: 'give-ask' }, h('label', { class: 'field' }, h('span', {}, '내 별명 (친구 화면에 보여요)'), nick), ok);
    root.append(ask);
  }
  return () => { dead = true; };
}

// ---------- 화면: 친구에게 받기 ----------
// params: { code } (받기 링크 #get=CODE 로 들어오면 바로 받기)
async function renderGet(root, params = {}) {
  let cam = null, timer = 0, dead = false, busy = false, reading = false, wrongAt = 0;
  const video = h('video', { class: 'give-video', playsinline: true, muted: true, autoplay: true });
  const camMsg = h('div', { class: 'give-cam-msg', id: 'getCamMsg' });
  const camBox = h('div', { class: 'give-cam off', id: 'getCam' }, video, h('div', { class: 'give-aim', 'aria-hidden': 'true' }), camMsg);
  const camBtn = h('button', { id: 'btnGetCam', class: 'btn seek', hidden: true, onclick: () => startScan() }, '카메라로 QR 읽기');
  const input = h('input', { id: 'getCode', class: 'input big-input give-input', type: 'text', maxlength: 60, placeholder: '예: K7Q2AB',
    autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': '코드 6글자' });
  const getBtn = h('button', { id: 'btnGetCode', class: 'btn hide', onclick: () => {
    const c = normalizeGiveCode(input.value);
    if (!c) { setMsg('bad', '코드는 6글자예요. 다시 확인해 주세요.'); input.focus(); return; }
    receive(c);
  } }, '받기');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) getBtn.click(); });
  const msg = h('div', { class: 'give-status', id: 'getMsg', role: 'status' });
  const setMsg = (kind, ...kids) => { msg.className = 'give-status' + (kind ? ' ' + kind : ''); msg.replaceChildren(...kids); };

  root.append(topBar('친구에게 받기'),
    h('p', { class: 'lead' }, '친구 폰의 QR 코드를 네모 안에 비춰요'),
    camBox, camBtn,
    h('label', { class: 'field', for: 'getCode' }, h('span', {}, '코드 직접 넣기 (6글자)')),
    h('div', { class: 'give-row' }, input, getBtn),
    msg);

  function stopCam() {
    clearTimeout(timer); timer = 0;
    if (cam) { cam.stop(); cam = null; }
    camBox.classList.add('off');
  }
  async function startScan() {
    if (cam || dead) return;
    camBtn.hidden = true;
    camMsg.textContent = '카메라 켜는 중…';
    try { cam = await startCamera(video, { facing: 'environment', width: 1280, height: 720 }); }
    catch (e) {
      if (dead) return;
      camMsg.textContent = e.message + ' 아래 칸에 코드를 직접 넣어도 돼요.';
      camBtn.hidden = false; camBtn.textContent = '카메라 다시 켜기';
      return;
    }
    if (dead || busy) { stopCam(); return; }
    camBox.classList.remove('off');
    camMsg.textContent = '비추는 중…';
    let read;
    try { read = await makeReader(); } catch (e) { read = null; }
    if (dead || !cam) return;
    if (!read) { stopCam(); camMsg.textContent = 'QR 읽기 도구를 못 불러왔어요. 코드를 직접 넣어 주세요.'; camBtn.hidden = false; return; }
    const tick = async () => {
      timer = 0;
      if (dead || !cam || busy) return;
      let text = null;
      if (!reading) {
        reading = true;
        try { text = await read(video); } catch (e) { text = null; }
        reading = false;
      }
      if (dead || !cam || busy) return;
      if (text) {
        const c = normalizeGiveCode(text);
        if (c) { input.value = c; receive(c); return; }
        if (Date.now() - wrongAt > 3000) { wrongAt = Date.now(); camMsg.textContent = '숨바꼭질 [친구에게 주기] QR 코드가 아니에요'; }
      }
      timer = setTimeout(tick, 200);
    };
    tick();
  }

  async function receive(code) {
    if (busy || dead) return;
    busy = true; stopCam();
    getBtn.disabled = true; input.disabled = true; camBtn.hidden = true;
    camMsg.textContent = `코드 ${code}`;
    setMsg('', '캐릭터를 찾는 중…');
    const fail = (...kids) => {
      if (dead) return;
      busy = false; getBtn.disabled = false; input.disabled = false;
      camBtn.hidden = false; camBtn.textContent = '카메라로 다시 읽기';
      setMsg('bad', ...kids);
    };
    let gift;
    try { gift = await fetchGift(code); } catch (e) { return fail(`받지 못했어요: ${e.message}. 조금 뒤에 다시 해 봐요.`); }
    if (dead) return;
    if (!gift) return fail('못 찾았어요. 코드를 다시 확인하거나, 12시간이 지났는지 확인해요.');
    const have = (await allChars().catch(() => [])).find((r) => r.key === gift.key);
    if (dead) return;
    if (have) {
      busy = false; getBtn.disabled = false; input.disabled = false;
      camBtn.hidden = false; camBtn.textContent = '다른 QR 읽기';
      setMsg('ok', h('b', {}, '이미 있는 캐릭터예요'), h('br'), `${have.name} · 내 캐릭터함 "${SRC_LABEL[have.src] || ''}"에 있어요`, h('br'),
        h('button', { class: 'btn small', id: 'btnGetBox', onclick: () => go('box', { tab: have.src }, { replace: true }) }, '캐릭터함 보기'));
      return;
    }
    let rec;
    try { rec = addChar(gift.code, 'got', { from: gift.from }); } catch (e) { return fail('캐릭터를 넣지 못했어요: ' + e.message); }
    setMsg('ok', `${rec.name} 받았어요!`);
    await showCaught(gift.code, { title: '받았다!', text: `${josa(gift.from, '이', '가')} 줬어요 · 내 캐릭터함 "받은"에 들어갔어요`, button: '좋아!' });
    if (!dead) go('box', { tab: 'got' }, { replace: true });
  }

  const onHide = () => { if (document.visibilityState === 'hidden') stopCam(); };   // 폰 화면을 끄거나 다른 앱으로 가면 카메라 끔
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', stopCam);

  const pre = params.code ? normalizeGiveCode(params.code) : null;
  if (pre) { input.value = pre; receive(pre); }
  else startScan();

  return () => {
    dead = true; stopCam();
    document.removeEventListener('visibilitychange', onHide);
    removeEventListener('pagehide', stopCam);
  };
}

export const screens = {
  give: { title: '친구에게 주기', render: renderGive },
  get: { title: '친구에게 받기', render: renderGet },
};
