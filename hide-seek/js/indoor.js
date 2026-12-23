// 집 안 모드 화면 일체: 층·방 + 자리 사진으로 숨기기(hide-indoor) · 단서 + 카메라 비교로 찾기(seek-indoor)
// 사진 특징 계산은 indoor-fp.js. 사진 원본은 보내지 않음 (특징 숫자 246개, 켰을 때만 작은 사진 조각)
import { S, RULES, h, go, back, topBar, toast, ask, load, save, fmtTime } from './core.js?v=3234dca-1223211042';
import { decodeChar } from './codec.js?v=3234dca-1223211042';
import { createVoxelView, renderThumb } from './voxel.js?v=3234dca-1223211042';
import { createHeart, unlockAudio } from './heart.js?v=3234dca-1223211042';
import { addChar, showCaught, thumbOf } from './charbox.js?v=3234dca-1223211042';
import { startCamera, grabFrame, toSmallJpeg } from './camera.js?v=3234dca-1223211042';
import * as FP from './indoor-fp.js?v=3234dca-1223211042';

// 이 값 이상 닮은 모습이 CATCH_HOLD_MS 동안 이어지면 캐릭터가 튀어나옴.
// 시험 장면(책장·소파 등 20곳)에서 다른 자리 최고 0.457 · 같은 자리(옮김·밝기·색감 섞음) 가운데값 0.77 → 0.65 로 정함 (실제 집은 추정)
export const AUTO_CATCH = 0.65;
export const HEART_LO = 0.3;              // 이보다 덜 닮으면 하트 꺼짐
export const CATCH_HOLD_MS = 1000;        // 약 1초 이어져야 튀어나옴
const COMPARE_EVERY_MS = 220;             // 1초에 약 4~5번 비교
const POP_TIMEOUT_MS = 12000;             // 튀어나온 뒤 안 누르면 다시 숨음
const REJECT_COOLDOWN_MS = 8000;          // "아니야" 받은 뒤 다시 묻기까지

/** 사진 특징 만들기. source = video | canvas | img. 돌려줌: "F1." 글자 (CONTRACT.md 7절) */
export const makeFingerprint = FP.makeFingerprint;
/** 두 사진 특징이 얼마나 닮았나 → 0(전혀) ~ 1(똑같음) */
export const compareFingerprint = FP.compareFingerprint;
/** 닮은 정도(0~1) → 하트 숫자(0~1). AUTO_CATCH 에서 1 (콩닥콩닥!) */
export function similarityToLevel(s) { return Math.max(0, Math.min(1, (s - HEART_LO) / (AUTO_CATCH - HEART_LO))); }

/** 지금 시각에 열린 단서 { floor:true, room:bool, photo:bool, nextInMs } (startedAt·rules 기준) */
export function cluesAt(startedAt, nowMs, rules) {
  const c = (rules && rules.clue) || {};
  const roomMs = (c.roomAfterMin ?? RULES.IN_ROOM_AFTER_MIN) * 60000;
  const photoMs = (c.photoAfterMin ?? RULES.IN_PHOTO_AFTER_MIN) * 60000;
  const photoOn = !!c.photo;
  if (startedAt == null) return { floor: true, room: false, photo: false, nextInMs: null };
  const t = Math.max(0, nowMs - startedAt);
  const room = t >= roomMs, photo = photoOn && t >= photoMs;
  let nextInMs = null;
  if (!room) nextInMs = roomMs - t;
  else if (photoOn && !photo) nextInMs = photoMs - t;
  return { floor: true, room, photo, nextInMs };
}

// ---------- 작은 도우미 ----------
function ensureCss() {
  if (document.getElementById('in-css')) return;
  document.head.append(h('link', { id: 'in-css', rel: 'stylesheet', href: new URL('../css/indoor.css?v=3234dca-1223211042', import.meta.url).href }));
}
// 받침 따라 조사 (삐약은 / 뭉치는)
export function josa(word, withJong, noJong) {
  const w = String(word || ''), c = w.charCodeAt(w.length - 1);
  if (c >= 0xAC00 && c <= 0xD7A3) return w + (((c - 0xAC00) % 28) ? withJong : noJong);
  return w + noJong;
}
const thumbCache = new Map();
function thumbFromCode(key, code, size = 96) {
  const k = key + ':' + size;
  if (!thumbCache.has(k)) thumbCache.set(k, Promise.resolve().then(() => renderThumb(decodeChar(code), size)).catch(() => ''));
  return thumbCache.get(k);
}
function imgOf(promise, cls) {
  const img = h('img', { class: cls, alt: '' });
  promise.then((u) => { if (u) img.src = u; });
  return img;
}
function canvasToJpeg(cv, maxW, maxBytes, quality = 0.65) { return toSmallJpeg(cv, { maxW, quality, maxBytes }); }
function imageFromFile(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('사진을 열 수 없어요')); };
    img.src = url;
  });
}

// ---------- 집 구조 기억 (층·방 이름, 이 폰에만) ----------
const HOUSE_KEY = 'holocube.indoor.house.v1';
// 처음 쓰는 집·새로 만든 층에 미리 넣어 두는 방 (2026-12-21: 방 목록이 비어 있어 숨기기가 안 넘어가던 문제)
const DEFAULT_ROOMS = ['거실', '안방', '아이 방', '주방', '화장실'];
function loadHouse() {
  const d = load(HOUSE_KEY, null) || {};
  const floors = Array.isArray(d.floors) && d.floors.length ? d.floors : ['1층', '2층'];
  const rooms = d.rooms && typeof d.rooms === 'object' ? d.rooms : {};
  // 한 번도 방을 정하지 않은 층(목록 자체가 없음)만 기본 방으로 채움. 직접 다 지운 층([])은 그대로 둠
  for (const f of floors) if (!Array.isArray(rooms[f])) rooms[f] = DEFAULT_ROOMS.slice();
  return { floors, rooms, last: d.last || {} };
}
function saveHouse(hs) { save(HOUSE_KEY, hs); }

