import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScreen } from '../src/screen.js';
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
const empty = () => new ReadableStream({ start(c) { c.close(); } });
function setup(overrides = {}) {
  const session = new EventTarget(); session.state = 'connected'; session.adb = {}; session.require = () => session.adb;
  const canvas = { hidden: true, addEventListener() {} }, status = { textContent: '' }, states = [];
  let decoded = 0, disposed = 0, closed = 0, pushed = 0, options;
  const video = { metadata: { codec: 0x68323634 }, stream: new ReadableStream({ start(c) { c.enqueue({ type: 'data', data: new Uint8Array([1]) }); } }) };
  const client = { output: empty(), exited: new Promise(() => {}), videoStream: Promise.resolve(video), close: async () => { closed++; } };
  const dependencies = {
    supported: () => true,
    fetch: async () => new Response(readFileSync(new URL('../vendor/scrcpy-server-v3.3.3.jar', import.meta.url))),
    client: { pushServer: async(_adb, stream) => { const r = stream.getReader(); pushed = (await r.read()).value.length; }, start: async(_adb, _path, opts) => { options = opts; return client; } },
    createDecoder: () => ({ writable: new WritableStream({ write() { decoded++; } }), sizeChanged() {}, dispose() { disposed++; } }),
    ...overrides,
  };
  const screen = createScreen(session, canvas, status, s => states.push(s), dependencies);
  return { screen, client, canvas, status, states, session, decoded: () => decoded, disposed: () => disposed, closed: () => closed, pushed: () => pushed, options: () => options };
}
test('screen verifies the bundled server, starts forward tunnel and consumes video', async () => {
  const v = setup(); await v.screen.start(); await new Promise(r => setImmediate(r));
  assert.equal(v.pushed(), 90164); assert.equal(v.options().value.audio, false); assert.equal(v.options().value.tunnelForward, true);
  assert.equal(v.canvas.hidden, false); assert.equal(v.decoded(), 1);
  await v.screen.stop(); assert.equal(v.closed(), 1); assert.equal(v.disposed(), 1); assert.equal(v.canvas.hidden, true);
});
test('screen refuses a corrupted server before sending it to the phone', async () => {
  const v = setup({ fetch: async () => new Response('corrupt') });
  await assert.rejects(v.screen.start(), /контрольная сумма/); assert.equal(v.pushed(), 0);
});
test('disconnect during video metadata does not resurrect the renderer', async () => {
  const pending = deferred(), ready = deferred(), v = setup();
  Object.defineProperty(v.client, 'videoStream', { get() { ready.resolve(); return pending.promise; } });
  const start = v.screen.start(); await ready.promise;
  await v.screen.stop(); pending.resolve({ metadata: { codec: 1 }, stream: empty() }); await start;
  assert.equal(v.canvas.hidden, true); assert.equal(v.disposed(), 0); assert.equal(v.closed(), 1);
});
