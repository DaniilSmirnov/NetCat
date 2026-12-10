// Browser-only simulated device for UI regression checks. Never connects to USB.
import { createApp } from '../src/app.js';
import { AdbSession } from '../src/session.js';
const encode = text => new TextEncoder().encode(text);
const files = new Map([['/sdcard/test.txt', 'NetCat UTF-8: привет\n']]);
let logController;
const textProcess = text => ({ stdout: new ReadableStream({ start(c) { c.enqueue(encode(text)); c.close(); } }), stderr: new ReadableStream({ start(c) { c.close(); } }), exited: Promise.resolve(0), kill: async () => {} });
function pty() {
  let out; let resolve;
  const exited = new Promise(r => resolve = r);
  return { exited, output: new ReadableStream({ start(c) { out = c; c.enqueue(encode('$ ')); } }),
    input: new WritableStream({ write(bytes) { out.enqueue(bytes); if (bytes.includes(13)) out.enqueue(encode('\r\nNetCat test shell\r\n$ ')); } }), resize: async () => {}, kill: async () => { try { out.close(); } catch {} resolve(); } };
}
const session = new AdbSession();
session.connect = async () => {
  session.epoch++; session.state = 'connected';
  session.adb = { serial: 'SIMULATED-DEVICE', disconnected: new Promise(() => {}), close: async () => {},
    subprocess: { shellProtocol: { pty: async () => pty() }, noneProtocol: { spawn: async () => {
      const child = { output: new ReadableStream({ start(c) { logController = c; c.enqueue(encode('12-11 12:00:00.000 1 2 I NetCatTest: simulated device\n')); } }), exited: new Promise(() => {}), kill: async () => { try { logController.close(); } catch {} } }; return child;
    } } } };
  session.notify('Тестовое устройство · симуляция');
};
session.exec = async args => {
  session.require();
  if (args[0] === 'pm' && args[1] === 'list') return args.includes('-d') ? '' : 'package:/data/app/test/base.apk=com.netcat.test\n';
  if (args[0] === 'getprop') return 'NetCat test device';
  if (args[0] === 'dumpsys') return 'level: 75';
  if (args[0] === 'mkdir') return '';
  return 'Success';
};
session.list = async path => {
  session.require();
  return path === '/sdcard' ? [{ name: 'Download', type: 4, size: 0n, mtime: 0n }, { name: 'test.txt', type: 8, size: 32n, mtime: 1796990400n }] : [];
};
session.pull = async path => new Blob([files.get(path) ?? '']);
session.push = async (path, file) => { files.set(path, await file.text()); };
createApp(session);
