// ─────────────────────────────────────────────────────────────
//  main.js – der "Hintergrund" des Programms
//  Zuständig für: Fenster, globale Hotkeys, Dateien & Einstellungen
//  Alles läuft lokal, es gibt keine Internetverbindung.
// ─────────────────────────────────────────────────────────────
const { app, BrowserWindow, globalShortcut, ipcMain, dialog, protocol, Menu, desktopCapturer, net, session, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const { zipSync, unzipSync, strToU8, strFromU8 } = require('fflate');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Speicherorte, unter Windows: %APPDATA%\Soundboard
const DATA_DIR = app.getPath('userData');
const SOUNDS_DIR = path.join(DATA_DIR, 'sounds');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'webm'];

// Nur eine Instanz des Programms gleichzeitig (sonst doppelte Hotkeys)
// Weniger Arbeitsspeicher: Die schlichte Oberfläche braucht keine Grafikkarte
// (spart den Großteil des GPU-Prozesses), und Chromium soll nichts nachladen.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,MediaRouter,OptimizationHints');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Eigenes Protokoll "app://", damit Audio-Worklets & WASM (Rauschunterdrückung)
// sauber geladen werden können. Es liefert nur Dateien aus dem Programmordner.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};

function serveAppFile(request) {
  const { pathname } = new URL(request.url);
  const filePath = path.normalize(path.join(__dirname, decodeURIComponent(pathname)));
  const rel = path.relative(__dirname, filePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return new Response('Forbidden', { status: 403 });
  }
  try {
    const data = fs.readFileSync(filePath);
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    return new Response(data, { headers: { 'content-type': type } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// ── Einstellungen laden/speichern ────────────────────────────
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return null; // erster Start → Oberfläche nimmt Standardwerte
  }
}

function saveConfig(config) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
  fs.renameSync(tmp, CONFIG_FILE); // atomar, damit nie eine halbe Datei entsteht
}

// ── Sounds importieren (Kopie in den eigenen Ordner) ─────────
function importSoundFiles(filePaths) {
  fs.mkdirSync(SOUNDS_DIR, { recursive: true });
  const imported = [];
  for (const src of filePaths) {
    const ext = path.extname(src).toLowerCase().slice(1);
    if (!AUDIO_EXTENSIONS.includes(ext)) continue;
    const id = crypto.randomUUID();
    const fileName = `${id}.${ext}`;
    fs.copyFileSync(src, path.join(SOUNDS_DIR, fileName));
    imported.push({ id, file: fileName, name: path.basename(src, path.extname(src)) });
  }
  return imported;
}

function soundPath(fileName) {
  // Schutz: nur Dateien direkt im Sounds-Ordner
  const safe = path.basename(String(fileName));
  return path.join(SOUNDS_DIR, safe);
}

// ── Fenster ──────────────────────────────────────────────────
let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1150,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: '#14161c',
    title: 'Soundboard',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false, // keine Wörterbücher laden (Speicher + Internet)
      // Audio soll weiterlaufen, auch wenn das Fenster minimiert ist
      backgroundThrottling: false
    }
  });
  Menu.setApplicationMenu(null);
  win.loadURL('app://soundboard/renderer/index.html');
}

// Soundpakete, die per Doppelklick geöffnet wurden (Windows übergibt den Pfad)
const pendingPacks = [];
function collectPacks(argv) {
  return argv.filter((a) => typeof a === 'string' && a.toLowerCase().endsWith('.soundpack') && fs.existsSync(a));
}
pendingPacks.push(...collectPacks(process.argv));

app.on('second-instance', (_e, argv) => {
  for (const p of collectPacks(argv)) win?.webContents.send('pack:open', p);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.whenReady().then(() => {
  protocol.handle('app', serveAppFile);
  // Rechtschreibprüfung komplett aus: sonst lädt Chromium Wörterbücher aus dem Internet
  try {
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.setSpellCheckerLanguages([]);
  } catch { /* nicht auf jedem System verfügbar */ }

  // Mikrofon, Ausgabegeräte und Systemsound-Aufnahme für unsere eigene Oberfläche erlauben
  const ALLOWED_PERMISSIONS = ['media', 'speaker-selection', 'display-capture'];
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission) =>
    ALLOWED_PERMISSIONS.includes(permission)
  );

  // "Aufnehmen, was gerade läuft": Windows-Systemsound (Loopback) freigeben
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => callback({ video: sources[0], audio: 'loopback' }))
      .catch(() => callback({}));
  });

  createWindow();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => globalShortcut.unregisterAll());

// ── Kommunikation mit der Oberfläche (IPC) ───────────────────
ipcMain.handle('config:load', () => loadConfig());
ipcMain.handle('config:save', (_e, config) => saveConfig(config));

ipcMain.handle('sounds:pick', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Sounds hinzufügen',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audiodateien', extensions: AUDIO_EXTENSIONS }]
  });
  if (result.canceled) return [];
  return importSoundFiles(result.filePaths);
});

ipcMain.handle('sounds:import', (_e, filePaths) => importSoundFiles(filePaths));

