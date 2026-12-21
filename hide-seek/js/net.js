// 게임 방 (ntfy.sh 로 폰끼리 쪽지 주고받기) + 방 화면들(참가·대기실·지켜보기·결과)
// 약속: CONTRACT.md 6절. 함수 이름·인자·돌려주는 값은 바꾸지 않기.
import { S, RULES, CODE_CHARS, CODE_ACCEPT, showCode, h, go, back, topBar, toast, ask, clearHistory, fmtTime, load, save, randomId, param, setNick } from './core.js?v=40d94c3-1221173234';
import { charKey, decodeChar } from './codec.js?v=40d94c3-1221173234';
import { thumbOf, listChars, removeChar } from './charbox.js?v=40d94c3-1221173234';
import { approvalCard } from './indoor.js?v=40d94c3-1221173234';     // 집 안 확인 카드 (내가 숨긴 자리 사진과 나란히)
import { POS } from './possend.js?v=40d94c3-1221173234';
import { createWatchMap } from './watchmap.js?v=40d94c3-1221173234';   // 지켜보기 지도 (야외: 놀이 구역·숨긴 곳·아이 위치)
import { fbPush, fbList, fbUrl, pushTime } from './fb.js?v=40d94c3-1221173234';   // Firebase 저장소로 주고받기 (2026-12-21, ntfy.sh 대신)

// 시험용 주소 설정(?ntfy·?net)은 내 컴퓨터(localhost)에서 열었을 때만 받음 (참가 링크로 다른 서버에 쪽지가 새지 않게)
const IS_LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export const TOPIC_PREFIX = param('topicPrefix', 'holocube-play-');  // 시험: ?topicPrefix=holocube-test-xxxx- (방 이름 앞글자만 바뀜)
export const TRANSPORT = IS_LOCAL && param('net', 'ntfy') === 'local' ? 'local' : 'ntfy';   // 'local' = 같은 브라우저 탭끼리(시험용)
export const APPROVAL_WAIT_MS = 3 * 60000;                           // 확인받기 답을 기다리는 최대 시간
export const MAX_BODY = 3000;                                        // 쪽지 한 장 최대 바이트 (ntfy 한도 4096 안쪽)

const LAST_ROOM_KEY = 'holocube.lastroom.v1';     // 아까 들어간 방 (다시 들어가기용)
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// 방 전용 모양(css/net.css)을 한 번만 붙임 (index.html 은 공용이라 여기서 넣음)
if (typeof document !== 'undefined' && !document.getElementById('net-css')) {
  const l = document.createElement('link');
  l.id = 'net-css'; l.rel = 'stylesheet'; l.href = new URL('../css/net.css?v=40d94c3-1221173234', import.meta.url).href;
  document.head.append(l);
}

// ---------- 방 코드·토픽·링크 ----------

/** 방 코드 6글자 (헷갈리는 글자 뺀 대문자·숫자) */
export function makeRoomCode() { return randomId(6, CODE_CHARS); }

/** 사람이 친 글자 → 방 코드 (대문자·공백 제거). 참가 링크를 통째로 붙여 넣어도 됨. 맞지 않으면 null */
export function normalizeCode(input) {
  let s = String(input ?? '');
  const m = /join=([A-Za-z0-9]+)/.exec(s);
  if (m) s = m[1];
  s = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 6) return null;
  for (const c of s) if (!CODE_ACCEPT.includes(c)) return null;
  return s;
}

/** 방 코드 → 토픽 이름 (Firebase rooms/<토픽>) */
export function topicOf(code) { return TOPIC_PREFIX + code; }

/** 참가 링크 (지금 주소 + #join=CODE). 시험용 설정(topicPrefix, localhost 면 ntfy·net 도)이 있으면 같이 붙임 */
export function joinLink(code) {
  const q = new URLSearchParams();
  for (const k of IS_LOCAL ? ['ntfy', 'topicPrefix', 'net'] : ['topicPrefix']) { const v = param(k); if (v != null) q.set(k, v); }
  const qs = q.toString();
  return location.origin + location.pathname + (qs ? '?' + qs : '') + '#join=' + code;
}

// ---------- 쪽지 크기·조각 ----------
const enc = new TextEncoder();
const bytesOf = (s) => enc.encode(s).length;

// JSON 글자 d 를 조각 쪽지들로 (각 조각 직렬화 ≤ MAX_BODY)
export function splitParts(json, base) {
  const mid = randomId(8);
  const room = MAX_BODY - bytesOf(JSON.stringify({ ...base, t: 'part', mid, i: 999, n: 999, d: '' })) - 8;
  const chunks = [];
  let cur = '', cost = 0;
  for (const ch of json) {                         // 글자(코드 포인트) 단위로 잘라서 한글이 안 깨지게
    const c = bytesOf(JSON.stringify(ch)) - 2;     // 따옴표·역슬래시는 2바이트가 됨
    if (cost + c > room && cur) { chunks.push(cur); cur = ''; cost = 0; }
    cur += ch; cost += c;
  }
  if (cur) chunks.push(cur);
  return chunks.map((d, i) => JSON.stringify({ ...base, t: 'part', mid, i, n: chunks.length, d }));
}

// ---------- 주고받는 통로 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Firebase 저장소 rooms/<토픽>: 보내기 POST, 지난 쪽지 GET, 새 쪽지 EventSource (2026-12-21, ntfy.sh 대신)
// 받은 쪽지는 예전 ntfy 모양 { id, time(초), message } 으로 바꿔서 넘김 → 아래 상태 계산은 그대로
// time = Firebase 이름표 속 서버 시각 (모든 폰에서 같은 값, 1/1000초까지)
const asMsg = (id, v) => (v && typeof v.m === 'string' ? { id, time: pushTime(id) / 1000, event: 'message', message: v.m } : null);
function fbTransport(topic) {
  // 서버가 바쁘거나(5xx) 너무 많으면(429) 조금씩 더 기다렸다 다시
  const waits = [1000, 2500, 5000, 5000, 5000];
  async function retry(fn, ws = waits) {
    let err;
    for (let a = 0; a <= ws.length; a++) {
      try { return await fn(); } catch (e) {
        err = e;
        if (e.fatal || a === ws.length) break;
        await sleep(ws[a]);
      }
    }
    throw err;
  }
  return {
    post: (body, opts = {}) => (opts.once ? (f) => f() : retry)(async () => {
      const t0 = Date.now();
      const r = await fbPush('rooms', topic, { m: body }, 10000);
      return { id: r.id, time: r.time / 1000, message: body, t0, t1: Date.now() };
    }),
    // 방 들어갈 때 기다리는 곳: 한 번에 8초까지, 최대 4번 (모두 합쳐 40초쯤이면 안내하고 멈춤)
    poll: () => retry(async () => (await fbList('rooms', topic, 8000)).map((v) => asMsg(v.id, v)).filter(Boolean), [1000, 2500, 4000]),
    // 새 쪽지 받기. 연결될 때마다 칸 전체가 한 번 오고(같은 id 는 한 번만 처리), 그 뒤로 새 쪽지만 옴
    subscribe({ onMsg, onStatus }) {
      let es = null, stopped = false, timer = null, wait = 1000, lastSeen = Date.now();
      const take = (raw) => {
        lastSeen = Date.now();
        let j; try { j = JSON.parse(raw); } catch (x) { return; }
        if (!j || typeof j.path !== 'string') return;
        const d = j.data;
        if (j.path === '/') { if (d && typeof d === 'object') Object.keys(d).sort().forEach((id) => { const m = asMsg(id, d[id]); if (m) onMsg(m, 'live'); }); }
        else { const id = j.path.split('/')[1]; const m = id && asMsg(id, d); if (m) onMsg(m, 'live'); }
      };
      const connect = () => {
        clearTimeout(timer); timer = null;
        if (stopped) return;
        if (es) es.close();
        onStatus('연결 중');
        es = new EventSource(fbUrl('rooms', topic));
        es.onopen = () => { lastSeen = Date.now(); wait = 1000; onStatus('연결됨'); };
        es.addEventListener('put', (e) => { take(e.data); onStatus('연결됨'); });
        es.addEventListener('patch', (e) => take(e.data));
        es.addEventListener('keep-alive', () => { lastSeen = Date.now(); });
        es.addEventListener('cancel', () => drop());        // 출입 규칙에 막힘 → 조금 뒤 다시
        es.onerror = () => { drop(); };
      };
      const drop = () => {
        if (stopped) return;
        if (es) { es.close(); es = null; }
        onStatus('끊김');
        if (!timer) timer = setTimeout(connect, wait);
        wait = Math.min(wait * 2, 15000);
      };
      // 폰이 잠들었다 깨거나 인터넷이 돌아오면 바로 다시 연결
      const wake = () => {
        if (stopped || document.visibilityState === 'hidden') return;
        if (!es || es.readyState !== 1 || Date.now() - lastSeen > 90000) { wait = 1000; connect(); }
      };
      const dog = setInterval(() => { if (es && Date.now() - lastSeen > 100000) drop(); }, 15000);   // Firebase 는 30초쯤마다 keep-alive
      addEventListener('online', wake);
      document.addEventListener('visibilitychange', wake);
      connect();
      return {
        stop() {
          stopped = true; clearTimeout(timer); clearInterval(dog);
          removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake);
          if (es) es.close(); es = null;
        },
        drop,                                        // 시험용: 끊긴 것처럼
      };
    },
  };
}

