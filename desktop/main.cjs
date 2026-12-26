/**
 * LocalDrive Studio for the desktop (Windows; macOS also builds).
 *
 * Starts the same server `npm start` runs (bundled into server.mjs, in
 * production mode) and shows the app in its own window. The window is the
 * Chromium engine, so everything that works in Chrome — opening folders on
 * disk, saving in place, video, PDF, WebAssembly — works here too.
 */
const { app, BrowserWindow, Menu, Notification, Tray, nativeImage, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// A fixed port keeps the same origin on every launch, so connected folders,
// settings, notes and playlists stored by the browser engine are kept.
const PREFERRED_PORT = 47821;
const APP_TITLE = 'LocalDrive Studio';
// Windows shows notifications (organizer reminders) only for a known app id (same as the installer).
if (process.platform === 'win32') app.setAppUserModelId('com.localdrive.studio');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow = null;
let appUrl = null;

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once('error', () => resolve(false))
      .once('listening', () => tester.close(() => resolve(true)))
      .listen(port, '0.0.0.0');
  });
}

async function pickPort() {
  for (let p = PREFERRED_PORT; p < PREFERRED_PORT + 20; p++) {
    if (await isPortFree(p)) return p;
  }
  throw new Error('Nenhuma porta livre encontrada entre ' + PREFERRED_PORT + ' e ' + (PREFERRED_PORT + 19) + '.');
}

function waitForServer(url, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) reject(new Error('O servidor interno não respondeu a tempo.'));
        else setTimeout(attempt, 150);
      });
      req.setTimeout(2000, () => req.destroy());
    };
    attempt();
  });
}

async function startServer() {
  const port = await pickPort();
  process.env.NODE_ENV = 'production';
  process.env.PORT = String(port);
  process.env.LOCALDRIVE_DESKTOP = '1';
  process.env.LOCALDRIVE_USER_DATA = app.getPath('userData');
  // Lets the server move items to the Recycle Bin (phone access "Excluir").
  globalThis.__localDriveHooks = { trashItem: (p) => shell.trashItem(p) };
  await import(pathToFileURL(path.join(__dirname, 'server.mjs')).href);
  const url = `http://localhost:${port}/`;
  await waitForServer(url);
  return url;
}

// ---- window size memory -----------------------------------------------------
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadWindowState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return { width: 1360, height: 860 };
  }
}
function saveWindowState(win) {
  try {
    const bounds = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...bounds, maximized: win.isMaximized() }));
  } catch {
    // Not critical.
  }
}

// After an update, drop the cached web app so the new version shows at once.
async function clearCachesAfterUpdate() {
  const marker = path.join(app.getPath('userData'), 'last-version.txt');
  let previous = '';
  try {
    previous = fs.readFileSync(marker, 'utf8').trim();
  } catch {
    // first run
  }
  if (previous !== app.getVersion()) {
    await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }).catch(() => {});
    await session.defaultSession.clearCache().catch(() => {});
    try {
      fs.writeFileSync(marker, app.getVersion());
    } catch {
      // ignore
    }
  }
}

/**
 * Folders that really belong to the operating system or to other programs.
 * Chromium also blocks drive roots (a whole external HD), the user's home and
 * Documents/Desktop/Downloads; in this app those are a normal choice, so only
 * the folders below ask for confirmation.
 */
function isSystemPath(target) {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  const t = norm(target);
  const same = process.platform === 'win32' ? (a, b) => a.toLowerCase() === b.toLowerCase() : (a, b) => a === b;
  const inside = (base) => {
    if (!base) return false;
    const b = norm(base);
    return same(t, b) || (process.platform === 'win32' ? t.toLowerCase() : t).startsWith((process.platform === 'win32' ? b.toLowerCase() : b) + path.sep);
  };
  const env = process.env;
  const bases =
    process.platform === 'win32'
      ? [env.WINDIR || env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData, env.APPDATA, env.LOCALAPPDATA]
      : ['/System', '/Library', '/usr', '/bin', '/sbin', '/private', '/Applications', path.join(app.getPath('home'), 'Library')];
  bases.push(path.join(app.getPath('home'), '.ssh'), app.getPath('userData'));
  return bases.some(inside);
}

function isAppUrl(url) {
  return Boolean(appUrl) && url.startsWith(appUrl.replace(/\/$/, ''));
}

