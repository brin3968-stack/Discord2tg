import express from 'express';
import path from 'node:path';
import { ROOT, store } from './store.js';
import { api } from './api.js';
import { syncRuntime, seedDemoHistory } from './discord.js';
import { initAuth, publicAuthRouter, requireAuth, csrfGuard } from './auth.js';
import { startQueueWorker, stopQueueWorker } from './queue.js';
import { renderMetrics } from './metrics.js';

const app = express();
app.disable('x-powered-by');
const PORT = Number(process.env.PORT) || 3780;
const HOST = process.env.HOST || '0.0.0.0';

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(csrfGuard);

initAuth();

app.get('/api/health', (req, res) => res.json({
  ok: true, service: 'discord-relay-hub', ts: Date.now(),
  uptimeSec: Math.floor((Date.now() - store.startedAt) / 1000),
}));

app.get('/metrics', (req, res) => {
  const token = process.env.DRH_METRICS_TOKEN;
  if (token && req.headers.authorization !== `Bearer ${token}`) {
    return res.status(401).type('text/plain').send('Unauthorized\n');
  }
  res.type('text/plain; version=0.0.4').send(renderMetrics());
});

app.use('/api', (req, res, next) => {
  if (req.path === '/auth/login' || req.path === '/auth/logout') return next();
  return requireAuth(req, res, next);
});

publicAuthRouter(api);
app.use('/api', api);

app.use(express.static(path.join(ROOT, 'public'), { maxAge: 0, index: 'index.html' }));
app.get('*', (req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));

app.use((err, req, res, next) => {
  console.error('[api]', err);
  res.status(500).json({ ok: false, error: err.message });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`\n  Discord Relay Hub 已启动`);
  console.log(`  控制台: http://localhost:${PORT}`);
  console.log(`  健康检查: http://localhost:${PORT}/api/health`);
  console.log(`  指标: http://localhost:${PORT}/metrics\n`);
  const freshStart = !store.get('logs').length;
  if (freshStart) seedDemoHistory();
  syncRuntime();
  startQueueWorker();
  store.log('info', 'system', `服务已启动，监听 ${HOST}:${PORT}`);
});

function shutdown(signal) {
  store.log('info', 'system', `收到 ${signal}，正在安全退出`);
  stopQueueWorker();
  store.flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