// 시험용: 같은 브라우저 탭끼리 (BroadcastChannel + localStorage 기록)
function localTransport(topic) {
  const key = 'holocube.netlocal.' + topic;
  let bc = null;
  return {
    async post(body) {
      const m = { id: randomId(12, ID_CHARS), time: Math.floor(Date.now() / 1000), event: 'message', message: body };
      const log = load(key, []); log.push(m); save(key, log);
      try { const c = new BroadcastChannel(key); c.postMessage(m); c.close(); } catch (e) { /* 무시 */ }
      const t = Date.now();
      return { ...m, t0: t, t1: t };
    },
    async poll() { return load(key, []); },
    subscribe({ onMsg, onStatus }) {
      try { bc = new BroadcastChannel(key); bc.onmessage = (e) => onMsg(e.data, 'live'); } catch (e) { /* 무시 */ }
      // 끊겼다 다시 이으면 기록에서 다시 읽음 (같은 id 는 한 번만 처리되니 괜찮음)
      const replay = () => load(key, []).forEach((m) => onMsg(m, 'live'));
      setTimeout(() => onStatus('연결됨'), 0);
      return { stop() { if (bc) bc.close(); bc = null; }, drop() { onStatus('끊김'); setTimeout(() => { replay(); onStatus('연결됨'); }, 500); } };
    },
  };
}

// ---------- 상태 계산 (순수 함수) ----------
const MODES = ['outdoor', 'indoor'];
const clampTime = (m) => Math.max(RULES.TIME_MIN_MIN, Math.min(RULES.TIME_MAX_MIN, Math.round(Number(m) || RULES.TIME_DEFAULT_MIN)));
const cleanName = (s) => String(s ?? '').trim().slice(0, 10) || '이름 없음';
// 쪽지 순서: ntfy time(초) 먼저, 같으면 ntfy id 글자 순서
const cmpEv = (a, b) => (a.time - b.time) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function safeKey(data) { try { return charKey(data); } catch (e) { return null; } }

/**
 * 받은 쪽지 목록 → 게임 상태 (순수 함수).
 * events: [{ ev(조각 다 맞춘 쪽지), id(ntfy id), time(ntfy 초), rx?(이 폰이 받은 시각 ms, 이 폰 시계) }]
 * opts.now: 지금 (ms, 서버 시계 기준) → 시간 끝 판정.  opts.rxNow: 지금 (이 폰 시계, 기본 now) → "확인 중" 2초 판정
 * 받은 순서와 상관없이 같은 쪽지 묶음이면 같은 결과.
 */
export function deriveState(events, myId = S.playerId, opts = {}) {
  const now = opts.now ?? Date.now();
  const rxNow = opts.rxNow ?? now;
  const list = (events || []).filter((e) => e && e.ev && typeof e.ev.t === 'string' && e.id != null).slice().sort(cmpEv);
  const st = { game: null, chars: {}, charsReady: false, players: [], startedAt: null, endsAt: null, found: {},
    approvals: [], ended: null, next: null, nextBy: null, scores: [], hostId: null, isHost: false };

  // 1) 캐릭터 · 참가 · 게임
  const players = new Map();
  let hostId = null, gameE = null, nextE = null;
  // 더 나중 것: time → 보낸 폰의 at(ms) → id 순서 (같은 초에 두 번 보내도 나중 것이 이김)
  const newer = (a, b) => ((a.time - b.time) || ((a.ev.at || 0) - (b.ev.at || 0)) || (a.id > b.id ? 1 : a.id < b.id ? -1 : 0)) > 0;
  for (const e of list) {
    const ev = e.ev;
    if (ev.t === 'char') {
      if (typeof ev.key === 'string' && typeof ev.data === 'string' && !st.chars[ev.key] && safeKey(ev.data) === ev.key) st.chars[ev.key] = ev.data;
    } else if (ev.t === 'join') {
      if (ev.from) {
        const p0 = players.get(ev.from);            // 처음 들어온 시각은 그대로 둠 (끝난 뒤에 온 사람은 순위에서 빼려고)
        players.set(ev.from, { id: ev.from, name: cleanName(ev.name), role: ev.role === 'hide' ? 'hide' : 'seek', since: p0 ? p0.since : e.time * 1000 });
      }
    } else if (ev.t === 'game') {
      if (typeof ev.gid !== 'string' || !MODES.includes(ev.mode) || !Array.isArray(ev.items) || !ev.from) continue;
      if (hostId && ev.from !== hostId) continue;          // 숨긴 사람은 처음 game 을 보낸 사람 한 명
      hostId = ev.from;
      if (!gameE || newer(e, gameE)) gameE = e;
    } else if (ev.t === 'next') {
      if (normalizeCode(ev.code) && (!nextE || newer(e, nextE))) nextE = e;
    }
  }
  if (nextE) { st.next = normalizeCode(nextE.ev.code); st.nextBy = { id: nextE.ev.from, name: cleanName(nextE.ev.name) }; }
  st.hostId = hostId; st.isHost = !!hostId && hostId === myId;
  if (!gameE) { st.players = [...players.values()]; return finish(st, players, now); }

  const g = gameE.ev;
  const mine = (e) => e.ev.gid === g.gid;           // gid 가 판마다 달라서 gid 로만 묶음 (같은 초 순서 문제 없게)
  const startE = list.find((e) => e.ev.t === 'start' && e.ev.from === hostId && mine(e));
  const endE = list.find((e) => e.ev.t === 'end' && e.ev.from === hostId && mine(e));
  // 대기실에서 시간만 바꾸면 game 을 다시 보내지 않고 작은 time 쪽지만 보냄 (시작 전 것 중 마지막)
  let timeE = null;
  for (const e of list) {
    if (e.ev.t !== 'time' || e.ev.from !== hostId || !mine(e) || !Number.isFinite(Number(e.ev.timeMin))) continue;
    if (startE && e.time > startE.time) continue;     // 시작 뒤에는 시간을 못 바꿈 (같은 초는 시작 전에 보낸 것)
    if (!timeE || newer(e, timeE)) timeE = e;
  }
  const rules = Object.assign({}, g.rules || {}, { timeMin: clampTime(timeE ? timeE.ev.timeMin : g.rules && g.rules.timeMin) });
  // 지켜보기에서 아이 위치 보기: 야외에서 숨긴 사람이 켰을 때만(true). 대기실에서 바꾸면 time 쪽지의 watchPos 로 옴
  rules.watchPos = g.mode === 'outdoor' && (timeE && typeof timeE.ev.watchPos === 'boolean' ? timeE.ev.watchPos : !!(g.rules && g.rules.watchPos === true));
  // 사진 조각 단서는 data:image/ 그림만 (바깥 주소 그림을 불러오지 않게)
  const items = g.items.slice(0, RULES.MAX_ITEMS).filter((it) => it && typeof it.id === 'string').map((it) => {
    const hp = it.indoor && it.indoor.hintPhoto;
    if (hp == null || (typeof hp === 'string' && hp.startsWith('data:image/'))) return it;
    const indoor = { ...it.indoor }; delete indoor.hintPhoto;
    return { ...it, indoor };
  });
  st.game = { gid: g.gid, mode: g.mode, rules, items,
    hider: { id: hostId, name: cleanName((g.hider && g.hider.name) || g.name) } };
  st.charsReady = items.every((it) => !!st.chars[it.charKey]);
  const p0 = players.get(hostId);
  players.set(hostId, { id: hostId, name: p0 ? p0.name : st.game.hider.name, role: 'hide' });
  const itemIds = new Set(items.map((it) => it.id));

  // 2) 시작 · 끝
  if (startE) { st.startedAt = startE.time * 1000; st.endsAt = st.startedAt + rules.timeMin * 60000; }
  if (endE) st.ended = { reason: ['time', 'all', 'stop'].includes(endE.ev.reason) ? endE.ev.reason : 'stop', at: endE.time * 1000, byHost: true };

  // 3) 찾았다 (found · approve) — 시작한 초부터 끝난 초까지만. 같은 아이템은 순서가 가장 앞선 것이 이김
  //    확인받기는 숨긴 사람이 ✓를 누른 때가 아니라 찾는 사람이 [확인받기]를 누른 때(approve-req)로 순서를 정함
  const inPlay = (e) => !!startE && e.time >= startE.time && e.time * 1000 <= st.endsAt && (!endE || e.time <= endE.time);
  const reqs = new Map();
  for (const e of list) {
    const ev = e.ev;
    if (ev.t === 'approve-req' && mine(e) && ev.from !== hostId && itemIds.has(ev.itemId) && typeof ev.reqId === 'string' && !reqs.has(ev.reqId)) {
      const a = { reqId: ev.reqId, itemId: ev.itemId, by: ev.from, name: cleanName(ev.name),
        photo: typeof ev.photo === 'string' && ev.photo.startsWith('data:image/') ? ev.photo : null, status: 'wait' };
      Object.defineProperty(a, '_e', { value: e, enumerable: false });     // 순서 정하기용 (화면에는 안 씀)
      reqs.set(ev.reqId, a); st.approvals.push(a);
    }
  }
  const cand = {};   // itemId → [{by, name, e}]
  for (const e of list) {
    const ev = e.ev;
    if (!mine(e)) continue;
    if (ev.t === 'found' && ev.from !== hostId && itemIds.has(ev.itemId) && inPlay(e)) {
      (cand[ev.itemId] ||= []).push({ by: ev.from, name: cleanName(ev.name), e, rx: e.rx });
    } else if ((ev.t === 'approve' || ev.t === 'reject') && ev.from === hostId) {
      const a = reqs.get(ev.reqId);
      if (!a || a.status !== 'wait') continue;
      a.status = ev.t === 'approve' ? 'ok' : 'no';
      if (a.status === 'ok' && inPlay(a._e)) {         // 끝나기 전에 물어봤으면 ✓가 끝난 뒤에 와도 인정
        const p = players.get(a.by);
        (cand[a.itemId] ||= []).push({ by: a.by, name: p ? p.name : a.name, e: a._e, rx: e.rx });
      }
    }
  }
  for (const [itemId, cs] of Object.entries(cand)) {
    cs.sort((x, y) => cmpEv(x.e, y.e));
    const w = cs[0];                                  // 가장 앞선 것이 승자
    const rx = Math.min(...cs.map((c) => (c.rx == null ? 0 : c.rx)));
    st.found[itemId] = { by: w.by, name: w.name, at: w.e.time * 1000, sure: !!st.ended || rxNow - rx >= RULES.FOUND_SETTLE_MS };
  }

  // 4) 스스로 끝내기: 시간 끝 · 모두 찾음
  if (!st.ended && st.endsAt && now >= st.endsAt) st.ended = { reason: 'time', at: st.endsAt, byHost: false };
  if (!st.ended && st.startedAt && items.length && items.every((it) => st.found[it.id] && st.found[it.id].sure)) {
    st.ended = { reason: 'all', at: Math.max(...items.map((it) => st.found[it.id].at)), byHost: false };
  }
  if (st.ended) for (const f of Object.values(st.found)) f.sure = true;
  st.players = [...players.values()];
  return finish(st, players, now);
}

