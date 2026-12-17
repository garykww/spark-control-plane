import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trustHostKey } from './known-hosts.js';

/* A real ed25519 blob, including the + and / that base64 needs. */
const ED25519 = 'AAAAC3NzaC1lZDI1NTE5AAAAID0+MqB/vYIgUZmGCE4TIPBF8YMhw+O1L+AfVIqghFl5';
const REAL_KNOWN_HOSTS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'config',
  'known_hosts',
);
const realBefore = fs.existsSync(REAL_KNOWN_HOSTS) ? fs.statSync(REAL_KNOWN_HOSTS).mtimeMs : null;

const tempFile = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'known-hosts-'));
  return path.join(dir, 'known_hosts');
};

const lineFor = (marker) => `${marker} ssh-ed25519 ${ED25519}`;

const rejects = (run) => {
  assert.throws(run, (err) => err.status === 400);
};

test('a good ed25519 line is appended and the file is mode 0600', () => {
  const file = tempFile();
  const line = lineFor('spark.local');

  trustHostKey('spark.local', 22, line, file);

  assert.equal(fs.readFileSync(file, 'utf8'), `${line}\n`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a mismatched host marker is rejected and nothing is written', () => {
  const file = tempFile();

  rejects(() => trustHostKey('spark.local', 22, lineFor('other.local'), file));
  rejects(() => trustHostKey('spark.local', 22, lineFor('[spark.local]:22'), file));

  assert.equal(fs.existsSync(file), false);
});

test('a second line is appended and the same line is not duplicated', () => {
  const file = tempFile();
  const first = lineFor('spark.local');
  const second = lineFor('10.0.0.11');

  trustHostKey('spark.local', undefined, first, file);
  trustHostKey('spark.local', 22, first, file);
  trustHostKey('10.0.0.11', 22, second, file);

  assert.equal(fs.readFileSync(file, 'utf8'), `${first}\n${second}\n`);
});

test('a value containing a newline is rejected', () => {
  const file = tempFile();
  const line = lineFor('spark.local');

  rejects(() => trustHostKey('spark.local', 22, `${line}\n${line}`, file));
  rejects(() => trustHostKey('spark.local\n', 22, line, file));
  rejects(() => trustHostKey('spark.local', '22\n', line, file));
  rejects(() => trustHostKey('spark local', 22, line, file));

  assert.equal(fs.existsSync(file), false);
});

test('a non-default port is stored as [host]:port', () => {
  const file = tempFile();
  const line = lineFor('[spark.local]:2222');

  trustHostKey('spark.local', 2222, line, file);

  assert.equal(fs.readFileSync(file, 'utf8'), `${line}\n`);
  rejects(() => trustHostKey('spark.local', 2222, lineFor('spark.local'), file));
  assert.equal(fs.readFileSync(file, 'utf8'), `${line}\n`);
});

test('comments and shell characters are rejected', () => {
  const file = tempFile();
  const line = lineFor('spark.local');

  rejects(() => trustHostKey('spark.local', 22, `${line} # comment`, file));
  rejects(() => trustHostKey('spark.local', 22, `# ${line}`, file));
  rejects(() => trustHostKey('spark.local', 22, `${line};id`, file));
  rejects(() => trustHostKey('spark.local', 22, 'spark.local ssh-ed25519 $(id)', file));
  rejects(() => trustHostKey('spark.local', 22, `spark.local ssh-dss ${ED25519}`, file));
  rejects(() => trustHostKey('not a host', 22, line, file));

  assert.equal(fs.existsSync(file), false);
});

test('these tests do not touch the real config directory', () => {
  const after = fs.existsSync(REAL_KNOWN_HOSTS) ? fs.statSync(REAL_KNOWN_HOSTS).mtimeMs : null;
  assert.equal(after, realBefore);
});
