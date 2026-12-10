// 야외 모드 화면 일체: 지도에 숨기기(hide-outdoor) · GPS 두근두근 + 카메라로 잡기(seek-outdoor)
// 아이의 위치로 거리·방향은 이 폰 안에서만 계산함.
// 단, 방 규칙 "지켜보기에서 아이 위치 보기"가 켜져 있으면 게임 중에만 약 15초마다 위치를 게임 방으로 보냄(possend.js)
// → 숨긴 사람 폰의 지켜보기 지도에만 보임. 다른 찾는 사람 화면에는 절대 안 그림.
import { S, RULES, h, go, topBar, toast, ask, fmtTime, param, clearHistory } from './core.js?v=8254207-1211002852';
import * as geo from './outdoor-geo.js?v=8254207-1211002852';
import { createHeart, unlockAudio } from './heart.js?v=8254207-1211002852';
import { createVoxelView } from './voxel.js?v=8254207-1211002852';
import { startCamera } from './camera.js?v=8254207-1211002852';
import { thumbOf, addChar, showCaught } from './charbox.js?v=8254207-1211002852';
import { decodeChar } from './codec.js?v=8254207-1211002852';
import { loadLeaflet, makeMap } from './map.js?v=8254207-1211002852';
import { startPosSender } from './possend.js?v=8254207-1211002852';

// ---------- 정해 둔 숫자 (README 표에 없는 것은 "추정") ----------
export const CAM_HFOV_DEG = 50;      // 폰을 세로로 들었을 때 뒤 카메라 화면의 가로 시야(도). 추정
export const FAST_MPS = 2.5;         // 이보다 빠르면 "멈춰서 찾아보자!" (m/s). 추정
export const SLOW_MPS = 1.4;         // 이보다 느려지면 다시 놀이 화면 (m/s). 추정
export const BAD_ACC_M = 30;         // 위치 오차가 이보다 크면 안내
export const LOST_ACC_M = 60;        // 이보다 크면 두근두근을 멈추고 "위치 찾는 중"
export const ZONE_MARGIN_M = 10;     // "돌아와!"는 반지름(200m)을 넘으면 뜨고, r−10m 안으로 들어와야 꺼짐 (경계에서 깜빡임 방지)
export const CAM_OFF_EXTRA_M = 5;    // 카메라는 15m 안에서 켜고 20m 넘어야 끔 (깜빡임 방지)
const DEFAULT_CENTER = { lat: 37.5663, lng: 126.9779 };   // 위치를 못 찾을 때 지도 처음 자리(서울시청)

// 시험용으로 지금 값들을 보여 줌 (개발자 도구 __holo.outdoor.debug)
export const debug = { hide: null, seek: null };

// ---------- 계산 함수 (CONTRACT 8절) ----------
/** 두 점 사이 거리(m). a, b = {lat, lng} */
export function distanceM(a, b) { return geo.distanceM(a, b); }
/** a 에서 b 쪽 방위각(도, 북=0 시계 방향) */
export function bearingDeg(a, b) { return geo.bearingDeg(a, b); }
/** 거리(m) → 두근두근 단계 0~3 (>100m 0 · ≤100 1 · ≤50 2 · ≤15 3) */
export function stageForDistance(m) { return geo.stageFor(m, RULES); }
/** 상대 각도(도, 내가 보는 쪽 기준) → 8방향 말 */
export function dir8(relDeg) { return geo.dir8(relDeg); }
export { headingFromEuler, screenFrac, norm180, destination } from './outdoor-geo.js?v=8254207-1211002852';

// ---------- Leaflet 지도 도구 (map.js 로 옮김. 약속대로 여기서도 내보냄) ----------
export { loadLeaflet };

// 야외 전용 모양(css/outdoor.css) 한 번만 붙이기 → 다 붙으면 끝나는 Promise
let cssP = null;
function ensureCss() {
  if (!cssP && document.getElementById('od-css')) cssP = Promise.resolve();   // index.html 에 이미 있음
  if (!cssP) cssP = new Promise((res) => {
    const l = document.createElement('link');
    l.id = 'od-css'; l.rel = 'stylesheet'; l.href = new URL('../css/outdoor.css?v=8254207-1211002852', import.meta.url).href;
    l.onload = l.onerror = () => res();
    setTimeout(res, 4000);
    document.head.append(l);
  });
  return cssP;
}

// ---------- 작은 도우미 ----------
// 받침 있으면 a, 없으면 b ("뭉치를", "민수가")
function josa(word, a, b) {
  const w = String(word || ''); const c = w.charCodeAt(w.length - 1);
  const has = c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  return w + (has ? a : b);
}
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const show = (el, on) => el && el.classList.toggle('od-off', !on);

