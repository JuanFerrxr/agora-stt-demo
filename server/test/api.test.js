import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const fakeAgora = { calls: [], status: 'RUNNING', failJoin: null };
const agoraServer = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    fakeAgora.calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/join')) {
      if (fakeAgora.failJoin) { res.statusCode = fakeAgora.failJoin.code; return res.end(JSON.stringify(fakeAgora.failJoin.body)); }
      return res.end(JSON.stringify({ agent_id: 'agent-123', create_ts: 1, status: 'STARTING' }));
    }
    if (req.url.endsWith('/leave')) return res.end('{}');
    if (req.method === 'GET') return res.end(JSON.stringify({ agent_id: 'agent-123', status: fakeAgora.status }));
    res.statusCode = 404; res.end('{}');
  });
});

let api, app, summarize, _agents;
before(async () => {
  await new Promise((ok) => agoraServer.listen(0, '127.0.0.1', ok));
  Object.assign(process.env, {
    AGORA_APP_ID: '0123456789abcdef0123456789abcdef',
    AGORA_APP_CERTIFICATE: 'fedcba9876543210fedcba9876543210',
    AGORA_CUSTOMER_ID: 'cust-id',
    AGORA_CUSTOMER_SECRET: 'cust-secret',
    AGORA_API_BASE: `http://127.0.0.1:${agoraServer.address().port}`,
    GEMINI_API_KEY: 'fake-key',
    AGORA_STT_BOT_UID: '900001',
  });
  ({ app } = await import('../src/app.js'));
  ({ summarize } = await import('../src/summary.js'));
  ({ _agents } = await import('../src/stt.js'));
  const s = app.listen(0);
  await new Promise((ok) => s.once('listening', ok));
  api = { server: s, url: `http://127.0.0.1:${s.address().port}` };
});
after(() => { api.server.close(); agoraServer.close(); });