ipcMain.handle('sounds:read', (_e, fileName) => {
  const data = fs.readFileSync(soundPath(fileName));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
});

ipcMain.handle('sounds:delete', (_e, fileName) => {
  try { fs.unlinkSync(soundPath(fileName)); } catch { /* schon weg */ }
});

// Setzt ALLE globalen Hotkeys neu. Gibt die zurück, die Windows nicht erlaubt hat
// (z. B. weil ein anderes Programm die Taste schon belegt).
ipcMain.handle('hotkeys:set', (_e, accelerators) => {
  globalShortcut.unregisterAll();
  const failed = [];
  for (const acc of new Set(accelerators.filter(Boolean))) {
    let ok = false;
    try {
      ok = globalShortcut.register(acc, () => win?.webContents.send('hotkey', acc));
    } catch {
      ok = false;
    }
    if (!ok) failed.push(acc);
  }
  return failed;
});

// Speichert bearbeitete/aufgenommene Sounds (vom Editor)
ipcMain.handle('sounds:saveData', (_e, data, ext) => {
  fs.mkdirSync(SOUNDS_DIR, { recursive: true });
  const safeExt = AUDIO_EXTENSIONS.includes(ext) ? ext : 'wav';
  const fileName = `${crypto.randomUUID()}.${safeExt}`;
  fs.writeFileSync(path.join(SOUNDS_DIR, fileName), Buffer.from(data));
  return fileName;
});

// Systemsound-Aufnahme muss wie ein Klick des Nutzers gestartet werden
ipcMain.handle('gesture:run', (_e, action) => {
  if (!['capture'].includes(action)) return null;
  return win.webContents.executeJavaScript(`window.__gesture(${JSON.stringify(action)})`, true);
});

// ── Sounds aus Links laden ───────────────────────────────────
const MAX_DOWNLOAD = 50 * 1024 * 1024; // 50 MB
const TYPE_EXT = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/flac': 'flac',
  'audio/x-flac': 'flac', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
  'audio/webm': 'webm', 'video/webm': 'webm', 'video/mp4': 'm4a'
};