// GPS 계속 받기 → 끄기 함수
function watchGps(onFix, onErr) {
  if (!navigator.geolocation) { onErr(new Error('이 폰(주소)에서는 위치를 쓸 수 없어요. https 주소로 열어 주세요.'), 0); return () => {}; }
  const id = navigator.geolocation.watchPosition((p) => {
    const c = p.coords;
    onFix({ lat: c.latitude, lng: c.longitude, acc: Number.isFinite(c.accuracy) ? c.accuracy : 999,
      speed: Number.isFinite(c.speed) ? c.speed : null, gpsHeading: Number.isFinite(c.heading) ? c.heading : null, t: Date.now() });
  }, (e) => {
    const msg = e.code === 1 ? '위치를 허용해 주세요. (주소창 옆 자물쇠 → 위치 허용)'
      : e.code === 3 ? '위치를 찾는 데 오래 걸려요. 하늘이 잘 보이는 곳으로 가 봐요.' : '위치를 찾지 못했어요. 잠깐 기다려 봐요.';
    onErr(new Error(msg), e.code);
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
  return () => navigator.geolocation.clearWatch(id);
}

// 나침반 받기 (안드로이드: deviceorientationabsolute, 아이폰: webkitCompassHeading) → 끄기 함수
export function needsCompassPermission() {
  return typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
}
function watchCompass(onHeading) {
  let gotAbs = false;
  const fromEvent = (e) => {
    if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassHeading >= 0) return e.webkitCompassHeading;
    if (e.type === 'deviceorientationabsolute') { gotAbs = true; return geo.headingFromEuler(e.alpha, e.beta, e.gamma); }
    if (!gotAbs && e.absolute === true) return geo.headingFromEuler(e.alpha, e.beta, e.gamma);
    return null;
  };
  const fn = (e) => { const hd = fromEvent(e); if (hd != null && Number.isFinite(hd)) onHeading(hd); };
  addEventListener('deviceorientationabsolute', fn);
  addEventListener('deviceorientation', fn);
  return () => { removeEventListener('deviceorientationabsolute', fn); removeEventListener('deviceorientation', fn); };
}

// 화면 꺼짐 막기 (되는 폰만)
async function keepAwake() {
  try { if (navigator.wakeLock) return await navigator.wakeLock.request('screen'); } catch (e) {}
  return null;
}

// =====================================================================
// 숨기는 사람: 지도에 숨기기
// params: { mode:'outdoor', chars:[기록] }  → go('lobby', {host:true, draft})
// =====================================================================
async function renderHide(root, params = {}) {
  ensureCss();
  const chars = (params.chars || []).filter((r) => r && r.code);
  if (!chars.length) {
    root.append(topBar('지도에 숨기기'),
      h('div', { class: 'card warn' }, '먼저 숨길 캐릭터를 골라요.'),
      h('button', { class: 'btn hide big-btn', onclick: () => go('pick', { mode: 'outdoor', max: RULES.MAX_ITEMS }, { replace: true }) }, '캐릭터 고르러 가기'));
    return;
  }
  // 뒤로 갔다 와도 숨긴 것이 남게 params 에 보관 (화면 목록이 같은 params 를 기억함)
  const st = params._od || (params._od = { items: [], zone: null, timeMin: RULES.TIME_DEFAULT_MIN, cur: chars[0].key, seq: 0, watchPos: true });
  if (typeof st.watchPos !== 'boolean') st.watchPos = true;
  if (!chars.some((c) => c.key === st.cur)) st.cur = chars[0].key;
  debug.hide = st;
  const R = RULES.OUT_ZONE_R_M;
  const charOf = (key) => chars.find((c) => c.key === key) || chars[0];

  let mapRO = null;
  let L = null, map = null, grid = null, meDot = null, accCircle = null, zoneCircle = null, pendMk = null, dead = false;
  const itemMks = [];
  let me = null, pending = null, zoneMode = false, centered = false;

  // --- 화면 조각 ---
  const pickRow = h('div', { class: 'od-charpick', role: 'list' });
  const mapEl = h('div', { class: 'od-map', id: 'odMap' });
  const gpsEl = h('div', { class: 'od-gps', id: 'odGps' }, '내 위치 찾는 중…');
  const hereBtn = h('button', { class: 'btn hide', id: 'odHere', type: 'button', onclick: () => hideHere() }, '지금 내가 선 곳에 숨기기');
  // 가운데 조준점(+)으로 숨기기 (2026-12-01): 지도를 움직여 화면 가운데 십자를 숨길 곳에 맞춤
  const tapBtn = h('button', { class: 'btn hide', id: 'odTap', type: 'button', onclick: () => map && hideAt(aimPoint()) });
  const aimEl = h('div', { class: 'od-aim', 'aria-hidden': 'true' }, h('i', { class: 'od-aim-h' }), h('i', { class: 'od-aim-v' }), h('i', { class: 'od-aim-dot' }));
  const aimInfo = h('div', { class: 'od-aim-info', id: 'odAimInfo' }, '지도를 움직여 가운데 + 를 숨길 곳에 맞춰요');
  let aimInside = true;
  const zoneBtn = h('button', { class: 'chip-btn', id: 'odZoneBtn', type: 'button', onclick: () => {
    zoneMode = !zoneMode; zoneBtn.classList.toggle('on', zoneMode);
    if (zoneMode) toast('지도에서 놀이 구역의 가운데가 될 곳을 눌러요', 3000);
  } }, '놀이 구역 옮기기');
  const meBtn = h('button', { class: 'chip-btn', type: 'button', onclick: () => { if (map && me) map.setView([me.lat, me.lng], 18); else toast('아직 내 위치를 못 찾았어요'); } }, '내 위치로');
  const timeRow = h('div', { class: 'chips', id: 'odTime' });
  // 방 규칙: 지켜보기에서 아이 위치 보기 (기본 켬)
  const wpBtn = h('button', { class: 'chip-btn', id: 'odWatchPos', type: 'button', onclick: () => { st.watchPos = !st.watchPos; drawWp(); } });
  function drawWp() { wpBtn.textContent = st.watchPos ? '켬' : '끔'; wpBtn.classList.toggle('on', st.watchPos); }
  drawWp();
  const listEl = h('div', { class: 'od-items', id: 'odItems' });
  const doneBtn = h('button', { class: 'btn hide big-btn', id: 'odDone', type: 'button', onclick: () => done() });

  root.append(
    topBar('지도에 숨기기'),
    h('p', { class: 'lead' }, '숨길 캐릭터를 고르고, 지도를 끌어 가운데 + 를 숨길 곳에 맞춰요. 지도를 톡 누르면 그곳이 가운데로 와요.'),
    pickRow, mapEl, aimInfo, gpsEl,
    h('div', { class: 'od-actions' }, hereBtn, tapBtn),
    h('div', { class: 'od-tools' }, meBtn, zoneBtn),
    h('div', { class: 'od-sec-t' }, '제한 시간'), timeRow,
    h('div', { class: 'map-watchpos-row' }, h('span', { class: 'od-sec-t', style: { margin: 0 } }, '지켜보기에서 아이 위치 보기'), wpBtn),
    h('div', { class: 'od-sec-t', id: 'odItemsT' }), listEl,
    h('div', { class: 'card tip small' },
      h('b', {}, '어른이 꼭 확인해 주세요 '), `도로·물가·주차장 근처에는 숨기지 않아요. 점선 동그라미(반지름 ${R}m)가 놀이 구역이에요. `,
      '숨긴 곳과 구역 가운데(처음 선 곳) 좌표는 방 코드를 아는 사람이 12시간 동안 볼 수 있어요. ',
      '"아이 위치 보기"를 켜면 게임 중 아이 위치도 게임 방으로 가요(내 지켜보기 지도에만 그려요).'),
    h('div', { class: 'bottom-bar' }, doneBtn));

  // --- 캐릭터 고르기 줄 ---
  function drawPick() {
    pickRow.innerHTML = '';
    for (const c of chars) {
      const n = st.items.filter((it) => it.charKey === c.key).length;
      const img = h('img', { alt: '' });
      thumbOf(c).then((u) => { if (u) img.src = u; });
      pickRow.append(h('button', { class: 'od-cp' + (c.key === st.cur ? ' on' : ''), type: 'button', role: 'listitem', 'data-key': c.key,
        onclick: () => { st.cur = c.key; drawPick(); drawButtons(); drawPending(); } },
        img, h('span', { class: 'od-cp-name' }, c.name), n ? h('b', { class: 'od-cp-n' }, String(n)) : null));
    }
  }
  // --- 제한 시간 ---
  function drawTime() {
    timeRow.innerHTML = '';
    for (let m = RULES.TIME_MIN_MIN; m <= RULES.TIME_MAX_MIN; m += 10) {
      timeRow.append(h('button', { class: 'chip-btn' + (st.timeMin === m ? ' on' : ''), type: 'button',
        onclick: () => { st.timeMin = m; drawTime(); } }, `${m}분`));
    }
  }
  // --- 버튼 글자 ---
  function drawButtons() {
    const cur = charOf(st.cur), full = st.items.length >= RULES.MAX_ITEMS;
    hereBtn.textContent = `지금 내가 선 곳에 ${josa(cur.name, '을', '를')} 숨기기`;
    hereBtn.disabled = !me || full;
    tapBtn.disabled = !map || full || !aimInside;
    tapBtn.textContent = !map ? '지도를 불러오는 중…' : aimInside ? `+ 자리에 ${josa(cur.name, '을', '를')} 숨기기` : '+ 가 놀이 구역 밖이에요';
    const n = st.items.length;
    doneBtn.disabled = !n;
    doneBtn.textContent = n ? `다 숨겼어! 방 만들기 (${n}개)` : '캐릭터를 숨겨 주세요';
    document.getElementById('odItemsT').textContent = `숨긴 캐릭터 ${n} / ${RULES.MAX_ITEMS}`;
  }
  // --- 숨긴 목록 ---
  function drawList() {
    listEl.innerHTML = '';
    st.items.forEach((it, i) => {
      const c = charOf(it.charKey), img = h('img', { alt: '' });
      thumbOf(c).then((u) => { if (u) img.src = u; });
      const d = st.zone ? Math.round(distanceM(st.zone, it.outdoor)) : null;
      listEl.append(h('div', { class: 'od-item', 'data-id': it.id }, img,
        h('div', { class: 'od-grow' }, h('b', {}, `${i + 1}. ${c.name}`), h('div', { class: 'muted small' }, d != null ? `구역 가운데에서 ${d}m` : '')),
        h('button', { class: 'od-x', type: 'button', 'aria-label': '빼기', onclick: () => removeItem(it) }, '✕')));
    });
    if (!st.items.length) listEl.append(h('p', { class: 'muted small', style: { margin: 0 } }, '아직 숨긴 캐릭터가 없어요.'));
  }
  function redraw() { drawPick(); drawButtons(); drawList(); drawMarkers(); }

  async function removeItem(it) {
    if (!(await ask('이 캐릭터를 뺄까요?', `${charOf(it.charKey).name}을(를) 숨긴 곳에서 빼요.`, { yes: '빼기', no: '그대로' }))) return;
    st.items = st.items.filter((x) => x !== it);
    redraw();
  }

  // --- 숨기기 ---
  function setZone(p) {
    st.zone = { lat: r6(p.lat), lng: r6(p.lng), r: R };
    if (grid) grid.setOrigin(st.zone);           // 격자 기준 = 놀이 구역 가운데
    drawZone(); updateAim();
  }
  function hideAt(p) {
    if (st.items.length >= RULES.MAX_ITEMS) { toast(`한 판에 ${RULES.MAX_ITEMS}개까지만 숨길 수 있어요`); return false; }
    if (!st.zone) setZone(p);
    if (distanceM(st.zone, p) > st.zone.r) { toast('놀이 구역(점선 동그라미) 밖이에요. 안쪽에 숨겨요'); return false; }
    const c = charOf(st.cur);
    st.seq += 1;
    st.items.push({ id: 'i' + st.seq, charKey: c.key, mode: 'outdoor', outdoor: { lat: r6(p.lat), lng: r6(p.lng) } });
    pending = null; drawPending();
    toast(`${josa(c.name, '을', '를')} 숨겼어!`);
    redraw();
    return true;
  }
  async function hideHere() {
    if (!me) { toast('아직 내 위치를 못 찾았어요. 지도를 눌러서 숨겨도 돼요'); return; }
    if (me.acc > BAD_ACC_M && !(await ask('위치가 조금 틀릴 수 있어요', `지금 위치는 ${Math.round(me.acc)}m 정도 틀릴 수 있어요. 그래도 여기에 숨길까요?`, { yes: '숨기기', no: '기다리기' }))) return;
    hideAt(me);
  }
  function done() {
    if (!st.items.length) return;
    const draft = {
      mode: 'outdoor',
      rules: { timeMin: st.timeMin, zone: { lat: st.zone.lat, lng: st.zone.lng, r: R }, watchPos: !!st.watchPos },
      items: st.items.map((it) => ({ id: it.id, charKey: it.charKey, mode: 'outdoor', outdoor: { ...it.outdoor } })),
      chars,
    };
    S.mode = 'outdoor';
    go('lobby', { host: true, draft });
  }

  // --- 지도 그리기 ---
  function pinIcon(c, { pending: pend = false, num = null } = {}) {
    const html = `<div class="od-pin-in"><img alt=""></div>${num != null ? `<span class="od-num">${num}</span>` : ''}`;
    return L.divIcon({ className: 'od-pin' + (pend ? ' pending' : ''), html, iconSize: [44, 54], iconAnchor: [22, 54] });
  }
  function fillThumb(mk, c) {
    const el = mk.getElement && mk.getElement();
    const img = el && el.querySelector('img');
    if (img) thumbOf(c).then((u) => { if (u) img.src = u; });
  }
  function drawZone() {
    if (!map || !st.zone) return;
    if (!zoneCircle) zoneCircle = L.circle([st.zone.lat, st.zone.lng], { radius: R, color: '#ff5a4e', weight: 3, dashArray: '8 8', fillOpacity: 0.06, interactive: false }).addTo(map);
    else zoneCircle.setLatLng([st.zone.lat, st.zone.lng]);
  }
  function drawMarkers() {
    if (!map) return;
    itemMks.splice(0).forEach((m) => m.remove());
    st.items.forEach((it, i) => {
      const c = charOf(it.charKey);
      const mk = L.marker([it.outdoor.lat, it.outdoor.lng], { icon: pinIcon(c, { num: i + 1 }), keyboard: false }).addTo(map);
      mk.on('click', () => removeItem(it));
      fillThumb(mk, c); itemMks.push(mk);
    });
  }
  function drawPending() {
    if (!map) return;
    if (pendMk) { pendMk.remove(); pendMk = null; }
    if (!pending) return;
    const c = charOf(st.cur);
    pendMk = L.marker([pending.lat, pending.lng], { icon: pinIcon(c, { pending: true }), interactive: false, keyboard: false }).addTo(map);
    fillThumb(pendMk, c);
  }
  function drawMe() {
    if (!map || !me) return;
    const ll = [me.lat, me.lng];
    if (!meDot) {
      accCircle = L.circle(ll, { radius: me.acc, color: '#2f5bea', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
      meDot = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 3, fillColor: '#2f5bea', fillOpacity: 1, interactive: false }).addTo(map);
    } else { meDot.setLatLng(ll); accCircle.setLatLng(ll); }
    accCircle.setRadius(Math.min(me.acc, 300));
  }
  function onMapTap(p) {
    if (zoneMode) {
      const bad = st.items.filter((it) => distanceM(p, it.outdoor) > R);
      if (bad.length) { toast(`그러면 숨긴 캐릭터 ${bad.length}개가 구역 밖이 돼요. 다른 곳을 눌러요`, 3000); return; }
      setZone(p); zoneMode = false; zoneBtn.classList.remove('on');
      toast('놀이 구역을 옮겼어요'); redraw(); return;
    }
    if (!st.zone) { setZone(p); toast('여기를 가운데로 놀이 구역을 정했어요'); }
    if (distanceM(st.zone, p) > st.zone.r) { toast('놀이 구역(점선 동그라미) 안을 눌러요'); return; }
    // 누른 곳을 가운데(+)로
    map.setView([p.lat, p.lng], map.getZoom(), { animate: false });
    updateAim();
  }
  // --- 가운데 조준점 ---
  function aimPoint() { const c = map.getCenter(); return { lat: c.lat, lng: c.lng }; }
  const COMPASS8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  function updateAim() {
    if (!map) return;
    const c = aimPoint();
    aimInside = !st.zone || distanceM(st.zone, c) <= st.zone.r;
    aimEl.classList.toggle('out', !aimInside);
    aimInfo.classList.toggle('bad', !aimInside);
    if (!st.zone) aimInfo.textContent = '+ 자리에 처음 숨기면 그곳이 놀이 구역 가운데가 돼요';
    else {
      const d = Math.round(distanceM(st.zone, c));
      const dir = d < 2 ? '' : COMPASS8[Math.round(geo.bearingDeg(st.zone, c) / 45) % 8] + '쪽 ';
      aimInfo.textContent = aimInside ? `+ 자리: 구역 가운데에서 ${dir}${d}m` : `+ 자리가 놀이 구역 밖이에요 (가운데에서 ${d}m). 동그라미 안으로 옮겨요`;
    }
    drawButtons();
  }

  // --- 처음 그리기 ---
  drawTime(); redraw();

  // GPS
  const stopGps = watchGps((fix) => {
    if (dead) return;
    me = fix;
    gpsEl.className = 'od-gps' + (fix.acc > BAD_ACC_M ? ' bad' : '');
    gpsEl.textContent = fix.acc > BAD_ACC_M
      ? `위치가 ${Math.round(fix.acc)}m 정도 틀릴 수 있어요. 하늘이 잘 보이는 곳에서 잠깐 기다려요.`
      : `내 위치를 찾았어요 (오차 약 ${Math.round(fix.acc)}m)`;
    if (!st.zone && !st.items.length && fix.acc <= LOST_ACC_M) setZone(fix);     // 처음 선 곳 = 구역 가운데
    drawMe(); drawButtons();
    if (map && !centered) { centered = true; map.setView([fix.lat, fix.lng], 17); }
  }, (err, code) => {
    if (dead) return;
    gpsEl.className = 'od-gps bad';
    gpsEl.textContent = err.message + (code === 1 || !me ? ' 지도를 눌러서 숨길 수도 있어요.' : '');
  });

  // 지도 (못 불러와도 "지금 선 곳에 숨기기"는 됨)
  try {
    L = await loadLeaflet();
    await ensureCss();
    if (dead) return stopGps;
    const c0 = st.zone || (st.items[0] && st.items[0].outdoor) || me || DEFAULT_CENTER;
    ({ map, grid } = makeMap(L, mapEl, { center: c0, zoom: st.zone || me ? 17 : 16, origin: st.zone || c0 }));
    map.on('click', (e) => onMapTap({ lat: e.latlng.lat, lng: e.latlng.lng }));
    map.on('move', updateAim);
    mapEl.append(aimEl);                          // 가운데 + (누르기는 지도로 통과)
    centered = !!(st.zone || st.items.length || me);
    drawZone(); drawMe(); drawMarkers(); drawPending(); updateAim();
    // 지도 칸 크기가 바뀌면(모양 파일이 늦게 붙는 등) 다시 맞춤
    if (typeof ResizeObserver !== 'undefined') { mapRO = new ResizeObserver(() => map && map.invalidateSize()); mapRO.observe(mapEl); }
    setTimeout(() => map && map.invalidateSize(), 60);
    debug.hideMap = map;
  } catch (e) {
    mapEl.classList.add('od-map-fail');
    mapEl.textContent = e.message + ' 지금은 [지금 내가 선 곳에 숨기기]로 숨겨요.';
  }

  return () => {
    dead = true; stopGps();
    if (mapRO) mapRO.disconnect();
    if (grid) { grid.destroy(); grid = null; }
    if (map) { map.remove(); map = null; }
    debug.hideMap = null;
  };
}

// =====================================================================
// 찾는 사람: 두근두근 다가가서 카메라로 잡기 (S.room 사용)
// =====================================================================
// 블록 화살표 (토마토 블록 + 남색 테두리)
const ARROW_SVG = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M50 5 L88 56 H64 V91 H36 V56 H12 Z" fill="#ff5a4e" stroke="#1f2a5a" stroke-width="5" stroke-linejoin="round"/><rect x="44" y="64" width="12" height="5" rx="1" fill="#fff" opacity=".55"/></svg>';

function renderSeek(root) {
  ensureCss();
  const room = S.room;
  const game = room && room.state && room.state.game;
  if (!game) {
    root.append(topBar('야외에서 찾기', { onBack: () => go('home') }),
      h('div', { class: 'card warn' }, '게임 방에 들어가 있지 않아요. 처음 화면에서 [찾는 사람]으로 들어와요.'),
      h('button', { class: 'btn seek big-btn', onclick: () => go('home') }, '처음으로'));
    return;
  }
  clearHistory();
  S.mode = 'outdoor';
  const items = (game.items || []).filter((it) => it && it.outdoor && Number.isFinite(it.outdoor.lat));
  const zone = game.rules && game.rules.zone && Number.isFinite(game.rules.zone.lat) ? game.rules.zone : null;
  const speedCheck = param('odSpeed', 'on') !== 'off';      // 시험용: ?odSpeed=off 면 빠르기 검사 안 함
  const mine = new Set();                                    // 내가 잡기를 시도한 아이템 (판정 기다리는 동안 다시 안 나오게)

  let me = null, gpsErr = '', heading = null, headingSrc = null, compassAt = 0;
  let target = null, outFlag = false, fast = false, slowSince = 0, catching = false, finished = false, dead = false;
  let cam = null, wake = null, rafQ = 0, zoneModal = null;
  const meter = geo.makeSpeedMeter({ fastMps: FAST_MPS });

  // --- 화면 조각 ---
  const leftEl = h('span', { id: 'odLeft' });
  const timeEl = h('span', { class: 'time', id: 'odTimeLeft' }, '--:--');
  const arrowEl = h('div', { class: 'od-arrow od-off', id: 'odArrow', html: ARROW_SVG });
  const heartBox = h('div', { id: 'odHeart' });
  const dirEl = h('div', { class: 'od-dir', id: 'odDir' });
  const radar = h('div', { class: 'od-radar st-0', id: 'odRadar' }, arrowEl, heartBox, dirEl);
  const hintEl = h('div', { class: 'card tip small od-hint', id: 'odHint' });
  const compassBtn = h('button', { class: 'btn ghost small', id: 'odCompassBtn', type: 'button', onclick: () => askCompass() }, '나침반 켜기');
  const mapBtn = h('button', { class: 'btn ghost small', id: 'odMapBtn', type: 'button', onclick: () => showZoneMap() }, '놀이 구역 보기');
  const outEl = h('div', { class: 'block-overlay od-off', id: 'odOut', role: 'alert' },
    h('h2', {}, '돌아와!'),
    h('p', {}, '놀이 구역 밖이에요. 왔던 쪽으로 돌아가요.'), h('p', { class: 'od-back-dir' }));
  const fastEl = h('div', { class: 'block-overlay od-fast od-off', id: 'odFast', role: 'alert' },
    h('h2', {}, '멈춰서 찾아보자!'),
    h('p', {}, '뛰면 넘어질 수 있어요. 천천히 걸으면 다시 보여요.'));
  const heart = createHeart(heartBox, { size: 150, controls: true });

  // 찾기 전에 준비: 카메라·나침반 허용을 처음에 한 번에 받아 둠 (걷다가 15m 안에서 허용 창이 갑자기 뜨지 않게)
  const readyKey = 'holocube.od.ready.' + (room.code || '');
  let readyDone = false;
  try { readyDone = sessionStorage.getItem(readyKey) === '1'; } catch (e) {}
  const readyBtn = h('button', { class: 'btn seek', id: 'odReadyBtn', type: 'button', onclick: () => getReady() }, '준비! 허용하기');
  const watchOn = !!(game.rules && game.rules.watchPos === true);
  const readyEl = readyDone ? null : h('div', { class: 'card tip small od-ready', id: 'odReady' },
    h('b', {}, '찾기 전에 준비! '), '카메라·위치·나침반을 허용해 주세요. '
      + (watchOn ? '게임 중에는 내 위치가 숨긴 사람(어른) 폰 지도에만 보여요.' : '위치는 이 폰 안에서만 써요.'),
    h('div', { style: { marginTop: '8px' } }, readyBtn));
  async function getReady() {
    readyBtn.disabled = true;
    try { unlockAudio(); } catch (e) {}
    const pCompass = needsCompassPermission() ? askCompass() : Promise.resolve();   // 아이폰: 누른 순간에 바로 요청해야 함
    let camErr = null;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('이 폰(주소)에서는 카메라를 쓸 수 없어요. https 주소로 열어 주세요.');
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
      s.getTracks().forEach((t) => t.stop());                                     // 허용만 받고 바로 끔
    } catch (e) { camErr = e && e.name === 'NotAllowedError' ? '카메라를 허용해 주세요. (주소창 옆 자물쇠 → 카메라 허용)' : (e.message || '카메라를 켜지 못했어요'); }
    await pCompass;
    if (dead) return;
    try { sessionStorage.setItem(readyKey, '1'); } catch (e) {}
    if (readyEl) readyEl.remove();
    toast(camErr ? camErr + ' 그래도 캐릭터를 톡! 누르면 잡을 수 있어요.' : '준비 끝! 두근두근을 따라가 봐요', 3500);
  }

  root.append(
    topBar('야외에서 찾기', { onBack: () => leave() }),
    h('div', { class: 'status-bar' }, leftEl, timeEl),
    readyEl, radar, hintEl,
    h('div', { class: 'row-btns' }, needsCompassPermission() ? compassBtn : null, mapBtn),
    h('p', { class: 'muted small center', id: 'odPrivacy', style: { margin: 0 } }, watchOn
      ? '게임 중에는 내 위치가 숨긴 사람(어른) 폰 지도에만 보여요. 친구들 폰에는 안 보여요.'
      : '내 위치는 이 폰 안에서만 써요. 아무 데도 보내지 않아요.'),
    outEl, fastEl);

  const isFound = (it) => !!(room.state.found && room.state.found[it.id]) || mine.has(it.id);
  const charCode = (it) => room.state.chars && room.state.chars[it.charKey];

  // --- 끝 ---
  function finish(msg) {
    if (finished) return; finished = true;
    if (msg) toast(msg, 3000);
    setTimeout(() => go('result', {}, { replace: true }), 0);
  }
  async function leave() {
    if (!(await ask('그만 찾을까요?', '게임 방에서 나가요.', { yes: '나가기', no: '계속 찾기' }))) return;
    try { room.close && room.close(); } catch (e) {}
    S.room = null; go('home', {}, { replace: true });
  }

  // --- 남은 시간 ---
  function tickTime() {
    const s = room.state;
    if (s.ended) return finish();
    if (s.endsAt) {
      const left = s.endsAt - (room.serverNow ? room.serverNow() : Date.now());
      timeEl.textContent = fmtTime(left);
      timeEl.classList.toggle('low', left < 60000);
      if (left <= 0) return finish('시간 끝!');
    }
    if (cam) cam.pill.textContent = `남은 ${leftEl.dataset.n || 0} · ${timeEl.textContent}`;
  }

  // --- 매번 다시 계산 (위치·상태가 바뀔 때) ---
  function update() {
    if (dead || finished) return;
    const s = room.state;
    if (s.ended) return finish();
    const left = items.filter((it) => !isFound(it));
    leftEl.textContent = `남은 캐릭터 ${left.length}`; leftEl.dataset.n = left.length;
    let hint = gpsErr;
    if (!left.length) {
      setStage(0, '다 찾았어!'); dirEl.textContent = '모두 찾았어요. 끝날 때까지 기다려요.';
      if (!catching) closeCam(); show(arrowEl, false); hintEl.textContent = ''; save(); return;
    }
    if (!s.startedAt) { setStage(0, '기다려요'); dirEl.textContent = '숨긴 사람이 [시작!]을 누르면 시작해요.'; }
    if (!me) { setStage(0, '위치 찾는 중…'); dirEl.textContent = gpsErr ? '' : '하늘이 보이는 곳에서 잠깐 기다려요.'; hintEl.textContent = hint; show(arrowEl, false); save(); return; }
    if (me.acc > BAD_ACC_M) hint = `위치가 ${Math.round(me.acc)}m 정도 틀릴 수 있어요. 하늘이 잘 보이는 곳에 잠깐 서 있어 봐요.`;
    hintEl.textContent = hint;
    // 놀이 구역 밖?
    if (zone) {
      const dz = distanceM(me, zone);
      if (!outFlag && dz > zone.r) outFlag = true;
      else if (outFlag && dz <= zone.r - ZONE_MARGIN_M) outFlag = false;
      drawBack();
    }
    show(outEl, outFlag);
    show(fastEl, fast && !outFlag);
    if (outFlag || fast) { setStage(0, outFlag ? '돌아와!' : '멈춰!'); closeCam(); show(arrowEl, false); save(); return; }
    if (me.acc > LOST_ACC_M) { setStage(0, '위치 찾는 중…'); dirEl.textContent = ''; closeCam(); show(arrowEl, false); save(); return; }
    if (!s.startedAt) { save(); return; }
    // 가장 가까운 안 찾은 캐릭터
    let best = null;
    for (const it of left) { const d = distanceM(me, it.outdoor); if (!best || d < best.d) best = { it, d }; }
    best.brg = bearingDeg(me, best.it.outdoor);
    target = best;
    const stage = stageForDistance(best.d);
    const wantCam = cam ? best.d <= RULES.OUT_STAGE3_M + CAM_OFF_EXTRA_M : stage === 3;
    setStage(wantCam ? 3 : stage, stage === 0 && !wantCam ? '아직 멀어요' : null);
    if (wantCam) openCam(); else if (!catching) closeCam();   // 잡는 중·잡았다! 창이 떠 있는 동안은 카메라를 그대로 둠 (홀로그램 무대 뒤 배경)
    drawDir();
    save();
  }
  function setStage(stage, text) {
    if (heart.stage !== stage || heart.level === 0) heart.setStage(stage);
    heart.setText(text == null ? null : text);
    radar.className = 'od-radar st-' + stage;
  }

  // "돌아와!" 화면의 가운데 방향 (GPS 가 올 때 + 폰을 돌릴 때 둘 다)
  function drawBack() {
    if (!outFlag || !zone || !me) return;
    outEl.querySelector('.od-back-dir').textContent = heading != null ? `가운데는 ${dir8(bearingDeg(me, zone) - heading)} 쪽이야` : '';
  }
  // --- 방향 (화살표·글자·카메라 속 위치) ---
  function drawDir() {
    drawBack();
    if (!target || !me || outFlag || fast) return;
    const near = target.d <= RULES.OUT_ARROW_M;
    const rel = heading != null ? geo.norm180(target.brg - heading) : null;
    if (!near) {
      show(arrowEl, false);
      dirEl.textContent = stageForDistance(target.d) >= 1 ? '가까워지고 있어! 이리저리 걸어 봐요' : '놀이 구역 안을 걸어 다녀 봐요';
    } else if (rel == null) {
      show(arrowEl, false);
      dirEl.textContent = needsCompassPermission() ? '[나침반 켜기]를 누르면 방향이 나와요' : '몇 걸음 걸으면 방향이 나와요';
    } else {
      show(arrowEl, true);
      arrowEl.style.transform = `rotate(${Math.round(rel / 45) * 45}deg)`;   // README: 대략 8방향 (45도씩)
      dirEl.textContent = `${dir8(rel)} 어딘가에 있어!`;
    }
    if (cam && !catching) placeChar(rel);                   // 잡는 중에는 카메라 속 캐릭터를 다음 목표로 바꾸지 않음
  }
  function queueDir() { if (!rafQ) rafQ = requestAnimationFrame(() => { rafQ = 0; drawDir(); save(); }); }

  // --- 카메라 + 캐릭터 겹치기 ---
  function openCam() {
    if (cam || !target) return;
    const video = h('video', { class: 'cam-video', playsinline: true, muted: true, autoplay: true });
    const cv = h('canvas', { class: 'od-char', id: 'odChar' });
    const ring = h('div', { class: 'od-ring' });
    const edgeL = h('div', { class: 'od-edge left od-off' }, '← 왼쪽으로 돌려 봐');
    const edgeR = h('div', { class: 'od-edge right od-off' }, '오른쪽으로 돌려 봐 →');
    const pill = h('span', { class: 'pill' });
    const stagePill = h('span', { class: 'pill', style: { color: 'var(--heart)' } }, '콩닥콩닥!');
    const msg = h('div', { class: 'od-cam-msg' }, '폰을 들고 천천히 돌려 봐요. 캐릭터가 보이면 톡!');
    const catchBtn = h('button', { class: 'btn seek od-catch', id: 'odCatch', type: 'button', onclick: (e) => { e.stopPropagation(); tryCatch(null); } }, '톡! 잡기');
    const wrap = h('div', { class: 'cam-wrap full od-cam', id: 'odCam' }, video, ring, cv, edgeL, edgeR,
      h('div', { class: 'cam-ui top' }, pill, stagePill),
      h('div', { class: 'cam-ui bottom' }, msg, catchBtn));
    wrap.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) tryCatch(e); });
    root.append(wrap);
    cam = { wrap, video, cv, ring, edgeL, edgeR, pill, msg, itemId: null, view: null, handle: null, visible: false, closed: false };
    setCamChar(target.it);
    tickTime();
    const me2 = cam;
    startCamera(video, { facing: 'environment' }).then((hd) => {
      if (me2.closed) { hd.stop(); return; }
      me2.handle = hd;
      save();
    }).catch((e) => {
      if (me2.closed) return;
      wrap.classList.add('od-nocam');
      msg.textContent = e.message + ' 그래도 캐릭터를 톡! 누르면 잡을 수 있어요.';
    });
    save();
  }
  function setCamChar(it) {
    if (!cam || cam.itemId === it.id) return;
    cam.itemId = it.id;
    const code = charCode(it);
    let doc = null;
    try { doc = code ? decodeChar(code) : null; } catch (e) { doc = null; }
    if (cam.view) { cam.view.destroy(); cam.view = null; }
    if (doc) cam.view = createVoxelView(cam.cv, doc, { spin: false, yaw: 0, bob: true, motion: true, elev: 8 }).start();
    else cam.msg.textContent = '캐릭터 그림을 받는 중이에요. 그래도 톡! 누르면 잡을 수 있어요.';
  }
  function closeCam() {
    if (!cam) return;
    cam.closed = true;
    try { cam.view && cam.view.destroy(); } catch (e) {}
    try { cam.handle && cam.handle.stop(); } catch (e) {}
    cam.wrap.remove(); cam = null;
    save();
  }
  // 캐릭터 방위와 폰 방향 차이 → 화면 속 가로 위치
  function placeChar(rel) {
    if (!cam || !target) return;
    if (cam.itemId !== target.it.id) setCamChar(target.it);
    const f = rel == null ? 0.5 : geo.screenFrac(rel, CAM_HFOV_DEG);   // 나침반이 없으면 가운데
    const size = geo.charScale(target.d, RULES.OUT_STAGE3_M) * 100;
    for (const el of [cam.cv, cam.ring]) { el.style.left = (f * 100).toFixed(1) + '%'; }
    cam.cv.style.width = size.toFixed(1) + '%'; cam.ring.style.width = (size * 1.15).toFixed(1) + '%';
    cam.visible = f > -0.12 && f < 1.12;
    show(cam.edgeL, f < -0.05); show(cam.edgeR, f > 1.05);
    cam.cv.style.visibility = cam.visible ? 'visible' : 'hidden';
    cam.ring.style.visibility = cam.visible ? 'visible' : 'hidden';
  }
  function missMark(x, y, text) {
    if (!cam) return;
    const b = cam.wrap.getBoundingClientRect();
    const m = h('div', { class: 'od-miss', style: { left: (x - b.left) + 'px', top: (y - b.top) + 'px' } }, text);
    cam.wrap.append(m); setTimeout(() => m.remove(), 800);
  }
  // 톡! (e 가 있으면 누른 자리에 캐릭터가 있는지 봄, 없으면 [톡! 잡기] 버튼)
  function tryCatch(e) {
    if (!cam || !target || catching) return;
    if (!cam.visible) { toast('캐릭터가 화면에 없어요. 폰을 천천히 돌려 봐요'); return; }
    if (e) {
      // 그림 네모 + 손가락 여유(pad) 밖이면 바로 빗나감. 안이면 voxel.isHit 가 pad 안에 그려진 칸이 있는지 봄
      const b = cam.cv.getBoundingClientRect(), pad = 18;
      const inBox = e.clientX >= b.left - pad && e.clientX <= b.right + pad && e.clientY >= b.top - pad && e.clientY <= b.bottom + pad;
      const hit = inBox && (cam.view ? cam.view.isHit(e.clientX, e.clientY, pad) : true);
      if (!hit) { missMark(e.clientX, e.clientY, '빗나갔어!'); return; }
    }
    doCatch(target.it);
  }
  async function doCatch(it) {
    catching = true;
    if (cam) cam.msg.textContent = '확인 중…';
    let res = null;
    try {
      if (typeof room.claimFound !== 'function') throw new Error('게임 방이 준비되지 않았어요');
      res = await room.claimFound(it.id);
    } catch (e) {
      console.warn('claimFound 실패', e);
      catching = false;
      if (cam) cam.msg.textContent = '';
      toast('잡았다는 소식을 못 보냈어요. 다시 톡! 해 봐요', 3000);
      return;
    }
    if (dead) return;
    mine.add(it.id);
    if (res && res.won) {
      const code = charCode(it);
      if (code) {
        try { addChar(code, 'got', { from: game.hider && game.hider.name }); } catch (e) { console.warn(e); }
        // 홀로그램 순간: 카메라 화면을 켠 채로 둘레가 어두워지며 무대가 열림 → 창을 닫으면 카메라를 끔
        if (cam) cam.wrap.classList.add('od-caught');
        await showCaught(code, { title: '잡았다!' });
        closeCam();
      } else { closeCam(); toast('잡았다!'); }
    } else {
      closeCam();
      const who = res && res.winner && res.winner.name ? res.winner.name : '다른 친구';
      toast(`앗, ${josa(who, '이', '가')} 먼저 찾았어!`, 3000);
    }
    catching = false;
    update();
  }

  // --- 나침반 ---
  async function askCompass() {
    try {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r === 'granted') { toast('나침반을 켰어요'); compassBtn.remove(); }
      else toast('나침반(동작과 방향)을 허용해 주세요');
    } catch (e) { toast('나침반을 켜지 못했어요'); }
  }
  const stopCompass = watchCompass((hd) => {
    heading = headingSrc === 'compass' ? geo.smoothAngle(heading, hd, 0.3) : hd;
    headingSrc = 'compass'; compassAt = Date.now();
    if (compassBtn.isConnected) compassBtn.remove();
    queueDir();
  });

  // --- 놀이 구역 지도 (숨긴 곳은 안 보여 줌) ---
  async function showZoneMap() {
    // 구역 정보가 없으면 열지 않음 (아이 위치 근처 지도 조각을 바깥 지도 서버에 요청하지 않게)
    if (!zone) { toast('놀이 구역 정보가 없어요. 숨긴 사람에게 물어봐요'); return; }
    let L;
    try { L = await loadLeaflet(); } catch (e) { toast(e.message, 3000); return; }
    if (dead || zoneModal) return;
    const box = h('div', { class: 'od-map small' });
    let map = null;
    const close = () => { if (map) map.remove(); zoneModal && zoneModal.remove(); zoneModal = null; };
    zoneModal = h('div', { class: 'modal', onclick: (e) => { if (e.target === zoneModal) close(); } },
      h('div', { class: 'card modal-card' }, h('h3', {}, '놀이 구역'),
        h('p', { class: 'muted small' }, '점선 동그라미 안에서 놀아요. 숨긴 곳은 지도에 안 나와요!'), box,
        h('button', { class: 'btn', onclick: close }, '닫기')));
    document.body.append(zoneModal);
    map = makeMap(L, box, { center: zone, zoom: 16, grid: false }).map;
    if (zone) {
      const zc = L.circle([zone.lat, zone.lng], { radius: zone.r, color: '#ff5a4e', weight: 3, dashArray: '8 8', fillOpacity: 0.06 }).addTo(map);
      map.fitBounds(zc.getBounds(), { padding: [12, 12] });
    }
    if (me) L.circleMarker([me.lat, me.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#2f5bea', fillOpacity: 1 }).addTo(map);
    setTimeout(() => map && map.invalidateSize(), 60);
  }

  // 시험용 값
  function save() {
    debug.seek = { dist: target ? Math.round(target.d * 10) / 10 : null, stage: heart.stage, target: target ? target.it.id : null,
      heading, headingSrc, rel: target && heading != null ? Math.round(geo.norm180(target.brg - heading)) : null,
      cam: !!cam, camReal: !!(cam && cam.handle), camVisible: !!(cam && cam.visible), out: outFlag, fast, speed: Math.round(meter.value * 100) / 100,
      acc: me ? me.acc : null, left: items.filter((it) => !isFound(it)).length, label: heartBox.querySelector('.heart-label')?.textContent || '',
      dir: dirEl.textContent, arrow: !arrowEl.classList.contains('od-off') };
  }

  // --- GPS ---
  const stopGps = watchGps((fix) => {
    if (dead) return;
    gpsErr = '';
    me = fix;
    // 빠르기
    if (speedCheck) {
      const v = meter.push(fix);
      if (v != null) {
        if (v > FAST_MPS) { fast = true; slowSince = 0; }
        else if (fast && v < SLOW_MPS) { if (!slowSince) slowSince = Date.now(); if (Date.now() - slowSince > 2500) fast = false; }
      }
    }
    // 나침반이 없을 때는 걷는 방향(GPS)을 대신 씀
    if (Date.now() - compassAt > 5000 && fix.gpsHeading != null && (fix.speed || 0) > 0.7) { heading = fix.gpsHeading; headingSrc = 'gps'; }
    update();
    if (posSender) posSender.poke();
  }, (err) => { if (dead) return; gpsErr = err.message; update(); });

  // 지켜보기용 위치 보내기 (방 규칙이 켜졌을 때만. 게임 끝·나가기·화면 꺼짐이면 저절로 멈춤)
  const posSender = watchOn && typeof room.send === 'function' ? startPosSender(room, () => me, { myId: S.playerId }) : null;
  debug.pos = posSender ? posSender.debug : null;
  const offState = room.on ? room.on('state', () => update()) : null;
  const timer = setInterval(() => {
    tickTime();
    // 빨리 뛴 뒤 GPS 가 한동안 안 오면(멈춰 서 있으면 안 오는 폰도 있음) 다시 놀이 화면으로
    if (fast && me && Date.now() - me.t > 6000) { fast = false; update(); }
  }, 500);
  // 화면 꺼짐 막기: 폰을 잠갔다 켜거나 다른 앱에 갔다 오면 브라우저가 풀어 버리므로 돌아올 때마다 다시 요청
  const awake = () => keepAwake().then((w) => {
    if (dead) { try { w && w.release(); } catch (e) {} return; }
    try { wake && wake !== w && wake.release(); } catch (e) {}
    wake = w;
  });
  const onVisible = () => { if (!dead && document.visibilityState === 'visible') awake(); };
  document.addEventListener('visibilitychange', onVisible);
  awake();
  tickTime(); update();

  return () => {
    dead = true;
    document.removeEventListener('visibilitychange', onVisible);
    stopGps(); stopCompass(); clearInterval(timer); cancelAnimationFrame(rafQ);
    if (posSender) posSender.stop();
    if (typeof offState === 'function') offState();
    closeCam(); heart.destroy();
    if (zoneModal) { zoneModal.remove(); zoneModal = null; }
    try { wake && wake.release(); } catch (e) {}
  };
}

export const screens = {
  'hide-outdoor': { title: '지도에 숨기기', render: renderHide },   // params: { mode:'outdoor', chars:[기록] }
  'seek-outdoor': { title: '야외에서 찾기', render: renderSeek },   // params: {} (S.room 사용)
};
