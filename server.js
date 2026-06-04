const express = require('express');
const net = require('net');
const http = require('http');

const GATEWAY_HOST = process.env.GATEWAY_HOST || '127.0.0.1';
const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '5070', 10);
const GATEWAY_HTTP = process.env.GATEWAY_HTTP || `http://${GATEWAY_HOST}:3001`;
const SERVER_PORT = parseInt(process.env.SERVER_PORT || '3002', 10);
const gatewayApiUrl = new URL(GATEWAY_HTTP);

// ── IECP 체크섬 ──────────────────────────────────────────────────────────────
function calcChecksum(buf, start, end) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += buf[i];
  return ('0000' + (sum % 10000)).slice(-4);
}

// ── IECP 프레임 빌드 (addressType=J, JSON 페이로드) ───────────────────────────
let txCounter = 0;
function buildFrame({ deviceId, functionCode, pageId = '00', requestType = '2', payload }) {
  const data = payload ? Buffer.from(JSON.stringify(payload), 'utf8') : Buffer.alloc(0);
  const dataLength = data.length;
  const txId = ((++txCounter) % 10000).toString().padStart(4, '0');

  // 총 크기: 34(헤더) + dataLength + 4(체크섬) + 1(ETX)
  const buf = Buffer.alloc(39 + dataLength);
  let pos = 0;

  buf.write('@', pos++);
  buf.write('T', pos++);
  buf.write(txId, pos); pos += 4;
  buf.write('1', pos++);                                    // transactionSize
  buf.write('1', pos++);                                    // transactionSeq
  buf.write(requestType, pos++);
  buf.write('S', pos++);                                    // destination=Service
  buf.write('0000', pos); pos += 4;                         // serviceId
  buf.write(deviceId.slice(0, 7).padEnd(7, ' ') + ' ', pos); pos += 8; // deviceId (7+reserved)
  buf.write(functionCode, pos); pos += 3;
  buf.write(pageId.padStart(2, '0'), pos); pos += 2;
  buf.write('J', pos++);                                    // addressType=JSON
  buf.write('000', pos); pos += 3;                          // address
  buf.write(dataLength.toString().padStart(3, '0'), pos); pos += 3;

  if (dataLength > 0) { data.copy(buf, pos); pos += dataLength; }

  buf.write(calcChecksum(buf, 10, pos), pos); pos += 4;
  buf.write('!', pos);

  return buf;
}

// ── 장비 시뮬레이터 ───────────────────────────────────────────────────────────
class DeviceSimulator {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.socket = null;
    this.interval = null;
    this.running = false;
    this.connected = false;

    // 압력 상태
    this.PTcur = 1.5 + Math.random() * 0.3;
    this.PTb = 1.5;
    this.Pcon = 1.8;
    this.Pcon_init = 1.8;

    // 운영 상태
    this.operationStatus = '1'; // 0: 정지, 1: 설정 운전, 2: 자동 운전
    this.operation = '1'; // 1: 활동없음, 2: 승압중, 3: 감압중
    this.remainTimeMinutes = 0;
    this.remainTimeSeconds = 0;
    this.statusCode = 0;

    // 설정값
    this.dataCycle = 1;
    this.dataCycleUnit = '2'; // 1: 초, 2: 분, 3: 시
    this.networkCycle = 1;
    this.networkCycleUnit = '2';

