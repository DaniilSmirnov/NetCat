export function shellQuote(value) {
  const text = String(value);
  if (text.includes('\0')) throw new Error('Недопустимый нулевой символ');
  return "'" + text.replaceAll("'", "'\\''") + "'";
}
export function commandLine(args) { return args.map(shellQuote).join(' '); }
export function normalizePath(path) {
  if (!path.startsWith('/') || path.includes('\0')) throw new Error('Укажите абсолютный путь, начиная с /');
  const parts = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop(); else parts.push(part);
  }
  return '/' + parts.join('/');
}
export function joinPath(path, name) {
  if (!name || name === '.' || name === '..' || /[\/\0]/.test(name)) throw new Error('Недопустимое имя файла');
  return normalizePath(path + '/' + name);
}
export function parentPath(path) { return normalizePath(path + '/..'); }
export function packageName(name) {
  if (!/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/.test(name)) throw new Error('Некорректное имя пакета');
  return name;
}
export function parsePackages(text, disabled = '') {
  const disabledSet = new Set(disabled.split(/\r?\n/).map(l => l.replace(/^package:/, '').trim()));
  return text.split(/\r?\n/).filter(l => l.startsWith('package:')).map(line => {
    const item = line.slice(8).trim();
    const end = item.lastIndexOf('=');
    const name = end < 0 ? item : item.slice(end + 1);
    return { name: packageName(name), path: end < 0 ? '' : item.slice(0, end), disabled: disabledSet.has(name) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
export function formatBytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) return '—';
  if (size < 1024) return `${size} Б`;
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
  const exp = Math.min(Math.floor(Math.log(size) / Math.log(1024)), 4);
  return `${(size / 1024 ** exp).toFixed(1)} ${units[exp - 1]}`;
}
export async function collectBytes(stream, limit = 128 * 1024 * 1024) {
  const reader = stream.getReader();
  const chunks = []; let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new Error('Файл слишком большой для буфера браузера. Используйте сохранение напрямую на диск.');
      chunks.push(value);
    }
    const bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}
export async function collectText(stream, limit = 8 * 1024 * 1024) { return new TextDecoder().decode(await collectBytes(stream, limit)); }
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
export function touchPoint(clientX, clientY, rect, width, height) {
  return { pointerX: Math.max(0, Math.min(width - 1, Math.round((clientX - rect.left) / rect.width * width))),
    pointerY: Math.max(0, Math.min(height - 1, Math.round((clientY - rect.top) / rect.height * height))), videoWidth: width, videoHeight: height };
}
