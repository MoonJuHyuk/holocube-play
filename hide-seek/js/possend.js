// 지켜보기용 아이 위치 보내기 (찾는 사람 폰 → 게임 방 → 숨긴 사람 폰의 지켜보기 지도에만 표시)
// 보내는 때: 야외 게임이 진행 중 + 방 규칙 "지켜보기에서 아이 위치 보기"가 켜짐(rules.watchPos === true) + 화면이 켜져 있음.
// 집 안 모드·게임 끝·나가기·화면 꺼짐이면 안 보냄. 쪽지 한도(ntfy.sh 하루 250장)를 아끼려고 한 판에 최대 횟수가 있음.

export const POS = Object.freeze({
  PERIOD_MS: 15000,       // 가만히 있어도 이 간격마다 한 번
  MIN_GAP_MS: 8000,       // 아무리 움직여도 이 간격보다 자주는 안 보냄
  MOVE_M: 5,              // 마지막으로 보낸 곳에서 이만큼 움직이면 (최소 간격이 지났을 때) 보냄
  MAX_PER_GAME: 150,      // 한 판에 아이 한 명이 보내는 최대 수
  MAX_ACC_M: 150,         // 위치 오차가 이보다 크면 안 보냄 (쓸모없는 위치)
  FIX_OLD_MS: 30000,      // 이보다 오래된 위치는 안 보냄
  BACKOFF_MAX: 8,         // 실패하면 간격을 2배씩 (최대 8배)
  STALE_MS: 60000,        // 지켜보기 화면: 이보다 오래 소식이 없으면 흐리게
  TRAIL_N: 8,             // 지켜보기 화면: 최근 지나온 길 점 수
});

const r5 = (x) => Math.round(x * 1e5) / 1e5;         // 소수 5자리 ≈ 1m

/** 위치 → 보낼 쪽지 내용 (반올림) */
export function posMessage(gid, fix, at) {
  return { t: 'pos', gid, lat: r5(fix.lat), lng: r5(fix.lng), acc: Math.min(999, Math.round(fix.acc || 0)), at: Math.round(at) };
}

// 두 점 거리(m) — 짧은 거리라 간단한 식으로 충분
function distM(a, b) {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371008.8;
}

/**
 * 지금 보낼까? (순수 계산, 시험하기 쉽게)
 * s = { lastAt, lastPos, count, backoff, endsAt(서버 ms), serverNow }
 * 남은 시간에 남은 횟수를 고루 나눠 쓰도록 간격을 늘림(긴 판에서도 끝까지 보이게).
 */
export function shouldSend(now, fix, s) {
  if (!fix) return false;
  if (s.count >= POS.MAX_PER_GAME) return false;
  if (!(fix.acc <= POS.MAX_ACC_M)) return false;
  if (now - (fix.t || now) > POS.FIX_OLD_MS) return false;
  const left = Math.max(1, POS.MAX_PER_GAME - s.count);
  const budgetGap = s.endsAt && s.serverNow ? Math.max(0, s.endsAt - s.serverNow) / left * 0.8 : 0;
  const b = s.backoff || 1;
  const minGap = Math.max(POS.MIN_GAP_MS, budgetGap) * b;
  const period = Math.max(POS.PERIOD_MS, budgetGap) * b;
  if (s.lastAt == null) return true;
  const gap = now - s.lastAt;
  if (gap < minGap) return false;
  if (gap >= period) return true;
  return !s.lastPos || distM(s.lastPos, fix) >= POS.MOVE_M;
}

/**
 * 보내기 시작. room = net.js Room, getFix() → 최신 위치 {lat,lng,acc,t} | null
 * 돌려줌: { poke() (새 위치가 왔을 때 부르기), stop(), debug }
 */
export function startPosSender(room, getFix, { myId } = {}) {
  const st = { lastAt: null, lastPos: null, count: 0, backoff: 1, sent: 0, fails: 0, busy: false, stopped: false, active: false, gid: null };
  const active = () => {
    const s = room.state, g = s && s.game;
    if (!g || g.mode !== 'outdoor' || !g.rules || g.rules.watchPos !== true) return false;
    if (room.host || !s.startedAt || s.ended) return false;
    const now = room.serverNow ? room.serverNow() : Date.now();
    if (s.endsAt && now >= s.endsAt) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;   // 화면 꺼짐·다른 앱
    return true;
  };
  async function tick() {
    if (st.stopped || st.busy) return;
    st.active = active();
    if (!st.active) return;
    const g = room.state.game;
    if (st.gid !== g.gid) {                       // 새 판: 이미 보낸 수는 방 기록에서 (새로 고침해도 한도 유지)
      st.gid = g.gid; st.lastAt = null; st.lastPos = null; st.backoff = 1;
      st.count = room.posCount ? room.posCount(myId) : 0;
    }
    const fix = getFix();
    const now = Date.now();
    const sn = room.serverNow ? room.serverNow() : now;
    if (!shouldSend(now, fix, { ...st, endsAt: room.state.endsAt, serverNow: sn })) return;
    st.busy = true; st.lastAt = now;
    try {
      await room.send(posMessage(g.gid, fix, sn), { once: true });     // 실패해도 다시 시도하지 않음(다음 차례에)
      st.lastPos = { lat: fix.lat, lng: fix.lng }; st.count++; st.sent++; st.backoff = 1;
    } catch (e) {
      st.fails++; st.backoff = Math.min(POS.BACKOFF_MAX, st.backoff * 2);   // 실패하면 덜 자주
      console.warn('[위치] 못 보냄', e && e.message);
    } finally { st.busy = false; }
  }
  const iv = setInterval(tick, 1000);
  setTimeout(tick, 300);
  return {
    poke: () => { tick(); },
    stop() { st.stopped = true; clearInterval(iv); },
    debug: st,
  };
}
