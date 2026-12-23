// 내 캐릭터함: 내가 만든 · 기본 · 받은 캐릭터 목록
// 저장: localStorage 'holocube.charbox.v1' (캐릭터는 압축 글자로 저장해서 작게)
// 기본 3마리는 ../characters/*.json 에서 불러옴 (저장 안 함)
// 공방(같은 주소)에서 만드는 중인 캐릭터('holocube-maker-v1')도 "내가 만든"에 바로 보임
import { h, topBar, toast, ask, go, load, save, RULES, holoStage, reducedMotion } from './core.js?v=3234dca-1223211042';
import { encodeChar, decodeChar, charKey } from './codec.js?v=3234dca-1223211042';
import { renderThumb, createVoxelView, loadThree } from './voxel.js?v=3234dca-1223211042';
import { cubeSendFlow, cubeRemoveFlow, scanCubeQr } from './cube.js?v=3234dca-1223211042';

export const STORE_KEY = 'holocube.charbox.v1';
const MAKER_KEY = 'holocube-maker-v1';
export const BASIC_FILES = ['mungchi', 'ppiyak', 'dotori'];     // 기본 캐릭터 (오리지널만)
export const SRC_LABEL = { mine: '내가 만든', basic: '기본', got: '받은' };

// 기록 하나 = { key, src:'mine'|'basic'|'got', name, code(압축 글자), addedAt, from?, wip?, doc(읽을 때 풀어 줌) }
function withDoc(r) {
  if (!r) return r;
  let d = null;
  Object.defineProperty(r, 'doc', { get() { return d || (d = decodeChar(r.code)); }, enumerable: false, configurable: true });
  return r;
}
function readStore() {
  const s = load(STORE_KEY, null);
  return s && Array.isArray(s.items) ? s.items : [];
}
function writeStore(items) {
  const ok = save(STORE_KEY, { v: 1, items: items.map(({ key, src, name, code, addedAt, from }) => ({ key, src, name, code, addedAt, from })) });
  if (!ok) toast('저장 공간이 꽉 찼어요. 안 쓰는 캐릭터를 지워 주세요.', 3500);
  return ok;
}

// 공방에서 지금 만드는 중인 캐릭터 (없거나 블록이 없으면 null)
export function makerWip() {
  const d = load(MAKER_KEY, null);
  if (!d || d.format !== 'holocube-voxel' || !Array.isArray(d.voxels) || !d.voxels.length) return null;
  try {
    const code = encodeChar(d);
    return withDoc({ key: charKey(code), src: 'mine', name: d.name || d.nameEn || '이름 없는 캐릭터', code, addedAt: 0, wip: true });
  } catch (e) { return null; }
}

// 기본 캐릭터 불러오기 (한 번만)
let basicsP = null;
export function loadBasics() {
  if (!basicsP) basicsP = Promise.all(BASIC_FILES.map(async (f) => {
    try {
      const res = await fetch(new URL(`../../characters/${f}.json`, import.meta.url));
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      if (d.original === false) return null;           // 혹시 오리지널이 아니면 기본에 안 넣음
      const code = encodeChar(d);
      return withDoc({ key: charKey(code), src: 'basic', name: d.name || f, code, addedAt: 0, file: f });
    } catch (e) { console.warn('기본 캐릭터를 못 불러옴', f, e); return null; }
  })).then((a) => a.filter(Boolean));
  return basicsP;
}

/** 저장된 것 + 공방 작업 중인 것 (기본 제외). src 를 주면 그 탭만 */
export function listChars(src) {
  let list = readStore().map(withDoc);
  if (!src || src === 'mine') {
    const w = makerWip();
    if (w && !list.some((r) => r.key === w.key)) list.unshift(w);
  }
  return src ? list.filter((r) => r.src === src) : list;
}
/** 기본까지 모두 */
export async function allChars() { return [...listChars('mine'), ...(await loadBasics()), ...listChars('got')]; }
/** key 로 찾기 (없으면 null) */
export async function findChar(key) { return (await allChars()).find((r) => r.key === key) || null; }

/**
 * 캐릭터 넣기. doc = 공방 .json 모양 또는 압축 글자.  src: 'mine' | 'got'
 * 같은 캐릭터(같은 key)가 이미 있으면 그대로 두고 그 기록을 돌려줌
 */
