import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { api } from './api.js';
import { registry } from '../registry.js';
import { monitor } from '../monitor.js';
import { parseRuns, apiKeyForRun } from '../collectors/planner.js';

/* A made-up value. Nothing in this test is a credential from a real run. */
const FIXTURE = 'sk-fixture-redact-0001';
const ID = 'run-1788000000000-abcd1234';
const NODE = 'node-key-test';
const NOW = 1788000600000;

const poll = (apiKey) => {
  const meta = JSON.stringify({ recipeId: 'fixture', port: 8000, apiKey });
  return (
    `@@HOST@@route-test\n@@RUN@@${ID}\nmeta=${meta}\n` +
    'pid=1\nphase=ready\nstarted=1788000000\nexit=0\ncancelled=0\nalive=0\n'
  );
};

const listen = (app) =>
  new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });

test('the key route returns the fixture key, and 404 without the run or the key', async () => {
  const [run] = parseRuns(poll(FIXTURE), NOW);
  const cloned = structuredClone(run);
  assert.equal(Object.hasOwn(cloned, 'apiKey'), false);
  assert.equal(apiKeyForRun(ID), FIXTURE);

  const originalGet = registry.get;
  const originalSnapshotFor = monitor.snapshotFor;
  const app = express();
  app.use('/api', api);
  const server = await listen(app);
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/api/nodes/${NODE}/runs/${ID}/key`;

  registry.get = (id) => (id === NODE ? { id: NODE, name: 'spark' } : null);
  let runs = [cloned];
  monitor.snapshotFor = () => ({ planner: { runs } });

  try {
    const found = await fetch(url);
    const body = await found.json();
    assert.equal(found.status, 200);
    assert.deepEqual(body, { apiKey: FIXTURE });

    runs = [];
    const missingRun = await fetch(url);
    const missingRunBody = await missingRun.text();
    assert.equal(missingRun.status, 404);
    assert.equal(missingRunBody.includes(FIXTURE), false);

    const [withoutKey] = parseRuns(poll(null), NOW);
    runs = [structuredClone(withoutKey)];
    const missingKey = await fetch(url);
    const missingKeyBody = await missingKey.text();
    assert.equal(missingKey.status, 404);
    assert.equal(missingKeyBody.includes(FIXTURE), false);
    assert.equal(apiKeyForRun(ID), null);
  } finally {
    registry.get = originalGet;
    monitor.snapshotFor = originalSnapshotFor;
    await new Promise((resolve) => server.close(resolve));
  }
});
