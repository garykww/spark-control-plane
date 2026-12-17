import fs from 'node:fs';
import path from 'node:path';
import { paths } from './config.js';

/*
 * SSH trust is an explicit write. createSshRunner checks this file with
 * StrictHostKeyChecking=yes, so a first connection to an unknown host fails
 * until an operator records one key line through trustHostKey.
 */

export class KnownHostsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'KnownHostsError';
    this.status = 400;
  }
}

const HOSTNAME_RE = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const KEY_TYPES = new Set(['ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256']);
/* Host marker, key type, and standard base64. Nothing a shell would expand. */
const LINE_CHARS = /^[A-Za-z0-9+/=.:@[\] -]+$/;

const fail = (message) => {
  throw new KnownHostsError(message);
};

function assertHost(host) {
  if (typeof host !== 'string' || host.length === 0) fail('host is required');
  if (/[\s]/.test(host)) fail('host must not contain spaces or newlines');
  if (host.length > 255) fail('host is too long');

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) fail('host must be a hostname or an IPv4 address');
    return host;
  }

  if (!HOSTNAME_RE.test(host)) fail('host must be a hostname or an IPv4 address');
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
  return number === 22 ? name : `[${name}]:${number}`;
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
  if (seen !== marker) fail('keyLine host marker does not match host and port');
  return keyLine;
}

function readLines(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 0);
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
