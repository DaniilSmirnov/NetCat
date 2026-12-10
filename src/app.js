import '@xterm/xterm/css/xterm.css';
import './style.css';
import { AdbSession } from './session.js';
import { createLogs } from './logs.js';
import { Packages } from './packages.js';
import { normalizePath, joinPath, parentPath, formatBytes, saveBlob } from './utils.js';

export function createApp(session = new AdbSession()) {
const $ = id => document.getElementById(id);
const packages = new Packages(session), logs = createLogs(session);
const busy = new Set(); let currentTab = 'logs', terminal = null, screen = null, apps = [], currentPath = '/sdcard';
let terminalPromise, screenPromise;
let screenState = { running: false, recording: false };
function notice(text, error = false) { $('notice').textContent = text; $('notice').hidden = !text; $('notice').classList.toggle('error', error); }
function controls() {
  document.querySelectorAll('[data-connected]').forEach(el => { el.disabled = session.state !== 'connected' || busy.has(el); });
  document.querySelectorAll('#files-list button, #apps-list button').forEach(el => { el.disabled = session.state !== 'connected' || busy.has(el); });
  for (const id of ['terminal-stop', 'terminal-clear']) $(id).disabled = busy.has($(id));
  for (const id of ['screen-stop', 'screen-record', 'screen-paste']) $(id).disabled = !screenState.running || session.state !== 'connected' || busy.has($(id));
  document.querySelectorAll('[data-key]').forEach(el => { el.disabled = !screenState.running || session.state !== 'connected' || busy.has(el); });
}
async function run(button, fn) {
  if (busy.has(button)) return;
  busy.add(button); if (button) button.disabled = true; notice('');
  try { return await fn(); } catch (error) { if (error.name !== 'AbortError') notice(error.message || String(error), true); }
  finally { busy.delete(button); controls(); }
}
function button(text, fn, className = '') { const el = document.createElement('button'); el.textContent = text; el.className = className; el.disabled = session.state !== 'connected'; el.addEventListener('click', () => run(el, () => fn(el))); return el; }
function cell(row, text) { const td = document.createElement('td'); if (text !== undefined) td.textContent = text; row.append(td); return td; }
function rowMessage(target, message, cols) { const row = document.createElement('tr'); const td = cell(row, message); td.colSpan = cols; target.replaceChildren(row); }
async function getTerminal() {
  terminalPromise ??= import('./terminal.js').then(({ createTerminal }) => terminal = createTerminal(session, $('terminal'), $('terminal-status'))).catch(e => { terminalPromise = null; throw e; });
  return terminalPromise;
}
async function getScreen() {
  screenPromise ??= import('./screen.js').then(({ createScreen }) => screen = createScreen(session, $('screen-canvas'), $('screen-status'), ({ running, recording }) => {
    screenState = { running, recording };
    $('screen-record').textContent = recording ? 'Завершить запись' : 'Записать видео';
    $('screen-placeholder').hidden = running;
    controls();
  })).catch(e => { screenPromise = null; throw e; });
  return screenPromise;
}
async function selectTab(name) {
  currentTab = name;
  for (const tab of document.querySelectorAll('[data-tab]')) { const selected = tab.dataset.tab === name; tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1; $('panel-' + tab.dataset.tab).hidden = !selected; }
  if (name === 'terminal') { (await getTerminal()).resize(); }
  if (name === 'screen') await getScreen();
}
const tabs = [...document.querySelectorAll('[data-tab]')];
for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => run(null, () => selectTab(tab.dataset.tab)));
  tab.addEventListener('keydown', e => {
    let next;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next !== undefined) { e.preventDefault(); tabs[next].click(); tabs[next].focus(); }
  });
}
session.addEventListener('state', e => {
  $('status').textContent = e.detail.message;
  $('connect').textContent = session.state === 'connected' ? 'Отключить' : session.state === 'connecting' ? 'Отменить' : 'Подключить телефон';
  controls();
  if (session.state === 'connected') {
    void run($('log-restart'), () => logs.start());
    if (currentTab === 'files') void run($('files-refresh'), () => listFiles());
    if (currentTab === 'apps') void run($('apps-refresh'), () => listApps());
    if (currentTab === 'device') void run($('device-refresh'), () => deviceInfo());
  }
  if (session.state === 'disconnected') {
    apps = []; $('apps-list').replaceChildren(); $('files-list').replaceChildren();
    $('apps-status').textContent = $('files-status').textContent = 'Телефон не подключён';
    $('device-info').replaceChildren();
  }
});
$('connect').addEventListener('click', () => {
  if (session.state !== 'disconnected') { void session.disconnect(); return; }
  void session.connect().catch(error => notice(error.message, true));
});
if (!('usb' in navigator) || !isSecureContext) { $('unsupported').hidden = false; $('connect').disabled = true; }
$('log-restart').addEventListener('click', () => run($('log-restart'), () => logs.start()));
$('terminal-start').addEventListener('click', () => run($('terminal-start'), async () => (await getTerminal()).start()));
$('terminal-stop').addEventListener('click', () => run($('terminal-stop'), async () => (await getTerminal()).stop()));
$('terminal-interrupt').addEventListener('click', () => terminal?.interrupt());
$('terminal-clear').addEventListener('click', () => terminal?.clear());

