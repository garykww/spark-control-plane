import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { paths } from './config.js';
import { exec } from './exec/local.js';

/*
 * SSH trust is a line that already exists, or one an operator confirms.
 * createSshRunner checks config/known_hosts with StrictHostKeyChecking=yes.
 * A host with no line there is filled from the operator's own known_hosts
 * files. A key that appears in none of them is not written until trustHostKey.
 */

export class KnownHostsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'KnownHostsError';
    this.status = 400;
  }
}

const HOSTNAME_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const KEY_TYPES = new Set([
  'ssh-ed25519',
  'ssh-rsa',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ecdsa-sha2-nistp256@openssh.com',
  'sk-ssh-ed25519@openssh.com',
]);
/* Host marker, key type, and standard base64. Nothing a shell would expand. */
const LINE_CHARS = /^[A-Za-z0-9+/=.:@[\] -]+$/;

const fail = (message) => {
  throw new KnownHostsError(message);
};

function assertBracketedIpv6(host) {
  if (!(host.startsWith('[') && host.endsWith(']') && host.length > 2)) {
    fail('host must be a hostname, an IPv4 address, or a bracketed IPv6 address');
  }
  const inner = host.slice(1, -1);
  if (inner.includes('%') || net.isIP(inner) !== 6) {
    fail('host must be a hostname, an IPv4 address, or a bracketed IPv6 address');
  }
  return host;
}

function assertHost(host) {
  if (typeof host !== 'string' || host.length === 0) fail('host is required');
  if (/[\s]/.test(host)) fail('host must not contain spaces or newlines');
  if (host.length > 255) fail('host is too long');
  if (host.includes(':') || host.includes('[')) return assertBracketedIpv6(host);

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) fail('host must be a hostname, an IPv4 address, or a bracketed IPv6 address');
    return host;
  }

  if (!HOSTNAME_RE.test(host)) fail('host must be a hostname, an IPv4 address, or a bracketed IPv6 address');
  return host;
}

/* Absent means the SSH default. Only that default is stored as a bare host. */
function assertPort(port) {
  if (port === undefined) return 22;
  if (typeof port === 'boolean' || port === null) fail('port must be an integer between 1 and 65535');

  const text = typeof port === 'number' ? String(port) : port;
  if (typeof text !== 'string' || /[\s]/.test(text) || !/^\d+$/.test(text)) {
    fail('port must be an integer between 1 and 65535');
  }

  const value = Number(text);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    fail('port must be an integer between 1 and 65535');
  }
  return value;
}

function hostMarker(host, port) {
  const name = assertHost(host);
  const number = assertPort(port);
  if (number === 22) return name;
  /* Bracketed IPv6 is already wrapped. A second pair would not match ssh. */
  if (name.startsWith('[')) return `${name}:${number}`;
  return `[${name}]:${number}`;
}

function validateKeyLine(host, port, keyLine) {
  const marker = hostMarker(host, port);
  if (typeof keyLine !== 'string' || keyLine.length === 0) fail('keyLine is required');
  if (keyLine.length > 8192) fail('keyLine is too long');
  if (keyLine.includes('\n') || keyLine.includes('\r')) fail('keyLine must be a single line');
  if (keyLine.includes('#')) fail('keyLine must not contain a comment');
  if (!LINE_CHARS.test(keyLine)) fail('keyLine contains a shell character');

  const parts = keyLine.split(' ');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    fail('keyLine must be "<host> <keytype> <base64>"');
  }

  const [seen, keyType, material] = parts;
  if (!KEY_TYPES.has(keyType)) fail('keyLine key type is not supported');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(material)) fail('keyLine key material must be base64');
  if (seen.toLowerCase() !== marker.toLowerCase()) fail('keyLine host marker does not match host and port');
  return keyLine;
}

function readLines(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 0);
}

/* OpenSSH hashes the lowercased marker with HMAC-SHA1. Salt and hash are 20 bytes. */
function hashedMarkerMatches(token, marker) {
  const parts = token.split('|');
  if (parts.length !== 4 || parts[0] !== '' || parts[1] !== '1') return false;
  const salt = Buffer.from(parts[2], 'base64');
  const hash = Buffer.from(parts[3], 'base64');
  if (salt.length !== 20 || hash.length !== 20) return false;
  const mac = crypto.createHmac('sha1', salt).update(marker).digest();
  return crypto.timingSafeEqual(mac, hash);
}