export function addChar(docOrCode, src = 'got', extra = {}) {
  const code = typeof docOrCode === 'string' ? docOrCode : encodeChar(docOrCode);
  const doc = decodeChar(code);
  const key = charKey(code);
  const items = readStore();
  const old = items.find((r) => r.key === key);
  if (old) return withDoc(old);
  const rec = { key, src: src === 'mine' ? 'mine' : 'got', name: doc.name || doc.nameEn || '이름 없음', code, addedAt: Date.now(), ...extra };
  items.push(rec); writeStore(items);
  return withDoc(rec);
}
export function removeChar(key) { writeStore(readStore().filter((r) => r.key !== key)); }

/** 공방 .json(.txt) 파일 넣기 → 기록. 친구에게 받은 파일이라 "받은"(from '파일')으로. 이미 있으면(내가 만든 등) 그대로 */
export async function importFile(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch (e) { throw new Error('읽을 수 없는 파일이에요'); }
  if (!d || d.format !== 'holocube-voxel') throw new Error('공방에서 만든 캐릭터 파일이 아니에요');
  return addChar(d, 'got', { from: '파일' });
}

// 작은 그림 (기억해 둠)
const thumbs = new Map();
export function thumbOf(rec, size = 160) {
  const k = rec.key + ':' + size;
  if (!thumbs.has(k)) thumbs.set(k, renderThumb(rec.doc, size).catch(() => ''));
  return thumbs.get(k);
}

// 캐릭터 카드 하나
export function charCard(rec, { selected = false, onClick, badge } = {}) {
  const img = h('img', { alt: '', class: 'char-img' });
  thumbOf(rec).then((u) => { if (u) img.src = u; });
  return h('button', { class: 'char-card' + (selected ? ' on' : ''), type: 'button', onclick: onClick, 'data-key': rec.key },
    h('span', { class: 'char-thumb' }, img), h('span', { class: 'char-name' }, rec.name),
    rec.wip ? h('span', { class: 'char-tag' }, '공방에서 만드는 중') : null,
    badge ? h('span', { class: 'char-badge' }, badge) : null);
}

// 큐브 고르기 창 / 큐브를 아직 모를 때 안내 (scan = true: [📷 큐브 QR 찍기] → 찍은 큐브를 돌려줌)
function cubeModal(title, text, cubes, { scan = false, note = '' } = {}) {
  return new Promise((res) => {
    const close = (v) => { m.remove(); res(v); };
    const m = h('div', { class: 'modal', onclick: (e) => { if (e.target === m) close(null); } },
      h('div', { class: 'card modal-card center' },
        h('h3', {}, title), h('p', {}, text),
        cubes.map((c) => h('button', { class: 'btn cube big-btn', type: 'button', onclick: () => close(c) }, '🧊 ' + c.name)),
        scan ? h('button', { class: 'btn cube big-btn', id: 'btnCubeScan', type: 'button', onclick: async () => { m.remove(); res(await scanCubeQr({ toast })); } }, cubes.length ? '📷 다른 큐브 QR 찍기' : '📷 큐브 QR 찍기') : null,
        note ? h('p', { class: 'muted small' }, note) : null,
        h('div', { class: 'row-btns' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => close(null) }, '닫기'))));
    document.body.append(m);
  });
}
/** 🧊 큐브로 보내기 (cube.js): 기억한 큐브가 하나여도 고르기 창 + [📷 다른 큐브 QR 찍기] (2026-12-23) */
export function sendCharToCube(rec, btn) {
  return cubeSendFlow(rec.doc, {
    getThree: loadThree, toast, btn,
    choose: (cubes) => cubeModal('어느 큐브로 보낼까?', '보낼 큐브를 눌러요', cubes, { scan: true }),
    noCube: () => cubeModal('아직 큐브를 몰라요', '큐브 화면의 QR(와이파이 연결 뒤에 나와요)을 찍어 주세요. 한 번만 찍으면 그다음부터는 이 버튼만 누르면 돼요.', [],
      { scan: true, note: '삼촌에게 받은 큐브 연결 링크를 열어도 돼요.' }),
  });
}