    // 카운터
    this.sendCount = 0;
    this.lastPTb = this.PTcur;
    this.lastPTb_datetime = new Date();
  }

  connect() {
    return new Promise((resolve, reject) => {
      if (this.socket && this.connected) { resolve(); return; }

      const sock = new net.Socket();
      sock.connect(GATEWAY_PORT, GATEWAY_HOST, () => {
        this.socket = sock;
        this.connected = true;
        console.log(`[${this.id}] 게이트웨이 연결`);
        resolve();
      });
      sock.on('data', (buf) => this._handleData(buf)); // Page 300 제어 수신
      sock.on('error', (e) => {
        this.connected = false;
        this.socket = null;
        console.error(`[${this.id}] 연결 오류:`, e.message);
        reject(e);
      });
      sock.on('close', () => {
        this.connected = false;
        this.socket = null;
        console.log(`[${this.id}] 연결 종료`);
      });
    });
  }

  async start() {
    try {
      await this.connect();
    } catch {
      console.error(`[${this.id}] 게이트웨이에 연결할 수 없습니다.`);
      return false;
    }
    this.running = true;
    this._sendData();
    this.interval = setInterval(() => this._sendData(), 3000);
    return true;
  }

  stop() {
    this.running = false;
    if (this.interval) { clearInterval(this.interval); this.interval = null; }
  }

  _handleData(buf) {
    try {
      // 최소 34 bytes 필요 (헤더)
      if (buf.length < 34) return;

      // 기본 필드 파싱
      const functionCode = buf.slice(22, 25).toString();
      const dataLength = parseInt(buf.slice(31, 34).toString(), 10);

      // Page 300 (장비 제어) 처리
      if (functionCode === '300') {
        const dataStart = 34;
        if (buf.length < dataStart + dataLength) return;

        // data: requestType(2) + operation(1)
        const requestType = buf.slice(dataStart, dataStart + 2).toString();
        const operation = buf.slice(dataStart + 2, dataStart + 3).toString();

        console.log(`[${this.id}] 제어 수신: requestType=${requestType}, operation=${operation}`);

        if (requestType === '00') {
          // 운전/정지 명령
          if (operation === '1') {
            this.operationStatus = '1'; // 운전 모드
            this.operation = '1'; // 활동없음
            console.log(`[${this.id}] 🟢 운전 시작`);
          } else if (operation === '2') {
            this.operationStatus = '0'; // 정지 모드
            this.operation = '1';
            console.log(`[${this.id}] 🛑 정지`);
          }
        }
      }
    } catch (e) {
      console.error(`[${this.id}] 데이터 처리 오류:`, e.message);
    }
  }

  _sendData() {
    if (!this.socket || !this.connected) return;

    // 압력 랜덤 변동 + 운전 상태 시뮬레이션
    const oldPTcur = this.PTcur;
    this.PTcur += (Math.random() - 0.5) * 0.04;
    this.PTcur = Math.max(1.2, Math.min(2.3, this.PTcur));

    // 5초마다 한 번씩 직전 압력 업데이트
    if (this.sendCount % 2 === 0) {
      this.PTb = oldPTcur;
      this.lastPTb_datetime = new Date();
    }

    // 운전 상태 시뮬레이션 (20% 확률로 상태 변경)
    if (Math.random() < 0.2) {
      const states = ['1', '2', '3'];
      this.operation = states[Math.floor(Math.random() * states.length)];
    }

    // 대기시간 시뮬레이션
    if (this.operation !== '1') {
      this.remainTimeMinutes = Math.floor(Math.random() * 5);
      this.remainTimeSeconds = Math.floor(Math.random() * 60);
    } else {
      this.remainTimeMinutes = 0;
      this.remainTimeSeconds = 0;
    }

    const now = new Date();
    const statusDatetime = now.toISOString().replace(/\D/g, '').slice(0, 14);
    const PTb_datetime = this.lastPTb_datetime.toISOString().replace(/\D/g, '').slice(0, 14);
    const Pcon_datetime = now.toISOString().split('T')[0].replace(/-/g, '');

    const payload = {
      dataCycle: this.dataCycle,
      dataCycleUnit: this.dataCycleUnit,
      networkCycle: this.networkCycle,
      networkCycleUnit: this.networkCycleUnit,
      statusDatetime,
      operationStatus: this.operationStatus,
      PTcur: parseFloat(this.PTcur.toFixed(2)),
      PTb_datetime,
      PTb: parseFloat(this.PTb.toFixed(2)),
      Pcon_datetime,
      Pcon_init: parseFloat(this.Pcon_init.toFixed(2)),
      Pcon: parseFloat(this.Pcon.toFixed(2)),
      PEcur: parseFloat((this.PTcur - 0.05).toFixed(2)),
      operation: this.operation,
      remainTimeMinutes: this.remainTimeMinutes,
      remainTimeSeconds: this.remainTimeSeconds,
      statusCode: this.statusCode,
    };

    const frame = buildFrame({ deviceId: this.id, functionCode: '700', pageId: '00', requestType: '2', payload });
    this.socket.write(frame);
    this.sendCount++;
    console.log(`[${this.id}] 전송 #${this.sendCount} PTcur=${payload.PTcur} Op=${payload.operation}`);
  }

  disconnect() {
    this.stop();
    if (this.socket) { this.socket.destroy(); this.socket = null; }
    this.connected = false;
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      connected: this.connected,
      running: this.running,
      // 압력 상태
      PTcur: parseFloat(this.PTcur.toFixed(2)),
      PTb: parseFloat(this.PTb.toFixed(2)),
      Pcon: parseFloat(this.Pcon.toFixed(2)),
      PEcur: parseFloat((this.PTcur - 0.05).toFixed(2)),
      // 운영 상태
      operationStatus: this.operationStatus,
      operation: this.operation,
      remainTimeMinutes: this.remainTimeMinutes,
      remainTimeSeconds: this.remainTimeSeconds,
      statusCode: this.statusCode,
      // 카운터
      sendCount: this.sendCount,
    };
  }
}