// ---- "Open in the computer's program" / "Show in folder" -------------------
// Files that run code when opened: ask first, so a click (or a compromised
// page) never launches a program silently.
const RUNNABLE_EXT = new Set([
  '.exe', '.msi', '.bat', '.cmd', '.com', '.scr', '.pif', '.cpl', '.ps1', '.psm1',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.lnk', '.url', '.reg',
  '.jar', '.appref-ms', '.msc', '.command', '.app',
]);

function checkLocalPath(event, target) {
  if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Origem não permitida.');
  if (typeof target !== 'string' || !target || target.length > 4096 || !path.isAbsolute(target)) {
    throw new Error('Caminho inválido.');
  }
  const resolved = path.resolve(target);
  if (!fs.existsSync(resolved)) throw new Error('O item não foi encontrado no disco.');
  return resolved;
}

ipcMain.handle('ld:open-path', async (event, target) => {
  const resolved = checkLocalPath(event, target);
  const isDir = fs.statSync(resolved).isDirectory();
  if (!isDir && RUNNABLE_EXT.has(path.extname(resolved).toLowerCase())) {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Executar', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'Abrir programa',
      message: `"${path.basename(resolved)}" é um programa ou script.`,
      detail: 'Abrir este arquivo vai executá-lo no seu computador. Só continue se você confia nele.',
    });
    if (response !== 0) return { ok: false, cancelled: true };
  }
  const error = await shell.openPath(resolved);
  return error ? { ok: false, error } : { ok: true };
});

// Folders the user granted to the page. Chromium never tells the page where a
// picked folder is on disk, but the permission request carries the real path:
// remember it so "Abrir no programa do computador" can find the files.
const knownFoldersFile = () => path.join(app.getPath('userData'), 'known-folders.json');
let knownFolders = null;
function loadKnownFolders() {
  if (knownFolders) return knownFolders;
  try {
    const list = JSON.parse(fs.readFileSync(knownFoldersFile(), 'utf8'));
    knownFolders = Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
  } catch {
    knownFolders = [];
  }
  return knownFolders;
}
function rememberFolder(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) return;
  const list = loadKnownFolders().filter((p) => p !== dir);
  list.unshift(dir);
  knownFolders = list.slice(0, 100);
  try {
    fs.writeFileSync(knownFoldersFile(), JSON.stringify(knownFolders));
  } catch {
    // not critical
  }
}
function folderMatches(dir, name, samples) {
  try {
    if (path.basename(dir) !== name && !(name === dir || dir.endsWith(name))) return false;
    if (!fs.statSync(dir).isDirectory()) return false;
    return samples.every((s) => fs.existsSync(path.join(dir, s)));
  } catch {
    return false;
  }
}

function fromApp(event) {
  if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Origem não permitida.');
}

ipcMain.handle('ld:resolve-folder', async (event, name, samples, allowPrompt) => {
  fromApp(event);
  return resolveFolderPath(BrowserWindow.fromWebContents(event.sender), name, samples, allowPrompt);
});

async function resolveFolderPath(win, name, samples, allowPrompt) {
  const safeSamples = (Array.isArray(samples) ? samples : [])
    .filter((s) => typeof s === 'string' && s && !s.includes('/') && !s.includes('\\') && s !== '..')
    .slice(0, 8);
  const hit = loadKnownFolders().find((dir) => folderMatches(dir, name, safeSamples));
  if (hit) return hit;
  if (!allowPrompt) return '';
  // Not seen yet (e.g. connected before this version): ask the user once.
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: `Onde está a pasta "${name}" no computador?`,
    buttonLabel: 'Usar esta pasta',
    properties: ['openDirectory'],
  });
  if (canceled || !filePaths[0]) return '';
  if (!folderMatches(filePaths[0], name, safeSamples)) {
    throw new Error(`A pasta escolhida não é "${name}" conectada no LocalDrive.`);
  }
  rememberFolder(filePaths[0]);
  return filePaths[0];
}

