import { useState, useEffect, useRef } from 'react';

const api = (path, opts) => fetch(path, opts).then(r => r.json()).catch(() => null);

function formatDate(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('ko-KR', { hour12: false });
}

function StatusBadge({ connected, running }) {
  if (running)    return <span className="badge green">● 전송 중</span>;
  if (connected)  return <span className="badge blue">● 연결됨</span>;
  return              <span className="badge gray">○ 대기</span>;
}

export default function App() {
  const [devices,  setDevices]  = useState([]);
  const [newName,  setNewName]  = useState('');
  const [loading,  setLoading]  = useState(false);
  const pollerRef = useRef(null);

  const refresh = async () => {
    const devs = await api('/api/devices');
    if (devs)  setDevices(devs);
  };

  useEffect(() => {
    refresh();
    pollerRef.current = setInterval(refresh, 2000);
    return () => clearInterval(pollerRef.current);
  }, []);

  const addDevice = async () => {
    if (!newName.trim()) return;
    setLoading(true);
    await api('/api/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    });
    setNewName('');
    setLoading(false);
    await refresh();
  };

  const toggleDevice = async (id, running) => {
    if (running) {
      // 정지: Gateway 제어 + 시뮬레이터 정지
      await Promise.all([
        api(`/api/devices/${id}/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ operation: '2' }), // '2': 정지
        }),
        api(`/api/devices/${id}/stop`, { method: 'POST' }), // 시뮬레이터 정지
      ]);
    } else {
      // 기동: 시뮬레이터 시작
      await api(`/api/devices/${id}/start`, { method: 'POST' });
    }
    await refresh();
  };

  const removeDevice = async (id) => {
    await api(`/api/devices/${id}`, { method: 'DELETE' });
    await refresh();
  };

  return (
    <div className="app">
      <header className="app-header">
        <h1>SPC 장비 시뮬레이터</h1>
        <p className="subtitle">IECP 프로토콜 · TCP Gateway 연동</p>
      </header>

      {/* 장비 추가 */}
      <section className="section">
        <h2>장비 추가</h2>
        <div className="add-row">
          <input
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addDevice()}
            placeholder="장비 이름 (예: 정압기 1호)"
            className="input"
          />
          <button onClick={addDevice} disabled={loading || !newName.trim()} className="btn primary">
            + 추가
          </button>
        </div>
      </section>

      {/* 장비 목록 */}
      <section className="section">
        <h2>장비 목록 ({devices.length})</h2>
        {devices.length === 0 ? (
          <p className="empty">장비가 없습니다. 위에서 추가하세요.</p>
        ) : (
          <div className="device-grid">
            {devices.map(d => (
              <div key={d.id} className={`device-card ${d.running ? 'running' : ''}`}>
                <div className="device-top">
                  <div>
                    <div className="device-name">{d.name}</div>
                    <div className="device-id">{d.id}</div>
                  </div>
                  <StatusBadge connected={d.connected} running={d.running} />
                </div>
                <div className="device-stats">
                  <div className="stat">
                    <span className="stat-label">현재압력</span>
                    <span className="stat-value">{d.running ? `${d.PTcur} kPa` : '-'}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">설정압력</span>
                    <span className="stat-value">{d.running ? `${d.Pcon} kPa` : '-'}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">연산압력</span>
                    <span className="stat-value">{d.running ? `${d.PEcur} kPa` : '-'}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">전송횟수</span>
                    <span className="stat-value">{d.sendCount}</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">운전상태</span>
                    <span className="stat-value">{
                      d.running ? (d.operationStatus === '1' ? '운전' : d.operationStatus === '2' ? '자동' : d.operationStatus === '0' ? '정지' : '?') : '-'
                    }</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">제어활동</span>
                    <span className="stat-value">{
                      d.running ? (d.operation === '1' ? '없음' : d.operation === '2' ? '승압' : d.operation === '3' ? '감압' : '?') : '-'
                    }</span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">대기시간</span>
                    <span className="stat-value">{d.running ? `${d.remainTimeMinutes}분 ${d.remainTimeSeconds}초` : '-'}</span>
                  </div>
                </div>
                <div className="device-actions">
                  <button
                    onClick={() => toggleDevice(d.id, d.running)}
                    className={`btn ${d.running ? 'danger' : 'success'}`}
                  >
                    {d.running ? '정지' : '기동'}
                  </button>
                  <button onClick={() => removeDevice(d.id)} className="btn ghost">
                    삭제
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

    </div>
  );
}
