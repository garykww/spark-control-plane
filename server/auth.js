import { createHash, timingSafeEqual } from 'node:crypto';

/* The only addresses that may listen with no API_TOKEN. Anything else,
 * including 0.0.0.0, a LAN address, or "localhost", is refused. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1']);

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(host);
}

export function tokenConfigured(apiToken) {
  return typeof apiToken === 'string' && apiToken.length > 0;
}

/*
 * SHA-256 both sides first so timingSafeEqual always compares 32 bytes.
 * A length mismatch would otherwise throw, and a byte-by-byte compare would
 * return early on the first difference.
 */
export function tokensEqual(expected, provided) {
  const left = createHash('sha256').update(String(expected ?? ''), 'utf8').digest();
  const right = createHash('sha256').update(String(provided ?? ''), 'utf8').digest();
  return timingSafeEqual(left, right);
}

/* Null when the process may listen. Otherwise the single line to log before exit. */
export function listenRefusal(bindHost, apiToken) {
  if (isLoopbackHost(bindHost) || tokenConfigured(apiToken)) return null;
  const host = bindHost || '(unset)';
  return `[server] refusing to listen on ${host}: API_TOKEN is required when BIND_HOST is not 127.0.0.1 or ::1`;
}

function isOpenHealth(method, path) {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const pathname = String(path ?? '').split('?')[0];
  return pathname === '/health' || pathname === '/api/health';
}

function bearerToken(authorization) {
  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  if (typeof header !== 'string') return '';
  const match = /^Bearer (.+)$/i.exec(header);
  return match ? match[1] : '';
}

/* True when the request may run. GET and HEAD /health are always open. With no
 * token configured, every request is open. Otherwise the bearer token must match. */
export function apiRequestAllowed({ method, path, authorization, apiToken }) {
  if (isOpenHealth(method, path)) return true;
  if (!tokenConfigured(apiToken)) return true;
  return tokensEqual(apiToken, bearerToken(authorization));
}

/* Sends 401 and does not call next when the request is refused. */
export function enforceApiAuth(req, res, next, apiToken) {
  if (apiRequestAllowed({
    method: req.method,
    path: req.path,
    authorization: req.headers?.authorization,
    apiToken,
  })) {
    next();
    return;
  }
  res.status(401).json({ error: 'unauthorized' });
}

function queryToken(requestUrl) {
  try {
    const url = new URL(requestUrl || '/', 'http://127.0.0.1');
    return url.searchParams.get('token') ?? '';
  } catch {
    return '';
  }
}

/* With no token configured, every upgrade is accepted. Otherwise token= must match. */
export function websocketAllowed(requestUrl, apiToken) {
  if (!tokenConfigured(apiToken)) return true;
  return tokensEqual(apiToken, queryToken(requestUrl));
}