/** 🗑 큐브에서 지우기 (cube.js): 캐릭터함에는 그대로 남음 */
export function removeCharFromCube(rec, btn) {
  return cubeRemoveFlow(rec.doc, {
    toast, btn,
    choose: (cubes) => cubeModal('어느 큐브에서 지울까?', '지울 큐브를 눌러요', cubes),
    confirm: (cube) => ask('큐브에서 지울까요?', `${rec.name}을(를) ${cube.name}에서 지워요. 캐릭터함에는 그대로 남아요.`),
  });
}

// 크게 보기 창 (빙글 돌며 동작)
// onGive 를 주면 [친구에게 주기] 버튼 (QR 로 주기, give.js). [큐브로 보내기]는 늘 있음
export function showCharModal(rec, { onRemove, onGive } = {}) {
  const cv = h('canvas', { class: 'char-big' });
  let view = null;
  const close = () => { view && view.destroy(); m.remove(); };
  const m = h('div', { class: 'modal', onclick: (e) => { if (e.target === m) close(); } },
    h('div', { class: 'card modal-card center' },
      h('h3', {}, rec.name), cv,
      h('p', { class: 'muted' }, `${SRC_LABEL[rec.src]} 캐릭터${rec.from ? ` (${rec.from}에게서)` : ''} · 블록 ${rec.doc.voxels.length}개${rec.doc.motions.length ? ' · 움직임 있음' : ''}`),
      onGive ? h('button', { class: 'btn seek', id: 'btnGive', onclick: () => { close(); onGive(rec); } }, '친구에게 주기 (QR)') : null,
      h('button', { class: 'btn cube', id: 'btnCube', type: 'button', onclick: (e) => sendCharToCube(rec, e.currentTarget) }, '🧊 큐브로 보내기'),
      h('button', { class: 'btn ghost', id: 'btnCubeDel', type: 'button', onclick: (e) => removeCharFromCube(rec, e.currentTarget) }, '🗑 큐브에서 지우기'),
      h('div', { class: 'row-btns' },
        onRemove && !rec.wip && rec.src !== 'basic'
          ? h('button', { class: 'btn ghost', onclick: async () => { if (await ask('지울까요?', `${rec.name}을(를) 캐릭터함에서 지워요.`)) { close(); onRemove(rec); } } }, '지우기') : null,
        h('button', { class: 'btn', onclick: close }, '닫기'))));
  document.body.append(m);
  view = createVoxelView(cv, rec.doc, { spin: true }).start();
  return close;
}

/**
 * "잡았다!" 축하 창 (야외·집 안 모드가 같이 씀). 캐릭터가 점프하며 나타남.
 * doc: 캐릭터 문서 또는 압축 글자. 돌려줌: Promise (닫으면 끝남)
 */
export function showCaught(docOrCode, { title = '잡았다!', text = '내 캐릭터함 "받은"에 들어갔어요', button = '좋아!' } = {}) {
  const doc = typeof docOrCode === 'string' ? decodeChar(docOrCode) : docOrCode;
  return new Promise((res) => {
    // 홀로그램 순간: 둘레가 어두워지고(.modal.caught 바탕) 무지갯빛 무대가 열리며 캐릭터가 빙글
    const cv = h('canvas', { class: 'char-big' });
    const still = reducedMotion();
    const view = createVoxelView(cv, doc, still ? { spin: false, yaw: -0.5, motion: false, zoom: 0.8 } : { spin: true, spinPeriod: 3, clip: 'appear', motionPeriod: 0.8, zoom: 0.8 }).start();
    const close = () => { view.destroy(); m.remove(); res(); };
    const m = h('div', { class: 'modal caught', role: 'dialog', 'aria-label': title },
      h('div', { class: 'card modal-card center' },
        holoStage(cv, 'caught-stage'),
        h('h3', { class: 'big-title' }, title),
        h('p', { class: 'caught-sub' }, h('b', {}, doc.name || '캐릭터'), ' · ', text),
        h('div', { class: 'row-btns' }, h('button', { class: 'btn seek big-btn', onclick: close }, button))));
    document.body.append(m);
  });
}

