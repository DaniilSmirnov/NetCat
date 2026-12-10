import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

function viewer() {
  const elements = new Map();
  const downloads = [];
  const urls = [];
  const revoked = [];
  const timers = [];
  function element() {
    return {
      children: [], value: '', disabled: false, textContent: '',
      classList: { toggle() {} }, handlers: {},
      click() { downloads.push({ href: this.href, download: this.download }); },
      addEventListener(type, fn) { this.handlers[type] = fn; },
      appendChild(child) { child.parent = this; this.children.push(child); },
      replaceChildren(fragment) { this.children = []; for (const child of fragment?.children ?? []) this.appendChild(child); },
      remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); },
      get firstElementChild() { return this.children[0]; },
      get childElementCount() { return this.children.length; },
    };
  }
  const context = vm.createContext({
    navigator: { usb: {} }, console, Blob,
    URL: {
      createObjectURL(blob) { urls.push(blob); return `blob:test-${urls.length}`; },
      revokeObjectURL(url) { revoked.push(url); },
    },
    setTimeout(fn) { timers.push(fn); },
    AdbDaemonWebUsbDeviceManager: { BROWSER: { requestDevice: async () => null } },
    AdbDaemonWebUsbDevice: { DeviceBusyError: class extends Error {} },
    document: {
      body: element(),
      getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
      createElement: element, createDocumentFragment: element,
    },
  });
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const source = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^import .*;\n/gm, '');
  vm.runInContext(source, context);
  elements.get('level').value = 'I';
  return { run: (s) => vm.runInContext(s, context), elements, downloads, urls, revoked, timers };
}

test('threadtime parses every log level after PID and TID', () => {
  const { run } = viewer();
  for (const level of 'VDIWEF') assert.equal(run(`parseLevel('12-10 18:01:02.345  1234  5678 ${level} Tag: message')`), level);
  assert.equal(run(`parseLevel('--------- beginning of main')`), 'V');
});

test('text and minimum level filter together, case insensitively', () => {
  const { run, elements } = viewer();
  run(`handleChunk('12-10 18:01:02.345 1 2 D Tag: debug\\n12-10 18:01:02.345 1 2 I Tag: hello\\n12-10 18:01:02.345 1 2 E Other: error\\n')`);
  assert.equal(elements.get('log').children.length, 2);
  elements.get('filter').value = 'TAG'; run('renderAll()');
  assert.equal(elements.get('log').children.length, 1);
  elements.get('level').value = 'E'; run('renderAll()');
  assert.equal(elements.get('log').children.length, 0);
});

test('split CRLF chunks retain complete text', () => {
  const { run, elements } = viewer();
  run(`handleChunk('12-10 18:01:02.345 1 2 I Tag: hel'); handleChunk('lo\\r'); handleChunk('\\n')`);
  assert.equal(elements.get('log').children[0].textContent, '12-10 18:01:02.345 1 2 I Tag: hello');
});

test('buffer eviction removes stale visible lines even for filtered input', () => {
  const { run, elements } = viewer();
  run(`appendLine('12-10 18:01:02.345 1 2 E Tag: old'); for (let i=0; i<5000; i++) appendLine('12-10 18:01:02.345 1 2 D Tag: new')`);
  assert.equal(run('lines.length'), 5000);
  assert.equal(elements.get('log').children.length, 0);
});

test('pause buffers lines, resume renders them, clear discards partial text', () => {
  const { run, elements } = viewer();
  elements.get('pause').handlers.click();
  run(`handleChunk('12-10 18:01:02.345 1 2 I Tag: hello\\npartial')`);
  assert.equal(elements.get('log').children.length, 0);
  elements.get('pause').handlers.click();
  assert.equal(elements.get('log').children.length, 1);
  elements.get('clear').handlers.click();
  assert.equal(run('partial'), ''); assert.equal(run('lines.length'), 0);
});

test('cancelled device picker restores disconnected controls', async () => {
  const { run, elements } = viewer();
  await run('connect()');
  assert.equal(elements.get('connect').disabled, false);
  assert.equal(elements.get('status').textContent, 'Устройство не выбрано');
  assert.equal(run('sessionDone'), null);
});

test('disconnect waits for stream cleanup before allowing reconnect', async () => {
  const { run, elements } = viewer();
  await run(`(async () => {
    partial = 'old'; paused = true;
    sessionDone = new Promise(resolve => {
      adb = { close: async () => { adb = null; await releaseConnection(); resolve(); } };
    });
    await disconnect();
  })()`);
  assert.equal(elements.get('status').textContent, 'Отключено');
  assert.equal(elements.get('connect').disabled, false);
  assert.equal(run('partial'), ''); assert.equal(run('paused'), false);
});


test('download creates a UTF-8 text file of filtered lines and revokes its URL', async () => {
  const { run, elements, downloads, urls, revoked, timers } = viewer();
  run(`appendLine('12-10 18:01:02.345 1 2 I Tag: привет'); appendLine('12-10 18:01:02.345 1 2 E Other: ошибка')`);
  elements.get('filter').value = 'TAG';
  await run('releaseConnection()');
  assert.equal(elements.get('download').disabled, false);
  elements.get('download').handlers.click();
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].download, /^logcat-\d+\.txt$/);
  assert.equal(urls[0].type, 'text/plain;charset=utf-8');
  assert.equal(await urls[0].text(), '12-10 18:01:02.345 1 2 I Tag: привет\n');
  assert.equal(revoked.length, 0);
  timers[0]();
  assert.deepEqual(revoked, [downloads[0].href]);
  elements.get('clear').handlers.click();
  assert.equal(elements.get('download').disabled, true);
});

test('download with no matching lines explains the empty selection', () => {
  const { run, elements, downloads } = viewer();
  run(`appendLine('12-10 18:01:02.345 1 2 I Tag: message')`);
  elements.get('level').value = 'F';
  elements.get('download').handlers.click();
  assert.equal(downloads.length, 0);
  assert.match(elements.get('export-status').textContent, /Нет строк/);
});