// ---------- 숨긴 자리 사진 (숨긴 사람 폰에만 남김. 확인해 줄 때 비교용) ----------
const SHOTS_KEY = 'holocube.indoor.myshots.v1';
function rememberShot(fp, dataUrl) {
  const m = load(SHOTS_KEY, {}) || {};
  m[fp] = { u: dataUrl, at: Date.now() };
  const keys = Object.keys(m).sort((a, b) => m[b].at - m[a].at);
  for (const k of keys.slice(20)) delete m[k];               // 최근 20장만
  if (!save(SHOTS_KEY, m)) { for (const k of keys.slice(8)) delete m[k]; save(SHOTS_KEY, m); }
}
/** 내가 찍어 둔 숨긴 자리 사진 (이 폰에 있을 때만) */
export function myShotOf(fp) { const m = load(SHOTS_KEY, {}) || {}; return (m[fp] && m[fp].u) || null; }

// ---------- 숨길 자리 찍기 창 (카메라, 세로 3:4) ----------
// 돌려줌: Promise<canvas | null>  (취소하면 null)
function shootSpot() {
  return new Promise((resolve) => {
    let cam = null, done = false;
    const video = h('video', { class: 'cam-video', playsinline: true, muted: true, autoplay: true });
    const msg = h('div', { class: 'in-cam-off', hidden: true });
    const fileIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    const shutter = h('button', { class: 'btn hide', id: 'inShutter', disabled: true, onclick: () => {
      const cv = grabFrame(video, 960);
      if (!cv) { toast('카메라가 아직 준비 중이에요'); return; }
      finish(cv);
    } }, '찍기');
    const finish = (v) => { if (done) return; done = true; cam && cam.stop(); m.remove(); resolve(v); };
    fileIn.onchange = async () => {
      const f = fileIn.files && fileIn.files[0]; if (!f) return;
      try {
        const img = await imageFromFile(f);
        const s = Math.min(1, 960 / Math.max(img.naturalWidth, img.naturalHeight));
        const cv = h('canvas', { width: Math.round(img.naturalWidth * s), height: Math.round(img.naturalHeight * s) });
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        finish(cv);
      } catch (e) { toast(e.message); }
    };
    const wrap = h('div', { class: 'cam-wrap in-cam' }, video, msg,
      h('div', { class: 'cam-ui top' }, h('span', { class: 'pill' }, '이 네모 안이 사진에 담겨요')));
    const m = h('div', { class: 'modal in-shoot' },
      h('div', { class: 'card modal-card' },
        h('h3', {}, '숨길 자리 찍기'),
        h('p', { class: 'muted small' }, '책장 칸·인형 옆처럼 물건이 보이게 찍어요. 흰 벽만 찍으면 찾기 어려워요.'),
        wrap,
        h('div', { class: 'row-btns' },
          h('button', { class: 'btn ghost', onclick: () => finish(null) }, '취소'), shutter),
        h('button', { class: 'btn ghost small', onclick: () => fileIn.click() }, '사진첩에서 고르기'),
        fileIn));
    document.body.append(m);
    startCamera(video, { facing: 'environment' }).then((c) => {
      if (done) { c.stop(); return; }
      cam = c; shutter.disabled = false;
    }).catch((e) => {
      msg.hidden = false; msg.textContent = e.message + ' 아래 [사진첩에서 고르기]로 찍어도 돼요.';
    });
  });
}