// ---------- 화면 ----------
// params: { pick: true 면 숨길 캐릭터 고르기, mode, max, next(다음 화면 이름) }
async function renderBox(root, params = {}) {
  const pick = !!params.pick, max = params.max || RULES.MAX_ITEMS;
  const chosen = new Map((params.chosen || []).map((r) => [r.key, r]));   // key → 기록
  let tab = params.tab || null;
  // .txt 도 받음: 공방 [📤 보내기]는 폰 공유 규칙 때문에 같은 내용을 .txt 로 보냄 (내용으로 캐릭터인지 확인)
  const fileIn = h('input', { type: 'file', accept: '.json,application/json,.txt,text/plain', multiple: true, hidden: true });
  fileIn.onchange = async () => {
    let n = 0, last = null;
    for (const f of fileIn.files) { try { last = await importFile(f); n++; } catch (e) { toast(`${f.name}: ${e.message}`, 3500); } }
    fileIn.value = '';
    if (n) { toast(`${n}개 넣었어요`); tab = last.src === 'mine' ? 'mine' : 'got'; draw(); }
  };
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const grid = h('div', { class: 'char-grid' });
  const extra = h('div', { class: 'box-extra' });
  const goBtn = h('button', { class: 'btn hide big-btn', disabled: true, onclick: () => {
    const list = [...chosen.values()];
    if (!list.length) return;
    go(params.next || (params.mode === 'indoor' ? 'hide-indoor' : 'hide-outdoor'), { mode: params.mode, chars: list });
  } });
  root.append(
    topBar(pick ? '무엇을 숨길까?' : '내 캐릭터함'),
    pick ? null : h('button', { id: 'btnGetFriend', class: 'btn seek big-btn', type: 'button', onclick: () => go('get') }, '친구에게 받기'),
    pick ? h('p', { class: 'lead' }, `숨길 캐릭터를 눌러 골라요 (최대 ${max}개)`) : null,
    tabs, grid, extra, fileIn,
    pick ? h('div', { class: 'bottom-bar' }, goBtn) : null);

  const basics = await loadBasics();
  if (!tab) tab = listChars('mine').length ? 'mine' : 'basic';

  function draw() {
    const lists = { mine: listChars('mine'), basic: basics, got: listChars('got') };
    tabs.innerHTML = '';
    for (const t of ['mine', 'basic', 'got']) {
      tabs.append(h('button', { class: 'tab' + (t === tab ? ' on' : ''), role: 'tab', 'aria-selected': String(t === tab),
        onclick: () => { tab = t; draw(); } }, `${SRC_LABEL[t]} ${lists[t].length}`));
    }
    grid.innerHTML = '';
    const list = lists[tab];
    for (const rec of list) {
      const on = chosen.has(rec.key);
      grid.append(charCard(rec, { selected: on, badge: on ? '✓' : null, onClick: () => {
        if (!pick) {
          showCharModal(rec, { onRemove: (r) => { removeChar(r.key); thumbs.delete(r.key + ':160'); draw(); }, onGive: (r) => go('give', { key: r.key }) });
          return;
        }
        if (chosen.has(rec.key)) chosen.delete(rec.key);
        else if (chosen.size >= max) { toast(`최대 ${max}개까지 숨길 수 있어요`); return; }
        else chosen.set(rec.key, rec);
        draw();
      } }));
    }
    if (!list.length) grid.append(h('p', { class: 'empty' },
      tab === 'mine' ? '아직 없어요. 공방에서 만들거나, 공방에서 저장한 파일을 넣어 보세요.'
        : tab === 'got' ? '친구에게 받거나 숨바꼭질에서 잡으면 여기 들어와요.' : '기본 캐릭터를 불러오지 못했어요. 인터넷을 확인해 주세요.'));
    extra.innerHTML = '';
    if (tab === 'mine') extra.append(h('div', { class: 'row-btns' },
      h('button', { class: 'btn ghost', onclick: () => fileIn.click() }, '공방 파일 넣기'),
      h('a', { class: 'btn ghost', href: '../character-maker/index.html' }, '공방 가기')));
    if (pick) {
      goBtn.disabled = !chosen.size;
      goBtn.textContent = chosen.size ? `${chosen.size}개 숨기러 가기` : '캐릭터를 골라 주세요';
    }
  }
  draw();
  // 공방이 다른 탭에서 저장하면 바로 반영
  const onStorage = (e) => { if (e.key === MAKER_KEY || e.key === STORE_KEY) draw(); };
  addEventListener('storage', onStorage);
  return () => removeEventListener('storage', onStorage);
}

export const screens = {
  box: { title: '내 캐릭터함', render: (root, p) => renderBox(root, { ...p, pick: false }) },
  pick: { title: '숨길 캐릭터 고르기', render: (root, p) => renderBox(root, { ...p, pick: true }) },
};