// ---- "Acesso pelo celular" ---------------------------------------------------
// Config (folders shared with the phone, auto start) lives here, in the main
// process; the server only receives the final list. Nothing is reachable from
// HTTP to change it.
const remoteConfigFile = () => path.join(app.getPath('userData'), 'remote-config.json');
const remoteDevicesFile = () => path.join(app.getPath('userData'), 'remote-devices.json');
function loadRemoteConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(remoteConfigFile(), 'utf8'));
    return {
      autoStart: Boolean(c.autoStart),
      shares: Array.isArray(c.shares)
        ? c.shares.filter((x) => x && typeof x.absPath === 'string' && typeof x.id === 'string')
        : [],
      organizerDir: typeof c.organizerDir === 'string' ? c.organizerDir : '',
      organizerOnPhone: c.organizerOnPhone !== false,
    };
  } catch {
    return { autoStart: false, shares: [], organizerDir: '', organizerOnPhone: true };
  }
}
let remoteConfig = null;
function saveRemoteConfig() {
  try {
    fs.writeFileSync(remoteConfigFile(), JSON.stringify(remoteConfig));
  } catch {
    // not critical
  }
}
const remoteCtl = () => globalThis.__localDriveRemote;
function remoteStatus() {
  const ctl = remoteCtl();
  const st = ctl ? ctl.status() : { enabled: false, shares: [], devices: [], addresses: [], pairing: null, port: 0 };
  return {
    ...st,
    shares: remoteConfig.shares.map((s) => ({ ...s, missing: !fs.existsSync(s.absPath) })),
    autoStart: remoteConfig.autoStart,
    organizer: remoteConfig.organizerDir ? { path: remoteConfig.organizerDir, onPhone: remoteConfig.organizerOnPhone } : undefined,
  };
}
function pushSharesToServer() {
  const ctl = remoteCtl();
  if (!ctl) return;
  ctl.setShares(remoteConfig.shares.filter((s) => fs.existsSync(s.absPath)));
  const dir = remoteConfig.organizerDir;
  ctl.setOrganizerDir?.(remoteConfig.organizerOnPhone && dir && fs.existsSync(path.join(dir, 'organizador.json')) ? dir : '');
}
function addRemoteShare(absPath, writable) {
  const resolved = path.resolve(absPath);
  if (isSystemPath(resolved)) throw new Error('Pastas do sistema não podem ser liberadas para o celular.');
  const existing = remoteConfig.shares.find((s) => s.absPath.toLowerCase() === resolved.toLowerCase());
  if (existing) {
    existing.writable = Boolean(writable);
  } else {
    remoteConfig.shares.push({
      id: require('node:crypto').randomBytes(6).toString('hex'),
      name: path.basename(resolved) || resolved,
      absPath: resolved,
      writable: Boolean(writable),
    });
  }
  saveRemoteConfig();
  pushSharesToServer();
}

const remoteHandlers = {
  'ld:remote:status': () => remoteStatus(),
  // The renderer found the organizer folder's real path (it only knows a browser handle).
  'ld:remote:set-organizer': (_win, absPath) => {
    const resolved = typeof absPath === 'string' && path.isAbsolute(absPath) ? path.resolve(absPath) : '';
    if (!resolved || isSystemPath(resolved) || !fs.existsSync(path.join(resolved, 'organizador.json'))) return remoteStatus();
    if (remoteConfig.organizerDir !== resolved) {
      remoteConfig.organizerDir = resolved;
      saveRemoteConfig();
    }
    pushSharesToServer();
    return remoteStatus();
  },
  'ld:remote:set-organizer-on-phone': (_win, on) => {
    remoteConfig.organizerOnPhone = Boolean(on);
    saveRemoteConfig();
    pushSharesToServer();
    return remoteStatus();
  },
  'ld:remote:set-enabled': (_win, on) => {
    const ctl = remoteCtl();
    if (!ctl) throw new Error('Servidor interno indisponível.');
    if (on) ctl.enable({ shares: remoteConfig.shares.filter((s) => fs.existsSync(s.absPath)), stateFile: remoteDevicesFile() });
    else ctl.disable();
    return remoteStatus();
  },
  'ld:remote:add-folder': async (win, writable) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Escolha a pasta que o celular poderá acessar',
      buttonLabel: 'Liberar esta pasta',
      properties: ['openDirectory'],
    });
    if (!canceled && filePaths[0]) addRemoteShare(filePaths[0], writable);
    return remoteStatus();
  },
  'ld:remote:add-connected': async (win, name, samples, writable) => {
    const dir = await resolveFolderPath(win, String(name), Array.isArray(samples) ? samples : [], true);
    if (dir) addRemoteShare(dir, writable);
    return remoteStatus();
  },
  'ld:remote:update-share': (_win, id, writable) => {
    const share = remoteConfig.shares.find((s) => s.id === id);
    if (share) share.writable = Boolean(writable);
    saveRemoteConfig();
    pushSharesToServer();
    return remoteStatus();
  },
  'ld:remote:remove-share': (_win, id) => {
    remoteConfig.shares = remoteConfig.shares.filter((s) => s.id !== id);
    saveRemoteConfig();
    pushSharesToServer();
    return remoteStatus();
  },
  'ld:remote:new-code': () => {
    remoteCtl()?.newPairingCode();
    return remoteStatus();
  },
  'ld:remote:revoke': (_win, id) => {
    remoteCtl()?.revokeDevice(String(id));
    return remoteStatus();
  },
  'ld:remote:set-autostart': (_win, on) => {
    remoteConfig.autoStart = Boolean(on);
    saveRemoteConfig();
    return remoteStatus();
  },
};
for (const [channel, fn] of Object.entries(remoteHandlers)) {
  ipcMain.handle(channel, async (event, ...args) => {
    fromApp(event);
    if (!remoteConfig) remoteConfig = loadRemoteConfig();
    const result = await fn(BrowserWindow.fromWebContents(event.sender), ...args);
    refreshTray();
    return result;
  });
}