async function listFiles(path = $('files-path').value) {
  const epoch = session.epoch; path = normalizePath(path);
  $('files-status').textContent = 'Чтение папки…';
  const entries = await session.list(path);
  if (epoch !== session.epoch) return;
  currentPath = path; $('files-path').value = path;
  const target = $('files-list'); target.replaceChildren();
  const items = entries.filter(e => e.name !== '.' && e.name !== '..').sort((a, b) => (b.type === 4) - (a.type === 4) || a.name.localeCompare(b.name));
  items.forEach(entry => {
    const row = document.createElement('tr'), fullPath = joinPath(path, entry.name), directory = entry.type === 4, link = entry.type === 10;
    const nameCell = cell(row);
    if (directory || link) nameCell.append(button((directory ? '▸ ' : '↗ ') + entry.name, async () => {
      const isDir = directory || await session.withSync(sync => sync.isDirectory(fullPath));
      if (!isDir) throw new Error('Это ссылка на файл. Используйте кнопку «Скачать» рядом с именем.');
      await listFiles(fullPath);
    }, 'file-open'));
    else nameCell.textContent = entry.name;
    cell(row, directory ? 'Папка' : formatBytes(entry.size));
    const date = Number(entry.mtime) * 1000; cell(row, date ? new Date(date).toLocaleString('ru') : '—');
    const actions = document.createElement('div'); actions.className = 'button-row'; cell(row).append(actions);
    if (!directory) {
      const actual = document.createElement('button'); actual.textContent = 'Скачать';
      actual.addEventListener('click', () => {
        const handle = globalThis.showSaveFilePicker ? showSaveFilePicker({ suggestedName: entry.name }) : Promise.resolve(null);
        void run(actual, async () => {
          const fileHandle = await handle;
          const blob = await session.pull(fullPath, fileHandle, bytes => $('files-status').textContent = `Скачано ${formatBytes(bytes)}`);
          if (blob) saveBlob(blob, entry.name);
          $('files-status').textContent = `Скачан ${entry.name}`;
        });
      }); actions.append(actual);
    }
    actions.append(button('Переименовать', async () => {
      const name = prompt('Новое имя', entry.name); if (!name || name === entry.name) return;
      const dest = joinPath(currentPath, name);
      const exists = await session.withSync(sync => sync.lstat(dest).then(() => true, () => false));
      if (exists) throw new Error('Файл с таким именем уже существует');
      await session.exec(['mv', fullPath, dest]); await listFiles(currentPath);
    }), button('Удалить…', async () => {
      if (!confirm(`Удалить ${fullPath}${directory ? ' и всё содержимое папки' : ''}? Восстановление через NetCat недоступно.`)) return;
      await session.exec(['rm', ...(directory ? ['-r'] : []), '--', fullPath]); await listFiles(currentPath);
    })); target.append(row);
  });
  if (!target.children.length) rowMessage(target, 'Папка пуста', 4);
  $('files-status').textContent = `Элементов: ${items.length} · ${path}`;
}
$('files-path-form').addEventListener('submit', e => { e.preventDefault(); void run($('files-refresh'), () => listFiles()); });
$('files-up').addEventListener('click', () => run($('files-up'), () => listFiles(parentPath(currentPath))));
$('files-upload').addEventListener('click', () => { if (session.state === 'connected') $('files-input').click(); });
$('files-input').addEventListener('change', () => run($('files-upload'), async () => {
  const directory = currentPath;
  const files = [...$('files-input').files]; $('files-input').value = '';
  for (const file of files) {
    const dest = joinPath(directory, file.name);
    const exists = await session.withSync(sync => sync.lstat(dest).then(() => true, () => false));
    if (exists && !confirm(`Заменить ${dest}?`)) continue;
    await session.push(dest, file, (sent, size) => $('files-status').textContent = `${file.name}: ${formatBytes(sent)} / ${formatBytes(size)}`);
  }
  await listFiles(currentPath);
}));
$('files-mkdir').addEventListener('click', () => run($('files-mkdir'), async () => {
  const name = prompt('Имя новой папки'); if (!name) return;
  await session.exec(['mkdir', joinPath(currentPath, name)]); await listFiles(currentPath);
}));

