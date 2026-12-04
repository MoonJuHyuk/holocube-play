// 지도 공용 도구: Leaflet 불러오기 · 바탕 지도(브이월드 위성/일반 또는 OpenStreetMap) · 미터 격자
// outdoor.js(숨기기·놀이 구역 지도)와 watchmap.js(지켜보기 지도)가 같이 씀.
import { h, toast, load, save } from './core.js?v=6e2d147-1204205459';
import { VWORLD_KEY } from './config.js?v=6e2d147-1204205459';

export const MAX_ZOOM = 22;          // 1m 칸이 보일 만큼 확대 (그림 조각은 19까지만 있어서 그 위는 늘려서 보여 줌)
export const TILE_MAX = 19;          // 지도 그림 조각(타일)이 실제로 있는 최대 확대 (OSM·브이월드 Base/Satellite/Hybrid 모두 19)
const BASE_KEY = 'holocube.map.base.v1';      // 마지막으로 고른 바탕 지도 ('sat' | 'base')
const GRID_KEY = 'holocube.map.grid.v1';      // 격자 켬/끔

// ---------- Leaflet (unpkg 1.9.4, 한 번만) ----------
const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/';
let leafletP = null;
export function loadLeaflet() {
  if (window.L && window.L.map) return Promise.resolve(window.L);
  if (!leafletP) {
    leafletP = new Promise((res, rej) => {
      if (!document.querySelector('link[data-od-leaflet]')) {
        const l = document.createElement('link');
        l.rel = 'stylesheet'; l.href = LEAFLET + 'leaflet.css'; l.dataset.odLeaflet = '1';
        l.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='; l.crossOrigin = '';
        document.head.append(l);
      }
      const s = document.createElement('script');
      s.src = LEAFLET + 'leaflet.js'; s.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='; s.crossOrigin = '';
      const t = setTimeout(() => rej(new Error('지도를 불러오는 데 너무 오래 걸려요.')), 15000);
      s.onload = () => { clearTimeout(t); window.L ? res(window.L) : rej(new Error('지도 도구가 없어요.')); };
      s.onerror = () => { clearTimeout(t); rej(new Error('지도를 불러오지 못했어요. 인터넷을 확인해 주세요.')); };
      document.head.append(s);
    }).catch((e) => { leafletP = null; throw e; });
  }
  return leafletP;
}

// 지도 전용 모양(css/map.css) — index.html 에 없으면 붙임
if (typeof document !== 'undefined' && !document.getElementById('map-css')) {
  const l = document.createElement('link');
  l.id = 'map-css'; l.rel = 'stylesheet'; l.href = new URL('../css/map.css?v=6e2d147-1204205459', import.meta.url).href;
  document.head.append(l);
}

// ---------- 바탕 지도 ----------
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const VW_ATTR = '© <a href="https://www.vworld.kr" target="_blank" rel="noopener">브이월드</a>(국토교통부)';
export function osmLayer(L) {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: TILE_MAX, maxZoom: MAX_ZOOM, attribution: OSM_ATTR });
}
/** 브이월드 WMTS 타일 주소 (공식 안내: /req/wmts/1.0.0/{키}/{레이어}/{z}/{y}/{x}.{png|jpeg}) */
export function vworldUrl(key, layer) {
  return `https://api.vworld.kr/req/wmts/1.0.0/${encodeURIComponent(key)}/${layer}/{z}/{y}/{x}.${layer === 'Satellite' ? 'jpeg' : 'png'}`;
}
let warnedNoKey = false;
export function hasVworld() { return !!String(VWORLD_KEY || '').trim(); }

/**
 * 바탕 지도 붙이기. 키가 있으면 브이월드 위성(+글자층)/일반을 고르는 버튼, 없으면 OpenStreetMap.
 * 브이월드 그림이 하나도 안 오고 오류만 나면(키·주소 문제) 저절로 OpenStreetMap 으로 바꿈.
 * 돌려줌: { kind() → 'sat'|'base'|'osm', set(kind), onChange(fn) }
 */
