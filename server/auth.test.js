import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import {
  apiRequestAllowed,
  enforceApiAuth,
  isLoopbackHost,
  listenRefusal,
  tokenConfigured,
  tokensEqual,
  websocketAllowed,
} from './auth.js';

const TOKEN = 'test-token-value';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('config.apiToken mirrors API_TOKEN and is empty when it is unset', () => {
  const expected = process.env.API_TOKEN || '';
  assert.equal(config.apiToken === expected, true);
  assert.equal(typeof config.apiToken, 'string');
});

test('tokensEqual matches the whole token and tolerates a different length', () => {
  assert.equal(tokensEqual(TOKEN, TOKEN), true);
  assert.equal(tokensEqual(TOKEN, TOKEN.slice(0, -1)), false);
  assert.equal(tokensEqual(TOKEN, `${TOKEN}x`), false);
  assert.equal(tokensEqual(TOKEN, 'test-token-valuE'), false);
  assert.equal(tokensEqual(TOKEN, ''), false);
  assert.equal(tokensEqual('', ''), true);
});

test('loopback is only 127.0.0.1 and ::1', () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('::1'), true);
  for (const host of ['0.0.0.0', '::', 'localhost', '192.168.1.20', '::ffff:127.0.0.1', '']) {
    assert.equal(isLoopbackHost(host), false, host);
  }
});

test('a non-loopback bind is refused only when API_TOKEN is empty', () => {
  assert.equal(listenRefusal('127.0.0.1', ''), null);
  assert.equal(listenRefusal('::1', undefined), null);
  assert.equal(listenRefusal('127.0.0.1', TOKEN), null);
  assert.equal(listenRefusal('0.0.0.0', TOKEN), null);
  assert.equal(listenRefusal('192.168.1.20', TOKEN), null);

  for (const host of ['0.0.0.0', '::', 'localhost', '10.0.0.5', '']) {
    const line = listenRefusal(host, '');
    assert.equal(tokenConfigured(''), false);
    assert.match(line, /API_TOKEN/);
    assert.equal(line.includes('\n'), false);
    assert.equal(listenRefusal(host, undefined), line);
  }
});

