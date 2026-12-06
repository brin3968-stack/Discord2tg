import { SocksProxyAgent } from 'socks-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { HttpProxyAgent } from 'http-proxy-agent';
import { ProxyAgent } from 'undici';
import { store } from './store.js';

let cacheKey = '';
let cached = null;

export function getProxyConfig() {
  return store.get('settings').proxy || {
    enabled: false, type: 'socks5', host: '127.0.0.1', port: 1080,
    username: '', password: '', timeout: 30000,
  };
}

export function buildProxyUrl(cfg = getProxyConfig()) {
  const type = ['socks5', 'socks4', 'http', 'https'].includes(cfg.type) ? cfg.type : 'socks5';
  let url = `${type}://`;
  if (cfg.username && cfg.password) url += `${encodeURIComponent(cfg.username)}:${encodeURIComponent(cfg.password)}@`;
  return url + `${cfg.host || '127.0.0.1'}:${Number(cfg.port) || 1080}`;
}

function build() {
  const cfg = getProxyConfig();
  const key = JSON.stringify(cfg);
  if (!cfg.enabled) { cacheKey = key; cached = null; return null; }
  if (cacheKey === key && cached) return cached;
  const url = buildProxyUrl(cfg);
  let agent = null;
  try {
    switch (cfg.type) {
      case 'http': agent = new HttpProxyAgent(url); break;
      case 'https': agent = new HttpsProxyAgent(url); break;
      default: agent = new SocksProxyAgent(url);
    }
  } catch (err) {
    store.log('error', 'proxy', `代理初始化失败: ${err.message}`);
    agent = null;
  }
  cacheKey = key;
  cached = agent ? { agent, dispatcher: new ProxyAgent(url), url } : null;
  if (cached) store.log('info', 'proxy', `代理已启用: ${cfg.type}://${cfg.host}:${cfg.port}`);
  return cached;
}

export function getAgent() { return build()?.agent || undefined; }
export function getDispatcher() { return build()?.dispatcher || undefined; }
export function isProxyEnabled() { return !!build(); }
export function proxyInfo() {
  const cfg = getProxyConfig();
  const on = isProxyEnabled();
  return { enabled: on, type: cfg.type, host: cfg.host, port: cfg.port, hasAuth: !!(cfg.username && cfg.password), url: on ? buildProxyUrl(cfg).replace(/\/\/([^@]+)@/, '//***@') : '' };
}
export function resetProxy() { cacheKey = ''; cached = null; }