export function addBaseLayers(L, map, { switcher = true } = {}) {
  const key = String(VWORLD_KEY || '').trim();
  let cur = null, kind = null, broken = false;
  const fns = new Set();
  if (!key) {
    if (!warnedNoKey) { warnedNoKey = true; console.info(`[지도] 지금 주소(${location.host})에 맞는 브이월드 키(js/config.js VWORLD_KEYS)가 없어 OpenStreetMap 지도를 써요.`); }
    cur = osmLayer(L).addTo(map); kind = 'osm';
    return { kind: () => kind, set() {}, onChange(fn) { fns.add(fn); return () => fns.delete(fn); } };
  }
  const opt = { maxNativeZoom: TILE_MAX, maxZoom: MAX_ZOOM, minZoom: 6 };
  // 브이월드 오류 세기: 그림이 하나도 안 왔는데 오류가 4번 넘으면 OSM 으로
  let ok = 0, bad = 0;
  const watch = (lyr) => lyr.on('tileload', () => { ok++; }).on('tileerror', () => {
    bad++;
    if (!broken && ok === 0 && bad >= 4) {
      broken = true;
      console.warn('[지도] 브이월드 지도 그림을 받지 못했어요(키나 등록한 웹 주소를 확인). OpenStreetMap 으로 바꿔요.');
      toast('위성 지도를 못 불러와서 기본 지도로 바꿨어요', 3000);
      set('osm');
    }
  });
  const make = {
    sat: () => L.layerGroup([watch(L.tileLayer(vworldUrl(key, 'Satellite'), { ...opt, attribution: VW_ATTR })),
      L.tileLayer(vworldUrl(key, 'Hybrid'), { ...opt })]),           // 위성 사진 위에 길·이름 글자층
    base: () => watch(L.tileLayer(vworldUrl(key, 'Base'), { ...opt, attribution: VW_ATTR })),
    osm: () => osmLayer(L),
  };
  function set(k) {
    if (broken && k !== 'osm') k = 'osm';
    if (k === kind) return;
    if (cur) map.removeLayer(cur);
    cur = make[k]().addTo(map); kind = k;
    if (k !== 'osm') save(BASE_KEY, k);
    if (btns) for (const [bk, b] of Object.entries(btns)) b.classList.toggle('on', bk === k);
    if (sw) sw.classList.toggle('map-switch-off', broken);
    map.getContainer().dataset.base = k;
    fns.forEach((fn) => fn(k));
  }
  let btns = null, sw = null;
  if (switcher) {
    btns = {
      sat: h('button', { type: 'button', class: 'map-switch-btn', 'data-base': 'sat', onclick: (e) => { e.stopPropagation(); set('sat'); } }, '위성'),
      base: h('button', { type: 'button', class: 'map-switch-btn', 'data-base': 'base', onclick: (e) => { e.stopPropagation(); set('base'); } }, '일반'),
    };
    const Ctl = L.Control.extend({ options: { position: 'topright' },
      onAdd() { sw = h('div', { class: 'map-switch leaflet-bar' }, btns.sat, btns.base); L.DomEvent.disableClickPropagation(sw); return sw; } });
    new Ctl().addTo(map);
  }
  const saved = load(BASE_KEY, 'sat');
  set(saved === 'base' ? 'base' : 'sat');
  return { kind: () => kind, set, onChange(fn) { fns.add(fn); return () => fns.delete(fn); } };
}

// ---------- 미터 격자 ----------
// 기준점(origin)에서 동·서, 남·북으로 정확히 step 미터마다 줄. 위도·경도 → 미터 환산은 기준점 위도 기준
// (놀이 구역 200m 안에서는 오차가 1cm 아래라 충분)
const STEPS = [1, 5, 10, 50, 100, 500, 1000];          // 한 칸 크기(m) 후보
const MAJOR = { 1: 5, 5: 10, 10: 5, 50: 10, 100: 5, 500: 10, 1000: 5 };   // 몇 칸마다 굵은 줄
const CELL_MIN = 25, CELL_MAX = 80;                    // 화면에서 한 칸이 이 정도(px)가 되게

/** 기준 위도에서 위도 1도·경도 1도가 몇 m 인지 */
export function metersPerDeg(lat) {
  const p = (lat * Math.PI) / 180;
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p),
    lng: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p),
  };
}
/** 1m 가 화면에서 몇 px 일 때 고를 칸 크기(m). 25~80px 에 가장 가까운 것. 너무 작으면 null(격자 숨김) */
export function pickStep(pxPerM) {
  if (!(pxPerM > 0)) return null;
  let best = null, bestErr = Infinity;
  for (const s of STEPS) {
    const px = s * pxPerM;
    const err = px < CELL_MIN ? Math.log(CELL_MIN / px) : px > CELL_MAX ? Math.log(px / CELL_MAX) : 0;
    if (err < bestErr - 1e-9) { best = s; bestErr = err; }
  }
  if (best * pxPerM < 8) return null;                  // 1000m 칸도 8px 보다 작으면 너무 멀리 본 것
  return best;
}

/**
 * 미터 격자 붙이기 (가벼운 canvas 한 장, 지도를 움직일 때마다 다시 그림)
 * opts.origin = {lat, lng} 격자 기준점 (없으면 지금 지도 가운데)
 * 돌려줌: { setOrigin(p), setOn(bool), on(), step(), destroy() }
 */
