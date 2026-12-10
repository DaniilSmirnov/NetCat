import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import { AdbDaemonWebUsbDevice, AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { commandLine, collectBytes, collectText, normalizePath } from './utils.js';

export class AdbSession extends EventTarget {
  constructor(adapter = {}) {
    super();
    this.adapter = { requestDevice: () => AdbDaemonWebUsbDeviceManager.BROWSER.requestDevice(),
      authenticate: options => AdbDaemonTransport.authenticate(options), createAdb: transport => new Adb(transport), ...adapter };
    this.state = 'disconnected'; this.adb = null; this.usb = null; this.epoch = 0;
    this.processes = new Set(); this.authTimer = null;
  }
  notify(message) { this.dispatchEvent(new CustomEvent('state', { detail: { state: this.state, message } })); }
  require() { if (!this.adb || this.state !== 'connected') throw new Error('Сначала подключите телефон'); return this.adb; }
  async connect() {
    if (this.state !== 'disconnected') return;
    const epoch = ++this.epoch;
    this.state = 'connecting'; this.notify('Выберите USB-устройство');
    let raw; let adb; let timeout;
    try {
      const device = await this.adapter.requestDevice();
      if (!device || epoch !== this.epoch) { if (epoch === this.epoch) await this.disconnect('Устройство не выбрано'); return; }
      raw = device.raw; this.usb = raw;
      this.notify('Подтвердите отладку на телефоне');
      const connection = await device.connect();
      if (epoch !== this.epoch) { await raw.close(); return; }
      const authentication = this.adapter.authenticate({ serial: device.serial, connection, credentialStore: new AdbWebCredentialStore('NetCat') });
      const transport = await Promise.race([authentication, new Promise((_, reject) => {
        this.authTimer = timeout = setTimeout(() => { raw.close().catch(() => {}); reject(new Error('Разрешение ADB не получено за 60 секунд. Повторите подключение.')); }, 60000);
      })]);
      clearTimeout(timeout);
      adb = this.adapter.createAdb(transport);
      if (epoch !== this.epoch) { await adb.close(); return; }
      this.adb = adb; this.state = 'connected';
      this.notify(`Подключено: ${device.name || device.serial}`);
      adb.disconnected.then(() => {
        if (epoch === this.epoch) void this.disconnect('Телефон отключён');
      }, () => { if (epoch === this.epoch) void this.disconnect('USB-соединение потеряно'); });
    } catch (error) {
      clearTimeout(timeout);
      if (epoch !== this.epoch) return;
      await this.disconnect(error instanceof AdbDaemonWebUsbDevice.DeviceBusyError
        ? 'USB занят. Закройте Android Studio и выполните adb kill-server.' : error.message);
      throw error;
    }
  }
  async disconnect(message = 'Отключено') {
    ++this.epoch;
    clearTimeout(this.authTimer); this.authTimer = null;
    const adb = this.adb, raw = this.usb;
    this.adb = null; this.usb = null; this.state = 'disconnected';
    this.notify(message);
    const processes = [...this.processes]; this.processes.clear();
    // Close USB first to wake any pending reads before waiting on child processes.
    await Promise.allSettled([adb?.close(), raw?.close()]);
    await Promise.allSettled(processes.map(p => p.kill()));
  }
  track(process) {
    this.processes.add(process);
    process.exited?.then(() => this.processes.delete(process), () => this.processes.delete(process));
    return process;
  }
  async exec(args) {
    const adb = this.require();
    const command = commandLine(args);
    let process;
    try {
      if (adb.subprocess.shellProtocol) {
        process = this.track(await adb.subprocess.shellProtocol.spawn(command));
        const [stdout, stderr, exitCode] = await Promise.all([collectText(process.stdout), collectText(process.stderr), process.exited]);
        if (exitCode !== 0) throw new Error((stderr || stdout).trim() || `Код завершения: ${exitCode}`);
        return stdout;
      }
      // Older devices have no shell-v2 exit status. Capture it explicitly.
      const marker = '__NETCAT_EXIT__';
      process = this.track(await adb.subprocess.noneProtocol.spawn([command + `; printf '\\n${marker}%s' "$?"`]));
      const text = await collectText(process.output);
      const match = text.match(/\n__NETCAT_EXIT__(\d+)$/);
      if (!match) throw new Error('Команда завершилась без статуса');
      const output = text.slice(0, match.index);
      if (match[1] !== '0') throw new Error(output.trim() || `Код завершения: ${match[1]}`);
      return output;
    } finally { if (process) { this.processes.delete(process); await process.kill().catch(() => {}); } }
  }
  async withSync(fn) {
    const sync = await this.require().sync();
    try { return await fn(sync); } finally { await sync.dispose(); }
  }
  async list(path) { return this.withSync(sync => sync.readdir(normalizePath(path))); }
  async push(path, file, progress = () => {}) {
    let sent = 0;
    const reader = file.stream().getReader();
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const { value, done } = await reader.read();
          if (done) { reader.releaseLock(); controller.close(); return; }
          sent += value.length; progress(sent, file.size); controller.enqueue(value);
        } catch (error) { controller.error(error); }
      }, cancel: reason => reader.cancel(reason),
    });
    try { await this.withSync(sync => sync.write({ filename: normalizePath(path), file: stream, permission: 0o644, mtime: Math.floor(Date.now() / 1000) })); }
    finally { await reader.cancel().catch(() => {}); try { reader.releaseLock(); } catch {} }
  }
  async pull(path, handle, progress = () => {}) {
    return this.withSync(async sync => {
      const stream = sync.read(normalizePath(path));
      if (!handle) return new Blob([await collectBytes(stream)]);
      const writable = await handle.createWritable();
      const reader = stream.getReader(); let total = 0;
      try {
        while (true) {
          const { value, done } = await reader.read(); if (done) break;
          await writable.write(value); total += value.length; progress(total);
        }
        await writable.close();
      } catch (error) { await writable.abort().catch(() => {}); await reader.cancel().catch(() => {}); throw error; }
      finally { reader.releaseLock(); }
    });
  }
  async screenshot() {
    const process = this.track(await this.require().subprocess.noneProtocol.spawn(['screencap', '-p']));
    try {
      const bytes = await collectBytes(process.output, 32 * 1024 * 1024);
      const signature = [137, 80, 78, 71, 13, 10, 26, 10];
      if (!signature.every((value, index) => bytes[index] === value)) throw new Error(new TextDecoder().decode(bytes).trim() || 'Устройство не вернуло PNG');
      return new Blob([bytes], { type: 'image/png' });
    }
    finally { this.processes.delete(process); await process.kill().catch(() => {}); }
  }
}
