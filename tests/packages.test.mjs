import test from 'node:test';
import assert from 'node:assert/strict';
import { Packages } from '../src/packages.js';

test('split APK install stages every part before committing and removes temporary files', async () => {
  const calls = [];
  const api = new Packages({ exec: async args => { calls.push(args); return args[1] === 'install-create' ? 'Success: created install session [42]' : 'Success'; }, push: async(path) => calls.push(['push', path]) });
  await api.install([{ name: 'base.apk', size: 10 }, { name: 'config.apk', size: 5 }]);
  assert.deepEqual(calls[0], ['pm', 'install-create', '-r', '-S', '15']);
  assert.equal(calls.filter(c => c[1] === 'install-write').length, 2);
  assert.ok(calls.find(c => c[1] === 'install-commit'));
  assert.equal(calls.filter(c => c[0] === 'rm').length, 2);
  assert.equal(calls.some(c => c[1] === 'install-abandon'), false);
});
test('failed install abandons the session and cleans staged APKs', async () => {
  const calls = [];
  const api = new Packages({ exec: async args => { calls.push(args); if (args[1] === 'install-create') return 'Success: [9]'; if (args[1] === 'install-commit') return 'Failure [INSTALL_FAILED_TEST]'; return 'Success'; }, push: async() => {} });
  await assert.rejects(api.install([{ name: 'base.apk', size: 1 }]), /INSTALL_FAILED_TEST/);
  assert.ok(calls.find(c => c[1] === 'install-abandon')); assert.ok(calls.find(c => c[0] === 'rm'));
});
test('uninstall treats Android Failure messages as errors even with exit code zero', async () => {
  const api = new Packages({ exec: async () => 'Failure [DELETE_FAILED_INTERNAL_ERROR]' });
  await assert.rejects(api.uninstall('com.test.app'), /DELETE_FAILED/);
  assert.throws(() => api.stop('com.test; reboot'));
});

test('launch falls back to monkey on devices without cmd package', async () => {
  const calls = [];
  const api = new Packages({ exec: async args => { calls.push(args); if (args[0] === 'cmd') throw new Error('not found'); return 'Events injected: 1'; } });
  await api.launch('com.test.app'); assert.equal(calls[1][0], 'monkey');
});
