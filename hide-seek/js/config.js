// 사용자가 바꾸는 설정 (지도)
//
// 브이월드(VWorld) = 국토교통부가 무료로 주는 지도(위성 사진·일반 지도).
// 키는 "등록한 웹 주소"에서만 통해서, 웹 주소(호스트)마다 키를 따로 적어 둡니다.
//  - 새 키를 받으면 아래 표에 '주소': '키' 한 줄을 넣거나 빈 '' 를 채우고 저장
//  - 주소는 주소창의 "호스트" 부분 (예: localhost:8000, moonjuhyuk.github.io)
// 이 키는 웹페이지 안에 그대로 들어가는 "공개용" 키라서 여기에 적어 두어도 됩니다.
// 지금 주소에 맞는 키가 없거나 비어 있으면 OpenStreetMap 지도를 씁니다.
// (키가 있어도 지도 그림이 안 오면 앱이 저절로 OpenStreetMap 으로 바꿔 보여 줌)
export const VWORLD_KEYS = {
  'localhost:8000': '24C54CB3-8B43-42AC-9F4B-97ABEAAE4F22',   // 개발키 (PC 시험용, 2027-06-01 만료)
  'moonjuhyuk.github.io': '2D3E70C9-9172-4D21-80D4-96BE0F5281CE', // GitHub Pages 용 (폰, 2026-12-01 발급, 2027-06-01 만료)
};

// 쪽지 주고받는 저장소 (2026-12-21). ntfy.sh 가 웹페이지에서 보내는 쪽지를 막아서 Firebase 로 바꿈.
// 삼촌 구글 계정의 Firebase 프로젝트 "holocube" → Realtime Database (싱가포르). 공개용 주소라 여기 적어도 됨
// 출입 규칙: firebase/database.rules.json (Firebase 콘솔 → Realtime Database → 규칙 에 붙여 넣음)
export const FIREBASE_DB = 'https://holocube-default-rtdb.asia-southeast1.firebasedatabase.app';

// 지금 주소에 맞는 키 (없으면 '')
export const VWORLD_KEY = (typeof location !== 'undefined' && VWORLD_KEYS[location.host]) || '';
