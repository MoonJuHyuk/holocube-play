// 카메라 도우미 (야외·집 안 모드가 같이 씀). https 주소(또는 localhost)에서만 켜짐

/**
 * video 태그에 뒤쪽 카메라 화면 띄우기.
 * 돌려줌: Promise<{ stream, stop() }>. 실패하면 Error (message 는 아이가 읽을 수 있는 한국어)
 */
export async function startCamera(video, { facing = 'environment', width = 1280, height = 720 } = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
    throw new Error('이 폰(주소)에서는 카메라를 쓸 수 없어요. https 주소로 열어 주세요.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: facing }, width: { ideal: width }, height: { ideal: height } } });
  } catch (e) {
    if (e && e.name === 'NotAllowedError') throw new Error('카메라를 허용해 주세요. (주소창 옆 자물쇠 → 카메라 허용)');
    throw new Error('카메라를 켜지 못했어요: ' + (e && e.message || e));
  }
  video.setAttribute('playsinline', ''); video.muted = true; video.autoplay = true;
  video.srcObject = stream;
  try { await video.play(); } catch (e) {}
  return { stream, stop() { stream.getTracks().forEach((t) => t.stop()); if (video.srcObject === stream) video.srcObject = null; } };
}

/**
 * 지금 카메라 화면 한 장을 canvas 로 (가로 maxW 이하로 줄임). 사진 특징·확인받기 사진용
 */
export function grabFrame(video, maxW = 320) {
  const vw = video.videoWidth || 0, vh = video.videoHeight || 0;
  if (!vw || !vh) return null;
  const s = Math.min(1, maxW / vw);
  const cv = document.createElement('canvas');
  cv.width = Math.round(vw * s); cv.height = Math.round(vh * s);
  cv.getContext('2d').drawImage(video, 0, 0, cv.width, cv.height);
  return cv;
}

/**
 * canvas → 작은 jpeg dataURL. maxBytes 넘으면 품질을 낮춰 다시 (게임 방 쪽지가 커지지 않게)
 */
export function toSmallJpeg(canvas, { maxW = 160, quality = 0.6, maxBytes = 6000 } = {}) {
  let src = canvas;
  if (canvas.width > maxW) {
    src = document.createElement('canvas');
    src.width = maxW; src.height = Math.round(canvas.height * maxW / canvas.width);
    src.getContext('2d').drawImage(canvas, 0, 0, src.width, src.height);
  }
  let q = quality, url = src.toDataURL('image/jpeg', q);
  while (url.length * 0.75 > maxBytes && q > 0.2) { q -= 0.1; url = src.toDataURL('image/jpeg', q); }
  return url;
}