test('the server exits 1 before listen when the bind is not loopback and no token is set', () => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spark-auth-'));
  try {
    for (const apiToken of [undefined, '']) {
      const env = {
        ...process.env,
        BIND_HOST: '0.0.0.0',
        PORT: '0',
        CONFIG_DIR: configDir,
        DEMO_MODE: '',
      };
      if (apiToken === undefined) delete env.API_TOKEN;
      else env.API_TOKEN = apiToken;

      const result = spawnSync(process.execPath, ['server/index.js'], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 5000,
      });

      assert.equal(result.status, 1, result.stderr || result.error?.message);
      assert.match(result.stderr, /refusing to listen on 0\.0\.0\.0: API_TOKEN is required/);
      assert.equal(`${result.stdout}`, '');
      assert.equal(result.stderr.includes('listening on'), false);
    }
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('API routes stay open when no token is configured', () => {
  for (const path of ['/nodes', '/vault', '/health', '/api/health']) {
    assert.equal(apiRequestAllowed({
      method: 'GET', path, authorization: undefined, apiToken: '',
    }), true);
    assert.equal(apiRequestAllowed({
      method: 'POST', path, authorization: undefined, apiToken: undefined,
    }), true);
  }
});

test('GET and HEAD /health stay open when a token is configured', () => {
  for (const method of ['GET', 'HEAD']) {
    for (const path of ['/health', '/api/health']) {
      assert.equal(apiRequestAllowed({
        method, path, authorization: undefined, apiToken: TOKEN,
      }), true);
    }
  }
  assert.equal(apiRequestAllowed({
    method: 'HEAD', path: '/nodes', authorization: undefined, apiToken: TOKEN,
  }), false);
  assert.equal(apiRequestAllowed({
    method: 'POST', path: '/health', authorization: undefined, apiToken: TOKEN,
  }), false);
  assert.equal(apiRequestAllowed({
    method: 'GET', path: '/healthcheck', authorization: undefined, apiToken: TOKEN,
  }), false);
});

test('a configured token is required as Authorization Bearer on other API routes', () => {
  const allowed = (authorization) => apiRequestAllowed({
    method: 'GET', path: '/nodes', authorization, apiToken: TOKEN,
  });

  assert.equal(allowed(undefined), false);
  assert.equal(allowed(''), false);
  assert.equal(allowed('Bearer'), false);
  assert.equal(allowed('Bearer wrong'), false);
  assert.equal(allowed(`Bearer ${TOKEN.slice(0, -1)}`), false);
  assert.equal(allowed(`Basic ${TOKEN}`), false);
  assert.equal(allowed(TOKEN), false);
  assert.equal(allowed(`Bearer ${TOKEN}`), true);
  assert.equal(allowed(`bearer ${TOKEN}`), true);

  assert.equal(apiRequestAllowed({
    method: 'POST', path: '/nodes/abc/power', authorization: `Bearer ${TOKEN}`, apiToken: TOKEN,
  }), true);
  assert.equal(apiRequestAllowed({
    method: 'DELETE', path: '/vault/name', authorization: 'Bearer nope', apiToken: TOKEN,
  }), false);
});

test('a refused API request is 401 and does not run the route', () => {
  let nextCalls = 0;
  const res = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };

  enforceApiAuth(
    { method: 'POST', path: '/nodes', headers: {} },
    res,
    () => { nextCalls += 1; },
    TOKEN,
  );

  assert.equal(nextCalls, 0);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, { error: 'unauthorized' });
});

test('an accepted API request calls next and writes no response', () => {
  let nextCalls = 0;
  const res = {
    status() { throw new Error('status should not be called'); },
    json() { throw new Error('json should not be called'); },
  };

  enforceApiAuth(
    { method: 'GET', path: '/health', headers: {} },
    res,
    () => { nextCalls += 1; },
    TOKEN,
  );
  enforceApiAuth(
    { method: 'HEAD', path: '/api/health', headers: {} },
    res,
    () => { nextCalls += 1; },
    TOKEN,
  );
  enforceApiAuth(
    { method: 'GET', path: '/nodes', headers: { authorization: `Bearer ${TOKEN}` } },
    res,
    () => { nextCalls += 1; },
    TOKEN,
  );

  assert.equal(nextCalls, 3);
});

test('the WebSocket accepts every upgrade when no token is configured', () => {
  assert.equal(websocketAllowed('/ws', ''), true);
  assert.equal(websocketAllowed('/ws?token=nope', undefined), true);
  assert.equal(websocketAllowed(undefined, ''), true);
});

test('the WebSocket requires token= when a token is configured', () => {
  assert.equal(websocketAllowed('/ws', TOKEN), false);
  assert.equal(websocketAllowed('/ws?token=', TOKEN), false);
  assert.equal(websocketAllowed('/ws?token=wrong', TOKEN), false);
  assert.equal(websocketAllowed(`/ws?token=${TOKEN.slice(0, -1)}`, TOKEN), false);
  assert.equal(websocketAllowed(`/ws?other=${TOKEN}`, TOKEN), false);
  assert.equal(websocketAllowed(`/ws?token=wrong&token=${TOKEN}`, TOKEN), false);
  assert.equal(websocketAllowed(`/ws?token=${TOKEN}`, TOKEN), true);
  assert.equal(websocketAllowed(`/ws?token=${encodeURIComponent(TOKEN)}&x=1`, TOKEN), true);
  assert.equal(websocketAllowed(`/ws?token=${encodeURIComponent('a/b c')}`, 'a/b c'), true);
  assert.equal(websocketAllowed('not a url', TOKEN), false);
});