// 순위: 많이 찾은 순서 (같으면 먼저 다 찾은 사람)
function finish(st, players) {
  const sc = new Map();
  const endAt = st.ended ? st.ended.at : null;
  for (const p of players.values()) {
    if (p.role !== 'seek') continue;
    if (endAt != null && p.since != null && p.since > endAt) continue;     // 끝난 뒤에 들어온 사람은 순위에 안 넣음
    sc.set(p.id, { id: p.id, name: p.name, count: 0, items: [], last: 0 });
  }
  for (const [itemId, f] of Object.entries(st.found)) {
    const s = sc.get(f.by) || { id: f.by, name: f.name, count: 0, items: [], last: 0 };
    s.count++; s.items.push(itemId); s.last = Math.max(s.last, f.at); sc.set(f.by, s);
  }
  st.scores = [...sc.values()].sort((a, b) => (b.count - a.count) || ((a.last || Infinity) - (b.last || Infinity)) || (a.name < b.name ? -1 : 1))
    .map(({ last, ...s }) => s);
  return st;
}

// ---------- 게임 방 ----------

/**
 * 게임 방 열기 (since=all 로 지난 쪽지까지 받아 상태 복원 + 새 쪽지 계속 받기)
 * @returns {Promise<Room>}  Room 모양은 CONTRACT.md 참고
 */