// ===================================================================
// 숨기기 화면  params: { mode:'indoor', chars:[기록] }
// ===================================================================
async function renderHide(root, params = {}) {
  ensureCss();
  S.mode = 'indoor';
  const chars = (params.chars || []).filter((r) => r && r.key && r.code);
  // 뒤로 갔다 와도 그대로 있게 params 안에 기억
  const st = params._in || (params._in = { items: [], timeMin: RULES.TIME_DEFAULT_MIN, photoClue: false, ci: 0, shot: null, nextId: 1 });
  const house = loadHouse();
  st.floor = st.floor || house.last.floor || house.floors[0];
  if (st.room === undefined) st.room = house.last.floor === st.floor ? house.last.room || null : null;
  let editRooms = false, addingFloor = false, addingRoom = false;

  if (!chars.length) {
    root.append(topBar('집 안에 숨기기'),
      h('div', { class: 'card warn' }, '숨길 캐릭터를 먼저 골라 주세요.'),
      h('button', { class: 'btn hide big-btn', onclick: () => go('pick', { mode: 'indoor', max: RULES.MAX_ITEMS }) }, '캐릭터 고르기'));
    return;
  }

  const secChar = h('section', { class: 'card in-step' });
  const secWhere = h('section', { class: 'card in-step' });
  const secShot = h('section', { class: 'card in-step' });
  const hideBtn = h('button', { id: 'inHideHere', class: 'btn hide big-btn', onclick: hideHere });
  const secList = h('section', { class: 'in-list' });
  const secRules = h('section', { class: 'card in-step' });
  const goBtn = h('button', { id: 'inMakeRoom', class: 'btn big-btn', onclick: makeRoom });

  root.append(
    topBar('집 안에 숨기기', { onBack: async () => {
      if (st.items.length && !(await ask('돌아갈까요?', '숨긴 것은 그대로 기억해 둘게요.', { yes: '돌아가기', no: '계속 숨기기' }))) return;
      back();
    } }),
    h('p', { class: 'lead' }, '캐릭터를 고르고, 층·방을 누르고, 숨길 자리를 찍어요.'),
    secChar, secWhere, secShot, hideBtn, secList, secRules,
    h('div', { class: 'bottom-bar' }, goBtn));

  const countOf = (key) => st.items.filter((it) => it.charKey === key).length;
  const full = () => st.items.length >= RULES.MAX_ITEMS;

  function drawChar() {
    secChar.innerHTML = '';
    secChar.append(h('h3', {}, h('span', { class: 'in-num' }, '1'), '무엇을 숨길까?'));
    const row = h('div', { class: 'in-chars' });
    chars.forEach((rec, i) => {
      const n = countOf(rec.key);
      row.append(h('button', { class: 'in-char' + (i === st.ci ? ' on' : ''), type: 'button', 'data-key': rec.key,
        onclick: () => { st.ci = i; drawChar(); drawHideBtn(); } },
      imgOf(thumbOf(rec, 128), ''), h('span', {}, rec.name), n ? h('b', { class: 'in-cnt' }, '✓' + (n > 1 ? n : '')) : null));
    });
    secChar.append(row);
  }

  function chipRow(list, cur, onPick, { onRemove, addLabel, onAdd, adding, placeholder, addId }) {
    const wrap = h('div', { class: 'in-chips' });
    for (const name of list) {
      wrap.append(h('button', { class: 'chip-btn' + (name === cur ? ' on' : ''), type: 'button',
        onclick: () => (editRooms && onRemove ? onRemove(name) : onPick(name)) },
      name, editRooms && onRemove ? h('span', { class: 'x' }, '✕') : null));
    }
    if (!adding) wrap.append(h('button', { class: 'chip-btn add', type: 'button', id: addId, onclick: () => onAdd(null) }, '+ ' + addLabel));
    const out = [wrap];
    if (adding) {
      const inp = h('input', { class: 'input', type: 'text', maxlength: 10, placeholder, enterkeyhint: 'done', id: addId + 'Input' });
      const ok = () => { const v = inp.value.trim(); if (v) onAdd(v); else onAdd(false); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
      out.push(h('div', { class: 'in-add' }, inp, h('button', { class: 'btn small', type: 'button', id: addId + 'Ok', onclick: ok }, '넣기')));
      setTimeout(() => inp.focus(), 30);
    }
    return out;
  }

  function drawWhere() {
    secWhere.innerHTML = '';
    const rooms = house.rooms[st.floor] || [];
    secWhere.append(
      h('h3', {}, h('span', { class: 'in-num' }, '2'), '어느 층, 어느 방?'),
      ...chipRow(house.floors, st.floor, (f) => { st.floor = f; st.room = (house.rooms[f] || []).includes(st.room) ? st.room : null; drawWhere(); drawHideBtn(); }, {
        addLabel: '층', adding: addingFloor, placeholder: '예: 3층, 지하', addId: 'inAddFloor',
        onRemove: house.floors.length > 1 ? (f) => { house.floors = house.floors.filter((x) => x !== f); if (st.floor === f) { st.floor = house.floors[0]; st.room = null; } saveHouse(house); drawWhere(); drawHideBtn(); } : null,
        onAdd: (v) => {
          if (v === null) { addingFloor = true; drawWhere(); return; }
          addingFloor = false;
          if (v) { if (!house.floors.includes(v)) house.floors.push(v); if (!Array.isArray(house.rooms[v])) house.rooms[v] = DEFAULT_ROOMS.slice(); st.floor = v; st.room = null; saveHouse(house); }
          drawWhere(); drawHideBtn();
        } }),
      h('p', { class: 'muted small', style: { margin: '4px 0 0' } }, `${st.floor}의 방`),
      ...chipRow(rooms, st.room, (r) => { st.room = r; house.last = { floor: st.floor, room: r }; saveHouse(house); drawWhere(); drawHideBtn(); }, {
        addLabel: '방 이름 적기', adding: addingRoom, placeholder: '예: 거실, 아이 방', addId: 'inAddRoom',
        onRemove: (r) => { house.rooms[st.floor] = rooms.filter((x) => x !== r); if (st.room === r) st.room = null; saveHouse(house); drawWhere(); drawHideBtn(); },
        onAdd: (v) => {
          if (v === null) { addingRoom = true; drawWhere(); return; }
          addingRoom = false;
          if (v) {
            const list = house.rooms[st.floor] = house.rooms[st.floor] || [];
            if (!list.includes(v)) list.push(v);
            st.room = v; house.last = { floor: st.floor, room: v }; saveHouse(house);
          }
          drawWhere(); drawHideBtn();
        } }),
      (house.floors.length > 1 || rooms.length) ? h('button', { class: 'in-edit', type: 'button', onclick: () => { editRooms = !editRooms; drawWhere(); } },
        editRooms ? '다 고쳤어요' : '층·방 이름 지우기') : null);
  }

  function drawShot() {
    secShot.innerHTML = '';
    secShot.append(h('h3', {}, h('span', { class: 'in-num' }, '3'), '숨길 자리 찍기'));
    if (!st.shot) {
      secShot.append(
        h('p', { class: 'muted small', style: { margin: 0 } }, '캐릭터를 숨길 자리를 폰으로 한 장 찍어요. 찾는 사람이 이 모습을 카메라로 비추면 잡혀요.'),
        h('button', { id: 'inShoot', class: 'btn seek big-btn', onclick: doShoot }, '숨길 자리 찍기'));
      return;
    }
    secShot.append(h('div', { class: 'in-photo-row' },
      h('img', { class: 'in-photo', src: st.shot.preview, alt: '찍은 자리' }),
      h('div', { class: 'in-photo-side' },
        st.shot.flat
          ? h('div', { class: 'in-flat', id: 'inFlatWarn' }, '무늬가 거의 없어서 자동으로 잡기 어려워요. 물건이 보이게 다시 찍으면 좋아요. (그래도 숨기면 "확인받기"로 잡혀요)')
          : h('span', { class: 'in-ok' }, '✓ 잘 찍혔어요'),
        h('button', { class: 'btn ghost small', onclick: doShoot }, '다시 찍기'))));
  }

  async function doShoot() {
    unlockAudio();
    const cv = await shootSpot();
    if (!cv) return;
    const fp = FP.makeFingerprint(cv);
    if (!fp) { toast('사진을 읽지 못했어요. 다시 찍어 주세요.'); return; }
    const prevCv = FP.cropCanvas(cv, 240, 320);
    // 사진 조각 단서: 가운데 절반만 작게 (켰을 때만 보냄)
    // (작게: 10개면 game 쪽지에 다 들어가서 ntfy 하루 쪽지 수를 아끼려고. 약 2.4KB 이하)
    const hintCv = FP.cropCanvas(cv, 96, 128, [0.25, 0.25, 0.5, 0.5]);
    st.shot = { fp, flat: FP.isFlat(fp), preview: canvasToJpeg(prevCv, 240, 14000, 0.7), hint: canvasToJpeg(hintCv, 96, 2400, 0.6) };
    drawShot(); drawHideBtn();
  }

  function drawHideBtn() {
    const rec = chars[st.ci];
    const need = full() ? `최대 ${RULES.MAX_ITEMS}개까지 숨길 수 있어요` : !st.room ? '방을 골라 주세요' : !st.shot ? '숨길 자리를 찍어 주세요' : null;
    // 회색이어도 누를 수 있게 (disabled 대신 in-off): 누르면 무엇이 빠졌는지 그 칸으로 데려가 알려 줌
    hideBtn.classList.toggle('in-off', !!need);
    hideBtn.textContent = need || `✓ ${josa(rec.name, '을', '를')} ${st.floor} ${st.room}에 숨기기`;
  }

  // 빠진 칸으로 화면을 옮기고 흔들어 알려 주기
  function point(sec, msg) {
    toast(msg, 2500);
    try { sec.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { sec.scrollIntoView(); }
    sec.classList.remove('shake', 'in-need'); void sec.offsetWidth; sec.classList.add('shake', 'in-need');
    setTimeout(() => sec.classList.remove('shake', 'in-need'), 1600);
  }

  function hideHere() {
    const rec = chars[st.ci];
    if (full()) { toast(`최대 ${RULES.MAX_ITEMS}개까지 숨길 수 있어요. 아래 [방 만들기]를 눌러요`, 3000); return; }
    if (!st.room) { point(secWhere, '2번에서 어느 방인지 눌러 주세요'); return; }
    if (!st.shot) { point(secShot, '3번에서 숨길 자리를 찍어 주세요'); return; }
    if (!rec) return;
    const it = { id: 'i' + st.nextId++, charKey: rec.key, name: rec.name, rec, floor: st.floor, room: st.room,
      fp: st.shot.fp, flat: st.shot.flat, preview: st.shot.preview, hint: st.shot.hint };
    st.items.push(it);
    rememberShot(it.fp, it.preview);
    toast(`${josa(rec.name, '을', '를')} ${it.floor} ${it.room}에 숨겼어요!`);
    st.shot = null;
    // 아직 안 숨긴 다음 캐릭터로
    const next = chars.findIndex((r) => !countOf(r.key));
    if (next >= 0) st.ci = next;
    drawAll();
  }

  function drawList() {
    secList.innerHTML = '';
    if (!st.items.length) return;
    secList.append(h('h3', { style: { margin: '4px 0 8px', fontSize: '21px' } }, `숨긴 것 ${st.items.length}/${RULES.MAX_ITEMS}`));
    const ul = h('ul', { class: 'in-items', id: 'inItems' });
    for (const it of st.items) {
      ul.append(h('li', { class: 'in-item', 'data-id': it.id },
        imgOf(thumbOf(it.rec, 128), 't'), h('img', { class: 'p', src: it.preview, alt: '' }),
        h('span', { class: 'w' }, h('b', {}, it.name), h('br'), `${it.floor} · ${it.room}`, it.flat ? h('span', { class: 'muted small' }, ' (확인받기용)') : null),
        h('button', { class: 'del', 'aria-label': '빼기', onclick: async () => {
          if (!(await ask('뺄까요?', `${it.name} · ${it.floor} ${it.room}`, { yes: '빼기', no: '그대로' }))) return;
          st.items = st.items.filter((x) => x !== it); drawAll();
        } }, '✕')));
    }
    secList.append(ul);
  }

  function drawRules() {
    secRules.innerHTML = '';
    const times = h('div', { class: 'in-chips', id: 'inTimes' });
    for (let m = RULES.TIME_MIN_MIN; m <= RULES.TIME_MAX_MIN; m += 10) {
      times.append(h('button', { class: 'chip-btn' + (m === st.timeMin ? ' on' : ''), type: 'button', onclick: () => { st.timeMin = m; drawRules(); } }, `${m}분`));
    }
    const photo = h('button', { id: 'inPhotoClue', class: 'chip-btn' + (st.photoClue ? ' on' : ''), type: 'button', 'aria-pressed': String(st.photoClue),
      onclick: () => { st.photoClue = !st.photoClue; drawRules(); } }, st.photoClue ? '사진 조각 단서 켬' : '사진 조각 단서 끔');
    secRules.append(h('h3', {}, h('span', { class: 'in-num' }, '4'), '놀이 규칙'),
      h('div', {}, h('b', {}, '놀이 시간'), times),
      h('div', {}, h('b', {}, '단서'),
        h('p', { class: 'muted small', style: { margin: '2px 0 6px' } },
          `처음엔 층만 알려 줘요 → ${RULES.IN_ROOM_AFTER_MIN}분 뒤 방 이름 → ${RULES.IN_PHOTO_AFTER_MIN}분 뒤 숨긴 자리 사진의 작은 조각(켰을 때만)`),
        h('div', { class: 'in-chips' }, photo)));
  }

  function drawGo() {
    goBtn.disabled = !st.items.length;
    goBtn.textContent = st.items.length ? `방 만들기 (${st.items.length}개 숨김)` : '먼저 하나 이상 숨겨 주세요';
  }

  function makeRoom() {
    if (!st.items.length) return;
    const used = new Set(st.items.map((it) => it.charKey));
    const floors = [...new Set(st.items.map((it) => it.floor))];
    const rooms = {};
    for (const it of st.items) { (rooms[it.floor] = rooms[it.floor] || []); if (!rooms[it.floor].includes(it.room)) rooms[it.floor].push(it.room); }
    const draft = {
      mode: 'indoor',
      rules: { timeMin: st.timeMin,
        clue: { roomAfterMin: RULES.IN_ROOM_AFTER_MIN, photoAfterMin: RULES.IN_PHOTO_AFTER_MIN, photo: st.photoClue },
        house: { floors, rooms } },
      items: st.items.map((it) => ({ id: it.id, charKey: it.charKey, mode: 'indoor',
        indoor: Object.assign({ floor: it.floor, room: it.room, fingerprint: it.fp }, st.photoClue && it.hint ? { hintPhoto: it.hint } : {}) })),
      chars: chars.filter((r) => used.has(r.key)),
    };
    go('lobby', { host: true, draft });
  }

  function drawAll() { drawChar(); drawWhere(); drawShot(); drawHideBtn(); drawList(); drawRules(); drawGo(); }
  drawAll();
}

// ===================================================================
// 찾는 화면  params: {}  (S.room 사용)
// ===================================================================
async function renderSeek(root) {
  ensureCss();
  S.mode = 'indoor';
  const room = S.room;
  if (!room || !room.state || !room.state.game) {
    root.append(topBar('집 안에서 찾기'), h('div', { class: 'card warn' }, '게임 방에 들어가 있지 않아요.'),
      h('button', { class: 'btn seek big-btn', onclick: () => go('home') }, '처음으로'));
    return;
  }
  const game = room.state.game, rules = game.rules || {};
  const items = (game.items || []).filter((it) => it.indoor && it.indoor.fingerprint);
  const feats = new Map(items.map((it) => [it.id, FP.parseFingerprint(it.indoor.fingerprint)]));
  const nameOf = (it) => { try { return decodeChar(room.state.chars[it.charKey]).name || '캐릭터'; } catch (e) { return '캐릭터'; } };
  const names = new Map(items.map((it) => [it.id, nameOf(it)]));
  const thumbOfItem = (it, cls = 't') => room.state.chars[it.charKey] ? imgOf(thumbFromCode(it.charKey, room.state.chars[it.charKey]), cls) : h('img', { class: cls, alt: '' });
  const me = S.playerId;
  const offs = [];                 // 끌 것들
  const celebrated = new Set();
  const scores = new Map();
  // waitingAppr = 확인받기 답을 기다리는 아이템 id (없으면 null). waitModal = 그때 띄운 기다림 창
  let cam = null, timer = 0, cmpTimer = 0, ema = 0, hold = { id: null, since: 0 }, popped = null, busy = false, waitingAppr = null, waitModal = null;
  let rejectUntil = 0, left = false, misses = 0;

  // --- 화면 조각 ---
  const remainEl = h('span', { id: 'inRemain' });
  const timeEl = h('span', { class: 'time', id: 'inTime' }, '--:--');
  const clues = h('div', { class: 'in-clues', id: 'inClues' });
  const video = h('video', { class: 'cam-video', playsinline: true, muted: true, autoplay: true });
  const popCv = h('canvas', { class: 'cam-overlay in-pop', hidden: true });
  const heartBox = h('div', { class: 'in-heart' });
  const pill = h('span', { class: 'pill', id: 'inPill' }, '숨긴 자리를 비춰 봐!');
  const camOff = h('div', { class: 'in-cam-off' },
    h('p', {}, '단서를 보고 그 방에 가서'), h('p', {}, '숨긴 자리를 카메라로 비춰요'),
    h('button', { class: 'btn seek', id: 'inCamOn', onclick: camOn }, '카메라 켜기'));
  const camWrap = h('div', { class: 'cam-wrap in-cam', id: 'inCam' }, video, popCv, heartBox, camOff,
    h('div', { class: 'cam-ui bottom' }, pill));
  const bar = h('i', { id: 'inBar' });
  const pct = h('span', { id: 'inPct' }, '');
  const meter = h('div', { class: 'in-meter' }, h('div', { class: 'lbl' }, h('span', {}, '숨긴 자리와 닮은 정도'), pct), h('div', { class: 'in-bar' }, bar));
  const apprBtn = h('button', { class: 'btn ghost in-ask', id: 'inAskHider', onclick: askHider }, '숨긴 사람에게 확인받기');
  const camBtn = h('button', { class: 'btn ghost small', id: 'inCamToggle', onclick: () => (cam ? camStop() : camOn()) }, '카메라 끄기');
  const allDone = h('div', { class: 'card tip', hidden: true, id: 'inAllDone' }, h('b', {}, '모두 찾았어요!'), h('p', { style: { margin: '4px 0 8px' } }, '숨긴 사람이 끝내기를 누르면 결과가 나와요.'),
    h('button', { class: 'btn seek', onclick: () => leave() }, '결과 보기'));

  root.append(
    topBar('집 안에서 찾기', { onBack: async () => { if (await ask('그만 찾을까요?', '결과 화면으로 가요.', { yes: '그만하기', no: '계속 찾기' })) leave(); } }),
    h('div', { class: 'status-bar' }, remainEl, timeEl),
    clues, allDone, camWrap, meter,
    h('div', { class: 'row-btns' }, apprBtn, camBtn));
  const heart = createHeart(heartBox, { size: 40, label: true });
  heart.setText('비춰 봐!');
  camBtn.hidden = true;

  const unfound = () => items.filter((it) => !(room.state.found || {})[it.id]);

  // --- 단서 (모양이 바뀔 때만 다시 그림. 남은 시간 글자만 매초 바꿈 → 누르는 중에 사라지지 않게) ---
  let clueSig = '', nextEls = [];
  function drawClues() {
    const now = room.serverNow ? room.serverNow() : Date.now();
    const c = cluesAt(room.state.startedAt, now, rules);
    const found = room.state.found || {};
    const sig = JSON.stringify([c.room, c.photo, room.state.startedAt == null, items.map((it) => (found[it.id] ? found[it.id].name || '?' : 0))]);
    if (sig !== clueSig) {
      clueSig = sig; nextEls = [];
      clues.innerHTML = '';
      if (room.state.startedAt == null) clues.append(h('div', { class: 'card warn' }, '아직 시작 전이에요. 조금만 기다려요.'));
      for (const it of items) {
        const f = found[it.id], nm = names.get(it.id), ind = it.indoor;
        let say;
        if (f) say = h('span', {}, `✓ ${josa(f.name || '누군가', '이', '가')} ${josa(nm, '을', '를')} 찾았어`);
        else if (c.room) say = h('span', {}, `${josa(nm, '은', '는')} `, h('em', {}, `${ind.floor} ${ind.room}`), '에 있어!');
        else say = h('span', {}, `${josa(nm, '은', '는')} `, h('em', {}, ind.floor), ' 어딘가에 있어');
        // 다음 단서 남은 시간 (방 단서 전이거나, 사진 조각을 받을 아이템만)
        const nextEl = !f && (!c.room || (rules.clue && rules.clue.photo && ind.hintPhoto && !c.photo)) ? h('div', { class: 'next' }) : null;
        if (nextEl) nextEls.push(nextEl);
        const showHint = !f && c.photo && ind.hintPhoto;
        clues.append(h('div', { class: 'in-clue' + (f ? ' found' : ''), 'data-id': it.id },
          thumbOfItem(it), h('div', { class: 'w' }, h('div', { class: 'say' }, say), nextEl),
          showHint ? h('button', { class: 'in-hint', type: 'button', 'aria-label': '사진 조각 크게 보기', onclick: () => showHintBig(it) },
            h('img', { src: ind.hintPhoto, alt: '' })) : null));
      }
    }
    const txt = c.nextInMs != null ? `${c.room ? '사진 조각' : '방 단서'}까지 ${fmtTime(c.nextInMs)}` : '';
    nextEls.forEach((el) => { el.textContent = txt; });
  }
  function showHintBig(it) {
    const m = h('div', { class: 'modal', onclick: () => m.remove() },
      h('div', { class: 'card modal-card center' }, h('h3', {}, '사진 조각 단서'),
        h('img', { class: 'in-hint-big', src: it.indoor.hintPhoto, alt: '숨긴 자리 사진의 한 조각' }),
        h('p', { class: 'muted' }, `${josa(names.get(it.id), '을', '를')} 숨긴 자리의 한 조각이에요`),
        h('button', { class: 'btn seek', onclick: () => m.remove() }, '닫기')));
    document.body.append(m);
  }

  // --- 남은 수·시간·끝 ---
  function tick() {
    if (left) return;
    const st = room.state;
    const n = unfound().length;
    remainEl.textContent = `남은 캐릭터 ${n}`;
    const now = room.serverNow ? room.serverNow() : Date.now();
    if (st.endsAt) {
      const ms = st.endsAt - now;
      timeEl.textContent = fmtTime(ms);
      timeEl.classList.toggle('low', ms < 60000);
      if (ms <= 0) { toast('시간이 다 됐어요!'); leave(); return; }
    }
    if (st.ended) { leave(); return; }
    allDone.hidden = n > 0;
    if (!n && cam) camStop();
    drawClues();
  }
  function leave() {
    if (left) return; left = true;
    // 내가 찾은 것으로 확정됐는데 아직 축하 못 한 것 (예: 마지막 캐릭터라 바로 끝남) → 결과 화면 위에 띄움
    const todo = items.filter((it) => { const f = (room.state.found || {})[it.id]; return f && f.sure && f.by === me && !celebrated.has(it.id) && waitingAppr !== it.id && !busy; });
    go('result', {}, { replace: true });
    (async () => { for (const it of todo) await celebrate(it); })();
  }

  // --- 카메라 ---
  async function camOn() {
    unlockAudio();
    if (cam) return;
    camOff.hidden = true;
    try {
      cam = await startCamera(video, { facing: 'environment' });
      if (left) { cam.stop(); cam = null; return; }
      camBtn.hidden = false; camBtn.textContent = '카메라 끄기';
      try { camWrap.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {}
      heart.setText(null);
      cmpTimer = setInterval(compareTick, COMPARE_EVERY_MS);
    } catch (e) {
      camOff.hidden = false;
      camOff.querySelector('p').textContent = e.message;
    }
  }
  function camStop() {
    clearInterval(cmpTimer); cmpTimer = 0;
    if (cam) { cam.stop(); cam = null; }
    unpop();
    camOff.hidden = false; camBtn.hidden = true;
    ema = 0; hold = { id: null, since: 0 };
    heart.setLevel(0); heart.setText('비춰 봐!'); setMeter(0);
  }
  function setMeter(s) {
    const lv = similarityToLevel(s);
    bar.style.width = Math.round(lv * 100) + '%';
    pct.textContent = s > 0 ? Math.round(lv * 100) + '%' : '';
  }

  // --- 비교 (1초에 4~5번) ---
  function compareTick() {
    if (!cam || busy || popped || left || document.getElementById('inWaitModal')) return;   // 기다림 창을 닫으면 다시 비교
    const f = FP.frameFeatures(video);
    if (!f) return;
    let best = null;
    for (const it of unfound()) {
      const s = FP.compareFingerprint(feats.get(it.id), f);
      scores.set(it.id, s);
      if (!best || s > best.s) best = { it, s };
    }
    const s = best ? best.s : 0;
    ema = ema * 0.5 + s * 0.5;
    heart.setLevel(similarityToLevel(ema));
    heart.setText(similarityToLevel(ema) <= 0 ? '아직…' : null);
    setMeter(ema);
    const now = performance.now();
    if (best && s >= AUTO_CATCH) {
      if (hold.id !== best.it.id) hold = { id: best.it.id, since: now };
      else if (now - hold.since >= CATCH_HOLD_MS) pop(best.it);
    } else hold = { id: null, since: 0 };
    window.__inLast = { best: best && best.it.id, s, ema };     // 시험용
  }

  // --- 캐릭터 튀어나오기 → 톡! ---
  function pop(it) {
    const code = room.state.chars[it.charKey];
    if (!code) { toast('캐릭터 자료를 받는 중이에요'); return; }
    unpop();
    popCv.hidden = false;
    const view = createVoxelView(popCv, decodeChar(code), { spin: false, yaw: -0.4, clip: 'appear', motionPeriod: 0.9, bob: true }).start();
    popped = { it, view, timer: setTimeout(() => { unpop(); pill.textContent = '다시 비춰 봐!'; }, POP_TIMEOUT_MS),
      calm: setTimeout(() => view.setOptions({ clip: 'normal', spin: true, spinPeriod: 6 }), 1300) };
    misses = 0;
    heart.setLevel(1); heart.setText('찾았다!');
    pill.textContent = `톡! 눌러서 ${josa(names.get(it.id), '을', '를')} 잡아!`; pill.classList.add('go');
    try { navigator.vibrate && S.settings.vibrate && navigator.vibrate([80, 60, 120]); } catch (e) {}
  }
  function unpop() {
    if (!popped) return;
    clearTimeout(popped.timer); clearTimeout(popped.calm);
    popped.view.destroy(); popped = null;
    popCv.hidden = true;
    pill.classList.remove('go'); pill.textContent = '숨긴 자리를 비춰 봐!';
    heart.setText(null); hold = { id: null, since: 0 };
  }
  camWrap.addEventListener('pointerdown', (e) => {
    if (!popped || busy) return;
    if (popped.view.isHit(e.clientX, e.clientY, 36)) { catchIt(popped.it); return; }
    if (++misses >= 2) toast('캐릭터를 손가락으로 톡! 눌러요');
  });

  async function catchIt(it) {
    if (busy) return; busy = true;
    pill.classList.remove('go'); pill.textContent = '확인 중…';
    try {
      const r = await room.claimFound(it.id);
      unpop();
      if (r && r.won) await celebrate(it);
      else toast(`아쉬워! ${josa((r && r.winner && r.winner.name) || '다른 친구', '이', '가')} 먼저 찾았어`, 3000);
    } catch (e) {
      console.error(e); unpop(); toast('보내지 못했어요. 인터넷을 확인하고 다시 해 봐요.', 3000);
    } finally { busy = false; tick(); }
  }
  async function celebrate(it) {
    if (celebrated.has(it.id)) return;
    celebrated.add(it.id);
    const code = room.state.chars[it.charKey];
    if (!code) return;
    const hider = (game.hider && game.hider.name) || '';
    try { addChar(code, 'got', { from: hider }); } catch (e) { console.warn(e); }
    await showCaught(code, { text: '내 캐릭터함 "받은"에 들어갔어요' });
  }

  // --- 숨긴 사람에게 확인받기 ---
  async function askHider() {
    if (busy) return;
    if (waitingAppr) {                                         // 창을 닫았어도 아직 답을 기다리는 중
      toast('숨긴 사람이 아직 보고 있어요. 조금만 기다려요');
      if (waitModal && !waitModal.isConnected) document.body.append(waitModal);
      return;
    }
    if (Date.now() < rejectUntil) { toast('조금 더 찾아보고 다시 물어봐요'); return; }
    const cands = unfound();
    if (!cands.length) return;
    if (!cam) { toast('카메라를 켜고 숨긴 자리를 비춘 다음 눌러요'); camOn(); return; }
    const frame = grabFrame(video, 640);                       // 누른 순간 모습
    if (!frame) { toast('카메라가 아직 준비 중이에요'); return; }
    // 쪽지 한 장(3000바이트) 안에 들어가게 작게
    const small = FP.cropCanvas(frame, 120, 160);
    const photo = toSmallJpeg(small, { maxW: 120, quality: 0.6, maxBytes: 2000 });
    let it = cands[0];
    if (cands.length > 1) {
      it = await chooseItem(cands.slice().sort((a, b) => (scores.get(b.id) || 0) - (scores.get(a.id) || 0)));
      if (!it) return;
    }
    waitingAppr = it.id;
    const wait = waitModal = h('div', { class: 'modal', id: 'inWaitModal' },
      h('div', { class: 'card modal-card center' },
        h('h3', {}, '숨긴 사람이 보고 있어요…'),
        h('img', { class: 'in-wait-photo', src: photo, alt: '보낸 사진' }),
        h('p', { class: 'muted' }, `${josa(names.get(it.id), '을', '를')} 찾았는지 물어봤어요. 조금만 기다려요.`),
        h('button', { class: 'btn ghost', onclick: () => wait.remove() }, '닫고 계속 찾기')));
    document.body.append(wait);
    try {
      const r = await room.requestApproval(it.id, photo);
      wait.remove();
      // net.js: ok = 내가 잡음, approved = 숨긴 사람이 ✓ (다른 친구가 먼저였을 수도)
      if (r && (r.ok || r.approved)) {
        const f = r.ok ? ((room.state.found || {})[it.id] || null) : await settled(it.id);
        // 마지막 캐릭터라 게임이 끝나 결과 화면으로 넘어갔어도 축하 + "받은"에 넣기
        if (f && f.by === me) await celebrate(it);
        else if (f && !left) toast(`아쉬워! ${josa(f.name || '다른 친구', '이', '가')} 먼저 찾았어`, 3000);
      } else if (left) {
        // 화면을 떠났으면 조용히
      } else if (r && r.timeout) {
        await ask('답이 없어요', '숨긴 사람이 아직 못 봤나 봐요. 숨긴 사람에게 말로 불러 보고 다시 물어봐요.', { yes: '알았어', no: null });
      } else {
        rejectUntil = Date.now() + REJECT_COOLDOWN_MS;
        await ask('아니래!', '거기가 아니래요. 다시 찾아봐요!', { yes: '다시 찾기', no: null });
      }
    } catch (e) {
      wait.remove(); console.error(e); if (!left) toast('보내지 못했어요. 인터넷을 확인해 주세요.', 3000);
    } finally { waitingAppr = null; waitModal = null; if (!left) tick(); }
  }
  // 먼저 찾은 사람 판정이 확정될 때까지 (최대 6초)
  function settled(itemId) {
    return new Promise((res) => {
      let off = () => {}, t = 0;
      const chk = () => { const f = (room.state.found || {})[itemId]; if (f && f.sure) { off(); clearTimeout(t); res(f); return true; } return false; };
      if (chk()) return;
      off = room.on('state', chk);
      t = setTimeout(() => { off(); res((room.state.found || {})[itemId] || null); }, 6000);
    });
  }
  function chooseItem(cands) {
    return new Promise((res) => {
      const close = (v) => { m.remove(); res(v); };
      const grid = h('div', { class: 'in-pick-grid' });
      for (const it of cands) grid.append(h('button', { class: 'char-card', type: 'button', 'data-id': it.id, onclick: () => close(it) },
        h('span', { class: 'char-thumb' }, thumbOfItem(it, 'char-img')), h('span', { class: 'char-name' }, names.get(it.id))));
      const m = h('div', { class: 'modal', id: 'inChooseModal' }, h('div', { class: 'card modal-card' },
        h('h3', {}, '누구를 찾았어?'), h('p', { class: 'muted small' }, '찾은 캐릭터를 눌러요'), grid,
        h('button', { class: 'btn ghost', onclick: () => close(null) }, '취소')));
      document.body.append(m);
    });
  }

  // --- 방 소식 ---
  offs.push(room.on('state', (st) => {
    if (left) return;
    // 내가 찾은 것으로 확정됐는데 아직 축하 안 한 것 (확인받기 ✓ 등)
    for (const it of items) {
      const f = (st.found || {})[it.id];
      if (f && f.sure && f.by === me && !celebrated.has(it.id) && !busy && waitingAppr !== it.id) celebrate(it);
      if (f && popped && popped.it.id === it.id && f.by !== me && !busy) unpop();
    }
    tick();
  }));
  timer = setInterval(tick, 1000);
  tick();

  return () => {
    left = true;
    clearInterval(timer); clearInterval(cmpTimer);
    unpop();
    if (cam) cam.stop();
    heart.destroy();
    offs.forEach((f) => { try { f(); } catch (e) {} });
    ['inWaitModal', 'inChooseModal'].forEach((id) => { const el = document.getElementById(id); if (el) el.remove(); });
  };
}

// ===================================================================
// 숨긴 사람 폰: 확인 요청 카드 (net.js 의 watch 화면이 쓸 수 있게 내보냄)
// req = room.state.approvals 의 하나 { reqId, itemId, by, name, photo, status }
// ===================================================================
export function approvalCard(room, req, { onDone } = {}) {
  ensureCss();
  const game = room.state.game || {};
  const it = (game.items || []).find((x) => x.id === req.itemId);
  const code = it && room.state.chars[it.charKey];
  let nm = '캐릭터';
  try { if (code) nm = decodeChar(code).name || nm; } catch (e) {}
  const mine = it && it.indoor ? myShotOf(it.indoor.fingerprint) : null;
  const answer = async (ok) => {
    btns.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try { await room.answerApproval(req.reqId, ok); onDone && onDone(ok); }
    catch (e) { toast('보내지 못했어요. 다시 눌러 주세요.'); btns.querySelectorAll('button').forEach((b) => (b.disabled = false)); }
  };
  const btns = h('div', { class: 'row-btns' },
    h('button', { class: 'btn in-no', 'data-ok': '0', onclick: () => answer(false) }, '✗ 아니야'),
    h('button', { class: 'btn in-yes', 'data-ok': '1', onclick: () => answer(true) }, '✓ 맞아!'));
  return h('div', { class: 'card in-appr-card', 'data-req': req.reqId },
    h('h3', {}, `${josa(req.name || '친구', '이', '가')} ${josa(nm, '을', '를')} 찾았대요!`),
    it && it.indoor ? h('p', { class: 'muted small', style: { margin: '2px 0 8px' } }, `숨긴 곳: ${it.indoor.floor} ${it.indoor.room}`) : null,
    h('div', { class: 'in-appr' },
      h('figure', {}, req.photo ? h('img', { src: req.photo, alt: '찾은 사람이 찍은 사진' }) : h('div', { class: 'none' }, '사진 없음'), h('figcaption', {}, '찾은 사람 사진')),
      h('figure', {}, mine ? h('img', { src: mine, alt: '내가 숨긴 자리' }) : h('div', { class: 'none' }, '이 폰에 사진이 없어요'), h('figcaption', {}, '내가 숨긴 자리'))),
    h('p', { class: 'small', style: { margin: '8px 0' } }, '같은 자리면 ✓를 눌러 주세요.'),
    btns);
}
/** 확인 요청을 창으로 띄우기 → Promise<true|false|null(닫음)> */
export function showApprovalModal(room, req) {
  return new Promise((res) => {
    const m = h('div', { class: 'modal', 'data-req': req.reqId });
    const card = approvalCard(room, req, { onDone: (ok) => { m.remove(); res(ok); } });
    card.classList.add('modal-card');
    m.append(card);
    document.body.append(m);
  });
}

export const screens = {
  'hide-indoor': { title: '집 안에 숨기기', render: renderHide },   // params: { mode:'indoor', chars:[기록] }
  'seek-indoor': { title: '집 안에서 찾기', render: renderSeek },   // params: {} (S.room 사용)
};
