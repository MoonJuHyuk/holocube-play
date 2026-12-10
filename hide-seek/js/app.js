// 앱 시작점: 화면들을 모아 등록하고, 첫 화면(별명·역할)과 모드 고르기 화면을 그림
import { S, RULES, h, go, back, toast, setNick, registerScreens, clearHistory, param, holoStage, reducedMotion } from './core.js?v=8254207-1211002852';
import * as core from './core.js?v=8254207-1211002852';
import * as codec from './codec.js?v=8254207-1211002852';
import * as voxel from './voxel.js?v=8254207-1211002852';
import * as heart from './heart.js?v=8254207-1211002852';
import * as charbox from './charbox.js?v=8254207-1211002852';
import * as camera from './camera.js?v=8254207-1211002852';
import * as net from './net.js?v=8254207-1211002852';
import * as outdoor from './outdoor.js?v=8254207-1211002852';
import * as indoor from './indoor.js?v=8254207-1211002852';
import * as map from './map.js?v=8254207-1211002852';
import * as possend from './possend.js?v=8254207-1211002852';
import * as give from './give.js?v=8254207-1211002852';
import * as cube from './cube.js?v=8254207-1211002852';

// 참가 링크(index.html#join=CODE) 읽기
function readJoinHash() {
  const m = /join=([A-Za-z0-9]{4,8})/.exec(location.hash || '');
  return m ? m[1].toUpperCase() : null;
}
// 친구에게 받기 링크(index.html#get=CODE) 읽기 — 폰 기본 카메라로 QR 을 찍어 들어온 경우
function readGetHash() {
  const m = /get=([A-Za-z0-9]{4,8})/.exec(location.hash || '');
  return m ? m[1].toUpperCase() : null;
}
// 읽은 #get= 은 주소에서 지움 (새로 고침해도 다시 받지 않게)
function clearHash() { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 무시 */ } }

// ---------- 첫 화면: 별명 + 숨기는 사람/찾는 사람 ----------
function renderHome(root) {
  clearHistory();
  const code = S.joinCode;
  const nick = h('input', { id: 'nick', class: 'input big-input', type: 'text', maxlength: 10, placeholder: '예: 민수',
    value: S.nick, autocomplete: 'nickname', enterkeyhint: 'done' });
  const need = () => {
    const v = nick.value.trim();
    if (!v) { toast('별명을 먼저 적어 주세요'); nick.focus(); nick.classList.add('shake'); setTimeout(() => nick.classList.remove('shake'), 500); return false; }
    setNick(v); return true;
  };
  const hideBtn = h('button', { id: 'btnHide', class: 'role-card hide', type: 'button', onclick: () => {
    if (!need()) return; S.role = 'hide'; go('mode'); } },
    h('span', { class: 'role-t' }, '숨기는 사람'), h('span', { class: 'role-d' }, '캐릭터를 숨기고 방을 만들어요'));
  const seekBtn = h('button', { id: 'btnSeek', class: 'role-card seek', type: 'button', onclick: () => {
    if (!need()) return; S.role = 'seek'; go('join', { code: S.joinCode }); } },
    h('span', { class: 'role-t' }, '찾는 사람'), h('span', { class: 'role-d' }, '방 코드를 넣고 찾으러 가요'));

  // 하던 게임으로 돌아가기 (새로 고침·화면 꺼짐 뒤에도 숨긴 사람·찾는 사람 모두)
  const last = !code && net.lastRoom ? net.lastRoom() : null;
  let resuming = false;
  const resumeBtn = last ? h('button', { id: 'btnResume', class: 'btn ghost big-btn', type: 'button', onclick: async () => {
    if (resuming || !need()) return;
    resuming = true; resumeBtn.disabled = true; resumeBtn.textContent = '방에 들어가는 중…';
    try { await net.resumeRoom(last.code); }
    catch (e) { toast('들어가지 못했어요: ' + e.message, 3500); resuming = false; resumeBtn.disabled = false; resumeBtn.textContent = `하던 게임으로 돌아가기 (${last.code})`; }
  } }, `하던 게임으로 돌아가기 (${last.code})`) : null;

  // 홀로그램 순간 (1): 가운데 무대에 내 캐릭터함의 캐릭터가 몇 초마다 번갈아 3D로 돌며 나옴
  const stageCv = h('canvas', { class: 'holo-char', id: 'homeStageChar', 'aria-hidden': 'true' });
  const sayWho = h('span', { class: 'who' });
  const say = h('p', { class: 'home-say' }, sayWho, h('span', { class: 'say-t' }));
  const drawSay = () => {
    const v = nick.value.trim();
    say.lastChild.textContent = v ? `${v}, 오늘은 누가 숨길까?` : '오늘은 누가 숨길까?';
  };
  drawSay();
  nick.addEventListener('input', drawSay);

  root.append(
    h('header', { class: 'hero' },
      h('h1', {}, '캐릭터 숨바꼭질'),
      h('p', {}, '두근두근 신호를 따라가서 카메라로 찾아 잡아요!')),
    h('div', { class: 'home-stage-wrap' }, holoStage(stageCv, 'home-stage'), say),
    code ? h('div', { class: 'card join-note' }, '방 ', h('b', { class: 'code-inline' }, code), ' 에 초대받았어요. 별명을 적고 [찾는 사람]을 눌러요.') : null,
    h('label', { class: 'field' }, h('span', {}, '내 별명'), nick),
    h('div', { class: 'role-cards' + (code ? ' invited' : '') }, hideBtn, seekBtn),
    resumeBtn,
    h('div', { class: 'row-btns home-links' },
      h('button', { id: 'btnBox', class: 'btn ghost', onclick: () => go('box') }, '내 캐릭터함'),
      h('a', { class: 'btn ghost', href: '../character-maker/index.html' }, '캐릭터 공방')),
    h('p', { class: 'muted small' }, '야외 게임 중 아이 위치는 숨긴 사람(어른) 폰 지도에만 보여요(방 규칙에서 끌 수 있어요). 방 코드를 아는 사람만 들어와요.'));
  nick.addEventListener('keydown', (e) => { if (e.key === 'Enter') nick.blur(); });

  // 무대 캐릭터: 내가 만든 · 받은 캐릭터 먼저, 없으면 기본 캐릭터
  let view = null, timer = 0, dead = false, idx = 0, list = [];
  const still = reducedMotion();
  const show = () => {
    if (dead || !list.length) return;
    const rec = list[idx % list.length]; idx++;
    sayWho.textContent = list.length > 1 || rec.src !== 'basic' ? `${charbox.SRC_LABEL[rec.src] || ''} 캐릭터 · ${rec.name}` : rec.name;
    let doc = null;
    try { doc = rec.doc; } catch (e) { doc = null; }
    if (!doc) return;
    if (!view) { view = voxel.createVoxelView(stageCv, doc, still ? { spin: false, yaw: -0.5, motion: false, zoom: 0.8 } : { spin: true, spinPeriod: 4.5, bob: true, zoom: 0.8 }).start(); return; }
    if (still) { view.setChar(doc); return; }
    stageCv.classList.add('swap');                       // 쏙 들어갔다가
    setTimeout(() => { if (dead) return; view.setChar(doc); stageCv.classList.remove('swap'); }, 350);   // 새 캐릭터로 튀어나옴
  };
  (async () => {
    try {
      const mine = [...charbox.listChars('mine'), ...charbox.listChars('got')];
      list = mine.length ? mine : await charbox.loadBasics();
      if (!list.length) list = await charbox.loadBasics();
    } catch (e) { list = []; }
    if (dead) return;
    show();
    if (list.length > 1) timer = setInterval(show, still ? 8000 : 4500);
  })();
  return () => { dead = true; clearInterval(timer); if (view) view.destroy(); };
}