async function fetchAudio(url, depth = 0) {
  let u;
  try { u = new URL(url.trim()); } catch { throw new Error('BADURL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('BADURL');
  if (/(^|\.)(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|twitch\.tv)$/i.test(u.hostname)) {
    throw new Error('STREAMSITE');
  }
  const res = await net.fetch(u.href, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const urlExt = path.extname(u.pathname).slice(1).toLowerCase();
  const name = decodeURIComponent(path.basename(u.pathname, path.extname(u.pathname))) || 'Sound aus Link';

  if (TYPE_EXT[type] || type.startsWith('audio/') || AUDIO_EXTENSIONS.includes(urlExt)) {
    if (Number(res.headers.get('content-length')) > MAX_DOWNLOAD) throw new Error('TOOBIG');
    const data = await res.arrayBuffer();
    if (data.byteLength > MAX_DOWNLOAD) throw new Error('TOOBIG');
    const ext = TYPE_EXT[type] || (AUDIO_EXTENSIONS.includes(urlExt) ? urlExt : 'mp3');
    return { data, ext, name: name.replace(/[-_]+/g, ' ').trim() };
  }

  // Eine Webseite? Dann nach einem Audio-Link darin suchen (z. B. Meme-Sound-Seiten)
  if (type.includes('html') && depth === 0) {
    const html = (await res.text()).slice(0, 2_000_000);
    const title = (html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) ||
                   html.match(/<title>([^<]+)<\/title>/i) || [])[1];
    const candidates = [];
    const og = html.match(/<meta[^>]+property=["']og:audio(?::url)?["'][^>]+content=["']([^"']+)/i);
    if (og) candidates.push(og[1]);
    const re = /["'(]((?:https?:)?\/?[^"'()\s<>]+?\.(?:mp3|wav|ogg|m4a|opus|flac))(?:\?[^"'()\s<>]*)?["')]/gi;
    let m;
    while ((m = re.exec(html)) && candidates.length < 10) candidates.push(m[1]);
    for (const c of candidates) {
      try {
        const result = await fetchAudio(new URL(c.replace(/&amp;/g, '&'), u).href, 1);
        if (title) result.name = title.replace(/\s*[-|–].*$/, '').trim() || result.name;
        return result;
      } catch { /* nächsten probieren */ }
    }
  }
  throw new Error('NOAUDIO');
}

ipcMain.handle('url:fetch', (_e, url) => fetchAudio(url));

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('open:vbcable', () => shell.openExternal('https://vb-audio.com/Cable/'));

// ── Soundpakete (.soundpack = ZIP mit soundpack.json + Audiodateien) ──
const MAX_PACK_FILE = 100 * 1024 * 1024;   // pro Sound
const MAX_PACK_TOTAL = 1024 * 1024 * 1024; // gesamt entpackt

const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');

function cleanEdit(edit) {
  if (!edit || typeof edit !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(edit)) {
    if (/^[a-zA-Z]{1,30}$/.test(k) && (typeof v === 'boolean' || v === null || (typeof v === 'number' && Number.isFinite(v)))) out[k] = v;
  }
  return out;
}

ipcMain.handle('pack:export', async (_e, pads) => {
  const result = await dialog.showSaveDialog(win, {
    title: 'Soundpaket speichern',
    defaultPath: path.join(app.getPath('desktop'), 'Meine Sounds.soundpack'),
    filters: [{ name: 'Soundpaket', extensions: ['soundpack'] }]
  });
  if (result.canceled || !result.filePath) return null;
  const files = {};
  const sounds = [];
  const add = (fileName) => {
    const safe = path.basename(String(fileName));
    const key = 'sounds/' + safe;
    if (!files[key]) {
      const level = path.extname(safe).toLowerCase() === '.wav' ? 6 : 0; // MP3 & Co. sind schon komprimiert
      files[key] = [new Uint8Array(fs.readFileSync(soundPath(safe))), { level }];
    }
    return key;
  };
  for (const p of pads) {
    const entry = { name: String(p.name), volume: Number(p.volume) || 1, edit: p.edit || null, file: add(p.file) };
    if (p.source && p.source !== p.file) entry.source = add(p.source);
    sounds.push(entry);
  }
  files['soundpack.json'] = strToU8(JSON.stringify({
    format: 'soundboard-pack', version: 1, app: app.getVersion(), created: new Date().toISOString(), sounds
  }, null, 2));
  const zipped = zipSync(files);
  fs.writeFileSync(result.filePath, zipped);
  return { path: result.filePath, count: sounds.length, bytes: zipped.length };
});

ipcMain.handle('pack:pick', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Soundpaket importieren',
    properties: ['openFile'],
    filters: [{ name: 'Soundpaket', extensions: ['soundpack'] }]
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('pack:pending', () => pendingPacks.splice(0));

ipcMain.handle('pack:import', (_e, packPath, existingFiles) => {
  let total = 0;
  let entries;
  try {
    entries = unzipSync(new Uint8Array(fs.readFileSync(packPath)), {
      filter: (f) => {
        const wanted = f.name === 'soundpack.json' || /^sounds\/[^/\\]+$/.test(f.name);
        if (!wanted || f.originalSize > MAX_PACK_FILE) return false;
        total += f.originalSize;
        return total <= MAX_PACK_TOTAL;
      }
    });
  } catch {
    throw new Error('BADPACK');
  }
  let manifest;
  try {
    manifest = JSON.parse(strFromU8(entries['soundpack.json']));
  } catch {
    throw new Error('BADPACK');
  }
  if (manifest?.format !== 'soundboard-pack' || !Array.isArray(manifest.sounds)) throw new Error('BADPACK');

  // Schon vorhandene Sounds erkennen (gleicher Inhalt = gleicher Fingerabdruck)
  const known = new Set();
  for (const f of existingFiles || []) {
    try { known.add(sha1(fs.readFileSync(soundPath(f)))); } catch { /* fehlt */ }
  }

  fs.mkdirSync(SOUNDS_DIR, { recursive: true });
  const write = (data, name) => {
    const ext = path.extname(name).slice(1).toLowerCase();
    const fileName = `${crypto.randomUUID()}.${AUDIO_EXTENSIONS.includes(ext) ? ext : 'wav'}`;
    fs.writeFileSync(path.join(SOUNDS_DIR, fileName), data);
    return fileName;
  };

  const imported = [];
  let skipped = 0;
  for (const s of manifest.sounds) {
    const data = entries[s?.file];
    if (!data || !AUDIO_EXTENSIONS.includes(path.extname(s.file).slice(1).toLowerCase())) continue;
    const hash = sha1(data);
    if (known.has(hash)) { skipped++; continue; }
    known.add(hash);
    const file = write(data, s.file);
    const src = s.source && entries[s.source] ? write(entries[s.source], s.source) : file;
    imported.push({
      name: String(s.name || 'Sound').slice(0, 100),
      volume: Math.max(0, Math.min(1.5, Number(s.volume) || 1)),
      edit: cleanEdit(s.edit),
      file,
      source: src
    });
  }
  return { imported, skipped };
});

// ── Updates: NUR auf Knopfdruck, nie automatisch ─────────────
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;

ipcMain.handle('update:check', async () => {
  if (!app.isPackaged) return { status: 'dev', current: app.getVersion() };
  const result = await autoUpdater.checkForUpdates();
  const info = result?.updateInfo;
  if (!result?.isUpdateAvailable || !info) return { status: 'none', current: app.getVersion() };
  return { status: 'available', current: app.getVersion(), version: info.version };
});

ipcMain.handle('update:download', async () => {
  const onProgress = (p) => win?.webContents.send('update:progress', Math.round(p.percent || 0));
  autoUpdater.on('download-progress', onProgress);
  try {
    await autoUpdater.downloadUpdate();
  } finally {
    autoUpdater.off('download-progress', onProgress);
  }
  return true;
});

ipcMain.handle('update:install', () => {
  // installiert still und startet das Soundboard danach neu
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
});
