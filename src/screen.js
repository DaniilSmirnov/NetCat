import { AdbScrcpyClient, AdbScrcpyOptions3_3_3 } from '@yume-chan/adb-scrcpy';
import { WebCodecsVideoDecoder, BitmapVideoFrameRenderer } from '@yume-chan/scrcpy-decoder-webcodecs';
import { touchPoint, saveBlob } from './utils.js';

const SERVER_PATH = '/data/local/tmp/scrcpy-server.jar';
const SERVER_HASH = '7e70323ba7f259649dd4acce97ac4fefbae8102b2c6d91e2e7be613fd5354be0';
export function createScreen(session, canvas, status, update, dependencies = {}) {
  const api = dependencies.client ?? AdbScrcpyClient;
  const supported = dependencies.supported ?? (() => WebCodecsVideoDecoder.isSupported);
  const fetchServer = dependencies.fetch ?? fetch;
  const makeDecoder = dependencies.createDecoder ?? (codec => new WebCodecsVideoDecoder({ codec, renderer: new BitmapVideoFrameRenderer(canvas) }));
  let client = null, decoder = null, generation = 0, recording = null, recordStream = null;
  let width = 0, height = 0, down = false, messages = [];
  const report = text => { status.textContent = text; };
  function stopRecording() { if (recording?.state === 'recording') recording.stop(); recording = null; recordStream?.getTracks().forEach(t => t.stop()); recordStream = null; update({ running: !!client, recording: false }); }
  async function stop() {
    ++generation; down = false; stopRecording();
    const old = client; client = null; decoder?.dispose(); decoder = null;
    await old?.close().catch(() => {});
    canvas.hidden = true; update({ running: false, recording: false });
    report('Трансляция остановлена');
  }
  async function start() {
    if (client) return;
    const adb = session.require(), current = ++generation;
    if (!supported()) throw new Error('Для экрана нужен Chrome или Edge с поддержкой WebCodecs');
    report('Подготовка scrcpy на телефоне…'); messages = [];
    try {
      const response = await fetchServer(new URL('../vendor/scrcpy-server-v3.3.3.jar', import.meta.url));
      if (!response.ok) throw new Error(`Не удалось загрузить scrcpy: HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
      if (hash !== SERVER_HASH) throw new Error('Файл scrcpy повреждён: контрольная сумма не совпадает');
      if (current !== generation || adb !== session.adb) return;
      await api.pushServer(adb, new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), SERVER_PATH);
      if (current !== generation || adb !== session.adb) return;
      const created = await api.start(adb, SERVER_PATH, new AdbScrcpyOptions3_3_3({
        video: true, audio: false, control: true, tunnelForward: true, maxSize: 1280, maxFps: 30,
        videoBitRate: 4_000_000, clipboardAutosync: false, powerOn: true,
      }));
      if (current !== generation || adb !== session.adb) { await created.close(); return; }
      client = created;
      // Every stream must be drained: one stalled ADB socket blocks all tabs.
      void created.output.pipeTo(new WritableStream({ write(line) { messages.push(line); if (messages.length > 15) messages.shift(); } })).catch(() => {});
      if (created.clipboard) void created.clipboard.pipeTo(new WritableStream({ write() {} })).catch(() => {});
      created.exited.then(() => { if (current === generation) void stop(); }, error => { if (current === generation) { void stop().then(() => report(error.message)); } });
      const video = await created.videoStream;
      if (current !== generation || adb !== session.adb) return;
      decoder = makeDecoder(video.metadata.codec);
      const onSize = size => { width = size.width; height = size.height; report(`${width} × ${height} · управление касанием и клавиатурой`); };
      decoder.sizeChanged(onSize);
      canvas.hidden = false;
      update({ running: true, recording: false });
      report('Подключено. Ожидание первого кадра…');
      void video.stream.pipeTo(decoder.writable).catch(error => {
        if (current !== generation) return;
        const detail = [...messages, error.message].join('\n'); void stop().then(() => report(detail));
      });
    } catch (error) {
      if (current !== generation) return;
      const detail = [...messages, error.message].join('\n'); await stop(); throw new Error(detail);
    }
  }
  const control = fn => { if (client?.controller) void fn(client.controller).catch(e => report(e.message)); };
  function touch(event, action) {
    if (!width || !height || !client) return;
    const point = touchPoint(event.clientX, event.clientY, canvas.getBoundingClientRect(), width, height);
    control(c => c.injectTouch({ ...point, action, pointerId: BigInt(event.pointerId), pressure: action === 1 || action === 3 ? 0 : 1,
      actionButton: 0, buttons: action === 1 || action === 3 ? 0 : 1 }));
  }
  canvas.addEventListener('pointerdown', e => { e.preventDefault(); canvas.focus(); canvas.setPointerCapture(e.pointerId); down = true; touch(e, 0); });
  canvas.addEventListener('pointermove', e => { if (down) { e.preventDefault(); touch(e, 2); } });
  canvas.addEventListener('pointerup', e => { if (down) touch(e, 1); down = false; });
  canvas.addEventListener('pointercancel', e => { if (down) touch(e, 3); down = false; });
  const keys = { Enter: 66, Backspace: 67, Delete: 112, Escape: 4, Tab: 61, ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Home: 3 };
  async function key(code) { if (!client?.controller) return; for (const action of [0, 1]) await client.controller.injectKeyCode({ action, keyCode: code, repeat: 0, metaState: 0 }); }
  canvas.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (keys[e.key]) { e.preventDefault(); void key(keys[e.key]).catch(error => report(error.message)); }
    else if (e.key.length === 1) { e.preventDefault(); control(c => c.injectText(e.key)); }
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  session.addEventListener('state', () => { if (session.state === 'disconnected') void stop(); });
  return { start, stop, key,
    async paste(text) { if (!client?.controller) throw new Error('Сначала включите экран'); await client.controller.setClipboard({ sequence: 0n, paste: true, content: text }); },
    async snapshot() { const blob = await decoder?.snapshot(); if (!blob) throw new Error('Пока нет кадра'); saveBlob(blob, `screen-${Date.now()}.png`); },
    record() {
      if (!client || !width) throw new Error('Сначала дождитесь изображения');
      if (recording) { stopRecording(); return; }
      if (!canvas.captureStream || !globalThis.MediaRecorder) throw new Error('Запись экрана не поддерживается браузером');
      recordStream = canvas.captureStream(30);
      const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
      recording = new MediaRecorder(recordStream, mimeType ? { mimeType } : undefined);
      const chunks = []; let size = 0;
      recording.ondataavailable = e => { if (e.data.size) { chunks.push(e.data); size += e.data.size; if (size > 256 * 1024 * 1024) { stopRecording(); report('Запись сохранена: достигнут лимит 256 МБ'); } } };
      const type = recording.mimeType;
      recording.onstop = () => { if (chunks.length) saveBlob(new Blob(chunks, { type }), `screen-${Date.now()}.webm`); };
      recording.start(1000); update({ running: true, recording: true });
    },
  };
}