function wildcardMatches(pattern, marker) {
  let regex = '^';
  for (const char of pattern.toLowerCase()) {
    if (char === '*') regex += '.*';
    else if (char === '?') regex += '.';
    else if ('\\.^$+()[]{}|'.includes(char)) regex += `\\${char}`;
    else regex += char;
  }
  return new RegExp(`${regex}$`).test(marker);
}

function hostFieldMatches(field, marker) {
  let matched = false;
  for (const raw of field.split(',')) {
    if (!raw) continue;
    const negated = raw.startsWith('!');
    const pattern = negated ? raw.slice(1) : raw;
    if (!pattern) continue;
    const ok = pattern.startsWith('|')
      ? hashedMarkerMatches(pattern, marker)
      : wildcardMatches(pattern, marker);
    if (ok && negated) return false;
    if (ok) matched = true;
  }
  return matched;
}

function lineMatchesMarker(line, marker) {
  if (!line || line.startsWith('#') || line.length > 8192) return false;
  const parts = line.split(' ');
  const field = parts[0]?.startsWith('@') ? parts[1] : parts[0];
  if (!field) return false;
  return hostFieldMatches(field, marker);
}

/* The files ssh itself would already trust for this user, plus the system file. */
export function userKnownHostFiles() {
  const home = os.homedir();
  return [
    path.join(home, '.ssh', 'known_hosts'),
    path.join(home, '.ssh', 'known_hosts2'),
    '/etc/ssh/ssh_known_hosts',
    '/etc/ssh/ssh_known_hosts2',
  ];
}

/* Creates the config directory and an empty 0600 file when the path is missing. */
export function ensureKnownHostsFile(file = paths.knownHosts) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    const fd = fs.openSync(file, 'wx', 0o600);
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  fs.chmodSync(file, 0o600);
}

function readIfPresent(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/*
 * Copies matching lines from the operator's known_hosts when this file has
 * none for the host. A host that is absent there is left absent.
 */
export function seedTrustedHost(host, port, file = paths.knownHosts, sources = userKnownHostFiles()) {
  const marker = hostMarker(host, port).toLowerCase();
  ensureKnownHostsFile(file);

  const current = fs.readFileSync(file, 'utf8');
  const existing = readLines(current);
  if (existing.some((line) => lineMatchesMarker(line, marker))) return [];

  const copied = [];
  for (const source of sources) {
    const text = readIfPresent(source);
    if (text === null) continue;
    for (const line of readLines(text)) {
      if (!lineMatchesMarker(line, marker)) continue;
      if (existing.includes(line) || copied.includes(line)) continue;
      copied.push(line);
    }
  }
  if (copied.length === 0) return [];

  const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, `${prefix}${copied.join('\n')}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return copied;
}

/*
 * Appends one known_hosts line and nothing else. The same line already in the
 * file is a success, not a second copy.
 */
export function trustHostKey(host, port, keyLine, file = paths.knownHosts) {
  const line = validateKeyLine(host, port, keyLine);
  ensureKnownHostsFile(file);

  const current = fs.readFileSync(file, 'utf8');
  if (readLines(current).includes(line)) {
    fs.chmodSync(file, 0o600);
    return;
  }

  const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, `${prefix}${line}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/* Lines from ssh-keyscan that trustHostKey would accept for this host. */
export function offeredLines(stdout, host, port) {
  const lines = [];
  for (const raw of readLines(String(stdout ?? ''))) {
    if (raw.startsWith('#')) continue;
    const parts = raw.split(' ');
    if (parts.length < 3) continue;
    try {
      const line = validateKeyLine(host, port, `${parts[0]} ${parts[1]} ${parts[2]}`);
      if (!lines.includes(line)) lines.push(line);
    } catch {
      /* A type we do not record, or a marker for a different host. */
    }
  }
  return lines;
}

export function isHostKeyRejection(stderr) {
  return /host key|known_hosts|host identification/i.test(String(stderr ?? ''));
}

/* Reads the key the server presents. Does not write it. */
export async function scanHostKeys(host, port) {
  const name = assertHost(host);
  const number = assertPort(port);
  const target = name.startsWith('[') && name.endsWith(']') ? name.slice(1, -1) : name;
  const args = ['-T', '5', '-p', String(number)];
  if (net.isIP(target) === 6) args.push('-6');
  else if (net.isIP(target) === 4) args.push('-4');
  args.push(target);

  const result = await exec('ssh-keyscan', args, 8000);
  return offeredLines(result.stdout, name, number);
}