ipcMain.handle('ld:show-in-folder', (event, target) => {
  fromApp(event);
  shell.showItemInFolder(checkLocalPath(event, target));
  return { ok: true };
});

// ---- Updates ----------------------------------------------------------------
// The installed app checks GitHub Releases (public installers repository, see
// electron-builder.yml), downloads the new installer in the background and
// installs it on restart — no need to uninstall. The portable .exe cannot
// replace itself: it only points to the download page.
const RELEASES_PAGE = 'https://github.com/estudoshalberes-lhls/LocalDriveStudio-releases/releases/latest';
const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
const updateConfigFile = () => path.join(app.getPath('userData'), 'update-config.json');
let updateState = {
  status: 'idle', // idle | checking | available | none | downloading | ready | error | unsupported
  currentVersion: app.getVersion(),
  version: '',
  notes: '',
  releaseDate: '',
  progress: 0,
  error: '',
  portable: isPortable,
  autoCheck: true,
  lastChecked: 0,
};
let updaterInstance = null;

function loadUpdateConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(updateConfigFile(), 'utf8'));
    updateState.autoCheck = c.autoCheck !== false;
    updateState.lastChecked = Number(c.lastChecked) || 0;
  } catch {
    // defaults
  }
}
function saveUpdateConfig() {
  try {
    fs.writeFileSync(updateConfigFile(), JSON.stringify({ autoCheck: updateState.autoCheck, lastChecked: updateState.lastChecked }));
  } catch {
    // not critical
  }
}
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('ld:update:state', updateState);
  }
}
const plainNotes = (notes) => {
  const text = Array.isArray(notes) ? notes.map((n) => n.note || '').join('\n\n') : String(notes || '');
  return text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();
};

function getUpdater() {
  if (updaterInstance !== null) return updaterInstance;
  if (!app.isPackaged) {
    updaterInstance = false;
    return false;
  }
  try {
    const { autoUpdater } = require('electron-updater');
    // "Atualizar automaticamente": download in the background as soon as one is found.
    autoUpdater.autoDownload = updateState.autoCheck && !isPortable;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;
    autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking', error: '' }));
    autoUpdater.on('update-not-available', () => setUpdateState({ status: 'none' }));
    autoUpdater.on('update-available', (info) =>
      setUpdateState({ status: 'available', version: info.version, notes: plainNotes(info.releaseNotes), releaseDate: info.releaseDate || '' })
    );
    autoUpdater.on('download-progress', (p) => setUpdateState({ status: 'downloading', progress: Math.round(p.percent || 0) }));
    autoUpdater.on('update-downloaded', (info) => {
      setUpdateState({ status: 'ready', version: info.version, progress: 100 });
      notifyUpdateReady(info.version);
    });
    autoUpdater.on('error', (err) => {
      const msg = String((err && err.message) || err);
      const friendly = /404|Cannot find latest|No published versions/i.test(msg)
        ? 'Ainda não há versões publicadas para atualização.'
        : /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|net::/i.test(msg)
          ? 'Sem conexão com a internet.'
          : 'Não foi possível verificar ou baixar a atualização.';
      setUpdateState({ status: 'error', error: friendly });
    });
    updaterInstance = autoUpdater;
  } catch {
    updaterInstance = false;
  }
  return updaterInstance;
}

