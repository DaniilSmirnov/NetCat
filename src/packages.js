import { packageName, parsePackages } from './utils.js';

export class Packages {
  constructor(session) { this.session = session; }
  async list(thirdParty = false) {
    const [all, disabled] = await Promise.all([
      this.session.exec(['pm', 'list', 'packages', '-f', ...(thirdParty ? ['-3'] : [])]),
      this.session.exec(['pm', 'list', 'packages', '-d']),
    ]);
    return parsePackages(all, disabled);
  }
  async launch(name) {
    name = packageName(name);
    let resolved = '';
    try { resolved = await this.session.exec(['cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', name]); } catch {}
    const activity = resolved.trim().split(/\r?\n/).find(line => /^[\w.$]+\/[\w.$]+$/.test(line));
    if (activity) return this.session.exec(['am', 'start', '-n', activity]);
    // Android 5/6 have no `cmd package resolve-activity`.
    const output = await this.session.exec(['monkey', '-p', name, '-c', 'android.intent.category.LAUNCHER', '1']);
    if (/No activities found|aborted|Error:/i.test(output)) throw new Error(output.trim());
    return output;
  }

  stop(name) { return this.session.exec(['am', 'force-stop', packageName(name)]); }
  async enable(name, enabled) {
    const result = await this.session.exec(['pm', enabled ? 'enable' : 'disable-user', '--user', '0', packageName(name)]);
    if (/Error:|Exception|Failure/i.test(result)) throw new Error(result.trim());
    return result;
  }
  async uninstall(name) {
    const output = await this.session.exec(['pm', 'uninstall', '--user', '0', packageName(name)]);
    if (!/^Success\s*$/m.test(output)) throw new Error(output.trim() || 'Не удалось удалить приложение');
    return output;
  }
  async install(files, progress = () => {}) {
    if (!files.length || files.some(f => !/\.apk$/i.test(f.name))) throw new Error('Выберите APK-файлы. Для split APK выберите все части вместе.');
    const total = files.reduce((sum, f) => sum + f.size, 0);
    const create = await this.session.exec(['pm', 'install-create', '-r', '-S', String(total)]);
    const id = create.match(/Success.*\[(\d+)\]/)?.[1];
    if (!id) throw new Error(create.trim() || 'Не удалось создать сессию установки');
    const paths = []; let committed = false;
    try {
      for (const [index, file] of files.entries()) {
        const path = `/data/local/tmp/netcat-${id}-${index}.apk`; paths.push(path);
        await this.session.push(path, file, (sent, size) => progress(`${file.name}: ${Math.round(sent / Math.max(size, 1) * 100)}%`));
        const result = await this.session.exec(['pm', 'install-write', '-S', String(file.size), id, `${index}.apk`, path]);
        if (!/^Success/m.test(result)) throw new Error(result.trim() || 'Не удалось передать APK установщику');
      }
      const result = await this.session.exec(['pm', 'install-commit', id]);
      if (!/^Success/m.test(result)) throw new Error(result.trim() || 'Установка не завершена');
      committed = true;
    } finally {
      if (!committed) await this.session.exec(['pm', 'install-abandon', id]).catch(() => {});
      for (const path of paths) await this.session.exec(['rm', '-f', path]).catch(() => {});
    }
  }
}
