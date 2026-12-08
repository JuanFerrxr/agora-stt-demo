import { config } from './config.js';
import { buildRtcToken } from './token.js';

// Agora Real-Time STT 7.x REST API (subBotUid/subBotToken are deprecated; only pubBotUid + pubBotToken are sent).
const base = () => `${config.agora.apiBase}/api/speech-to-text/v1/projects/${config.agora.appId}`;

function authHeader() {
  if (!config.agora.customerId || !config.agora.customerSecret) {
    throw Object.assign(new Error('Server is missing AGORA_CUSTOMER_ID or AGORA_CUSTOMER_SECRET'), { status: 503 });
  }
  const raw = `${config.agora.customerId}:${config.agora.customerSecret}`;
  return `Basic ${Buffer.from(raw).toString('base64')}`;
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`${base()}${path}`, {
      method,
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    if (e.status) throw e;
    throw Object.assign(new Error(`Could not reach Agora STT (${e.name})`), { status: 502 });
  }
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) {
    const reason = json.reason || json.detail || json.message || json.raw || res.statusText;
    const err = new Error(`Agora STT ${res.status}: ${reason}`);
    err.status = res.status === 401 || res.status === 403 ? 502 : res.status >= 500 ? 502 : 400;
    err.agora = { httpStatus: res.status, ...json };
    throw err;
  }
  return json;
}

const agents = new Map();

export async function startStt(channelName) {
  const existing = agents.get(channelName);
  if (existing) {
    try {
      const q = await queryStt(channelName);
      if (['IDLE', 'STARTING', 'RUNNING', 'RECOVERING'].includes(q.status)) {
        return { agentId: existing.agentId, status: q.status, botUid: config.agora.sttBotUid, reused: true };
      }
    } catch { /* stale entry: start a new one */ }
    agents.delete(channelName);
  }

  const botUid = config.agora.sttBotUid;
  const body = {
    name: `${channelName}-${Date.now()}`.slice(0, 64),
    languages: [config.agora.sttLanguage],
    maxIdleTime: config.agora.sttMaxIdleSeconds,
    rtcConfig: {
      channelName,
      pubBotUid: String(botUid),
      pubBotToken: buildRtcToken(channelName, botUid),
    },
  };
  const r = await call('POST', '/join', body);
  agents.set(channelName, { agentId: r.agent_id, startedAt: Date.now() });
  return { agentId: r.agent_id, status: r.status, botUid, reused: false };
}

export async function queryStt(channelName) {
  const a = agents.get(channelName);
  if (!a) return { status: 'NOT_STARTED' };
  const r = await call('GET', `/agents/${a.agentId}`);
  return { agentId: a.agentId, status: r.status, message: r.message };
}

export async function stopStt(channelName) {
  const a = agents.get(channelName);
  if (!a) return { status: 'NOT_STARTED' };
  agents.delete(channelName);
  try {
    await call('POST', `/agents/${a.agentId}/leave`);
  } catch (e) {
    if (e.agora?.httpStatus !== 404) throw e;
  }
  return { agentId: a.agentId, status: 'STOPPED' };
}

export async function stopAll() {
  await Promise.allSettled([...agents.keys()].map(stopStt));
}

export const _agents = agents;
