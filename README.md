# spc-device — SPC 장비 시뮬레이터

IECP 프로토콜 기반 SPC 장비를 시뮬레이션하는 React + Node.js 앱.

## 구조

```
spc-device/
  server.js          → Express + 장비 시뮬레이터 (포트 3002)
  src/App.jsx        → React UI (포트 5173, Vite)
  vite.config.js     → Vite 설정 (API 프록시)
```

**데이터 흐름:**
```
React UI (5173) 
  ↓ /api/* 요청
Express 백엔드 (3002)
  ↓ TCP 연결 & IECP 프레임 빌드
TCP Gateway (5070)
  ↓ 파싱 & 저장
Gateway DB (db.json)
```

## 실행

### 1. Gateway 시작 (별도 터미널)
```bash
cd ../spc-gateway
node index.js
```

### 2. Device Simulator 시작
```bash
npm run dev
```

그러면 자동으로:
- Express 백엔드 `:3002` 시작
- Vite 개발 서버 `:5173` 시작
- 브라우저에서 `http://localhost:5173` 열림

## 사용법

1. **장비 추가**: 이름 입력 → "추가" 버튼
   - 자동으로 ID 생성 (SPC0001, SPC0002, ...)

2. **기동**: "기동" 버튼 클릭
   - 게이트웨이로 TCP 연결
   - 3초마다 Page 700 (실시간 상태) 전송 시작

3. **모니터링**: Gateway 수신 내역 테이블
   - 수신 시각, 압력값, 상태 등 실시간 표시
   - 장비 ID로 필터링 가능

## API 엔드포인트

### Device Simulator (`:3002`)
- `GET /api/devices` — 활성 장비 목록
- `POST /api/devices` — 새 장비 추가
- `POST /api/devices/:id/start` — 기동
- `POST /api/devices/:id/stop` — 정지
- `DELETE /api/devices/:id` — 삭제
- `GET /api/gateway/history?deviceId=...` — Gateway 이력 조회

### Gateway (`:3001`)
- `GET /api/devices` — 수신한 장비 목록 + 최신값
- `GET /api/history?deviceId=...` — 모든 수신 기록
- `POST /api/clear` — 데이터 초기화
