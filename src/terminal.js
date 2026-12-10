import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

export function createTerminal(session, host, status) {
  const term = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: 'SFMono-Regular, Consolas, monospace',
    theme: { background: '#181324', foreground: '#e6dff1', cursor: '#c5a8f1', selectionBackground: '#7541d655' }, scrollback: 5000 });
  const fit = new FitAddon(); term.loadAddon(fit); term.open(host);
  let process = null, writer = null, generation = 0;
  const report = text => { status.textContent = text; };
  function resize() { if (host.offsetParent !== null) { fit.fit(); process?.resize?.(term.rows, term.cols).catch(e => report(e.message)); } }
  new ResizeObserver(resize).observe(host);
  const send = data => writer?.write(data).catch(error => report(error.message));
  term.onData(text => send(new TextEncoder().encode(text)));
  term.onBinary(text => send(Uint8Array.from(text, c => c.charCodeAt(0))));
  async function stop() {
    ++generation;
    const old = process; process = null;
    try { writer?.releaseLock(); } catch {} writer = null;
    await old?.kill().catch(() => {});
    report('Сессия терминала остановлена');
  }
  async function start() {
    if (process) { term.focus(); return; }
    const adb = session.require(), current = ++generation;
    report('Запуск shell…');
    const child = session.track(await (adb.subprocess.shellProtocol
      ? adb.subprocess.shellProtocol.pty({ terminalType: 'xterm-256color' }) : adb.subprocess.noneProtocol.pty()));
    if (current !== generation || adb !== session.adb) { await child.kill(); return; }
    process = child; writer = child.input.getWriter();
    resize(); term.focus(); report('Интерактивный shell · Ctrl+C прерывает команду');
    child.output.pipeTo(new WritableStream({ write: chunk => new Promise(resolve => term.write(chunk, resolve)) }))
      .catch(error => { if (current === generation) report(error.message); })
      .finally(() => { if (current === generation) void stop(); });
  }
  session.addEventListener('state', () => { if (session.state === 'disconnected') void stop(); });
  term.writeln('\x1b[38;5;141mNetCat shell\x1b[0m\r\nНажмите «Открыть терминал» после подключения телефона.\r\n');
  return { start, stop, resize, clear: () => term.clear(), interrupt: () => send(new Uint8Array([3])) };
}