export async function openRoom(code, { host = false } = {}) {
  const c = normalizeCode(code);
  if (!c) throw new Error('방 코드는 6글자예요');
  const topic = topicOf(c);
  const tr = TRANSPORT === 'local' ? localTransport(topic) : fbTransport(topic);
  const me = S.playerId;
  const ls = { state: new Set(), event: new Set(), status: new Set(), pos: new Set() };
  const emit = (k, ...a) => ls[k].forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } });

  const events = [];            // [{ev, id, time, rx}]
  const seen = new Set();       // 처리한 ntfy id
  const parts = new Map();      // mid → {n, got: Map(i → {d, id, time})}
  let lastId = null;            // 받기로 받은 마지막 id (다시 연결용)
  let state = deriveState([], me);
  let status = '연결 중';
  let closed = false, loading = true, sub = null, timer = null;
  const toasted = new Set();
  const wins = new Map();       // gid:itemId → { key, had(원래 캐릭터함에 있었나) }
  const waiters = new Set();
  const sentChars = new Set();
  const posMap = new Map();     // 아이 위치 (pos 쪽지): playerId → { id, name, gid, count, trail:[{lat,lng,acc,at}] }
  // 시계 맞추기: ntfy time(초)과 이 폰 시계 차이(중앙값)
  const offs = [];
  let offset = 0;
  const clock = (serverMs, localMs) => {
    if (!Number.isFinite(serverMs)) return;
    offs.push(serverMs + 500 - localMs); if (offs.length > 15) offs.shift();
    const s = offs.slice().sort((a, b) => a - b); offset = s[s.length >> 1];
  };
  const serverNow = () => Date.now() + offset;

  // 아이 위치 쪽지: 게임 상태(events)에는 넣지 않고 따로 모음 (늦게 들어온 사람의 상태 복원과 상관없음)
  function acceptPos(ev, meta) {
    const lat = Number(ev.lat), lng = Number(ev.lng);
    if (!ev.from || typeof ev.gid !== 'string' || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return;
    const tms = meta.time * 1000;
    const at = Number.isFinite(ev.at) && Math.abs(ev.at - tms) < 120000 ? ev.at : tms;
    let p = posMap.get(ev.from);
    if (!p || p.gid !== ev.gid) posMap.set(ev.from, p = { id: ev.from, name: '', gid: ev.gid, count: 0, trail: [] });
    p.name = cleanName(ev.name); p.count++;
    p.trail.push({ lat, lng, acc: Math.max(0, Number(ev.acc) || 0), at });
    p.trail.sort((a, b) => a.at - b.at);
    if (p.trail.length > POS.TRAIL_N) p.trail.splice(0, p.trail.length - POS.TRAIL_N);
    if (!loading) emit('pos', p);
  }
  function accept(ev, meta) {
    events.push({ ev, id: meta.id, time: meta.time, rx: loading ? 0 : Date.now() });
    if (!loading) emit('event', ev, { id: meta.id, time: meta.time });
  }
  function onRaw(m, src) {
    if (!m || m.id == null) return;
    if (src !== 'echo') lastId = m.id;
    if (seen.has(m.id)) return;
    seen.add(m.id);
    if (src === 'live' && !loading && Number.isFinite(m.time) && Math.abs(m.time * 1000 - serverNow()) < 5000) clock(m.time * 1000, Date.now());
    let ev;
    try { ev = JSON.parse(m.message); } catch (e) { return; }
    if (!ev || ev.v !== 1 || typeof ev.t !== 'string') return;
    if (ev.t === 'part') {
      const n = ev.n | 0, i = ev.i | 0;
      if (!ev.mid || n < 1 || n > 400 || i < 0 || i >= n || typeof ev.d !== 'string') return;
      let p = parts.get(ev.mid);
      if (!p) parts.set(ev.mid, p = { n, got: new Map() });
      p.got.set(i, { d: ev.d, id: m.id, time: m.time });
      if (p.got.size < p.n) return;
      parts.delete(ev.mid);
      const pieces = [...p.got.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      const last = pieces.slice().sort(cmpEv).pop();          // 조각 중 가장 늦은 것의 id·time 을 씀
      let whole;
      try { whole = JSON.parse(pieces.map((x) => x.d).join('')); } catch (e) { return; }
      if (!whole || whole.v !== 1 || typeof whole.t !== 'string' || whole.t === 'part') return;
      accept(whole, { id: last.id, time: last.time });
    } else if (ev.t === 'pos') { acceptPos(ev, { id: m.id, time: m.time }); return; }
    else accept(ev, { id: m.id, time: m.time });
    if (!loading) schedule();
  }

  // 상태 다시 계산 (여러 쪽지가 한꺼번에 와도 한 번만)
  let queued = false;
  function schedule() { if (!queued) { queued = true; queueMicrotask(recompute); } }
  function recompute() {
    queued = false;
    if (closed) return;
    state = deriveState(events, me, { now: serverNow(), rxNow: Date.now() });
    // 내가 이긴 것 기억 → 나중에 늦게 온 쪽지로 승자가 바뀌면 "받은"에서 다시 빼고 알려 줌
    // (쪽지가 2초 넘게 늦으면 폰마다 잠깐 다르게 볼 수 있음. 결국은 모든 폰이 같은 승자로 맞춰짐)
    if (state.game) for (const it of state.game.items) {
      const f = state.found[it.id], k = state.game.gid + ':' + it.id;
      if (!f || !f.sure) continue;
      if (f.by === me && !wins.has(k)) {
        let had = true;
        try { had = listChars().some((r) => r.key === it.charKey); } catch (e) { /* 무시 */ }
        wins.set(k, { key: it.charKey, had });
      } else if (f.by !== me && wins.has(k)) {
        const w = wins.get(k); wins.delete(k);
        try { if (!w.had && listChars('got').some((r) => r.key === w.key)) removeChar(w.key); } catch (e) { /* 무시 */ }
        if (!loading) setTimeout(() => toast(`앗, 알고 보니 ${josa(f.name, '이', '가')} 조금 더 먼저 찾았대! ${josa(charName(state, it.charKey), '은', '는')} ${f.name}에게 갔어`, 4500), 300);
      }
    }
    // 찾았다 알림 (확정된 것만, 다른 사람 것만)
    if (state.game) for (const it of state.game.items) {
      const f = state.found[it.id], k = state.game.gid + ':' + it.id;
      if (!f || !f.sure || toasted.has(k)) continue;
      toasted.add(k);
      if (!loading && f.by !== me) toast(`${josa(f.name, '이', '가')} ${josa(charName(state, it.charKey), '을', '를')} 찾았어!`, 3000);
    }
    emit('state', state);
    waiters.forEach((w) => w.check(state));
    // 다음에 다시 계산할 때: "확인 중" 2초 뒤, 끝 시각
    clearTimeout(timer);
    let next = Infinity;
    for (const e of events) if (e.rx && (e.ev.t === 'found' || e.ev.t === 'approve')) {
      const d = e.rx + RULES.FOUND_SETTLE_MS - Date.now();
      if (d > -50) next = Math.min(next, d + 60);
    }
    if (!state.ended && state.endsAt) next = Math.min(next, state.endsAt - serverNow() + 60);
    if (next < Infinity) timer = setTimeout(recompute, Math.max(30, Math.min(next, 60000)));
  }
  function waitFor(pred, ms) {
    return new Promise((res) => {
      const w = { check: (s) => { if (pred(s)) { waiters.delete(w); clearTimeout(w.t); res(s); } } };
      w.t = setTimeout(() => { waiters.delete(w); res(state); }, ms);
      waiters.add(w); w.check(state);
    });
  }
  function setStatus(s) { if (s !== status) { status = s; emit('status', s); } }

  // 보내기: 겉봉 붙이고, 크면 조각. 보낸 것은 바로 내 쪽에도 넣음(서버가 준 id·time 으로)
  // opts.once = 실패해도 다시 시도하지 않음 (위치 쪽지용)
  async function send(ev, opts = {}) {
    if (closed) throw new Error('방이 닫혔어요');
    const full = { v: 1, ...ev, from: me, name: S.nick || '이름 없음' };
    const json = JSON.stringify(full);
    const bodies = bytesOf(json) > MAX_BODY ? splitParts(json, { v: 1, from: me, name: full.name }) : [json];
    let last = null;
    for (const b of bodies) {
      const r = await tr.post(b, opts);
      clock(r.time * 1000, (r.t0 + r.t1) / 2);
      onRaw({ id: r.id, time: r.time, message: b }, 'echo');
      last = r;
    }
    return last && { id: last.id, time: last.time };
  }

  const room = {
    code: c, topic,
    get host() { return host || (!!state.hostId && state.hostId === me); },
    get state() { return state; },
    get status() { return status; },
    get me() { return me; },
    on(kind, fn) { if (!ls[kind]) throw new Error('모르는 이름: ' + kind); ls[kind].add(fn); return () => ls[kind].delete(fn); },
    send,
    async publishGame(draft) {
      const items = (draft.items || []).slice(0, RULES.MAX_ITEMS);
      const chars = draft.chars || [];
      for (const k of [...new Set(items.map((it) => it.charKey))]) {
        if (state.chars[k] || sentChars.has(k)) continue;           // 같은 캐릭터는 한 번만
        const rec = chars.find((r) => r.key === k && r.code) || chars.find((r) => r.code && safeKey(r.code) === k);
        if (!rec) throw new Error('캐릭터 자료가 없어요 (' + k + ')');
        await send({ t: 'char', key: k, data: rec.code });
        sentChars.add(k);
      }
      const gid = randomId(8);
      const rules = Object.assign({}, draft.rules || {}, { timeMin: clampTime(draft.rules && draft.rules.timeMin) });
      await send({ t: 'game', gid, mode: draft.mode, rules, items, hider: { id: me, name: S.nick }, at: Date.now() });
      return gid;
    },
    async start() {
      if (!state.game) throw new Error('게임을 먼저 보내야 해요');
      await send({ t: 'start', gid: state.game.gid });
    },
    async claimFound(itemId) {
      const g = state.game;
      if (!g) throw new Error('게임이 없어요');
      const done = (s) => { const f = s.found[itemId]; return f ? { won: f.by === me, winner: { id: f.by, name: f.name } } : { won: false, winner: null }; };
      if (state.found[itemId] && state.found[itemId].sure) return done(state);
      // 다른 사람 found 가 이미 와서 확인 중이면 내 것은 어차피 늦음 → 보내지 않고 기다림 (쪽지 아끼기)
      if (!state.found[itemId]) await send({ t: 'found', gid: g.gid, itemId });
      return done(await waitFor((s) => (s.found[itemId] && s.found[itemId].sure) || !!s.ended, 15000));
    },
    async requestApproval(itemId, photo) {
      const g = state.game;
      if (!g) throw new Error('게임이 없어요');
      const reqId = randomId(8);
      await send({ t: 'approve-req', gid: g.gid, reqId, itemId, photo: photo || null });
      const s1 = await waitFor((s) => { const a = s.approvals.find((x) => x.reqId === reqId); return (a && a.status !== 'wait') || !!s.ended; }, APPROVAL_WAIT_MS);
      const a = s1.approvals.find((x) => x.reqId === reqId);
      // timeout = 숨긴 사람이 아직 답을 안 함 (나중에 ✓가 오면 그때 상태로 반영됨)
      if (!a || a.status !== 'ok') return { ok: false, approved: false, reqId, timeout: !!a && a.status === 'wait' && !s1.ended };
      const s2 = await waitFor((s) => (s.found[itemId] && s.found[itemId].sure) || !!s.ended, 15000);
      const f = s2.found[itemId];
      return { ok: !!f && f.by === me, approved: true, reqId, winner: f ? { id: f.by, name: f.name } : null };
    },
    async answerApproval(reqId, ok) {
      const a = state.approvals.find((x) => x.reqId === reqId);
      if (!a || !state.game) throw new Error('확인 요청을 못 찾았어요');
      await send({ t: ok ? 'approve' : 'reject', gid: state.game.gid, reqId, itemId: a.itemId, to: a.by });
    },
    async end(reason = 'stop') {
      if (!state.game) return;
      await send({ t: 'end', gid: state.game.gid, reason });
    },
    serverNow,
    /** 지금 판의 아이 위치들 (숨긴 사람 폰에서만, 위치 보기가 켜졌을 때만) → [{id, name, count, trail}] */
    positions() {
      const g = state.game;
      if (!g || !g.rules.watchPos || !room.host) return [];        // 찾는 사람 폰에서는 늘 빈 목록
      return [...posMap.values()].filter((p) => p.gid === g.gid && p.id !== state.hostId && p.trail.length);
    },
    /** 이 사람이 지금 판에 보낸 위치 쪽지 수 */
    posCount(id) { const p = posMap.get(id); return p && state.game && p.gid === state.game.gid ? p.count : 0; },
    close() {
      if (closed) return;
      closed = true; clearTimeout(timer);
      if (sub) sub.stop();
      waiters.forEach((w) => { clearTimeout(w.t); w.check = () => {}; });
      setStatus('끊김');
    },
    _debugDrop() { if (sub) sub.drop(); },          // 시험용
    _events: events,
  };

  // 1) 지난 쪽지 한꺼번에 (늦게 온 사람 상태 복원)
  try {
    const old = await tr.poll();
    for (const m of old) onRaw(m, 'poll');
  } catch (e) {
    console.warn('지난 쪽지 받기 실패', e);
    if (TRANSPORT !== 'local') { closed = true; throw new Error(e && e.timeout ? '인터넷이 느려서 못 들어갔어요. 다시 눌러 주세요.' : '인터넷 연결을 확인하고 다시 눌러 주세요.'); }
  }
  recompute();              // loading 중이라 지난 "찾았다"는 알림 없이 (이미 지난 일)
  loading = false;
  // 2) 새 쪽지 계속 받기
  sub = tr.subscribe({
    getSince: () => lastId,
    onMsg: (m, src) => onRaw(m, src),
    onClock: (t) => { const o = offset; clock(t * 1000, Date.now()); if (Math.abs(offset - o) > 1000) schedule(); },
    onStatus: setStatus,
  });
  // 3) 들어왔다고 알리기 (같은 이름·역할로 이미 있으면 안 보냄: 쪽지 아끼기)
  const role = room.host ? 'hide' : 'seek';
  if (!state.players.some((p) => p.id === me && p.role === role && p.name === cleanName(S.nick))) {
    send({ t: 'join', role }).catch((e) => console.warn('join 실패', e));
  }
  save(LAST_ROOM_KEY, { code: c, at: Date.now(), prefix: TOPIC_PREFIX });
  return room;
}

// ---------- 작은 도우미 ----------
// 받침 따라 조사 (민수가 / 지훈이, 도토리를 / 삐약을)
function josa(word, withB, noB) {
  const w = String(word), c = w.charCodeAt(w.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return w + ((c - 0xac00) % 28 ? withB : noB);
  return w + noB;
}
const docCache = new Map();
function charDoc(st, key) {
  if (!docCache.has(key)) {
    const code = st && st.chars[key];
    if (!code) return null;
    try { docCache.set(key, decodeChar(code)); } catch (e) { return null; }
  }
  return docCache.get(key);
}
function charName(st, key) { const d = charDoc(st, key); return (d && (d.name || d.nameEn)) || '캐릭터'; }
function thumb(st, key, size = 72) {
  const img = h('img', { class: 'net-thumb', alt: '', width: size, height: size });
  const doc = charDoc(st, key);
  if (doc) thumbOf({ key, doc }, 160).then((u) => { if (u) img.src = u; });
  return img;
}
function fill(el, ...kids) { el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false)); return el; }
function statusPill(room) {
  const el = h('span', { class: 'net-conn' });
  const set = (s) => { el.textContent = s === '연결됨' ? '● 연결됨' : s === '끊김' ? '● 끊김 (다시 연결 중)' : '● 연결 중…'; el.dataset.s = s; };
  set(room.status);
  return { el, off: room.on('status', set) };
}
const modeLabel = (m) => (m === 'indoor' ? '집 안' : '야외');
function playerChips(st, me) {
  const ps = st.players.filter((p) => p.role === 'seek');
  if (!ps.length) return h('p', { class: 'muted net-empty' }, '아직 아무도 안 들어왔어요');
  return h('div', { class: 'net-players' }, ps.map((p) => h('span', { class: 'net-player' + (p.id === me ? ' me' : '') }, p.name, p.id === me ? ' (나)' : '')));
}

