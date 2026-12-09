// Linux counterparts of the Windows-only parts of main.js: process names (instead of
// tasklist), installed apps (.desktop files instead of the Start Menu and registry), the hook
// launcher (a shell script instead of a .cmd) and the autostart entry (instead of
// app.setLoginItemSettings, which Electron doesn't support on Linux).
// Pure where it can be, so linux.test.js can check it on any OS (node --test).

const fs = require('fs');
const path = require('path');
const os = require('os');

// ── Processes ──────────────────────────────────────────────────────────────────

/**
 * Names of running processes, lower-case, one per line with a leading and trailing newline
 * (so a whole name can be matched with includes). Each process contributes its name (comm,
 * which Linux truncates to 15 characters) and the file name of its executable.
 */
function listProcessNames(procDir = '/proc') {
  const names = new Set();
  let entries = [];
  try { entries = fs.readdirSync(procDir); } catch {}
  for (const pid of entries) {
    if (!/^\d+$/.test(pid)) continue;
    try { names.add(fs.readFileSync(path.join(procDir, pid, 'comm'), 'utf8').trim().toLowerCase()); } catch {}
    try { names.add(path.basename(fs.readlinkSync(path.join(procDir, pid, 'exe'))).toLowerCase()); } catch {}
  }
  return '\n' + [...names].join('\n') + '\n';
}

/** Whether `name` ("claude.exe", "aider", "/usr/bin/firefox") is among `names` from listProcessNames. */
function isProcessRunning(names, name) {
  const base = path.posix.basename(String(name).replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
  if (!base) return false;
  return names.includes('\n' + base + '\n') || names.includes('\n' + base.slice(0, 15) + '\n');
}

// ── Installed apps ─────────────────────────────────────────────────────────────

/** The [Desktop Entry] keys of a .desktop file (unlocalized keys only), or null. */
function parseDesktopEntry(text) {
  const entry = {};
  let inEntry = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) { inEntry = line === '[Desktop Entry]'; continue; }
    if (!inEntry) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    if (key.includes('[')) continue; // Name[de] etc.
    entry[key] = line.slice(eq + 1).trim();
  }
  return Object.keys(entry).length ? entry : null;
}

/**
 * The program an Exec line starts: the first word that isn't `env` or a VAR=value, unquoted.
 * Null for launchers whose real process can't be known from the line (flatpak, snap run).
 */
function execProgram(exec) {
  const words = (exec.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(w => w.replace(/^["']|["']$/g, ''));
  let i = 0;
  if (words[i] === 'env') {
    i++;
    while (i < words.length && (/^\w+=/.test(words[i]) || words[i].startsWith('-'))) i++;
  }
  const program = words[i];
  if (!program || program.startsWith('%')) return null;
  if (['flatpak', 'snap', 'gtk-launch', 'xdg-open', 'sh', 'bash'].includes(path.posix.basename(program))) return null;
  return program;
}

/** Full path of `program` (absolute already, or found on PATH), or null. */
function resolveProgram(program, envPath = process.env.PATH || '') {
  if (path.isAbsolute(program)) return fs.existsSync(program) ? program : null;
  for (const dir of envPath.split(':')) {
    if (!dir) continue;
    const full = path.join(dir, program);
    try { if (fs.statSync(full).isFile()) return full; } catch {}
  }
  return null;
}

function dataDirs() {
  const home = os.homedir();
  return [
    process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'),
    ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'share'),
    '/var/lib/flatpak/exports/share',
    '/var/lib/snapd/desktop',
  ];
}

/** A PNG for an icon name (themes' hicolor sizes, then pixmaps), or ''. Electron can't show SVG icons here. */
function findIcon(icon, dirs = dataDirs()) {
  if (!icon) return '';
  if (path.isAbsolute(icon)) return icon.endsWith('.png') && fs.existsSync(icon) ? icon : '';
  for (const dir of dirs) {
    for (const size of ['128x128', '256x256', '96x96', '64x64', '48x48']) {
      const file = path.join(dir, 'icons', 'hicolor', size, 'apps', icon + '.png');
      if (fs.existsSync(file)) return file;
    }
  }
  for (const dir of dirs) {
    const file = path.join(dir, 'pixmaps', icon + '.png');
    if (fs.existsSync(file)) return file;
  }
  return '';
}

/** The apps in the app menu: { name, exe, exeName, iconPath }, one per program, sorted by name. */
function discoverInstalledApps(dirs = dataDirs()) {
  const apps = new Map();
  for (const dir of dirs) {
    const appDir = path.join(dir, 'applications');
    let files = [];
    try { files = fs.readdirSync(appDir).filter(f => f.endsWith('.desktop')).sort(); } catch { continue; } // sorted: the same app wins on every system
    for (const file of files) {
      let entry = null;
      try { entry = parseDesktopEntry(fs.readFileSync(path.join(appDir, file), 'utf8')); } catch {}
      if (!entry || !entry.Name || !entry.Exec) continue;
      if ((entry.Type && entry.Type !== 'Application') || entry.NoDisplay === 'true' || entry.Hidden === 'true') continue;
      const program = execProgram(entry.Exec);
      const exe = program && resolveProgram(program);
      if (!exe) continue;
      const exeName = path.basename(exe);
      if (apps.has(exeName.toLowerCase())) continue;
      apps.set(exeName.toLowerCase(), { name: entry.Name, exe, exeName, iconPath: findIcon(entry.Icon, dirs) });
    }
  }
  return [...apps.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ── Hook launcher and autostart ────────────────────────────────────────────────

/** The hook launcher: runs Insomnia's own Electron binary in Node mode, so hooks need no Node install. */
function hookLauncherScript(execPath, hookScript) {
  const q = s => "'" + s.replace(/'/g, "'\\''") + "'"; // single-quoted for sh
  return [
    '#!/bin/sh',
    '# Auto-generated by Insomnia - do not edit; rewritten on every launch.',
    `ELECTRON_RUN_AS_NODE=1 exec ${q(execPath)} ${q(hookScript)} "$@"`,
    '',
  ].join('\n');
}

/** ~/.config/autostart/insomnia.desktop, the freedesktop.org way to start at sign-in (Cinnamon, LXDE, GNOME…). */
function autostartFile() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'insomnia.desktop');
}

function autostartEntry(execPath, iconPath) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Insomnia',
    'Comment=Keep your computer awake while coding agents work',
    `Exec="${execPath}"`,
    `Icon=${iconPath}`,
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

module.exports = {
  listProcessNames, isProcessRunning,
  parseDesktopEntry, execProgram, resolveProgram, findIcon, discoverInstalledApps,
  hookLauncherScript, autostartFile, autostartEntry,
};
