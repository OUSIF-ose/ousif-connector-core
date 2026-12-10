import { randomUUID } from 'node:crypto';

const base = process.env.OUSIF_API_ROOT || 'http://127.0.0.1:8080/connector/v1/demo';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function api(path, options = {}) {
  const response = await fetch(`${base}${path}`, { ...options, headers: { 'Content-Type': 'application/json' } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || `${response.status}`);
  return body.data;
}

const session = await api('/teleop/sessions', { method: 'POST', body: JSON.stringify({ device_id: 'sim-agibot-d1-ultra-01', owner: `d1-example-${randomUUID()}` }) });
console.log('SESSION', session.session_id, session.simulation);
await api(`/teleop/sessions/${session.session_id}/action`, { method: 'POST', body: JSON.stringify({ action: 'robot.stand' }) });
for (let sequence = 1; sequence <= 40; sequence += 1) {
  const result = await api(`/teleop/sessions/${session.session_id}/heartbeat`, {
    method: 'POST',
    body: JSON.stringify({ sequence, command: { linear_x_m_s: sequence <= 20 ? 0.2 : 0, angular_z_rad_s: 0 }, client_sent_at: new Date().toISOString() }),
  });
  if (sequence === 1 || sequence === 20) console.log('HEARTBEAT', sequence, result.adapter_command);
  await sleep(50);
}
await api(`/teleop/sessions/${session.session_id}/stop`, { method: 'POST', body: '{}' });
await api(`/teleop/sessions/${session.session_id}`, { method: 'DELETE', body: '{}' });
console.log('D1 simulated teleoperation stopped and session released');