// ---------- 모드 고르기 (숨기는 사람) ----------
function renderMode(root) {
  const pickMode = (mode) => { S.mode = mode; go('pick', { mode, max: RULES.MAX_ITEMS }); };
  root.append(
    core.topBar('어디서 놀까?'),
    h('div', { class: 'mode-cards' },
      h('button', { id: 'btnOutdoor', class: 'mode-card outdoor', type: 'button', onclick: () => pickMode('outdoor') },
        h('span', { class: 'mode-t' }, '야외'),
        h('span', { class: 'mode-d' }, `공원·놀이터에서 지도와 GPS로. 숨긴 곳에서 ${RULES.OUT_ZONE_R_M}m 안에서 놀아요.`)),
      h('button', { id: 'btnIndoor', class: 'mode-card indoor', type: 'button', onclick: () => pickMode('indoor') },
        h('span', { class: 'mode-t' }, '집 안'),
        h('span', { class: 'mode-d' }, '1층·2층과 방 이름, 숨긴 자리 사진으로 찾아요. 어린 동생과 하기 좋아요.'))),
    h('div', { class: 'card tip' },
      h('b', {}, '어른이 꼭 확인해 주세요'),
      h('ul', {},
        h('li', {}, '도로·물가·주차장 근처에는 숨기지 않아요.'),
        h('li', {}, `제한 시간은 기본 ${RULES.TIME_DEFAULT_MIN}분이에요 (${RULES.TIME_MIN_MIN}~${RULES.TIME_MAX_MIN}분).`),
        h('li', {}, `한 판에 최대 ${RULES.MAX_ITEMS}개까지 숨겨요.`))));
}

// ---------- 시작 ----------
registerScreens({
  home: { title: '처음', render: renderHome },
  mode: { title: '모드 고르기', render: renderMode },
});
registerScreens(charbox.screens);
registerScreens(net.screens || {});
registerScreens(outdoor.screens || {});
registerScreens(indoor.screens || {});
registerScreens(give.screens);

// 시험·고치기용 (개발자 도구에서 __holo 로 볼 수 있음)
window.__holo = { S, RULES, go, back, core, codec, voxel, heart, charbox, camera, net, outdoor, indoor, map, possend, give, cube };

function boot() {
  cube.takeCubeLink(toast);                 // 삼촌이 준 큐브 연결 링크(#cube=…&name=…) → 큐브 기억, 주소에서 지움
  S.joinCode = readJoinHash();
  const gift = readGetHash();
  if (gift) { clearHash(); go('get', { code: gift }, { noHistory: true }); return; }
  const start = param('screen');           // ?screen=box 처럼 바로 열기. 공방 [친구에게 주기]는 ?screen=give&key=…
  go(start || 'home', start === 'give' ? { key: param('key') } : {}, { noHistory: true });
}
addEventListener('hashchange', () => {
  if (cube.takeCubeLink(toast) !== null || !location.hash) return;
  const g = readGetHash();
  if (g) { clearHash(); go('get', { code: g }); return; }
  const c = readJoinHash();
  if (c && c !== S.joinCode) { S.joinCode = c; go('home', {}, { noHistory: true }); }
});
boot();
