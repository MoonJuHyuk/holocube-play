// QR 읽기 도구 — 숨바꼭질 [친구에게 받기]와 공방·캐릭터함 [📷 큐브 QR 찍기]가 같이 씀
// BarcodeDetector(안드로이드 크롬 등) 있으면 그것, 없으면 jsQR(CDN, 버전 고정)로 카메라 그림을 읽음
// 시험용: window.__qrFeed('글자') = 지금 열린 읽기 화면에 QR 글자를 바로 넣음 (진짜 카메라 없이)
import { grabFrame } from './camera.js?v=6e2d147-1204205459';

const QR_READ_SRC = ['https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js',
  'https://unpkg.com/jsqr@1.4.0/dist/jsQR.js'];

// ---------- CDN 도구 불러오기 ----------
const libs = {};
export function loadScript(srcs, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!libs[globalName]) libs[globalName] = (async () => {
    for (const src of srcs) {
      try {
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = src; s.async = true; s.crossOrigin = 'anonymous';
          s.onload = res; s.onerror = () => { s.remove(); rej(new Error('못 불러옴')); };
          document.head.append(s);
          setTimeout(() => rej(new Error('너무 오래 걸림')), 10000);
        });
        if (window[globalName]) return window[globalName];
      } catch (e) { /* 다음 주소로 */ }
    }
    libs[globalName] = null;                          // 다음에 다시 해 보게
    throw new Error('도구를 못 불러왔어요');
  })();
  return libs[globalName];
}

/** QR 읽기 함수 만들기 → (video) => Promise<글자|null> */
export async function makeReader() {
  try {
    if ('BarcodeDetector' in window) {
      const fm = await window.BarcodeDetector.getSupportedFormats();
      if (fm.includes('qr_code')) {
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        return async (video) => { const r = await det.detect(video); return r && r[0] ? r[0].rawValue : null; };
      }
    }
  } catch (e) { /* 아래 jsQR 로 */ }
  const jsQR = await loadScript(QR_READ_SRC, 'jsQR');
  return async (video) => {
    const cv = grabFrame(video, 640);
    if (!cv) return null;
    const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
    const r = jsQR(img.data, cv.width, cv.height, { inversionAttempts: 'attemptBoth' });
    return r ? r.data : null;
  };
}

// 지금 열린 읽기 화면의 "글자 받기" (시험용 window.__qrFeed 가 부름)
let active = null;
/** 읽기 화면이 열릴 때 fn 을 걸고, 닫힐 때 돌려받은 함수를 부르기 */
export function setQrHandler(fn) {
  active = fn;
  return () => { if (active === fn) active = null; };
}
window.__qrFeed = (text) => (active ? active(text) : false);