/** With the window hidden in the tray the in-app message is not seen: use Windows. */
let notifiedVersion = '';
function notifyUpdateReady(version) {
  if (notifiedVersion === version || !Notification.isSupported()) return;
  if (BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized())) return;
  notifiedVersion = version;
  const note = new Notification({ title: APP_TITLE, body: `Versão ${version} baixada. Clique para instalar.` });
  note.on('click', () => showMainWindow());
  note.show();
}

async function checkForUpdates() {
  // A check now would discard a download in progress or already finished.
  if (updateState.status === 'downloading' || updateState.status === 'ready') return updateState;
  const up = getUpdater();
  if (!up) {
    setUpdateState({ status: 'unsupported', error: 'Atualizações funcionam apenas no aplicativo instalado.' });
    return updateState;
  }
  updateState.lastChecked = Date.now();
  saveUpdateConfig();
  try {
    await up.checkForUpdates();
  } catch {
    // reported through the 'error' event
  }
  return updateState;
}

const updateHandlers = {
  'ld:update:state': () => updateState,
  'ld:update:check': () => checkForUpdates(),
  'ld:update:download': async () => {
    if (isPortable) {
      void shell.openExternal(RELEASES_PAGE);
      return updateState;
    }
    const up = getUpdater();
    if (!up || updateState.status !== 'available') return updateState;
    setUpdateState({ status: 'downloading', progress: 0 });
    try {
      await up.downloadUpdate();
    } catch {
      // reported through the 'error' event
    }
    return updateState;
  },
  'ld:update:install': () => {
    const up = getUpdater();
    if (!up || updateState.status !== 'ready') return updateState;
    // Silent install over the current one, then reopen the app.
    setImmediate(() => up.quitAndInstall(true, true));
    return updateState;
  },
  'ld:update:set-auto': (on) => {
    updateState.autoCheck = Boolean(on);
    saveUpdateConfig();
    const up = getUpdater();
    if (up) up.autoDownload = updateState.autoCheck && !isPortable;
    setUpdateState({});
    if (updateState.autoCheck) void checkForUpdates();
    return updateState;
  },
};
for (const [channel, fn] of Object.entries(updateHandlers)) {
  ipcMain.handle(channel, async (event, ...args) => {
    fromApp(event);
    return fn(...args);
  });
}

const CHECK_EVERY = 6 * 60 * 60 * 1000;
function scheduleAutoUpdateCheck() {
  loadUpdateConfig();
  if (!app.isPackaged) return;
  const tick = () => {
    if (updateState.autoCheck) void checkForUpdates();
  };
  // A little after start so it never slows the opening, then while the app
  // stays open (it can sit in the tray for days).
  setTimeout(tick, 15000);
  setInterval(tick, CHECK_EVERY);
}

// ---- Tray and start with Windows -------------------------------------------
// "Continuar na bandeja ao fechar" keeps the server (and phone access) running
// with no window; "Iniciar com o Windows" opens the app hidden at log-in.
const appSettingsFile = () => path.join(app.getPath('userData'), 'app-settings.json');
let appSettings = null;
let tray = null;
let isQuitting = false;
const startHidden = process.argv.includes('--hidden');

