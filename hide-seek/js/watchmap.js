// 지켜보기 지도 (숨긴 사람 폰에만): 놀이 구역 · 숨긴 곳 · 미터 격자 · 아이들 위치(켰을 때)
// 아이 위치는 찾는 사람 화면 어디에도 그리지 않음. 이 파일은 net.js 의 지켜보기(watch) 화면만 씀.
import { h } from './core.js?v=6e2d147-1204205459';
import { loadLeaflet, makeMap } from './map.js?v=6e2d147-1204205459';
import { POS } from './possend.js?v=6e2d147-1204205459';

const KID_COLORS = ['#ff5a4e', '#2f5bea', '#8a4fd8', '#ff9f1c', '#e83e8c', '#00a6c8', '#a0612f', '#5c6080'];
const dist = (a, b) => { const k = Math.PI / 180; return Math.hypot((b.lng - a.lng) * k * Math.cos(a.lat * k), (b.lat - a.lat) * k) * 6371008.8; };

/** "12초 전" · "3분 전" */
export function agoText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}초 전` : s < 3600 ? `${Math.floor(s / 60)}분 전` : '오래 전';
}

/**
 * box 안에 지켜보기 지도를 그림. opts.thumbUrl(charKey) → Promise<그림 주소>
 * 돌려줌: { destroy() }
 */
export function createWatchMap(box, room, { thumbUrl } = {}) {
  const g0 = room.state.game;
  const zone = g0.rules && g0.rules.zone && Number.isFinite(g0.rules.zone.lat) ? g0.rules.zone : null;
  const mapEl = h('div', { class: 'map-watch', id: 'watchMap' });
  const kidsEl = h('div', { class: 'map-kids', id: 'watchKids' });
  const fitBtn = h('button', { class: 'chip-btn', type: 'button', id: 'btnFitKids', onclick: () => fitKids() }, '아이들 보기');
  const zoneBtn = h('button', { class: 'chip-btn', type: 'button', onclick: () => fitZone() }, '놀이 구역');
  const note = h('p', { class: 'small muted map-watch-note' });
  box.append(h('h3', { class: 'net-h' }, '지도'), mapEl, h('div', { class: 'map-watch-tools' }, zoneBtn, fitBtn), note, kidsEl);

  let L = null, map = null, dead = false, ro = null;
  const kids = new Map();          // id → { mk, line, color, el }
  const pins = new Map();          // itemId → marker
  const colorOf = new Map();
  const on = () => !!(room.state.game && room.state.game.rules.watchPos);

  function fitZone() {
    if (!map) return;
    if (zone) map.fitBounds(L.latLng(zone.lat, zone.lng).toBounds(zone.r * 2 + 20));
  }
  function fitKids() {
    if (!map) return;
    const ps = room.positions().map((p) => p.trail[p.trail.length - 1]);
    if (!ps.length) { fitZone(); return; }
    const b = L.latLngBounds(ps.map((q) => [q.lat, q.lng]));
    if (zone) b.extend([zone.lat, zone.lng]);
    map.fitBounds(b.pad(0.25), { maxZoom: 19 });
  }

  // 숨긴 곳 핀 (찾은 것은 흐리게)
  function drawPins() {
    if (!map) return;
    const st = room.state;
    (st.game.items || []).forEach((it, i) => {
      if (!it.outdoor) return;
      let mk = pins.get(it.id);
      if (!mk) {
        const html = `<div class="od-pin-in"><img alt=""></div><span class="od-num">${i + 1}</span>`;
        mk = L.marker([it.outdoor.lat, it.outdoor.lng], { icon: L.divIcon({ className: 'od-pin', html, iconSize: [44, 54], iconAnchor: [22, 54] }), interactive: false, keyboard: false }).addTo(map);
        pins.set(it.id, mk);
        const img = mk.getElement() && mk.getElement().querySelector('img');
        if (img && thumbUrl) thumbUrl(it.charKey).then((u) => { if (u) img.src = u; }).catch(() => {});
      }
      const el = mk.getElement();
      if (el) el.classList.toggle('map-pin-found', !!st.found[it.id]);
    });
  }

  // 아이들 위치
  function drawKids() {
    const now = room.serverNow ? room.serverNow() : Date.now();
    const st = room.state;
    const seekers = st.players.filter((p) => p.role === 'seek');
    seekers.forEach((p) => { if (!colorOf.has(p.id)) colorOf.set(p.id, KID_COLORS[colorOf.size % KID_COLORS.length]); });
    if (!on()) {
      note.textContent = '방 규칙에서 "지켜보기에서 아이 위치 보기"를 꺼서 아이 위치는 안 보여요.';
      fitBtn.hidden = true; kidsEl.replaceChildren();
      return;
    }
    const ps = room.positions();
    note.textContent = '아이 폰이 15초쯤마다(움직이면 더 자주) 위치를 보내요. 1분 넘게 소식이 없으면 흐리게 보여요.';
    const rows = [];
    const seen = new Set();
    for (const p of ps) {
      seen.add(p.id);
      if (!colorOf.has(p.id)) colorOf.set(p.id, KID_COLORS[colorOf.size % KID_COLORS.length]);
      const color = colorOf.get(p.id);
      const last = p.trail[p.trail.length - 1];
      const age = now - last.at, stale = age > POS.STALE_MS;
      const name = (st.players.find((x) => x.id === p.id) || p).name || p.name;
      if (map) {
        let k = kids.get(p.id);
        if (!k) {
          const html = `<div class="map-kid" style="--kid:${color}"><span class="map-kid-dot"></span><span class="map-kid-tag"><span class="map-kid-name"></span><span class="map-kid-age"></span></span></div>`;
          const mk = L.marker([last.lat, last.lng], { icon: L.divIcon({ className: 'map-kid-icon', html, iconSize: [0, 0], iconAnchor: [0, 0] }), keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(map);
          const line = L.polyline([], { color, weight: 4, opacity: 0.7, dashArray: '2 7', lineCap: 'round', interactive: false }).addTo(map);
          k = { mk, line };
          kids.set(p.id, k);
        }
        k.mk.setLatLng([last.lat, last.lng]);
        k.line.setLatLngs(p.trail.map((q) => [q.lat, q.lng]));
        k.line.setStyle({ opacity: stale ? 0.3 : 0.7 });
        const el = k.mk.getElement();
        if (el) {
          const kid = el.querySelector('.map-kid');
          kid.classList.toggle('stale', stale);
          kid.dataset.id = p.id;
          el.querySelector('.map-kid-name').textContent = name;
          el.querySelector('.map-kid-age').textContent = agoText(age);
        }
      }
      const zd = zone ? Math.round(dist(zone, last)) : null;
      rows.push(h('div', { class: 'map-kids-row' + (stale ? ' stale' : ''), 'data-id': p.id, style: { '--kid': color } },
        h('span', { class: 'map-kids-dot' }), h('b', {}, name),
        h('span', { class: 'small muted' }, `오차 약 ${Math.round(last.acc)}m` + (zd != null ? ` · 가운데에서 ${zd}m` : '') + (zone && zd > zone.r ? ' (구역 밖!)' : '')),
        h('span', { class: 'map-kids-age small' }, agoText(age))));
    }
    for (const p of seekers) if (!seen.has(p.id)) rows.push(h('div', { class: 'map-kids-row stale', 'data-id': p.id, style: { '--kid': colorOf.get(p.id) } },
      h('span', { class: 'map-kids-dot' }), h('b', {}, p.name), h('span', { class: 'map-kids-age small' }, '아직 위치가 안 왔어요')));
    // 방에서 사라진(다른 판) 표시는 지움
    for (const [id, k] of kids) if (!seen.has(id)) { k.mk.remove(); k.line.remove(); kids.delete(id); }
    kidsEl.replaceChildren(...rows);
    fitBtn.hidden = !ps.length;
  }

  const offPos = room.on('pos', () => drawKids());
  const offState = room.on('state', () => { drawPins(); drawKids(); });
  const iv = setInterval(drawKids, 1000);
  drawKids();

  (async () => {
    try {
      L = await loadLeaflet();
      if (dead) return;
      const c = zone || (g0.items[0] && g0.items[0].outdoor) || { lat: 37.5663, lng: 126.9779 };
      ({ map } = makeMap(L, mapEl, { center: c, zoom: 17, origin: c }));
      if (zone) L.circle([zone.lat, zone.lng], { radius: zone.r, color: '#ff5a4e', weight: 3, dashArray: '8 8', fillOpacity: 0.06, interactive: false }).addTo(map);
      fitZone();
      drawPins(); drawKids();
      if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => map && map.invalidateSize()); ro.observe(mapEl); }
      setTimeout(() => map && map.invalidateSize(), 60);
      watchDebug.map = map;
    } catch (e) {
      mapEl.classList.add('map-watch-fail');
      mapEl.textContent = e.message;
    }
  })();

  return {
    destroy() {
      dead = true; offPos(); offState(); clearInterval(iv);
      if (ro) ro.disconnect();
      if (map) { map.remove(); map = null; }
      watchDebug.map = null;
    },
  };
}
// 시험용 (개발자 도구 __holo.watchmap.debug 는 없음 → window.__watchMap)
export const watchDebug = { map: null };
if (typeof window !== 'undefined') window.__watchMap = watchDebug;