// ── 장비 관리 ─────────────────────────────────────────────────────────────────
const devices = new Map();
let deviceCounter = 0;

function generateDeviceId() {
  deviceCounter++;
  return 'SPC' + deviceCounter.toString().padStart(4, '0');
}

// ── Express API ───────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.sendStatus(200); return; }
  next();
});

// 장비 목록
app.get('/api/devices', (req, res) => {
  res.json([...devices.values()].map(d => d.toJSON()));
});

// 장비 추가
app.post('/api/devices', (req, res) => {
  const name = req.body.name || `장비 ${deviceCounter + 1}`;
  const id = generateDeviceId();
  const dev = new DeviceSimulator(id, name);
  devices.set(id, dev);
  console.log(`장비 추가: ${id} (${name})`);
  res.json(dev.toJSON());
});

// 기동
app.post('/api/devices/:id/start', async (req, res) => {
  const dev = devices.get(req.params.id);
  if (!dev) { res.status(404).json({ error: 'not found' }); return; }
  const ok = await dev.start();
  res.json({ ok, ...dev.toJSON() });
});

// 정지
app.post('/api/devices/:id/stop', (req, res) => {
  const dev = devices.get(req.params.id);
  if (!dev) { res.status(404).json({ error: 'not found' }); return; }
  dev.stop();
  res.json(dev.toJSON());
});

// 장비 삭제
app.delete('/api/devices/:id', (req, res) => {
  const dev = devices.get(req.params.id);
  if (!dev) { res.status(404).json({ error: 'not found' }); return; }
  dev.disconnect();
  devices.delete(req.params.id);
  res.json({ ok: true });
});

// 게이트웨이 히스토리 프록시
app.get('/api/gateway/history', (req, res) => {
  const deviceId = req.query.deviceId || '';
  const url = `${GATEWAY_HTTP}/api/history${deviceId ? `?deviceId=${deviceId}` : ''}`;
  http.get(url, (gwRes) => {
    let body = '';
    gwRes.on('data', c => body += c);
    gwRes.on('end', () => res.send(body));
  }).on('error', () => res.json([]));
});

// 게이트웨이 장비 상태 프록시
app.get('/api/gateway/devices', (req, res) => {
  http.get(`${GATEWAY_HTTP}/api/devices`, (gwRes) => {
    let body = '';
    gwRes.on('data', c => body += c);
    gwRes.on('end', () => res.send(body));
  }).on('error', () => res.json({}));
});

// 게이트웨이 데이터 초기화
app.post('/api/gateway/clear', (req, res) => {
  const options = {
    hostname: gatewayApiUrl.hostname,
    port: parseInt(gatewayApiUrl.port || '80', 10),
    path: '/api/clear', method: 'POST',
  };
  const gwReq = http.request(options, (gwRes) => {
    let body = '';
    gwRes.on('data', c => body += c);
    gwRes.on('end', () => res.send(body));
  });
  gwReq.on('error', () => res.json({ ok: false }));
  gwReq.end();
});

app.listen(SERVER_PORT, () => {
  console.log(`✅ Device Simulator API :${SERVER_PORT}`);
});