function loadAppSettings() {
  if (appSettings) return appSettings;
  try {
    const c = JSON.parse(fs.readFileSync(appSettingsFile(), 'utf8'));
    appSettings = { closeToTray: Boolean(c.closeToTray) };
  } catch {
    appSettings = { closeToTray: false };
  }
  return appSettings;
}
function saveAppSettings() {
  try {
    fs.writeFileSync(appSettingsFile(), JSON.stringify(appSettings));
  } catch {
    // not critical
  }
}
const openAtLogin = () => (process.platform === 'win32' ? app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin : false);
function setOpenAtLogin(on) {
  if (process.platform !== 'win32') return;
  app.setLoginItemSettings({ openAtLogin: Boolean(on), args: ['--hidden'] });
}
function desktopSettings() {
  loadAppSettings();
  return { closeToTray: appSettings.closeToTray, openAtLogin: openAtLogin(), canOpenAtLogin: process.platform === 'win32' && app.isPackaged };
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function refreshTray() {
  if (!tray) return;
  const ctl = globalThis.__localDriveRemote;
  const remoteOn = Boolean(ctl && ctl.status().enabled);
  tray.setToolTip(remoteOn ? 'LocalDrive Studio — acesso pelo celular ligado' : 'LocalDrive Studio');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir LocalDrive Studio', click: showMainWindow },
      { type: 'separator' },
      {
        label: 'Acesso pelo celular',
        type: 'checkbox',
        checked: remoteOn,
        enabled: Boolean(ctl) && (remoteOn || (remoteConfig?.shares.length ?? 0) > 0),
        click: (item) => {
          if (!remoteConfig) remoteConfig = loadRemoteConfig();
          if (item.checked) ctl.enable({ shares: remoteConfig.shares.filter((x) => fs.existsSync(x.absPath)), stateFile: remoteDevicesFile() });
          else ctl.disable();
          refreshTray();
        },
      },
      { label: 'Continuar na bandeja ao fechar a janela', type: 'checkbox', checked: desktopSettings().closeToTray, click: (item) => { appSettings.closeToTray = item.checked; saveAppSettings(); } },
      ...(desktopSettings().canOpenAtLogin
        ? [{ label: 'Iniciar com o Windows', type: 'checkbox', checked: openAtLogin(), click: (item) => setOpenAtLogin(item.checked) }]
        : []),
      { type: 'separator' },
      { label: 'Sair', click: () => { isQuitting = true; app.quit(); } },
    ])
  );
}

function createTray() {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.on('click', showMainWindow);
  tray.on('double-click', showMainWindow);
  refreshTray();
}

// Watch progress shared with the phone ("continuar assistindo" on both).
ipcMain.handle('ld:progress:list', (event, absRoot) => {
  fromApp(event);
  if (typeof absRoot !== 'string' || !path.isAbsolute(absRoot)) return {};
  return remoteCtl()?.progressUnder(absRoot) ?? {};
});
ipcMain.handle('ld:progress:put', (event, absPath, rec) => {
  fromApp(event);
  if (typeof absPath !== 'string' || !path.isAbsolute(absPath)) return false;
  const ok = rec && typeof rec === 'object' && Number.isFinite(Number(rec.position));
  remoteCtl()?.putProgress(absPath, ok ? { position: Number(rec.position), duration: Number(rec.duration) || 0, updatedAt: Number(rec.updatedAt) || Date.now() } : null);
  return true;
});

const settingsHandlers = {
  'ld:desktop:settings': () => desktopSettings(),
  'ld:desktop:set-close-to-tray': (on) => {
    loadAppSettings();
    appSettings.closeToTray = Boolean(on);
    saveAppSettings();
    refreshTray();
    return desktopSettings();
  },
  'ld:desktop:set-open-at-login': (on) => {
    setOpenAtLogin(on);
    refreshTray();
    return desktopSettings();
  },
  // A reminder was clicked while the window was hidden in the tray.
  'ld:desktop:focus': () => {
    showMainWindow();
  },
};
for (const [channel, fn] of Object.entries(settingsHandlers)) {
  ipcMain.handle(channel, async (event, ...args) => {
    fromApp(event);
    return fn(...args);
  });
}

// ---- Native Desktop FS Bridge (fast SSD I/O + archive extraction without Safe Browsing stalls) ----
const { execFile } = require('node:child_process');

function isInsideRootDir(targetAbs, rootAbs) {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  const t = norm(targetAbs);
  const r = norm(rootAbs);
  if (process.platform === 'win32') {
    const tl = t.toLowerCase();
    const rl = r.toLowerCase();
    return tl === rl || tl.startsWith(rl + '\\');
  }
  return t === r || t.startsWith(r + '/');
}

function assertApprovedNativePath(event, targetPath) {
  fromApp(event);
  if (typeof targetPath !== 'string' || !targetPath || targetPath.length > 4096 || !path.isAbsolute(targetPath)) {
    throw new Error('Caminho nativo inválido.');
  }
  const resolved = path.resolve(targetPath);
  const roots = loadKnownFolders();
  if (!roots.some((r) => isInsideRootDir(resolved, r))) {
    throw new Error('Acesso negado fora das pastas conectadas pelo usuário.');
  }
  return resolved;
}

