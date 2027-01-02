import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { offeredLines, seedTrustedHost, trustHostKey } from './known-hosts.js';

/* A real ed25519 blob, including the + and / that base64 needs. */
const ED25519 = 'AAAAC3NzaC1lZDI1NTE5AAAAID0+MqB/vYIgUZmGCE4TIPBF8YMhw+O1L+AfVIqghFl5';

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

test('a bracketed IPv6 host is recorded, and an unbracketed one is rejected', () => {
  const file = tempFile();
  const line = lineFor('[2001:db8::1]');
  const withPort = lineFor('[2001:db8::1]:2222');

  trustHostKey('[2001:db8::1]', 22, line, file);
  trustHostKey('[2001:DB8::1]', 2222, withPort, file);

  assert.equal(fs.readFileSync(file, 'utf8'), `${line}\n${withPort}\n`);
  rejects(() => trustHostKey('2001:db8::1', 22, line, file));
  rejects(() => trustHostKey('::1', 22, lineFor('[::1]'), file));
  assert.equal(fs.readFileSync(file, 'utf8'), `${line}\n${withPort}\n`);
});

test('security-key and larger ECDSA types are accepted', () => {
  const file = tempFile();
  const types = [
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'sk-ecdsa-sha2-nistp256@openssh.com',
    'sk-ssh-ed25519@openssh.com',
  ];

  for (const type of types) {
    trustHostKey('spark.local', 22, `spark.local ${type} ${ED25519}`, file);
  }

  const stored = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.deepEqual(stored.map((line) => line.split(' ')[1]), types);
});

test('a scan offers only lines this host can record', () => {
  const stdout = [
    lineFor('spark.local'),
    `spark.local ssh-dss ${ED25519}`,
    lineFor('other.local'),
    `# comment`,
    `spark.local ecdsa-sha2-nistp384 ${ED25519} scanned`,
  ].join('\n');

  assert.deepEqual(offeredLines(stdout, 'spark.local', 22), [
    lineFor('spark.local'),
    `spark.local ecdsa-sha2-nistp384 ${ED25519}`,
  ]);
});

test('an existing known_hosts line is copied when this file has none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'known-hosts-'));
  const dest = path.join(dir, 'known_hosts');
  const source = path.join(dir, 'user_known_hosts');
  const wanted = lineFor('spark.local');
  const hashed = `|1|mEMck80QqL8st3kY8esECLeujPk=|+POdOgIFgkYXh6ZP7FYWkC1m/L8= ssh-ed25519 ${ED25519}`;
  const portLine = `|1|E3I86lakdD/4kK7E7KvOFj9PriM=|55mHfmKkMv631Jn0FU5oGtnmdls= ssh-ed25519 ${ED25519}`;
  const ipv6 = lineFor('[2001:db8::1]');
  fs.writeFileSync(source, [
    lineFor('other.local'),
    'spark.example.com ssh-ed25519 ' + ED25519,
    '*.example.com ssh-ed25519 ' + ED25519,
    '!gone.example.com,*.example.com ssh-ed25519 ' + ED25519,
    hashed,
    portLine,
    ipv6,
  ].join('\n') + '\n');

  seedTrustedHost('Spark.Local', 22, dest, [source]);
  seedTrustedHost('Spark.Local', 22, dest, [source]);
  assert.equal(fs.readFileSync(dest, 'utf8'), `${hashed}\n`);

  const wild = path.join(dir, 'wild');
  seedTrustedHost('spark.example.com', 22, wild, [source]);
  assert.equal(fs.readFileSync(wild, 'utf8'), [
    `spark.example.com ssh-ed25519 ${ED25519}`,
    `*.example.com ssh-ed25519 ${ED25519}`,
    `!gone.example.com,*.example.com ssh-ed25519 ${ED25519}`,
  ].join('\n') + '\n');

  const onlyNegated = path.join(dir, 'only-negated');
  fs.writeFileSync(onlyNegated, `!gone.example.com,*.example.com ssh-ed25519 ${ED25519}\n`);
  const negated = path.join(dir, 'negated');
  seedTrustedHost('gone.example.com', 22, negated, [onlyNegated]);
  assert.equal(fs.readFileSync(negated, 'utf8'), '');

  const byPort = path.join(dir, 'port');
  seedTrustedHost('spark.local', 2222, byPort, [source]);
  assert.equal(fs.readFileSync(byPort, 'utf8'), `${portLine}\n`);

  const byIp = path.join(dir, 'ipv6');
  seedTrustedHost('[2001:DB8::1]', 22, byIp, [source]);
  assert.equal(fs.readFileSync(byIp, 'utf8'), `${ipv6}\n`);

  fs.writeFileSync(dest, `${wanted}\n`);
  seedTrustedHost('spark.local', 22, dest, [source]);
  assert.equal(fs.readFileSync(dest, 'utf8'), `${wanted}\n`);
});
