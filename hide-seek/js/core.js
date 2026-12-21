// 공용 바탕: 상태(S), 화면 전환(go), 규칙 숫자(RULES), 작은 화면 도우미.
// 모든 모듈이 이 파일을 가져다 씀. 이 파일은 다른 모듈을 가져오지 않음(순환 방지).

// ---------- 규칙 숫자 (ar-hide-seek/README.md 표 그대로) ----------
export const RULES = Object.freeze({
  MAX_ITEMS: 10,            // 한 판에 숨기는 최대 수
  TIME_DEFAULT_MIN: 30,     // 제한 시간 기본(분)
  TIME_MIN_MIN: 10,         // 제한 시간 최소(분)
  TIME_MAX_MIN: 60,         // 제한 시간 최대(분)
  OUT_STAGE1_M: 100,        // 야외: 100m 안 두근…
  OUT_STAGE2_M: 50,         // 야외: 50m 안 두근두근
  OUT_STAGE3_M: 15,         // 야외: 15m 안 콩닥콩닥! + 카메라
  OUT_ARROW_M: 50,          // 야외: 50m 안부터 8방향 화살표
  OUT_ZONE_R_M: 200,        // 야외: 놀이 구역 반지름
  IN_ROOM_AFTER_MIN: 5,     // 집 안: 5분 뒤 방 이름 공개
  IN_PHOTO_AFTER_MIN: 10,   // 집 안: 10분 뒤 사진 조각(켰을 때만)
  FOUND_SETTLE_MS: 2000,    // "먼저 찾은 사람" 판정 전 기다리는 시간
});

// ---------- 저장소 (localStorage, 실패해도 앱은 돌아감) ----------
export function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
  catch (e) { return fallback; }
}
export function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { return false; }
}

// 무작위 글자 (방 코드·아이디용). 헷갈리는 글자(0 O 1 I L) 뺌
// 새 코드 만들 때 쓰는 글자 (2026-12-21: 헷갈리는 짝 Z/2 · S/5 · B/8 · G/6 도 뺌. 원래 0 O 1 I L 은 이미 뺌)
export const CODE_CHARS = 'ACDEFHJKMNPQRTUVWXY3479';
// 넣는 쪽은 옛 글자도 받아 줌 (이미 나눠 준 코드)
export const CODE_ACCEPT = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** 코드 글자를 칸마다 나눠 보여 주기 (숫자는 class cd 로 색을 다르게). el 의 내용을 바꿈 */
export function showCode(el, code) {
  el.replaceChildren(...[...String(code || '')].map((c) => h('span', { class: /[0-9]/.test(c) ? 'cd' : 'ca' }, c)));
  el.setAttribute('aria-label', String(code || '').split('').join(' '));
  return el;
}
export function randomId(n = 8, chars = 'abcdefghijkmnpqrstuvwxyz23456789') {
  const a = new Uint32Array(n); crypto.getRandomValues(a);
  return [...a].map((v) => chars[v % chars.length]).join('');
}

// ---------- 공용 상태 ----------
const PLAYER_KEY = 'holocube.player.v1';
const SETTINGS_KEY = 'holocube.settings.v1';
const pl = load(PLAYER_KEY, {});
if (!pl.id) { pl.id = randomId(8); save(PLAYER_KEY, pl); }

export const S = {
  playerId: pl.id,          // 이 폰의 고정 아이디 (8글자)
  nick: pl.nick || '',      // 별명
  role: null,               // 'hide' | 'seek'
  mode: null,               // 'outdoor' | 'indoor'
  room: null,               // net.js 의 Room (게임 방에 들어가 있을 때)
  joinCode: null,           // 참가 링크(#join=CODE)로 들어온 방 코드
  settings: Object.assign({ sound: true, vibrate: true }, load(SETTINGS_KEY, {})),
};
export function setNick(nick) {
  S.nick = String(nick || '').trim().slice(0, 10);
  save(PLAYER_KEY, { id: S.playerId, nick: S.nick });
}
export function saveSettings() { save(SETTINGS_KEY, S.settings); }

// ---------- 화면 전환 ----------
// 화면 = { title?, render(root, params) → 정리 함수(선택) }
const screens = {};
const stack = [];               // [{name, params}]
let current = null;             // {name, params, cleanup}
const listeners = new Set();

export function registerScreens(obj) { Object.assign(screens, obj); }
export function hasScreen(name) { return !!screens[name]; }
export function onScreenChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function currentScreen() { return current ? current.name : null; }