const nativeFsHandlers = {
  'ld:fs:list-dir': async (event, dirAbs) => {
    const resolved = assertApprovedNativePath(event, dirAbs);
    const dirents = await fs.promises.readdir(resolved, { withFileTypes: true });
    const out = [];
    for (const d of dirents) {
      const full = path.join(resolved, d.name);
      let size = 0;
      let lastModified = 0;
      const isDir = d.isDirectory();
      if (!isDir) {
        try {
          const st = await fs.promises.stat(full);
          size = st.size;
          lastModified = Math.round(st.mtimeMs);
        } catch {
          // unreadable/locked file — still return name
        }
      }
      out.push({
        name: d.name,
        kind: isDir ? 'directory' : 'file',
        size,
        lastModified,
      });
    }
    return out;
  },
  'ld:fs:stat': async (event, targetAbs) => {
    const resolved = assertApprovedNativePath(event, targetAbs);
    const st = await fs.promises.stat(resolved);
    return {
      isDirectory: st.isDirectory(),
      size: st.size,
      lastModified: Math.round(st.mtimeMs),
    };
  },
  'ld:fs:copy-file': async (event, srcAbs, destAbs) => {
    const src = assertApprovedNativePath(event, srcAbs);
    const dest = assertApprovedNativePath(event, destAbs);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.copyFile(src, dest);
    const st = await fs.promises.stat(dest);
    return { ok: true, size: st.size, lastModified: Math.round(st.mtimeMs) };
  },
  'ld:fs:mkdir': async (event, dirAbs) => {
    const resolved = assertApprovedNativePath(event, dirAbs);
    await fs.promises.mkdir(resolved, { recursive: true });
    return { ok: true };
  },
  'ld:fs:rename': async (event, oldAbs, newAbs) => {
    const oldP = assertApprovedNativePath(event, oldAbs);
    const newP = assertApprovedNativePath(event, newAbs);
    await fs.promises.rename(oldP, newP);
    return { ok: true };
  },
  'ld:fs:remove': async (event, targetAbs, recursive) => {
    const resolved = assertApprovedNativePath(event, targetAbs);
    await fs.promises.rm(resolved, { recursive: Boolean(recursive), force: true });
    return { ok: true };
  },
  'ld:fs:extract-archive': async (event, archiveAbs, destAbs) => {
    const src = assertApprovedNativePath(event, archiveAbs);
    const dest = assertApprovedNativePath(event, destAbs);
    await fs.promises.mkdir(dest, { recursive: true });
    const ext = path.extname(src).toLowerCase();

    const runTool = (cmd, args) =>
      new Promise((resolve, reject) => {
        execFile(cmd, args, { windowsHide: true, timeout: 180000 }, (err, stdout, stderr) => {
          if (err) reject(new Error(stderr || err.message));
          else resolve(stdout || '');
        });
      });

    // Try system tar (built into Windows 10/11 via bsdtar, supports .zip, .tar, .tar.gz, .7z, and often .rar)
    // or 7z / WinRAR CLI if installed on the user's machine.
    const candidates = [];
    if (ext === '.tar' || ext === '.tgz' || ext === '.gz' || src.toLowerCase().endsWith('.tar.gz')) {
      candidates.push(['tar', ['-xf', src, '-C', dest]]);
    }
    if (process.platform === 'win32') {
      candidates.push(
        ['C:\\Program Files\\7-Zip\\7z.exe', ['x', src, `-o${dest}`, '-y']],
        ['C:\\Program Files (x86)\\7-Zip\\7z.exe', ['x', src, `-o${dest}`, '-y']],
        ['7z', ['x', src, `-o${dest}`, '-y']],
        ['C:\\Program Files\\WinRAR\\UnRAR.exe', ['x', '-o+', src, `${dest}\\`]],
        ['tar', ['-xf', src, '-C', dest]]
      );
    } else {
      candidates.push(
        ['7z', ['x', src, `-o${dest}`, '-y']],
        ['unrar', ['x', '-o+', src, `${dest}/`]],
        ['tar', ['-xf', src, '-C', dest]]
      );
    }

    let lastErr = null;
    for (const [cmd, args] of candidates) {
      try {
        await runTool(cmd, args);
        return { ok: true, tool: path.basename(cmd) };
      } catch (err) {
        lastErr = err;
      }
    }
    return {
      ok: false,
      error: lastErr instanceof Error ? lastErr.message : 'Nenhum extrator nativo (7-Zip / UnRAR / tar) encontrado.',
    };
  },
};

