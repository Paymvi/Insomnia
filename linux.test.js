// Run with: node --test   (no dependencies)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const linux = require('./linux');

test('process names come from comm and the executable, matched whole and without .exe', () => {
  const proc = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-'));
  const add = (pid, comm) => { fs.mkdirSync(path.join(proc, pid)); fs.writeFileSync(path.join(proc, pid, 'comm'), comm + '\n'); };
  add('1', 'systemd');
  add('42', 'claude');
  add('77', 'ollama_llama_se'); // comm is cut at 15 characters
  fs.mkdirSync(path.join(proc, 'self')); // not a pid: ignored
  const names = linux.listProcessNames(proc);

  assert.ok(linux.isProcessRunning(names, 'claude.exe'));
  assert.ok(linux.isProcessRunning(names, 'Claude'));
  assert.ok(linux.isProcessRunning(names, 'ollama_llama_server.exe'));
  assert.ok(linux.isProcessRunning(names, '/usr/bin/claude'));
  assert.ok(!linux.isProcessRunning(names, 'claud'));        // whole names only
  assert.ok(!linux.isProcessRunning(names, 'cursor.exe'));
  fs.rmSync(proc, { recursive: true });
});

test('desktop entries: only the [Desktop Entry] section, no localized keys', () => {
  const entry = linux.parseDesktopEntry([
    '# comment', '[Desktop Entry]', 'Name=Firefox', 'Name[de]=Feuerfuchs', 'Exec=firefox %u', 'Icon=firefox',
    '[Desktop Action new-window]', 'Name=New Window', 'Exec=firefox --new-window',
  ].join('\n'));
  assert.deepStrictEqual(entry, { Name: 'Firefox', Exec: 'firefox %u', Icon: 'firefox' });
});

test('the program an Exec line runs', () => {
  assert.strictEqual(linux.execProgram('firefox %u'), 'firefox');
  assert.strictEqual(linux.execProgram('"/opt/My App/app" --flag'), '/opt/My App/app');
  assert.strictEqual(linux.execProgram('env GDK_BACKEND=x11 BAMF=1 /usr/bin/code --unity-launch %F'), '/usr/bin/code');
  assert.strictEqual(linux.execProgram('flatpak run org.gimp.GIMP'), null); // the real process can't be known
  assert.strictEqual(linux.execProgram(''), null);
});

test('installed apps: visible applications whose program exists, one per program', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'share-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-'));
  fs.writeFileSync(path.join(bin, 'editor'), '');
  fs.mkdirSync(path.join(data, 'applications'));
  fs.mkdirSync(path.join(data, 'icons', 'hicolor', '48x48', 'apps'), { recursive: true });
  fs.writeFileSync(path.join(data, 'icons', 'hicolor', '48x48', 'apps', 'editor.png'), '');
  const write = (file, lines) => fs.writeFileSync(path.join(data, 'applications', file), ['[Desktop Entry]', ...lines].join('\n'));
  write('editor.desktop', ['Type=Application', 'Name=Editor', `Exec=${path.join(bin, 'editor')} %F`, 'Icon=editor']);
  write('zz-editor-alt.desktop', ['Type=Application', 'Name=Editor (again)', `Exec=${path.join(bin, 'editor')}`]);
  write('hidden.desktop', ['Type=Application', 'Name=Hidden', `Exec=${path.join(bin, 'editor')}`, 'NoDisplay=true']);
  write('missing.desktop', ['Type=Application', 'Name=Gone', 'Exec=/nonexistent/app']);

  const apps = linux.discoverInstalledApps([data]);
  assert.strictEqual(apps.length, 1);
  assert.strictEqual(apps[0].name, 'Editor');
  assert.strictEqual(apps[0].exeName, 'editor');
  assert.ok(apps[0].iconPath.endsWith('editor.png'));
  fs.rmSync(data, { recursive: true });
  fs.rmSync(bin, { recursive: true });
});

test('hook launcher quotes paths for sh', () => {
  const script = linux.hookLauncherScript("/home/me/it's here/insomnia-awake", '/x/agent-hook.js');
  assert.ok(script.startsWith('#!/bin/sh\n'));
  assert.ok(script.includes(`ELECTRON_RUN_AS_NODE=1 exec '/home/me/it'\\''s here/insomnia-awake' '/x/agent-hook.js' "$@"`));
});
