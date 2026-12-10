import test from 'node:test';
import assert from 'node:assert/strict';
import { commandLine, normalizePath, joinPath, parentPath, parsePackages, collectBytes, touchPoint } from '../src/utils.js';
import { execFileSync } from 'node:child_process';

test('shell arguments survive spaces, quotes, newlines and command substitutions', () => {
  const args = ['a b', "a'b", '$(echo leaked)', '; rm -rf /', 'первая\nвторая'];
  const command = commandLine(['printf', '%s\\0', ...args]);
  const result = execFileSync('/bin/sh', ['-c', command]).toString().split('\0').slice(0, -1);
  assert.deepEqual(result, args);
});
test('paths normalize without escaping root and reject unsafe file names', () => {
  assert.equal(normalizePath('/a//b/.././c'), '/a/c');
  assert.equal(parentPath('/'), '/');
  assert.equal(joinPath('/sdcard/', 'a b.txt'), '/sdcard/a b.txt');
  for (const name of ['../x', '..', 'a/b', 'a\0b']) assert.throws(() => joinPath('/sdcard', name));
  assert.throws(() => normalizePath('relative'));
});
test('package listing preserves APK paths containing equals and disabled state', () => {
  const apps = parsePackages('package:/data/app/a==/base.apk=com.example.app\npackage:/system/framework/framework-res.apk=android\n', 'package:com.example.app');
  assert.equal(apps[1].path, '/data/app/a==/base.apk'); assert.equal(apps[1].disabled, true);
});
test('bounded download cancels an oversized stream', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(8)); }, cancel() { cancelled = true; } });
  await assert.rejects(collectBytes(stream, 4), /слишком большой/); assert.equal(cancelled, true);
});
test('touch mapping clamps to the displayed video and keeps rotated dimensions', () => {
  assert.deepEqual(touchPoint(150, 100, { left: 50, top: 50, width: 200, height: 100 }, 1280, 720), { pointerX: 640, pointerY: 360, videoWidth: 1280, videoHeight: 720 });
  assert.equal(touchPoint(9999, -3, { left: 0, top: 0, width: 200, height: 100 }, 720, 1280).pointerX, 719);
});