// 링크 보내기: 폰 공유 창(카톡 등) → 안 되면 복사
async function shareLink(code) {
  const url = joinLink(code);
  const text = `캐릭터 숨바꼭질 하자! 방 코드: ${code}`;
  if (navigator.share) {
    try { await navigator.share({ title: '캐릭터 숨바꼭질', text, url }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancel'; }
  }
  return (await copyText(text + '\n' + url)) ? 'copied' : 'fail';
}
async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; } catch (e) { /* 아래로 */ }
  try {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = s;
    document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}

// 방 들어가기 (있던 방은 닫음)
async function enterRoom(code, opts = {}) {
  if (S.room && S.room.code === code && !opts.fresh) return S.room;
  if (S.room) { S.room.close(); S.room = null; }
  const room = await openRoom(code, opts);
  S.room = room;
  return room;
}
// 방 상태에 맞는 화면으로
function routeRoom(room, opts = { replace: true }) {
  const st = room.state;
  if (st.game) S.mode = st.game.mode;
  if (st.ended) return go('result', {}, opts);
  if (st.startedAt && st.game) {
    clearHistory();
    if (room.host) return go('watch', {}, opts);
    return go(st.game.mode === 'indoor' ? 'seek-indoor' : 'seek-outdoor', {}, opts);
  }
  return go('lobby', room.host ? { host: true } : {}, opts);
}
let pendingNext = null;     // "내가 숨길래요"로 미리 알린 다음 방 코드

/** 아까 들어갔던 방 (12시간 안, 같은 토픽 앞글자일 때만) → { code, at } | null */
export function lastRoom() {
  const last = load(LAST_ROOM_KEY, null);
  if (!last || !normalizeCode(last.code) || last.prefix !== TOPIC_PREFIX || Date.now() - last.at > 12 * 3600 * 1000) return null;
  return { code: last.code, at: last.at };
}
/** 하던 방으로 돌아가기: 방을 다시 열고 상태에 맞는 화면(대기실·찾기·지켜보기·결과)으로 */
export async function resumeRoom(code) {
  const room = await enterRoom(code, { host: false });      // 숨긴 사람인지는 지난 쪽지(game 보낸 사람)로 알아냄
  S.role = room.host ? 'hide' : 'seek';
  return routeRoom(room, {});
}

// ---------- 화면: 방 들어가기 (찾는 사람) ----------
function renderJoin(root, params = {}) {
  const pre = normalizeCode(params.code || S.joinCode || '') || '';
  const nick = S.nick ? null : h('input', { class: 'input big-input', id: 'joinNick', maxlength: 10, placeholder: '예: 민수', autocomplete: 'nickname' });
  const inp = h('input', { id: 'joinCode', class: 'input big-input net-code-input', type: 'text', maxlength: 12, value: pre, placeholder: 'K7Q2AB',
    autocapitalize: 'characters', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': '방 코드' });
  const msg = h('p', { class: 'net-msg', role: 'status' });
  const btn = h('button', { id: 'btnJoin', class: 'btn seek big-btn', type: 'button', onclick: () => doJoin(normalizeCode(inp.value)) }, '들어가기');
  inp.addEventListener('input', () => { const p = inp.selectionStart; inp.value = inp.value.toUpperCase(); try { inp.setSelectionRange(p, p); } catch (e) { /* 무시 */ } msg.textContent = ''; });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });

  let busy = false;
  async function doJoin(code) {
    if (busy) return;
    if (nick) {
      const v = nick.value.trim();
      if (!v) { toast('별명을 먼저 적어 주세요'); nick.focus(); return; }
      setNick(v);
    }
    if (!code) { msg.textContent = '방 코드는 6글자예요. 다시 확인해 주세요.'; inp.classList.add('shake'); setTimeout(() => inp.classList.remove('shake'), 500); return; }
    busy = true; btn.disabled = true; btn.textContent = '들어가는 중…'; msg.textContent = '';
    const slow = setTimeout(() => { if (busy) btn.textContent = '인터넷이 느려요. 조금만 기다려요…'; }, 5000);
    try {
      S.role = 'seek';
      const room = await enterRoom(code, { host: false });
      S.joinCode = null;
      if (location.hash.includes('join=')) history.replaceState(null, '', location.pathname + location.search);
      routeRoom(room, {});
    } catch (e) {
      msg.textContent = e.message || '들어가지 못했어요';
      busy = false; btn.disabled = false; btn.textContent = '들어가기';
    } finally { clearTimeout(slow); }
  }

  const last = load(LAST_ROOM_KEY, null);
  const lastOk = last && normalizeCode(last.code) && last.prefix === TOPIC_PREFIX && Date.now() - last.at < 12 * 3600 * 1000 && last.code !== pre;
  root.append(
    topBar('방 들어가기'),
    nick ? h('label', { class: 'field' }, h('span', {}, '내 별명'), nick) : null,
    h('label', { class: 'field' }, h('span', {}, '방 코드 (6글자)'), inp),
    msg, btn,
    h('div', { class: 'card tip' }, h('b', {}, '코드는 어디 있어요?'),
      h('ul', {}, h('li', {}, '숨기는 사람 폰 화면에 크게 나와 있어요.'), h('li', {}, '카톡으로 받은 링크를 누르면 코드가 저절로 들어가요.'))),
    lastOk ? h('button', { class: 'btn ghost', id: 'btnLastRoom', onclick: () => doJoin(last.code) }, `아까 하던 방 ${last.code} 다시 들어가기`) : null);
  if (!pre) setTimeout(() => inp.focus(), 50);
}

// ---------- 화면: 대기실 (숨긴 사람 = 방 코드·규칙·시작 / 찾는 사람 = 기다리기) ----------
async function renderLobby(root, params = {}) {
  return params.host ? lobbyHost(root, params) : lobbySeek(root, params);
}

async function lobbyHost(root, params) {
  const draft = params.draft || null;
  const body = h('div', { class: 'net-body' });
  let room = S.room;
  const leave = async () => {
    if (await ask('방을 닫을까요?', '들어온 친구들은 새 코드로 다시 들어와야 해요.', { yes: '닫기', no: '그대로' })) {
      if (S.room) S.room.close(); S.room = null; back();
    }
  };
  root.append(topBar('게임 방', { onBack: leave }), body);
  if (!draft && !(room && room.host && room.state.game)) {
    fill(body, h('div', { class: 'card warn' }, '숨길 캐릭터가 없어요. 처음부터 다시 해 주세요.'), h('button', { class: 'btn', onclick: () => go('home') }, '처음으로'));
    return;
  }
  const needNew = draft && (!room || !room.host || room._draft !== draft);
  if (needNew) {
    fill(body, h('p', { class: 'lead center net-wait' }, '방을 만드는 중…'));
    try {
      const code = pendingNext || makeRoomCode();
      pendingNext = null;
      if (S.room) { S.room.close(); S.room = null; }
      room = await openRoom(code, { host: true });
      S.room = room; room._draft = draft;
    } catch (e) {
      fill(body, h('div', { class: 'card warn' }, '방을 못 만들었어요: ' + e.message), h('button', { class: 'btn', onclick: () => go('lobby', params, { replace: true }) }, '다시 해 보기'));
      return;
    }
  }
  S.role = 'hide';
  const st0 = room.state;
  let timeMin = clampTime((draft && draft.rules && draft.rules.timeMin) || (st0.game && st0.game.rules.timeMin) || RULES.TIME_DEFAULT_MIN);
  const isOut = ((draft && draft.mode) || (st0.game && st0.game.mode)) === 'outdoor';
  // 지켜보기에서 아이 위치 보기 (야외만, 기본 켬)
  let watchPos = isOut && (draft && draft.rules && typeof draft.rules.watchPos === 'boolean' ? draft.rules.watchPos
    : st0.game ? st0.game.rules.watchPos !== false : true);
  let published = !!(st0.game && !needNew && (!draft || room._published));
  let sending = false, starting = false;

  const pill = statusPill(room);
  const timeOut = h('b', { class: 'net-time-val' }, timeMin + '분');
  // 숨기기 화면과 같은 10분 단위
  const range = h('input', { id: 'timeRange', type: 'range', class: 'net-range', min: RULES.TIME_MIN_MIN, max: RULES.TIME_MAX_MIN, step: 10, value: String(timeMin), 'aria-label': '제한 시간(분)' });
  range.addEventListener('input', () => { timeMin = clampTime(range.value); timeOut.textContent = timeMin + '분'; });
  const players = h('div');
  const charsBox = h('div', { class: 'net-thumbs', id: 'hostThumbs' });
  const draftChars = Object.fromEntries(((draft && draft.chars) || []).map((r) => [r.key, r.code]));
  const pubMsg = h('p', { class: 'muted small net-pub' });
  const startBtn = h('button', { id: 'btnStart', class: 'btn hide big-btn', type: 'button', disabled: true, onclick: doStart }, '시작!');
  const linkEl = h('div', { class: 'net-link', id: 'joinLink' }, joinLink(room.code));
  const wpBtn = isOut ? h('button', { class: 'chip-btn', id: 'btnWatchPos', type: 'button', onclick: () => { watchPos = !watchPos; drawWp(); } }) : null;
  function drawWp() { if (wpBtn) { wpBtn.textContent = watchPos ? '켬' : '끔'; wpBtn.classList.toggle('on', watchPos); } }
  drawWp();

  fill(body,
    h('div', { class: 'card net-code-card center' },
      h('div', { class: 'muted' }, '게임 방 코드'),
      showCode(h('div', { class: 'room-code', id: 'roomCode' }), room.code),
      linkEl,
      h('div', { class: 'row-btns' },
        h('button', { class: 'btn seek', id: 'btnShare', onclick: async () => {
          const r = await shareLink(room.code);
          if (r === 'copied') toast('링크를 복사했어요. 카톡에 붙여 넣어 보내요!');
          else if (r === 'fail') toast('복사가 안 돼요. 코드를 불러 주세요.');
        } }, '카톡으로 보내기'),
        h('button', { class: 'btn ghost', id: 'btnCopy', onclick: async () => {
          toast((await copyText(joinLink(room.code))) ? '링크를 복사했어요' : '복사가 안 돼요. 코드를 불러 주세요.');
        } }, '링크 복사')),
      pill.el),
    h('div', { class: 'card net-rules' },
      h('div', { class: 'net-row' }, h('span', {}, '놀이 장소'), h('b', {}, modeLabel((draft && draft.mode) || (st0.game && st0.game.mode)))),
      h('div', { class: 'net-row' }, h('span', {}, '제한 시간'), timeOut),
      range,
      h('div', { class: 'net-scale muted small' }, h('span', {}, RULES.TIME_MIN_MIN + '분'), h('span', {}, RULES.TIME_MAX_MIN + '분')),
      isOut ? h('div', { class: 'net-row map-watchpos-row' }, h('span', {}, '지켜보기에서 아이 위치 보기'), wpBtn) : null,
      isOut ? h('p', { class: 'small muted map-watchpos-note' }, '켜면 게임 중에 아이 폰이 15초쯤마다 위치를 게임 방으로 보내고, 이 폰 지켜보기 지도에만 보여요.') : null),
    h('div', { class: 'card' }, h('div', { class: 'net-row' }, h('span', {}, '숨긴 캐릭터'), h('b', { id: 'itemCount' }, ((draft ? draft.items : st0.game.items) || []).length + '개')), charsBox, pubMsg),
    h('div', { class: 'card' }, h('div', { class: 'net-row' }, h('span', {}, '들어온 사람'), h('b', { id: 'playerCount' }, '0명')), players),
    h('div', { class: 'bottom-bar' }, startBtn));

  function draw(st) {
    const seekers = st.players.filter((p) => p.role === 'seek');
    body.querySelector('#playerCount').textContent = seekers.length + '명';
    fill(players, playerChips(st, room.me));
    const items = (st.game && st.game.items) || (draft && draft.items) || [];
    const keys = [...new Set(items.map((it) => it.charKey))];
    if (charsBox.childElementCount !== keys.length) fill(charsBox, keys.map((k) => thumb({ chars: { ...draftChars, ...st.chars } }, k, 64)));
    pubMsg.textContent = sending ? '친구들 폰으로 캐릭터를 보내는 중…' : published ? '✓ 캐릭터를 다 보냈어요' : '';
    startBtn.disabled = !published || sending || starting;
    startBtn.textContent = starting ? '시작하는 중…' : seekers.length ? `시작! (${seekers.length}명)` : '시작!';
    if (st.startedAt) { clearHistory(); go('watch', {}, { replace: true }); }
  }
  async function publish() {
    if (!draft) return;
    sending = true; draw(room.state);
    try {
      await room.publishGame({ ...draft, rules: { ...(draft.rules || {}), timeMin, ...(isOut ? { watchPos } : {}) } });
      published = true; room._published = true; room._pubTime = timeMin;
    } catch (e) { toast('보내기 실패: ' + e.message, 3500); }
    sending = false; draw(room.state);
  }
  async function doStart() {
    if (starting) return;
    const seekers = room.state.players.filter((p) => p.role === 'seek');
    if (!seekers.length && !(await ask('아직 아무도 안 들어왔어요', '그래도 시작할까요?', { yes: '시작', no: '기다리기' }))) return;
    starting = true; draw(room.state);
    try {
      // 시간을 바꿨으면 작은 time 쪽지만 보냄 (게임 전체를 다시 보내면 사진 조각 때문에 쪽지가 수십 장이 될 수 있음)
      const gr = room.state.game && room.state.game.rules;
      if (gr && (gr.timeMin !== timeMin || (isOut && gr.watchPos !== watchPos))) {
        await room.send({ t: 'time', gid: room.state.game.gid, timeMin, ...(isOut ? { watchPos } : {}), at: Date.now() });
        room._pubTime = timeMin;
      }
      await room.start();
    } catch (e) { toast('시작 못 했어요: ' + e.message, 3500); starting = false; draw(room.state); }
  }
  const off = room.on('state', draw);
  draw(room.state);
  if (draft && !published) publish();
  return () => { off(); pill.off(); };
}

async function lobbySeek(root, params) {
  const room = S.room;
  const leave = async () => {
    if (await ask('방에서 나갈까요?', '', { yes: '나가기', no: '그대로' })) { if (S.room) S.room.close(); S.room = null; go('home', {}, { noHistory: true }); }
  };
  root.append(topBar('대기실', { onBack: leave }));
  if (!room) {
    root.append(h('div', { class: 'card warn' }, '먼저 방 코드를 넣어 주세요.'), h('button', { class: 'btn seek', onclick: () => go('join', {}, { replace: true }) }, '방 들어가기'));
    return;
  }
  S.role = 'seek';
  const body = h('div', { class: 'net-body' });
  const pill = statusPill(room);
  root.append(body);
  const t0 = Date.now();
  let warnTimer = setTimeout(() => draw(room.state), 5000);   // 5초 뒤: 숨기는 사람이 없으면 코드 확인 안내

  function draw(st) {
    if (st.game) S.mode = st.game.mode;
    if (st.ended && st.game) { go('result', {}, { replace: true }); return; }
    if (st.startedAt && st.game && st.charsReady) { clearHistory(); go(st.game.mode === 'indoor' ? 'seek-indoor' : 'seek-outdoor', {}, { replace: true }); return; }
    const g = st.game;
    const keys = g ? [...new Set(g.items.map((it) => it.charKey))] : [];
    const got = keys.filter((k) => st.chars[k]).length;
    fill(body,
      h('div', { class: 'card center net-code-card' },
        h('div', { class: 'muted' }, g ? `${g.hider.name}의 방` : '방 코드'),
        showCode(h('div', { class: 'room-code', id: 'roomCode' }), room.code), pill.el),
      // 2026-12-21: 코드를 한 글자 틀리면 빈 방에 들어가 계속 기다리게 됨 → 숨기는 사람이 아무도 없으면 5초 뒤 크게 알림
      !g && params.via !== 'next' && Date.now() - t0 > 4500 && !st.players.some((p) => p.role === 'hide')
        ? h('div', { class: 'card warn center', id: 'noHostWarn' },
          h('p', { class: 'lead' }, '이 방에는 아직 아무도 없어요'),
          h('p', {}, '방 코드가 숨기는 사람 화면과 똑같은지 한 글자씩 확인해요. (숫자는 다른 색으로 보여요)'),
          h('button', { class: 'btn seek', id: 'btnRetypeCode', onclick: () => { const c = room.code; if (S.room) S.room.close(); S.room = null; go('join', { code: c }, { replace: true }); } }, '코드 다시 넣기'))
        : null,
      !g ? h('div', { class: 'card center' },
        h('p', { class: 'lead net-wait' }, params.via === 'next' ? `${params.by || '친구'}가 숨기는 중이에요. 조금만 기다려요!` : '숨기는 사람을 기다리는 중…'),
        params.via !== 'next' && Date.now() - t0 > 8000 ? h('p', { class: 'small muted' }, '오래 걸리면 방 코드가 맞는지 숨기는 사람에게 물어봐요.') : null) : null,
      g ? h('div', { class: 'card net-rules' },
        h('div', { class: 'net-row' }, h('span', {}, '놀이 장소'), h('b', {}, modeLabel(g.mode))),
        h('div', { class: 'net-row' }, h('span', {}, '제한 시간'), h('b', {}, g.rules.timeMin + '분')),
        h('div', { class: 'net-row' }, h('span', {}, '찾을 캐릭터'), h('b', { id: 'itemCount' }, g.items.length + '개')),
        g.mode === 'outdoor' ? h('div', { class: 'net-row' }, h('span', {}, '숨긴 사람 지도에 내 위치'), h('b', { id: 'watchPosSeek' }, g.rules.watchPos ? '보여요' : '안 보여요')) : null) : null,
      g ? h('div', { class: 'card' },
        h('p', { class: 'small muted' }, got < keys.length ? `캐릭터 받는 중… ${got}/${keys.length}` : '이 친구들을 찾아요!'),
        h('div', { class: 'net-thumbs', id: 'seekThumbs' }, keys.filter((k) => st.chars[k]).map((k) => thumb(st, k, 64)))) : null,
      h('div', { class: 'card' }, h('div', { class: 'net-row' }, h('span', {}, '같이 찾는 친구'), h('b', {}, st.players.filter((p) => p.role === 'seek').length + '명')), playerChips(st, room.me)),
      h('p', { class: 'lead center', id: 'waitStart' }, st.startedAt ? '캐릭터를 받는 중이에요…' : g ? '숨기는 사람이 [시작!]을 누르면 시작해요' : ''),
      g && g.mode === 'outdoor' ? h('p', { class: 'small muted center' }, '시작하면 위치·카메라를 허용해 주세요. '
        + (g.rules.watchPos ? '게임 중에는 내 위치가 숨긴 사람(어른) 폰에만 보여요. 친구들 폰에는 안 보여요.' : '위치는 내 폰 안에서만 써요.')) : null,
      g && g.mode === 'indoor' ? h('p', { class: 'small muted center' }, '시작하면 카메라를 허용해 주세요.') : null);
  }
  const off = room.on('state', draw);
  draw(room.state);
  return () => { off(); pill.off(); clearTimeout(warnTimer); };
}

// ---------- 화면: 지켜보기 (숨긴 사람, 게임 중) ----------
function renderWatch(root) {
  const room = S.room;
  if (!room || !room.state.game) {
    root.append(topBar('지켜보기'), h('div', { class: 'card warn' }, '진행 중인 게임이 없어요.'), h('button', { class: 'btn', onclick: () => go('home') }, '처음으로'));
    return;
  }
  const stop = async () => {
    if (await ask('게임을 끝낼까요?', '지금까지 찾은 것으로 순위를 정해요.', { yes: '끝내기', no: '계속' })) {
      try { await room.end('stop'); } catch (e) { toast('끝내기 쪽지를 못 보냈어요'); }
      go('result', {}, { replace: true });
    }
  };
  const timeEl = h('span', { class: 'time', id: 'timeLeft' }, '');
  const countEl = h('span', { id: 'foundCount' }, '');
  const pill = statusPill(room);
  const reqBox = h('div', { class: 'net-reqs' });
  const itemBox = h('div', { class: 'net-items' });
  const rankBox = h('div');
  // 야외: 지도 (놀이 구역·숨긴 곳·미터 격자 + 켰으면 아이 위치)
  const mapSec = room.state.game.mode === 'outdoor' ? h('div', { class: 'map-watch-sec', id: 'watchMapSec' }) : null;
  root.append(
    topBar('지켜보기', { onBack: stop }),
    h('div', { class: 'status-bar' }, countEl, timeEl),
    pill.el, reqBox, mapSec,
    h('h3', { class: 'net-h' }, '숨긴 캐릭터'), itemBox,
    h('h3', { class: 'net-h' }, '찾는 친구들'), rankBox,
    h('button', { class: 'btn ghost', id: 'btnEnd', onclick: stop }, '끝내기'));

  let sentEnd = false, leaving = false, firstDraw = true;
  const answered = new Set();
  const cards = new Map();          // reqId → 카드 요소
  function tick() {
    const st = room.state;
    if (!st.endsAt) { timeEl.textContent = '시작 전'; return; }
    const left = st.endsAt - room.serverNow();
    timeEl.textContent = fmtTime(left);
    timeEl.classList.toggle('low', left < 3 * 60000);
  }
  function draw(st) {
    if (leaving) return;
    if (!st.startedAt) { go('lobby', { host: true }, { replace: true }); return; }
    if (st.ended) {
      leaving = true;
      if (!st.ended.byHost && !sentEnd) { sentEnd = true; room.end(st.ended.reason).catch(() => {}); }
      setTimeout(() => go('result', {}, { replace: true }), st.ended.reason === 'all' ? 1200 : 0);
    }
    const g = st.game, items = g.items;
    const n = items.filter((it) => st.found[it.id]).length;
    countEl.textContent = `찾은 캐릭터 ${n} / ${items.length}`;
    // 집 안: 확인 요청 (새로 온 것만 카드 추가, 답한 것은 치움)
    drawReqs(st);
    fill(itemBox, items.map((it, i) => {
      const f = st.found[it.id];
      const place = it.indoor ? `${it.indoor.floor || ''} ${it.indoor.room || ''}`.trim() : `${i + 1}번 자리`;
      return h('div', { class: 'net-item' + (f ? ' found' : ''), 'data-item': it.id },
        thumb(st, it.charKey, 48),
        h('div', { class: 'net-item-t' }, h('b', {}, charName(st, it.charKey)), h('span', { class: 'small muted' }, place)),
        h('span', { class: 'net-item-s' }, f ? (f.sure ? `✓ ${f.name}` : '확인 중…') : '숨어 있어요'));
    }));
    fill(rankBox, st.scores.length ? h('ol', { class: 'net-rank' }, st.scores.map((s) => h('li', {}, h('span', {}, s.name), h('b', {}, s.count + '개'))))
      : h('p', { class: 'muted' }, '찾는 친구가 없어요'));
    tick();
  }
  function drawReqs(st) {
    const items = st.game.items;
    const wait = st.approvals.filter((a) => a.status === 'wait' && !answered.has(a.reqId));
    const ids = new Set(wait.map((a) => a.reqId));
    for (const [id, el] of cards) if (!ids.has(id)) { el.remove(); cards.delete(id); }
    let fresh = 0;
    for (const a of wait) {
      if (cards.has(a.reqId)) continue;
      const done = () => { answered.add(a.reqId); drawReqs(room.state); };
      const el = st.game.mode === 'indoor' ? approvalCard(room, a, { onDone: done }) : netReqCard(st, items, a, done);
      el.classList.add('net-req');
      cards.set(a.reqId, el); reqBox.append(el); fresh++;
    }
    // 새 확인 요청이 오면 알림 (폰을 주머니에 넣어 둔 숨긴 사람용)
    if (fresh && !firstDraw) {
      toast('확인해 달래요! 사진을 보고 ✓/✗를 눌러 주세요', 3500);
      try { if (S.settings.vibrate && navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) { /* 무시 */ }
      reqBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
  // 집 안이 아닐 때(혹시 모를 경우) 쓰는 간단한 확인 카드
  function netReqCard(st, items, a, done) {
    const it = items.find((x) => x.id === a.itemId);
    const btns = h('div', { class: 'row-btns' },
      h('button', { class: 'btn ghost net-no', onclick: () => answer(false) }, '✗ 아니야'),
      h('button', { class: 'btn seek net-yes', onclick: () => answer(true) }, '✓ 맞아!'));
    async function answer(ok) {
      btns.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try { await room.answerApproval(a.reqId, ok); done(); }
      catch (e) { toast('못 보냈어요. 다시 눌러 주세요.'); btns.querySelectorAll('button').forEach((b) => (b.disabled = false)); }
    }
    return h('div', { class: 'card', 'data-req': a.reqId },
      h('p', { class: 'net-req-t' }, `${josa(a.name, '이', '가')} ${josa(charName(st, it && it.charKey), '을', '를')} 찾았대요! 맞아요?`),
      a.photo ? h('img', { class: 'net-req-photo', src: a.photo, alt: '찾은 곳 사진' }) : h('p', { class: 'small muted' }, '(사진 없음)'),
      btns);
  }
  const off = room.on('state', draw);
  const iv = setInterval(tick, 500);
  draw(room.state);
  firstDraw = false;
  const wmap = mapSec ? createWatchMap(mapSec, room, { thumbUrl: (key) => { const doc = charDoc(room.state, key); return doc ? thumbOf({ key, doc }, 160) : Promise.resolve(null); } }) : null;
  return () => { off(); pill.off(); clearInterval(iv); if (wmap) wmap.destroy(); };
}

// ---------- 화면: 결과 ----------
function renderResult(root) {
  const room = S.room;
  const home = () => { if (S.room) S.room.close(); S.room = null; go('home', {}, { noHistory: true }); };
  root.append(topBar('결과', { onBack: home }));
  if (!room || !room.state.game) {
    root.append(h('div', { class: 'card' }, '결과가 없어요.'), h('button', { class: 'btn', onclick: home }, '처음으로'));
    return;
  }
  const body = h('div', { class: 'net-body' });
  root.append(body);
  let following = false;

  function draw(st) {
    const g = st.game;
    const reason = !st.ended ? '아직 하는 중이에요' : st.ended.reason === 'all' ? '모두 찾았어요!' : st.ended.reason === 'time' ? '시간이 다 됐어요' : '숨긴 사람이 끝냈어요';
    let rank = 0, prev = null;
    const rows = st.scores.map((s, i) => {
      if (prev == null || s.count !== prev) rank = i; prev = s.count;
      return h('li', { class: 'net-rank-row' + (s.id === room.me ? ' me' : '') },
        h('span', { class: 'net-medal', 'data-rank': s.count ? String(rank + 1) : '' }, s.count ? `${rank + 1}등` : '·'),
        h('span', { class: 'net-rank-name' }, s.name, s.id === room.me ? ' (나)' : ''),
        h('b', {}, s.count + '개'));
    });
    const missed = g.items.filter((it) => !st.found[it.id]);
    const nextNote = st.next && st.nextBy && st.nextBy.id !== room.me
      ? h('div', { class: 'card net-next', id: 'nextNote' }, `${josa(st.nextBy.name, '이', '가')} 다음 판을 숨겨요! 새 방 ${st.next}(으)로 들어가요…`) : null;
    fill(body,
      h('p', { class: 'lead center', id: 'endReason' }, reason),
      nextNote,
      h('div', { class: 'card' }, h('h3', { class: 'net-h' }, '순위'),
        rows.length ? h('ol', { class: 'net-rank big', id: 'rankList' }, rows) : h('p', { class: 'muted' }, '찾는 친구가 없었어요')),
      h('div', { class: 'card' }, h('h3', { class: 'net-h' }, '찾은 캐릭터'),
        h('div', { class: 'net-items' }, g.items.filter((it) => st.found[it.id]).map((it) => h('div', { class: 'net-item found' },
          thumb(st, it.charKey, 48), h('div', { class: 'net-item-t' }, h('b', {}, charName(st, it.charKey))), h('span', { class: 'net-item-s' }, st.found[it.id].name)))),
        missed.length ? h('p', { class: 'small muted' }, '못 찾은 캐릭터: ' + missed.map((it) => charName(st, it.charKey)).join(', ')) : null),
      h('div', { class: 'row-btns' },
        h('button', { class: 'btn hide', id: 'btnNextHide', onclick: hideNext }, '이번엔 내가 숨길래!'),
        h('button', { class: 'btn ghost', id: 'btnHome', onclick: home }, '처음으로')));
    // 다른 사람이 다음 판을 숨기면 자동으로 그 방으로
    if (nextNote && !following) {
      following = true;
      const follow = async (tries) => {
        if (S.room && S.room !== room) return;          // 이미 다른 방으로 감
        try {
          S.role = 'seek';
          await enterRoom(st.next, { host: false });
          go('lobby', { via: 'next', by: st.nextBy.name }, { replace: true });
        } catch (e) {
          if (tries > 0) setTimeout(() => follow(tries - 1), 4000);
          else { following = false; toast('새 방에 못 들어갔어요: ' + e.message, 3500); }
        }
      };
      setTimeout(() => follow(3), 1500);
    }
  }
  async function hideNext() {
    const code = makeRoomCode();
    try { await room.send({ t: 'next', code, at: Date.now() }); } catch (e) { toast('친구들에게 못 알렸어요. 새 코드를 불러 주세요.', 3500); }
    pendingNext = code;
    room.close(); S.room = null; S.role = 'hide';
    clearHistory();
    go('mode', {}, { noHistory: true });
  }
  const off = room.on('state', draw);
  draw(room.state);
  return () => off();
}

export const screens = {
  join: { title: '방 들어가기', render: renderJoin },        // params: { code? }
  lobby: { title: '대기실', render: renderLobby },           // params: { host:true, draft } | {}
  watch: { title: '지켜보기', render: renderWatch },          // 숨긴 사람이 게임 중에 보는 화면
  result: { title: '결과', render: renderResult },
};
