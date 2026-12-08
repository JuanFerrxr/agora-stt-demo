async function request(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Is it running (npm run dev)?');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return json;
}

export const api = {
  health: () => request('/api/health'),
  token: (channel, uid, name) =>
    request(`/api/token?channel=${encodeURIComponent(channel)}&uid=${uid}&name=${encodeURIComponent(name)}`),
  participants: (channel) => request(`/api/participants?channel=${encodeURIComponent(channel)}`),
  sttStart: (channel) => request('/api/stt/start', { method: 'POST', body: { channel } }),
  sttStop: (channel) => request('/api/stt/stop', { method: 'POST', body: { channel } }),
  sttStatus: (channel) => request(`/api/stt/status?channel=${encodeURIComponent(channel)}`),
  summary: (segments) => request('/api/summary', { method: 'POST', body: { segments } }),
};

export function stopSttOnUnload(channel) {
  navigator.sendBeacon?.('/api/stt/stop', new Blob([JSON.stringify({ channel })], { type: 'text/plain' }));
}
