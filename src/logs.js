import { saveBlob } from './utils.js';
export const LEVELS = ['V', 'D', 'I', 'W', 'E', 'F'];
export function parseLevel(text) { return text.match(/^\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\d+\s+([VDIWEF])\s/)?.[1] ?? 'V'; }
export function matchesLog(line, level, filter) { return LEVELS.indexOf(line.level) >= LEVELS.indexOf(level) && line.text.toLowerCase().includes(filter.trim().toLowerCase()); }
export function createLogs(session, root = document) {
  const $ = id => root.getElementById(id);
  let lines = [], partial = '', paused = false, child = null, generation = 0, scheduled = null;
  const matches = line => matchesLog(line, $('level').value, $('filter').value);
  function render() {
    const frag = root.createDocumentFragment();
    for (const line of lines) if (matches(line)) { const el = root.createElement('span'); el.className = `line lv-${line.level}`; el.textContent = line.text; frag.appendChild(el); }
    const log = $('log'); const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.replaceChildren(frag); if (follow) log.scrollTop = log.scrollHeight;
    $('log-count').textContent = `${lines.length.toLocaleString('ru')} / 5 000 строк`;
  }
  function append(text) {
    lines.push({ text, level: parseLevel(text) });
    if (lines.length > 5000) lines.splice(0, lines.length - 5000);
    $('clear').disabled = $('download').disabled = false;
    if (!paused && scheduled === null) scheduled = setTimeout(() => { scheduled = null; render(); }, 80);
  }
  function chunk(text) {
    partial += text;
    const parts = partial.split(/\r?\n/); partial = parts.pop();
    for (const line of parts) if (line) append(line);
    if (partial.length > 1024 * 1024) { append(partial.slice(0, 1024 * 1024) + ' … [строка обрезана]'); partial = ''; }
  }
  async function stop() {
    ++generation; const old = child; child = null;
    await old?.kill().catch(() => {});
    paused = false; partial = ''; $('pause').textContent = 'Пауза'; $('pause').disabled = true;
    $('log-status').textContent = 'Поток остановлен';
    $('clear').disabled = $('download').disabled = lines.length === 0;
  }
  async function start() {
    await stop();
    const adb = session.require(), current = ++generation;
    const process = session.track(await adb.subprocess.noneProtocol.spawn(['logcat', '-v', 'threadtime', '"*:V"']));
    if (current !== generation || adb !== session.adb) { await process.kill(); return; }
    child = process; $('pause').disabled = false; $('log-status').textContent = 'Поток активен';
    const reader = process.output.getReader(), decoder = new TextDecoder();
    void (async () => {
      try {
        while (true) { const { value, done } = await reader.read(); if (done) break; if (current !== generation) break; chunk(decoder.decode(value, { stream: true })); }
        if (current === generation) { chunk(decoder.decode()); if (partial) append(partial); partial = ''; $('log-status').textContent = 'Поток завершён'; }
      } catch (error) { if (current === generation) $('log-status').textContent = error.message; }
      finally { reader.releaseLock(); if (current === generation) { child = null; $('pause').disabled = true; } }
    })();
  }
  $('pause').addEventListener('click', () => { paused = !paused; $('pause').textContent = paused ? 'Продолжить' : 'Пауза'; if (!paused) render(); });
  $('clear').addEventListener('click', () => { lines = []; partial = ''; render(); $('clear').disabled = $('download').disabled = true; $('export-status').textContent = ''; });
  $('filter').addEventListener('input', render); $('level').addEventListener('change', render);
  $('download').addEventListener('click', () => {
    const selected = lines.filter(matches);
    if (!selected.length) { $('export-status').textContent = 'Нет строк для скачивания. Измените фильтры.'; return; }
    saveBlob(new Blob([selected.map(l => l.text).join('\n') + '\n'], { type: 'text/plain;charset=utf-8' }), `logcat-${Date.now()}.txt`);
    $('export-status').textContent = `Строк в файле: ${selected.length}`;
  });
  session.addEventListener('state', () => { if (session.state === 'disconnected') void stop(); });
  return { start, stop, append, chunk, render, get lines() { return lines; } };
}