// go(이름, 값): 새 화면으로. opts.replace = true 면 뒤로 가기 목록에 안 남김
export async function go(name, params = {}, opts = {}) {
  const scr = screens[name];
  if (!scr) { toast(`화면 "${name}"이 아직 없어요`); console.warn('없는 화면', name); return; }
  if (current) {
    runCleanup(current);
    if (!opts.replace && !opts.noHistory) stack.push({ name: current.name, params: current.params });
  }
  const root = document.getElementById('screen');
  root.innerHTML = '';
  // root.append 는 null·false 를 건너뜀 (조건부 요소를 그냥 넣어도 "null" 글자가 안 생기게)
  if (!root._safeAppend) {
    root._safeAppend = true;
    root.append = (...k) => Element.prototype.append.apply(root, k.flat().filter((x) => x != null && x !== false));
  }
  root.className = 'screen scr-' + name;
  root.scrollTop = 0; window.scrollTo(0, 0);
  current = { name, params, cleanup: null };
  const me = current;
  try {
    const c = await scr.render(root, params);
    if (typeof c === 'function') { if (current === me) me.cleanup = c; else c(); }
  } catch (e) {
    console.error(e);
    root.append(h('div', { class: 'card warn' }, '화면을 여는 중에 문제가 생겼어요: ' + e.message));
  }
  listeners.forEach((fn) => fn(name, params));
}
// 뒤로 (목록이 비면 첫 화면)
export function back() {
  const prev = stack.pop();
  if (!prev) return go('home', {}, { noHistory: true });
  return go(prev.name, prev.params, { noHistory: true });
}
// 뒤로 가기 목록 비우기 (게임 시작 뒤 등)
export function clearHistory() { stack.length = 0; }
function runCleanup(c) { try { c.cleanup && c.cleanup(); } catch (e) { console.error(e); } c.cleanup = null; }

// ---------- 작은 화면 도우미 ----------
// h('button', {class:'btn', onclick: fn}, '글자', 자식...)
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') {
      // '--이름' (css 변수) 은 setProperty 로만 들어감
      for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    }
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
export const $ = (sel, root = document) => root.querySelector(sel);

// 위쪽 막대: 뒤로 버튼 + 제목. onBack 없으면 back()
export function topBar(title, { onBack, right } = {}) {
  return h('div', { class: 'topbar' },
    h('button', { class: 'icon-btn', 'aria-label': '뒤로', onclick: onBack || back }, '←'),
    h('h2', {}, title),
    right || h('span', { class: 'topbar-sp' }));
}

// 홀로그램 무대 (무지갯빛 원형 테두리 + 밤하늘 + 빛 고리). 캐릭터가 나타나는 순간에만 씀
// inner: 무대 안에 넣을 것(보통 캐릭터 canvas). 돌려줌: 무대 요소
export function holoStage(inner, cls = '') {
  return h('div', { class: 'holo-stage ' + cls }, h('span', { class: 'holo-glow', 'aria-hidden': 'true' }), h('div', { class: 'holo-in' }, inner));
}
// 움직임 줄이기 설정인지
export function reducedMotion() {
  try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
}

// 잠깐 뜨는 알림
export function toast(msg, ms = 2400) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// 묻기 창: await ask('제목', '설명', {yes:'네', no:'아니요'}) → true/false
export function ask(title, text = '', { yes = '네', no = '아니요' } = {}) {
  return new Promise((res) => {
    const close = (v) => { m.remove(); res(v); };
    const m = h('div', { class: 'modal' },
      h('div', { class: 'card modal-card' },
        h('h3', {}, title), text ? h('p', {}, text) : null,
        h('div', { class: 'row-btns' },
          no ? h('button', { class: 'btn ghost', onclick: () => close(false) }, no) : null,
          h('button', { class: 'btn', onclick: () => close(true) }, yes))));
    document.body.append(m);
  });
}

// 첫 터치 기다리기 (소리·진동은 사람이 한 번 누른 뒤에만 켜짐)
let touched = false;
const touchWaiters = [];
export function afterFirstTouch(fn) { if (touched) fn(); else touchWaiters.push(fn); }
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => addEventListener(ev, () => {
  if (touched) return; touched = true; touchWaiters.splice(0).forEach((fn) => { try { fn(); } catch (e) {} });
}, { capture: true, passive: true }));

// 시간 표시 mm:ss
export function fmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
// 글자에서 위험한 문자 빼기 (innerHTML 쓸 때)
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// 주소창 값 읽기 (?net=local 등 시험용 설정)
export function param(name, fallback = null) {
  const v = new URLSearchParams(location.search).get(name);
  return v == null ? fallback : v;
}
