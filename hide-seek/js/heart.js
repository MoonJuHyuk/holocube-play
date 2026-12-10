// 두근두근 신호: 하트 그림 + 진동 + 심장 소리가 같은 박자로 뜀
// 단계: 0 꺼짐 · 1 두근… · 2 두근두근 · 3 콩닥콩닥!  (또는 0~1 사이 숫자로 부드럽게)
import { S, h, afterFirstTouch, saveSettings } from './core.js?v=8254207-1211002852';

export const STAGE_LABEL = ['', '두근…', '두근두근', '콩닥콩닥!'];
const STAGE_LEVEL = [0, 0.2, 0.55, 0.9];              // 단계 → 숫자
const VIBE = [null, [70], [50, 90, 40], [40, 60, 40]]; // 단계별 진동 (밀리초: 울림, 쉼, 울림)
// 블록을 쌓아 만든 픽셀 하트 (X = 블록 한 칸, 칸마다 위에 작은 돌기)
const PIX_HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
function pixHeartSvg() {
  let s = '';
  PIX_HEART.forEach((row, y) => [...row].forEach((c, x) => {
    if (c !== 'X') return;
    s += `<rect class="px" x="${x * 10}" y="${y * 10 + 4}" width="10" height="10"/><rect class="pxs" x="${x * 10 + 2.5}" y="${y * 10 + 1}" width="5" height="3"/>`;
  }));
  return s;
}

// 숫자(0~1) → 단계
export function stageOf(level) { return level <= 0 ? 0 : level < 1 / 3 ? 1 : level < 2 / 3 ? 2 : 3; }
// 숫자(0~1) → 1분에 뛰는 수 (약 70 ~ 170)
export function bpmOf(level) { return level <= 0 ? 0 : 45 + 125 * Math.min(1, level); }

// ---------- 심장 소리 (WebAudio로 직접 만듦, 첫 터치 뒤에만) ----------
let ac = null;
export function unlockAudio() {
  try {
    if (!ac) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) ac = new AC(); }
    if (ac && ac.state === 'suspended') ac.resume();
  } catch (e) { ac = null; }
  return !!ac;
}
afterFirstTouch(unlockAudio);

function thump(at, freq, vol) {
  const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(freq * 0.6, at + 0.14);
  f.type = 'lowpass'; f.frequency.value = 180;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
  o.connect(f); f.connect(g); g.connect(ac.destination);
  o.start(at); o.stop(at + 0.2);
}
// "쿵-쿵" 한 번 (lub-dub). level 이 클수록 크고 간격이 짧음
export function playBeat(level = 0.5) {
  if (!S.settings.sound || !ac || ac.state !== 'running') return;
  const now = ac.currentTime + 0.01, vol = 0.35 + 0.55 * Math.min(1, level);
  thump(now, 75, vol);
  thump(now + 0.2 - 0.06 * Math.min(1, level), 62, vol * 0.7);
}
export function vibrateBeat(stage) {
  if (!S.settings.vibrate || !VIBE[stage] || !navigator.vibrate) return;
  try { navigator.vibrate(VIBE[stage]); } catch (e) {}
}

/**
 * 하트 붙이기. container 안에 하트 + 글자를 그림.
 * opts: label(글자 보이기, true) · size(px, 120) · controls(소리·진동 버튼, false) · meter(단계 칸 3개, true)
 *       sound / vibrate (이 하트만 끄기, 기본 true — 전체 설정 S.settings 도 같이 봄)
 * 돌려줌: heart { el, setStage(0~3), setLevel(0~1), setText(글자|null), stage, level, destroy() }
 */
export function createHeart(container, opts = {}) {
  const o = Object.assign({ label: true, size: 120, controls: false, sound: true, vibrate: true }, opts);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '-2 0 74 66'); svg.setAttribute('class', 'heart-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.width = o.size + 'px';
  svg.innerHTML = pixHeartSvg();
  // 콩닥콩닥!(3단계)에서만 보이는 무지개 빛 고리 (css: .heart-widget.stage-3 .heart-rings)
  const rings = h('span', { class: 'heart-rings', style: { '--ring': Math.round(o.size * 1.7) + 'px' } }, h('i'), h('i'));
  const art = h('div', { class: 'heart-art' }, rings, svg);
  // 단계 칸 3개 (1단계 = 1칸 … 3단계 = 3칸)
  const cells = [h('i'), h('i'), h('i')];
  const meter = h('div', { class: 'heart-meter', 'aria-hidden': 'true' }, cells);
  const label = h('div', { class: 'heart-label' });
  const el = h('div', { class: 'heart-widget stage-0' }, art, o.label ? label : null, o.meter === false ? null : meter);
  if (o.controls) el.append(controlsRow());
  container.append(el);

  let level = 0, stage = 0, timer = 0, custom = null, dead = false;
  function beat() {
    timer = 0;
    if (dead || level <= 0) return;
    svg.classList.remove('beat'); void svg.getBoundingClientRect(); svg.classList.add('beat');
    if (o.sound) playBeat(level);
    if (o.vibrate) vibrateBeat(stage);
    timer = setTimeout(beat, 60000 / bpmOf(level));
  }
  function apply() {
    stage = stageOf(level);
    el.className = 'heart-widget stage-' + stage;
    cells.forEach((c, i) => c.classList.toggle('on', i < stage));
    svg.style.setProperty('--beat-ms', Math.round(Math.min(600, 60000 / Math.max(1, bpmOf(level)) * 0.8)) + 'ms');
    label.textContent = custom != null ? custom : STAGE_LABEL[stage];
    api.stage = stage; api.level = level;
    if (level > 0 && !timer) beat();
    if (level <= 0 && timer) { clearTimeout(timer); timer = 0; }
  }
  const api = {
    el, stage: 0, level: 0,
    setLevel(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); apply(); return api; },
    setStage(s) { return api.setLevel(STAGE_LEVEL[Math.max(0, Math.min(3, s | 0))]); },
    setText(t) { custom = t; apply(); return api; },     // 글자 바꾸기 (null = 단계 글자)
    destroy() { dead = true; clearTimeout(timer); el.remove(); },
  };
  apply();
  return api;
}

// 소리·진동 켜기/끄기 버튼 줄 (전체 설정)
export function controlsRow() {
  const mk = (key, on, off) => {
    const b = h('button', { class: 'chip-btn', type: 'button' });
    const draw = () => { b.textContent = S.settings[key] ? on : off; b.classList.toggle('off', !S.settings[key]); };
    b.onclick = () => { S.settings[key] = !S.settings[key]; saveSettings(); unlockAudio(); draw(); };
    draw(); return b;
  };
  return h('div', { class: 'heart-ctrl' }, mk('sound', '소리 켬', '소리 끔'), mk('vibrate', '진동 켬', '진동 끔'));
}
