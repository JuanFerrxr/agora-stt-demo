import { app } from './app.js';
import { config, missingConfig } from './config.js';
import { stopAll } from './stt.js';

const server = app.listen(config.port, () => {
  console.log(`API on http://localhost:${config.port}`);
  const missing = missingConfig();
  if (missing.length) console.warn(`Missing in server/.env: ${missing.join(', ')}`);
});

async function shutdown() {
  console.log('Stopping STT agents…');
  await stopAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
