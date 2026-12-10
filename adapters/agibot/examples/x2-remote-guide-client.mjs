import { randomUUID } from 'node:crypto';

const base = process.env.OUSIF_API_ROOT || 'http://127.0.0.1:8080/connector/v1/demo';
const deviceId = 'sim-agibot-x2-01';
const owner = `x2-guide-${randomUUID()}`;
async function api(path, options = {}) {
  const response = await fetch(`${base}${path}`, { ...options, headers: { 'Content-Type': 'application/json' } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || `${response.status}`);
  return body.data;
}
async function dispatch(action, payload = {}) {
  let lease = null;
  if (!['status.query', 'safety.stop'].includes(action)) {
    lease = await api('/leases', { method: 'POST', body: JSON.stringify({ device_id: deviceId, owner, ttl_seconds: 30, scopes: [action] }) });
  }
  const task = await api('/tasks', {
    method: 'POST',
    body: JSON.stringify({
      device_id: deviceId, action, payload, issuer: owner, transaction_id: randomUUID(),
      lease_id: lease?.lease_id || null, lease_generation: lease?.generation || 0,
    }),
  });
  console.log(action.toUpperCase(), JSON.stringify(task.result.acceptance.vendor_message));
  return task;
}

await dispatch('status.query');
await dispatch('guide.start', { route: 'demo-exhibition-route', point_id: 'welcome' });
await dispatch('speech.play', { content_id: 'welcome-zh-CN' });
await dispatch('guide.pause', { reason: 'visitor-interaction' });
await dispatch('guide.resume', { point_id: 'welcome' });
await dispatch('guide.stop', { reason: 'demonstration-complete' });
console.log('X2 simulated remote guide completed; no joystick, RPC hardware estop or live robot claim.');
