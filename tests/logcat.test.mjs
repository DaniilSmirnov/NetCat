import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLevel, matchesLog, createLogs } from '../src/logs.js';
function view() {
  const elements = new Map();
  const element = () => ({ textContent: '', children: [], value: '', disabled: false, handlers: {}, scrollHeight: 1, scrollTop: 0, clientHeight: 1,
    appendChild(child) { this.children.push(child); }, addEventListener(name, fn) { this.handlers[name] = fn; },
    replaceChildren(child) { this.children = child?.children ?? []; } });
  const root = { getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }, createElement: element, createDocumentFragment: element };
  root.getElementById('level').value = 'I';
  const session = new EventTarget(); const logs = createLogs(session, root);
  return { logs, elements, root };
}
test('threadtime levels use both PID and TID', () => {
  for (const level of 'VDIWEF') assert.equal(parseLevel(`12-10 18:01:02.345 1234 5678 ${level} Tag: text`), level);
  assert.equal(parseLevel('--------- beginning of main'), 'V');
});
test('minimum level and case-insensitive text filter work together', () => {
  assert.equal(matchesLog({ level: 'E', text: 'MyTag: ошибка' }, 'I', 'MYTAG'), true);
  assert.equal(matchesLog({ level: 'D', text: 'MyTag: debug' }, 'I', 'mytag'), false);
});
test('chunk boundaries preserve CRLF and multichunk lines', () => {
  const { logs } = view(); logs.chunk('12-10 18:01:02.345 1 2 I Tag: hel'); logs.chunk('lo\r'); logs.chunk('\n');
  assert.equal(logs.lines[0].text, '12-10 18:01:02.345 1 2 I Tag: hello');
});
test('buffer eviction removes filtered-out old lines on render', () => {
  const { logs, root } = view(); logs.append('12-10 18:01:02.345 1 2 E Tag: old');
  for (let i = 0; i < 5000; i++) logs.append('12-10 18:01:02.345 1 2 D Tag: new');
  logs.render(); assert.equal(logs.lines.length, 5000); assert.equal(root.getElementById('log').children.length, 0);
});
test('pause buffers logs, resume displays them, clear disables download', () => {
  const { logs, root } = view(); root.getElementById('pause').handlers.click();
  logs.append('12-10 18:01:02.345 1 2 I Tag: message');
  assert.equal(root.getElementById('log').children.length, 0);
  root.getElementById('pause').handlers.click(); assert.equal(root.getElementById('log').children.length, 1);
  root.getElementById('clear').handlers.click(); assert.equal(logs.lines.length, 0); assert.equal(root.getElementById('download').disabled, true);
});
test('empty export prompts to change filters without generating a file', () => {
  const { root } = view(); root.getElementById('download').handlers.click(); assert.match(root.getElementById('export-status').textContent, /Нет строк/);
});
