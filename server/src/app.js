import express from 'express';
import { z } from 'zod';
import { config, missingConfig } from './config.js';
import { buildRtcToken, validChannel } from './token.js';
import { startStt, stopStt, queryStt } from './stt.js';
import { summarize } from './summary.js';

export const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.text({ type: 'text/plain', limit: '10kb' }));

const names = new Map();
const cleanName = (n) => String(n ?? '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 40);

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const body = (req) => (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body ?? {});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, missing: missingConfig(), sttBotUid: config.agora.sttBotUid, language: config.agora.sttLanguage });
});

app.get('/api/token', wrap(async (req, res) => {
  const channel = String(req.query.channel ?? '');
  const uid = Number(req.query.uid);
  if (!validChannel(channel)) return res.status(400).json({ error: 'Invalid channel name (letters, numbers, - and _ only, max 64)' });
  if (!Number.isInteger(uid) || uid < 1 || uid > 4294967295) return res.status(400).json({ error: 'Invalid uid' });
  if (String(uid) === String(config.agora.sttBotUid)) return res.status(400).json({ error: 'That uid is reserved for the STT bot' });
  const name = cleanName(req.query.name);
  if (name) {
    if (!names.has(channel)) names.set(channel, new Map());
    names.get(channel).set(String(uid), name);
  }
  res.json({ appId: config.agora.appId, token: buildRtcToken(channel, uid), uid, expiresIn: config.agora.tokenTtlSeconds });
}));

app.get('/api/participants', (req, res) => {
  const channel = String(req.query.channel ?? '');
  res.json(Object.fromEntries(names.get(channel) ?? []));
});

const ChannelBody = z.object({ channel: z.string().refine(validChannel, 'Invalid channel name') });

app.post('/api/stt/start', wrap(async (req, res) => {
  const { channel } = ChannelBody.parse(body(req));
  res.json(await startStt(channel));
}));

app.get('/api/stt/status', wrap(async (req, res) => {
  const channel = String(req.query.channel ?? '');
  if (!validChannel(channel)) return res.status(400).json({ error: 'Invalid channel name' });
  res.json(await queryStt(channel));
}));

app.post('/api/stt/stop', wrap(async (req, res) => {
  const { channel } = ChannelBody.parse(body(req));
  res.json(await stopStt(channel));
}));

const SummaryBody = z.object({
  segments: z.array(z.object({
    speaker: z.string().max(80),
    text: z.string().max(5000),
    time: z.string().max(20).optional(),
  })).max(2000),
});

app.post('/api/summary', wrap(async (req, res) => {
  const { segments } = SummaryBody.parse(body(req));
  res.json(await summarize(segments));
}));

app.use((err, _req, res, _next) => {
  if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid request', issues: err.issues });
  if (err instanceof SyntaxError) return res.status(400).json({ error: 'Invalid JSON' });
  const status = err.status ?? 500;
  if (status >= 500) console.error(err.message, err.agora ?? '');
  res.status(status).json({ error: err.message ?? 'Internal error', agora: err.agora });
});