async function listApps() {
  const epoch = session.epoch; $('apps-status').textContent = 'Чтение пакетов…';
  const result = await packages.list($('apps-third-party').checked);
  if (epoch !== session.epoch) return; apps = result; renderApps();
}
function renderApps() {
  const query = $('apps-search').value.toLowerCase(), target = $('apps-list'); target.replaceChildren();
  const visible = apps.filter(app => app.name.toLowerCase().includes(query));
  for (const app of visible) {
    const row = document.createElement('tr'), name = cell(row, app.name), path = document.createElement('small'); path.textContent = app.path; name.append(path);
    cell(row, app.disabled ? 'Отключено' : 'Включено'); const actions = document.createElement('div'); actions.className = 'button-row'; cell(row).append(actions);
    actions.append(button('Открыть', () => packages.launch(app.name)), button('Остановить', async () => { await packages.stop(app.name); notice(`Остановлено: ${app.name}`); }),
      button(app.disabled ? 'Включить' : 'Отключить…', async () => {
        if (!app.disabled && !confirm(`Отключить ${app.name} для пользователя 0?`)) return;
        await packages.enable(app.name, app.disabled); await listApps();
      }), button('Удалить…', async () => { if (!confirm(`Удалить ${app.name} для пользователя 0? Данные приложения могут быть потеряны.`)) return; await packages.uninstall(app.name); await listApps(); }));
    target.append(row);
  }
  if (!visible.length) rowMessage(target, 'Приложения не найдены', 3);
  $('apps-status').textContent = `${visible.length} из ${apps.length} пакетов`;
}
$('apps-refresh').addEventListener('click', () => run($('apps-refresh'), listApps));
$('apps-search').addEventListener('input', renderApps);
$('apps-third-party').addEventListener('change', () => { if (session.state === 'connected') void run($('apps-refresh'), listApps); });
$('apps-install').addEventListener('click', () => { if (session.state === 'connected') $('apps-input').click(); });
$('apps-input').addEventListener('change', () => run($('apps-install'), async () => {
  const files = [...$('apps-input').files]; $('apps-input').value = ''; if (!files.length) return;
  await packages.install(files, text => $('apps-status').textContent = text);
  await listApps(); notice('APK установлены');
}));

$('screen-start').addEventListener('click', () => run($('screen-start'), async () => (await getScreen()).start()));
$('screen-stop').addEventListener('click', () => run($('screen-stop'), () => screen?.stop()));
$('screen-snapshot').addEventListener('click', () => run($('screen-snapshot'), async () => saveBlob(await session.screenshot(), `screen-${Date.now()}.png`)));
$('screen-record').addEventListener('click', () => run($('screen-record'), () => screen?.record()));
$('screen-paste').addEventListener('click', () => run($('screen-paste'), async () => { await screen?.paste($('screen-text').value); notice('Текст вставлен на телефоне'); }));
document.querySelectorAll('[data-key]').forEach(el => el.addEventListener('click', () => run(el, () => screen?.key(Number(el.dataset.key)))));
async function deviceInfo() {
  const epoch = session.epoch, adb = session.require();
  const props = [['Модель', 'ro.product.model'], ['Производитель', 'ro.product.manufacturer'], ['Android', 'ro.build.version.release'], ['API', 'ro.build.version.sdk'], ['Архитектура', 'ro.product.cpu.abi'], ['Сборка', 'ro.build.display.id']];
  const values = await Promise.all(props.map(async ([name, key]) => [name, (await session.exec(['getprop', key])).trim()]));
  const battery = await session.exec(['dumpsys', 'battery']).catch(() => '');
  values.push(['Серийный номер', adb.serial], ['Заряд', battery.match(/level:\s*(\d+)/)?.[1] ? battery.match(/level:\s*(\d+)/)[1] + '%' : '—']);
  if (epoch !== session.epoch) return;
  const target = $('device-info'); target.replaceChildren();
  for (const [name, value] of values) { const div = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = name; dd.textContent = value || '—'; div.append(dt, dd); target.append(div); }
}
$('device-refresh').addEventListener('click', () => run($('device-refresh'), deviceInfo));
$('device-reboot').addEventListener('click', () => run($('device-reboot'), async () => {
  const mode = $('reboot-mode').value;
  if (!confirm(`Перезагрузить телефон${mode ? ' в ' + mode : ''}? USB-соединение прервётся.`)) return;
  await session.require().power.reboot(mode); await session.disconnect('Телефон перезагружается');
}));

return { session, logs, selectTab };
}
