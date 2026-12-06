import { store, now } from './store.js';
import { connectedAccountCount, isDemoRunning } from './discord.js';

const HELP = {
  detected: 'Discord messages detected',
  forwarded: 'Messages successfully forwarded to at least one target',
  skipped: 'Messages skipped by dedupe, whitelist, filter or rate limit',
  tgOk: 'Successful Telegram deliveries',
  tgFail: 'Failed Telegram deliveries',
  mailOk: 'Successful email deliveries',
  mailFail: 'Failed email deliveries',
};

export function renderMetrics() {
  const s = store.get('stats');
  const q = store.queueStats();
  const lines = [
    '# HELP drh_up Service is running',
    '# TYPE drh_up gauge',
    'drh_up 1',
    '',
    '# HELP drh_uptime_seconds Seconds since process start',
    '# TYPE drh_uptime_seconds gauge',
    `drh_uptime_seconds ${Math.floor((now() - store.startedAt) / 1000)}`,
    '',
  ];
  for (const [key, desc] of Object.entries(HELP)) {
    lines.push(`# HELP drh_${key}_total ${desc}`, '# TYPE drh_' + key + '_total counter', `drh_${key}_total ${s[key] || 0}`, '');
  }
  lines.push(
    '# HELP drh_queue_pending Failed deliveries waiting for retry',
    '# TYPE drh_queue_pending gauge',
    `drh_queue_pending ${q.pending || 0}`,
    '',
    '# HELP drh_queue_dead Failed deliveries in dead letter queue',
    '# TYPE drh_queue_dead gauge',
    `drh_queue_dead ${q.dead || 0}`,
    '',
    '# HELP drh_discord_connected_accounts Number of connected Discord accounts',
    '# TYPE drh_discord_connected_accounts gauge',
    `drh_discord_connected_accounts ${connectedAccountCount()}`,
    '',
    '# HELP drh_demo_mode Demo data injection enabled',
    '# TYPE drh_demo_mode gauge',
    `drh_demo_mode ${isDemoRunning() ? 1 : 0}`,
    '',
  );
  return lines.join('\n');
}
