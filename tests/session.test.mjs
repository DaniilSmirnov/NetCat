import test from 'node:test';
import assert from 'node:assert/strict';
import { AdbSession } from '../src/session.js';
const stream = text => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } });
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
function setup() {
  const disconnected = deferred(); let closed = 0;
  const raw = { async close() { closed++; } };
  const adb = { disconnected: disconnected.promise, async close() { disconnected.resolve(); }, subprocess: {} };
  const session = new AdbSession({ requestDevice: async () => ({ raw, serial: 'test', name: 'Test', connect: async () => ({}) }), authenticate: async () => ({}), createAdb: () => adb });
  return { session, adb, raw, closed: () => closed };
}
test('disconnect invalidates authentication and closes a late transport', async () => {
  const auth = deferred(), { session, raw } = setup(); let lateClosed = false;
  session.adapter.authenticate = () => auth.promise;
  session.adapter.createAdb = () => ({ close: async () => { lateClosed = true; } });
  const pending = session.connect(); await new Promise(r => setImmediate(r));
  await session.disconnect(); auth.resolve({}); await pending;
  assert.equal(session.state, 'disconnected'); assert.equal(session.adb, null); assert.equal(lateClosed, true);
});
test('cancelled picker leaves a reusable disconnected session', async () => {
  const { session } = setup(); session.adapter.requestDevice = async () => null;
  await session.connect(); assert.equal(session.state, 'disconnected'); assert.throws(() => session.require());
});
test('failed authentication releases USB', async () => {
  const { session, closed } = setup(); session.adapter.authenticate = async () => { throw new Error('authentication failed'); };
  await assert.rejects(session.connect(), /authentication failed/); assert.equal(closed(), 1); assert.equal(session.state, 'disconnected');
});
test('exec drains stdout and stderr and reports shell-v2 failures', async () => {
  const { session, adb } = setup(); await session.connect(); let command, killed = 0;
  adb.subprocess.shellProtocol = { spawn: async value => { command = value; return { stdout: stream(''), stderr: stream('Permission denied'), exited: Promise.resolve(1), kill: async () => { killed++; } }; } };
  await assert.rejects(session.exec(['cat', "/data/a'b"]), /Permission denied/);
  assert.equal(command, "'cat' '/data/a'\\''b'"); assert.equal(killed, 1); await session.disconnect();
});
test('sync sockets are disposed after failed file transfers', async () => {
  const { session, adb } = setup(); await session.connect(); let disposed = false;
  adb.sync = async () => ({ readdir: async () => { throw new Error('denied'); }, dispose: async () => { disposed = true; } });
  await assert.rejects(session.list('/data'), /denied/); assert.equal(disposed, true); await session.disconnect();
});
test('legacy command exit status is not mistaken for successful output', async () => {
  const { session, adb } = setup(); await session.connect();
  adb.subprocess.noneProtocol = { spawn: async () => ({ output: stream('denied\n__NETCAT_EXIT__1'), exited: Promise.resolve(), kill: async () => {} }) };
  await assert.rejects(session.exec(['cat', '/data/private']), /denied/); await session.disconnect();
});

test('screenshot rejects shell error text instead of saving an invalid PNG', async () => {
  const { session, adb } = setup(); await session.connect();
  adb.subprocess.noneProtocol = { spawn: async () => ({ output: stream('screencap: Permission denied'), exited: Promise.resolve(), kill: async () => {} }) };
  await assert.rejects(session.screenshot(), /Permission denied/); await session.disconnect();
});
