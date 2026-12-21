// Firebase Realtime Database 로 쪽지 주고받기 도우미 (2026-12-21, ntfy.sh 대신)
// 왜: ntfy.sh 가 웹페이지에서 보내는 쪽지를 막음(403). 저장소 = 삼촌의 Firebase 프로젝트 "holocube"
// 칸: rooms/<토픽>(게임 방) · give/<토픽>(친구에게 주기) · cube/<토픽>(큐브로 보내기)
// 출입 규칙: firebase/database.rules.json (칸 이름을 알아야 읽기, 붙이기만·고치기 금지, 크기 제한, 시각은 서버가 찍음)
// 구글 프로그램 꾸러미(SDK) 없이 주소(REST)로 씀: 붙이기 = POST, 읽기 = GET, 실시간 = EventSource
import { FIREBASE_DB } from './config.js?v=40d94c3-1221173234';

export const DB = FIREBASE_DB.replace(/\/+$/, '');
export const SV_TIME = { '.sv': 'timestamp' };            // 서버 시각을 찍어 달라는 표시

/** 칸 주소 (kind = 'rooms' | 'give' | 'cube') */
export const fbUrl = (kind, topic, id) => DB + '/' + kind + '/' + encodeURIComponent(topic) + (id ? '/' + encodeURIComponent(id) : '') + '.json';

// Firebase 가 붙여 준 이름표(-P9MG…) 앞 8글자 = 서버가 받은 시각(ms). 모든 폰이 같은 값을 얻음
const PUSH_CHARS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
export function pushTime(id) {
  let v = 0;
  for (const ch of String(id).slice(0, 8)) { const i = PUSH_CHARS.indexOf(ch); if (i < 0) return NaN; v = v * 64 + i; }
  return v;
}

/** fetch 인데 ms 안에 대답이 없으면 끊고 오류 (모바일 데이터에서 요청이 사라져 한없이 기다리는 것 막기) */
export async function fetchT(url, opts = {}, ms = 10000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ac.signal });
  } catch (e) {
    if (ac.signal.aborted) throw Object.assign(new Error('인터넷이 느려서 대답이 없어요'), { timeout: true });
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/** 칸에 쪽지 붙이기 → { id, time(ms) }. obj 에 t(서버 시각)를 붙여 보냄 */
export async function fbPush(kind, topic, obj, ms = 10000) {
  const r = await fetchT(fbUrl(kind, topic), { method: 'POST', body: JSON.stringify({ ...obj, t: SV_TIME }), cache: 'no-store' }, ms);
  if (!r.ok) throw Object.assign(new Error('쪽지를 못 보냈어요 (' + r.status + ')'), { status: r.status, fatal: r.status >= 400 && r.status < 500 && r.status !== 429 });
  const j = await r.json();
  return { id: j.name, time: pushTime(j.name) };
}

/** 칸 전체 읽기 → [{ id, time(ms), ...값 }] (이름표 순서 = 시간 순서) */
export async function fbList(kind, topic, ms = 10000) {
  const r = await fetchT(fbUrl(kind, topic), { cache: 'no-store' }, ms);
  if (!r.ok) throw Object.assign(new Error('쪽지를 못 받았어요 (' + r.status + ')'), { status: r.status, fatal: r.status >= 400 && r.status < 500 && r.status !== 429 });
  const o = (await r.json()) || {};
  return Object.keys(o).sort().map((id) => ({ ...(o[id] || {}), id, time: pushTime(id) }));
}