export function addMeterGrid(L, map, { origin = null, on = null } = {}) {
  let org = origin ? { lat: origin.lat, lng: origin.lng } : map.getCenter();
  let shown = on == null ? load(GRID_KEY, true) !== false : !!on;
  let step = null;
  const pane = map.getPane('mapGrid') || map.createPane('mapGrid');
  pane.style.zIndex = 250; pane.style.pointerEvents = 'none';          // 지도 그림(200) 위, 동그라미·핀(400~) 아래
  const cv = L.DomUtil.create('canvas', 'map-grid leaflet-zoom-hide', pane);
  // 구석 표시 "한 칸 = 1m" + 격자 켜기/끄기
  const label = h('span', { class: 'map-grid-label-t' });
  const tog = h('button', { type: 'button', class: 'map-grid-btn', 'aria-label': '격자 켜기/끄기',
    onclick: (e) => { e.stopPropagation(); setOn(!shown); save(GRID_KEY, shown); } }, '격자');
  let box = null;
  const Ctl = L.Control.extend({ options: { position: 'bottomleft' },
    onAdd() { box = h('div', { class: 'map-grid-label' }, tog, label); L.DomEvent.disableClickPropagation(box); return box; } });
  const ctl = new Ctl().addTo(map);

  function draw() {
    const size = map.getSize();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(size.x * dpr), H = Math.round(size.y * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = size.x + 'px'; cv.style.height = size.y + 'px'; }
    L.DomUtil.setPosition(cv, map.containerPointToLayerPoint([0, 0]));
    const ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    const c = map.getCenter();
    const mpd = metersPerDeg(org.lat);
    const p0 = map.latLngToContainerPoint(c);
    const pxPerM = (map.latLngToContainerPoint([c.lat, c.lng + 100 / mpd.lng]).x - p0.x) / 100;
    step = pickStep(pxPerM);
    if (box) {
      box.classList.toggle('off', !shown);
      tog.classList.toggle('on', shown);
      label.textContent = !shown ? '' : step ? `한 칸 = ${step}m · 굵은 줄 ${step * MAJOR[step]}m` : '확대하면 격자가 보여요';
    }
    cv.dataset.step = step || '';
    if (!shown || !step) return;
    const b = map.getBounds();
    const kx0 = Math.floor(((b.getWest() - org.lng) * mpd.lng) / step), kx1 = Math.ceil(((b.getEast() - org.lng) * mpd.lng) / step);
    const ky0 = Math.floor(((b.getSouth() - org.lat) * mpd.lat) / step), ky1 = Math.ceil(((b.getNorth() - org.lat) * mpd.lat) / step);
    if (kx1 - kx0 > 600 || ky1 - ky0 > 600) return;
    const dark = map.getContainer().dataset.base === 'sat';           // 위성 사진 위에는 노란 줄(블록 판), 밝은 지도 위에는 남색 줄
    const col = dark ? ['rgba(255,210,60,.5)', 'rgba(255,210,60,.95)'] : ['rgba(31,42,90,.22)', 'rgba(31,42,90,.55)'];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const mj = MAJOR[step];
    for (const major of [false, true]) {
      ctx.beginPath();
      ctx.strokeStyle = col[major ? 1 : 0]; ctx.lineWidth = major ? 1.6 : 1;
      for (let k = kx0; k <= kx1; k++) {
        if ((k % mj === 0) !== major) continue;
        const x = Math.round(map.latLngToContainerPoint([c.lat, org.lng + (k * step) / mpd.lng]).x) + 0.5;
        ctx.moveTo(x, 0); ctx.lineTo(x, size.y);
      }
      for (let k = ky0; k <= ky1; k++) {
        if ((k % mj === 0) !== major) continue;
        const y = Math.round(map.latLngToContainerPoint([org.lat + (k * step) / mpd.lat, c.lng]).y) + 0.5;
        ctx.moveTo(0, y); ctx.lineTo(size.x, y);
      }
      ctx.stroke();
    }
  }
  let raf = 0;
  const queue = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
  const evs = 'move zoomend resize viewreset';
  map.on(evs, draw);
  map.on('baselayerchange', queue);
  function setOn(v) { shown = !!v; draw(); }
  draw();
  return {
    setOrigin(p) { if (p && Number.isFinite(p.lat)) { org = { lat: p.lat, lng: p.lng }; draw(); } },
    setOn, redraw: queue,
    on: () => shown, step: () => step, origin: () => ({ ...org }),
    destroy() { map.off(evs, draw); cancelAnimationFrame(raf); cv.remove(); ctl.remove(); },
  };
}

/**
 * 지도 한 번에 만들기: Leaflet 지도 + 바탕 지도 + (선택) 미터 격자
 * opts: center{lat,lng}, zoom, origin(격자 기준), grid(true), switcher(true), mapOpts(Leaflet 옵션 더하기)
 */
export function makeMap(L, el, { center, zoom = 17, origin = null, grid = true, switcher = true, mapOpts = {} } = {}) {
  const map = L.map(el, { maxZoom: MAX_ZOOM, zoomControl: true, attributionControl: true, ...mapOpts }).setView([center.lat, center.lng], zoom);
  const base = addBaseLayers(L, map, { switcher });
  const g = grid ? addMeterGrid(L, map, { origin: origin || center }) : null;
  if (g) base.onChange(() => g.redraw());
  return { map, base, grid: g };
}