for (const [channel, fn] of Object.entries(nativeFsHandlers)) {
  ipcMain.handle(channel, async (event, ...args) => fn(event, ...args));
}

function createWindow() {
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    title: APP_TITLE,
    width: state.width || 1360,
    height: state.height || 860,
    x: state.x,
    y: state.y,
    minWidth: 380,
    minHeight: 480,
    show: false,
    backgroundColor: '#f6f7f9',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  if (state.maximized) mainWindow.maximize();
  mainWindow.once('ready-to-show', () => {
    // Started by Windows at log-in: stay in the tray until clicked.
    if (!(startHidden && loadAppSettings() && tray)) mainWindow.show();
  });
  mainWindow.on('close', (event) => {
    saveWindowState(mainWindow);
    if (!isQuitting && loadAppSettings().closeToTray && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Links to other sites open in the normal browser; the app's own pages
  // (print views, previews) open in a new app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url) || url.startsWith('blob:') || url === 'about:blank') {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png') } };
    }
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    }
  });

  // Developer tools only on Ctrl+Shift+I / F12, and zoom with Ctrl +/-/0.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  void mainWindow.loadURL(appUrl);
}

app.on('second-instance', () => showMainWindow());
app.on('before-quit', () => {
  isQuitting = true;
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);

  // The app runs only on this computer's own server: grant what it asks for
  // (folder access, clipboard, notifications, wake lock, full screen) there.
  const allow = (origin) => Boolean(origin) && isAppUrl(origin);
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const ok = allow(details.requestingUrl || wc.getURL());
    if (ok && permission === 'fileSystem' && details.isDirectory && details.filePath) {
      rememberFolder(details.filePath);
    }
    callback(ok);
  });
  session.defaultSession.setPermissionCheckHandler((_wc, _permission, origin) => allow(origin));

  // Chromium refuses some folders by default (a whole drive such as D:\, the
  // user folder, Documents, Desktop, Downloads) and, without this handler,
  // Electron answers "deny" — the app then shows "Acesso direto restrito".
  session.defaultSession.on('file-system-access-restricted', async (_event, details, callback) => {
    if (!allow(details.origin)) {
      callback('deny');
      return;
    }
    if (!isSystemPath(details.path)) {
      callback('allow');
      return;
    }
    const owner = BrowserWindow.getFocusedWindow() || mainWindow;
    const { response } = await dialog.showMessageBox(owner, {
      type: 'warning',
      title: APP_TITLE,
      message: 'Esta pasta pertence ao sistema',
      detail:
        details.path +
        '\n\nAlterar arquivos aqui pode danificar o sistema ou outros programas. Escolha uma pasta sua (por exemplo, um HD ou Documentos\\Projetos) ou abra mesmo assim por sua conta.',
      buttons: ['Escolher outra pasta', 'Abrir mesmo assim', 'Cancelar'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    callback(response === 0 ? 'tryAgain' : response === 1 ? 'allow' : 'deny');
  });

  try {
    await clearCachesAfterUpdate();
    appUrl = await startServer();
    remoteConfig = loadRemoteConfig();
    remoteCtl()?.setProgressFile(path.join(app.getPath('userData'), 'media-progress.json'));
    pushSharesToServer();
    if (remoteConfig.autoStart && remoteConfig.shares.length && remoteCtl()) {
      remoteCtl().enable({ shares: remoteConfig.shares.filter((s) => fs.existsSync(s.absPath)), stateFile: remoteDevicesFile() });
    }
  } catch (err) {
    dialog.showErrorBox(APP_TITLE, 'Não foi possível iniciar o LocalDrive Studio.\n\n' + (err && err.message ? err.message : String(err)));
    app.quit();
    return;
  }
  createTray();
  createWindow();
  scheduleAutoUpdateCheck();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (loadAppSettings().closeToTray && tray && !isQuitting) return; // keeps running in the tray
  if (process.platform !== 'darwin') app.quit();
});
