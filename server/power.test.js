import test, { describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { buildMagicPacket, wakeOnLan } from './power.js';

test('buildMagicPacket is 6 sync bytes plus the MAC repeated 16 times', () => {
  const packet = buildMagicPacket('aa:bb:cc:dd:ee:ff');

  assert.equal(packet.length, 102);
  assert.deepEqual([...packet.subarray(0, 6)], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

  const mac = [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff];
  for (let i = 0; i < 16; i += 1) {
    assert.deepEqual([...packet.subarray(6 + i * 6, 12 + i * 6)], mac, `repetition ${i}`);
  }
});

test('buildMagicPacket accepts hyphen separated addresses', () => {
  assert.deepEqual(buildMagicPacket('AA-BB-CC-DD-EE-FF'), buildMagicPacket('aa:bb:cc:dd:ee:ff'));
});

test('buildMagicPacket rejects malformed addresses', () => {
  for (const bad of ['aa:bb:cc:dd:ee', 'zz:bb:cc:dd:ee:ff', '', 'not-a-mac']) {
    assert.throws(() => buildMagicPacket(bad), /invalid MAC address/, `expected "${bad}" to be rejected`);
  }
});

const MAC = 'aa:bb:cc:dd:ee:ff';

/* Replaces dgram.createSocket for one test. wakeOnLan looks the method up on
 * the shared dgram export, so this records the send without transmitting. */
function captureSockets(t) {
  const opened = [];
  mock.method(dgram, 'createSocket', (type) => {
    const record = { type, sent: [], broadcast: false, closed: false };
    opened.push(record);
    return {
      once() {},
      bind(onBound) { onBound(); },
      setBroadcast(enabled) { record.broadcast = enabled; },
      send(packet, offset, length, port, address, callback) {
        record.sent.push({ packet, offset, length, port, address });
        callback(null);
      },
      close() { record.closed = true; },
    };
  });
  t.after(() => mock.restoreAll());
  return opened;
}

describe('wakeOnLan broadcast address', { concurrency: 1 }, () => {
  test('a missing, null, or empty broadcast address is the limited broadcast', async (t) => {
    const opened = captureSockets(t);

    assert.deepEqual(await wakeOnLan(MAC), { ok: true, mac: MAC, broadcast: '255.255.255.255' });
    assert.deepEqual(await wakeOnLan(MAC, null), { ok: true, mac: MAC, broadcast: '255.255.255.255' });
    assert.deepEqual(await wakeOnLan(MAC, ''), { ok: true, mac: MAC, broadcast: '255.255.255.255' });

    assert.equal(opened.length, 3);
    for (const socket of opened) {
      assert.equal(socket.type, 'udp4');
      assert.equal(socket.broadcast, true);
      assert.equal(socket.closed, true);
      assert.deepEqual(socket.sent.map((send) => ({ port: send.port, address: send.address })), [
        { port: 9, address: '255.255.255.255' },
      ]);
    }
  });

  test('an allowed unicast such as 192.168.1.255 is sent on port 9', async (t) => {
    const opened = captureSockets(t);
    const allowed = ['192.168.1.255', '10.0.0.1', '126.255.255.255', '128.0.0.1', '169.253.1.1', '169.255.0.1', '0.0.0.1'];

    for (const address of allowed) {
      const result = await wakeOnLan(MAC, address);
      assert.deepEqual(result, { ok: true, mac: MAC, broadcast: address });
    }

    assert.deepEqual(opened.map((socket) => socket.sent[0].address), allowed);
    for (const socket of opened) {
      assert.equal(socket.sent[0].port, 9);
      assert.equal(socket.sent.length, 1);
    }
  });

  test('a rejected broadcast address throws status 400 and opens no socket', (t) => {
    const opened = captureSockets(t);
    const rejected = [
      '   ',
      '\n',
      'spark.local',
      'localhost',
      '::1',
      'fe80::1',
      '192.168.1.255:9',
      '192.168.1.255 ',
      '192.168.1.256',
      '192.168.1',
      '1.2.3.4.5',
      '0.0.0.0',
      '00.00.00.00',
      '127.0.0.0',
      '127.0.0.1',
      '127.255.255.255',
      '169.254.0.0',
      '169.254.1.1',
      '169.254.255.255',
    ];

    for (const address of rejected) {
      assert.throws(
        () => wakeOnLan(MAC, address),
        (err) => err instanceof Error && err.status === 400 && /invalid broadcast address/.test(err.message),
        `expected ${JSON.stringify(address)} to be rejected`,
      );
    }

    assert.equal(opened.length, 0);
  });
});