const post = (p, b) => fetch(api.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

test('health reports nothing missing', async () => {
  const r = await (await fetch(`${api.url}/api/health`)).json();
  assert.deepEqual(r.missing, []);
  assert.equal(r.sttBotUid, '900001');
});

test('token: returns appId + token, validates input, reserves the bot uid', async () => {
  const ok = await (await fetch(`${api.url}/api/token?channel=demo&uid=1234`)).json();
  assert.equal(ok.appId, process.env.AGORA_APP_ID);
  assert.match(ok.token, /^007/);
  assert.equal((await fetch(`${api.url}/api/token?channel=bad name!&uid=1`)).status, 400);
  assert.equal((await fetch(`${api.url}/api/token?channel=demo&uid=0`)).status, 400);
  assert.equal((await fetch(`${api.url}/api/token?channel=demo&uid=900001`)).status, 400);
});

test('participants: names registered with the token are returned per channel', async () => {
  await fetch(`${api.url}/api/token?channel=names&uid=77&name=Ana%20P%3Cscript%3E`);
  const r = await (await fetch(`${api.url}/api/participants?channel=names`)).json();
  assert.equal(r['77'], 'Ana Pscript');
});

test('stt start: Basic auth, 7.x body with pubBotUid + pubBotToken, no deprecated fields', async () => {
  fakeAgora.calls = [];
  const r = await (await post('/api/stt/start', { channel: 'demo' })).json();
  assert.equal(r.agentId, 'agent-123');
  assert.equal(r.botUid, '900001');
  const join = fakeAgora.calls.find((c) => c.url.endsWith('/join'));
  assert.equal(join.url, `/api/speech-to-text/v1/projects/${process.env.AGORA_APP_ID}/join`);
  assert.equal(join.auth, `Basic ${Buffer.from('cust-id:cust-secret').toString('base64')}`);
  assert.equal(join.body.rtcConfig.channelName, 'demo');
  assert.equal(join.body.rtcConfig.pubBotUid, '900001');
  assert.match(join.body.rtcConfig.pubBotToken, /^007/);
  assert.equal(join.body.rtcConfig.subBotUid, undefined);
  assert.deepEqual(join.body.languages, ['en-US']);
  assert.ok(join.body.maxIdleTime > 0);
});

test('stt start twice reuses the running agent (no second billed agent)', async () => {
  fakeAgora.calls = [];
  const r = await (await post('/api/stt/start', { channel: 'demo' })).json();
  assert.equal(r.reused, true);
  assert.equal(fakeAgora.calls.filter((c) => c.url.endsWith('/join')).length, 0);
});

test('stt status and stop', async () => {
  const s = await (await fetch(`${api.url}/api/stt/status?channel=demo`)).json();
  assert.equal(s.status, 'RUNNING');
  fakeAgora.calls = [];
  const r = await (await post('/api/stt/stop', { channel: 'demo' })).json();
  assert.equal(r.status, 'STOPPED');
  assert.ok(fakeAgora.calls[0].url.endsWith('/agents/agent-123/leave'));
  assert.equal(_agents.size, 0);
});

test('stt start surfaces Agora errors (reason) to the client', async () => {
  fakeAgora.failJoin = { code: 400, body: { detail: 'bad request', reason: 'Invalid token' } };
  const res = await post('/api/stt/start', { channel: 'other' });
  const j = await res.json();
  assert.equal(res.status, 400);
  assert.match(j.error, /Invalid token/);
  fakeAgora.failJoin = null;
});

const segs = [
  { speaker: 'Ana', text: 'Let us ship the demo on Tuesday and I will record the video tonight.', time: '10:01' },
  { speaker: 'Juan', text: 'Okay, I will write the README and fix the token renewal before that.', time: '10:02' },
];

const GOOD = { title: 'Demo plan', summary: 'They planned the demo.', key_points: ['Ship Tuesday'], decisions: ['Ship on Tuesday'],
  action_items: [{ owner: 'Ana', task: 'Record the video', due: 'tonight' }], open_questions: [] };

test('summary: validates the model JSON; bad output falls back to the offline summarizer', async () => {
  const r = await summarize(segs, { generate: async (p) => { assert.match(p, /<transcript>/); return JSON.stringify(GOOD); } });
  assert.equal(r.provider, 'gemini');
  assert.equal(r.fallbackReason, null);
  assert.equal(r.notes.action_items[0].owner, 'Ana');

  const bad = await summarize(segs, { generate: async () => 'not json' });
  assert.equal(bad.provider, 'extractive');
  assert.match(bad.fallbackReason, /valid JSON/);
  const shape = await summarize(segs, { generate: async () => JSON.stringify({ title: 'x' }) });
  assert.equal(shape.provider, 'extractive');
  assert.match(shape.fallbackReason, /unexpected shape/);
});

test('summary: retries a 503 and falls back to the next model', async () => {
  const calls = [];
  const r = await summarize(segs, { retryDelayMs: 1, generate: async (_p, model) => {
    calls.push(model);
    if (model === 'gemini-3.8-flash') throw new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}');
    return JSON.stringify(GOOD);
  } });
  assert.deepEqual(calls, ['gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-flash-latest']);
  assert.equal(r.model, 'gemini-flash-latest');
  assert.equal(r.provider, 'gemini');
});

test('summary: a model that does not exist is skipped without retrying', async () => {
  const calls = [];
  await summarize(segs, { retryDelayMs: 1, generate: async (_p, model) => {
    calls.push(model);
    if (model === 'gemini-3.8-flash') throw new Error('404 NOT_FOUND: models/gemini-3.8-flash is not found');
    return JSON.stringify(GOOD);
  } });
  assert.deepEqual(calls, ['gemini-3.8-flash', 'gemini-flash-latest']);
});

test('summary: all models overloaded -> offline notes; non-transient errors are not retried', async () => {
  const r = await summarize(segs, { retryDelayMs: 1, generate: async () => { throw new Error('503 UNAVAILABLE high demand'); } });
  assert.equal(r.provider, 'extractive');
  assert.match(r.fallbackReason, /overloaded/);
  assert.ok(r.notes.summary.length > 0);

  let n = 0;
  const k = await summarize(segs, { retryDelayMs: 1, generate: async () => { n++; throw new Error('400 API key not valid'); } });
  assert.equal(n, 1);
  assert.equal(k.provider, 'extractive');
  assert.match(k.fallbackReason, /API key not valid/);
});

test('summary: provider "extractive" never calls the model', async () => {
  let called = false;
  const r = await summarize(segs, { provider: 'extractive', generate: async () => { called = true; return '{}'; } });
  assert.equal(called, false);
  assert.equal(r.provider, 'extractive');
  assert.equal(r.fallbackReason, null);
});

test('summary: Gemini down -> Groq writes the notes', async () => {
  const seen = [];
  const r = await summarize(segs, {
    retryDelayMs: 1,
    generate: async () => { throw new Error('429 RESOURCE_EXHAUSTED quota exceeded'); },
    generateGroq: async (msgs, model) => { seen.push(model); assert.match(msgs[1].content, /<transcript>/); return JSON.stringify(GOOD); },
  });
  assert.equal(r.provider, 'groq');
  assert.equal(r.model, 'openai/gpt-oss-120b');
  assert.match(r.fallbackReason, /Gemini: Gemini hit its rate limit/);
  assert.deepEqual(seen, ['openai/gpt-oss-120b']);
});

test('summary: provider "groq" tries Groq first; both failing -> offline with both reasons', async () => {
  const order = [];
  const r = await summarize(segs, {
    provider: 'groq', retryDelayMs: 1,
    generateGroq: async () => { order.push('groq'); throw new Error('401 Invalid API Key'); },
    generate: async () => { order.push('gemini'); throw new Error('400 API key not valid'); },
  });
  assert.deepEqual(order, ['groq', 'gemini']);
  assert.equal(r.provider, 'extractive');
  assert.match(r.fallbackReason, /Groq: .*Invalid API Key.*\| Gemini: .*API key not valid/);
});

test('summary: long model output is clamped instead of rejected', async () => {
  const long = { ...GOOD, summary: 'x'.repeat(3000), key_points: Array.from({ length: 14 }, (_, i) => `point ${i}`) };
  const r = await summarize(segs, { generate: async () => JSON.stringify(long) });
  assert.equal(r.provider, 'gemini');
  assert.ok(r.notes.summary.length <= 1500);
  assert.equal(r.notes.key_points.length, 10);
});

test('extractive notes: owners, due dates, decisions and questions', async () => {
  const { extractiveNotes } = await import('../src/extractive.js');
  const n = extractiveNotes([
    { speaker: 'Ana', text: 'We decided to ship the transcript demo on Tuesday. I will record the demo video tonight.' },
    { speaker: 'Juan', text: 'We need to update the README with the setup steps. Should we add a Spanish transcript option?' },
    { speaker: 'Ana', text: 'The transcript panel works well and the video quality is good for the demo.' },
  ]);
  assert.ok(n.decisions.some((d) => /decided to ship/.test(d)));
  const rec = n.action_items.find((a) => /record the demo video/.test(a.task));
  assert.equal(rec.owner, 'Ana');
  assert.equal(rec.due, 'tonight');
  const readme = n.action_items.find((a) => /README/.test(a.task));
  assert.equal(readme.owner, null);
  assert.ok(n.open_questions.some((q) => /Spanish transcript/.test(q)));
  assert.match(n.title, /^Call notes/);
  assert.match(n.summary, /^Call between Ana, Juan\./);
});

test('summary endpoint returns offline notes when Gemini is not usable', async () => {
  const res = await post('/api/summary', { segments: segs });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(['gemini', 'extractive'].includes(body.provider));
  assert.ok(body.notes.title);
});

test('summary endpoint rejects a too-short transcript without calling the model', async () => {
  const res = await post('/api/summary', { segments: [{ speaker: 'Ana', text: 'hi' }] });
  assert.equal(res.status, 422);
});
