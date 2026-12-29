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
const { applyGoogleOAuthEnv, isGoogleDriveAuthStartUrl } = require('./googleOAuthConfig.cjs');
const { shouldAutoDownload, shouldAutoInstallOnQuit, updateReadyNotification } = require('./updatePolicy.cjs');
const trayPolicy = require('./trayPolicy.cjs');
const videoPlayer = require('./videoPlayer.cjs');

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
  // The app carries its own FFmpeg, for videos the player cannot open.
  try {
    const bundled = require('ffmpeg-static');
    if (bundled && !process.env.FFMPEG_PATH) {
      process.env.FFMPEG_PATH = bundled.replace('app.asar', 'app.asar.unpacked');
    }
  } catch {
    // Run from the sources: the system's FFmpeg is used, if any.
  }
  // Login persistente do Google Drive: credenciais embutidas no build (se
  // houver) + segredo de sessão por instalação. Sem credenciais, nada muda.
  applyGoogleOAuthEnv({ appDir: __dirname, userDataDir: app.getPath('userData') });
  // Lets the server move items to the Recycle Bin (phone access "Excluir").
  globalThis.__localDriveHooks = { trashItem: (p) => shell.trashItem(p) };
  // Lets the video converter read a file in place, only inside connected folders.
  globalThis.localDriveResolveMedia = async (target) =>
    (await nativeFsGuard.resolveApprovedPath(target, loadKnownFolders(), { mustExist: true, allowRoot: false })).path;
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

// ---- Player window (mpv) ----------------------------------------------------
const PLAYABLE_EXT = new Set([
  '.3g2', '.3gp', '.asf', '.avi', '.divx', '.f4v', '.flv', '.m1v', '.m2ts', '.m2v', '.m4v', '.mkv', '.mov', '.mp4', '.mpeg', '.mpg',
  '.mts', '.mxf', '.ogm', '.ogv', '.rm', '.rmvb', '.ts', '.vob', '.webm', '.wmv', '.y4m',
]);
const mpvPath = () =>
  videoPlayer.findMpv({ env: process.env, resourcesPath: app.isPackaged ? process.resourcesPath : '', appDir: __dirname, platform: process.platform });
let player = null;
// The video sits in a frameless window glued over the program's own, so it is
// seen inside the program: a page cannot draw mpv's picture itself.
let playerHost = null;
let stopFollowing = () => {};
function openPlayerHost() {
  if (playerHost && !playerHost.isDestroyed()) return playerHost;
  // Transparent: on Windows Chromium keeps a surface of its own above any child
  // window, and an opaque one hides the video behind black. Its empty page sits
  // on top, seen through, and receives the mouse and keyboard for mpv.
  const host = new BrowserWindow({
    parent: mainWindow,
    ...mainWindow.getContentBounds(),
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    roundedCorners: false,
    transparent: true,
    webPreferences: { preload: path.join(__dirname, 'playerInput.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  host.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void host.loadURL('data:text/html,<!doctype html><title>Video</title><body style="margin:0;background:transparent;height:100vh">');
  const follow = () => {
    if (!host.isDestroyed() && !mainWindow.isDestroyed()) host.setBounds(mainWindow.getContentBounds());
  };
  const events = ['move', 'resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen'];
  events.forEach((name) => mainWindow.on(name, follow));
  // Nothing keeps playing out of sight: minimising pauses, closing to the tray stops.
  const pause = () => void player?.command(['set_property', 'pause', true]);
  const stop = () => void player?.close();
  mainWindow.on('minimize', pause);
  mainWindow.on('hide', stop);
  stopFollowing = () => {
    events.forEach((name) => mainWindow.removeListener(name, follow));
    mainWindow.removeListener('minimize', pause);
    mainWindow.removeListener('hide', stop);
  };
  playerHost = host;
  return host;
}
function closePlayerHost() {
  stopFollowing();
  stopFollowing = () => {};
  const host = playerHost;
  playerHost = null;
  if (host && !host.isDestroyed()) host.destroy();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setFullScreen(false);
    if (mainWindow.isVisible()) mainWindow.focus();
  }
}
ipcMain.on('ld:player:input', (event, input) => {
  if (!playerHost || playerHost.isDestroyed() || event.sender !== playerHost.webContents) return;
  const command = videoPlayer.inputCommand(input);
  if (command) void player?.command(command);
});

/** The window's id as the system knows it (HWND on Windows, X11 id on Linux). */
const nativeId = (win) => String(win.getNativeWindowHandle().readUInt32LE(0));

function getPlayer() {
  player ??= videoPlayer.createVideoPlayer({
    mpvPath: mpvPath(),
    configDir: path.join(app.getPath('userData'), 'player'),
    extraArgs: process.env.LOCALDRIVE_MPV_ARGS ? process.env.LOCALDRIVE_MPV_ARGS.split(' ') : [],
    onProgress: (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('ld:player:progress', progress);
    },
    onFullscreen: (on) => {
      if (playerHost && mainWindow && !mainWindow.isDestroyed()) mainWindow.setFullScreen(on);
    },
    onClose: () => closePlayerHost(),
  });
  // Lets the tests look at what the player is doing.
  globalThis.__localDrivePlayer = player;
  return player;
}

ipcMain.handle('ld:player:available', (event) => {
  fromApp(event);
  return Boolean(mpvPath());
});

ipcMain.handle('ld:player:open', async (event, files, index, tag) => {
  fromApp(event);
  if (!Array.isArray(files) || files.length > 1000 || !Number.isInteger(index) || !files[index]) return { ok: false, error: 'Pedido inválido.' };
  // Only videos inside the connected folders: the player must not be a way to read anything else.
  const allowed = [];
  let chosen = -1;
  const kept = [];
  for (const [i, file] of files.entries()) {
    if (!PLAYABLE_EXT.has(path.extname(String(file?.path ?? '')).toLowerCase())) continue;
    const real = await nativeFsGuard
      .resolveApprovedPath(String(file.path), loadKnownFolders(), { mustExist: true, allowRoot: false })
      .catch(() => null);
    if (!real) continue;
    if (i === index) chosen = allowed.length;
    allowed.push({ path: real.path, start: Number(file.start) > 0 ? Number(file.start) : 0 });
    kept.push(i);
  }
  if (chosen < 0) return { ok: false, error: 'O vídeo não está dentro de uma pasta conectada.' };
  try {
    // The video being replaced takes its window with it, so close it first.
    await getPlayer().close();
    const host = openPlayerHost();
    await getPlayer().open(allowed, chosen, String(tag ?? ''), { wid: nativeId(host) });
    return { ok: true, kept };
  } catch (error) {
    closePlayerHost();
    return { ok: false, error: `O player não abriu: ${error.message}` };
  }
});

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
  refreshTray();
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
    // "Atualizar automaticamente" (pedido do Leandro, 2026-12-27): baixa em
    // segundo plano e instala sozinho ao fechar o programa, por cima da
    // versão atual, sem desinstalar manualmente. Ver updatePolicy.cjs
    // (inclui a nota sobre a assinatura digital ainda pendente, item A6).
    const policyState = { autoCheck: updateState.autoCheck, isPortable };
    autoUpdater.autoDownload = shouldAutoDownload(policyState);
    autoUpdater.autoInstallOnAppQuit = shouldAutoInstallOnQuit(policyState);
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
  const note = new Notification({ title: APP_TITLE, body: updateReadyNotification(version) });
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
  'ld:update:install': async () => {
    const up = getUpdater();
    if (!up || updateState.status !== 'ready') return updateState;
    // Instalação automática pedida pelo Leandro (2026-12-27): sem janela de
    // confirmação. quitAndInstall(silent, forceRunAfter): o NSIS instala por
    // cima (perMachine=false, mesmo diretório) e reabre o programa sozinho;
    // userData, configurações e sessão do Drive são preservados.
    isQuitting = true; // fechar para a bandeja nunca bloqueia a instalação
    setImmediate(() => up.quitAndInstall(true, true));
    return updateState;
  },
  'ld:update:set-auto': (on) => {
    updateState.autoCheck = Boolean(on);
    saveUpdateConfig();
    const up = getUpdater();
    if (up) {
      const policyState = { autoCheck: updateState.autoCheck, isPortable };
      up.autoDownload = shouldAutoDownload(policyState);
      up.autoInstallOnAppQuit = shouldAutoInstallOnQuit(policyState);
    }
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
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(appSettingsFile(), 'utf8'));
  } catch {
    // primeira abertura: padrões ligados (bandeja + abrir ao iniciar)
  }
  const { migrated, ...settings } = trayPolicy.normalizeAppSettings(raw);
  appSettings = settings;
  if (migrated) saveAppSettings();
  return appSettings;
}
function saveAppSettings() {
  try {
    fs.writeFileSync(appSettingsFile(), JSON.stringify(appSettings));
  } catch {
    // not critical
  }
}
const canOpenAtLogin = () =>
  trayPolicy.canOpenAtLogin({ platform: process.platform, isPackaged: app.isPackaged, isPortable });
const openAtLogin = () =>
  canOpenAtLogin() ? app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin : loadAppSettings().openAtLogin;
function setOpenAtLogin(on) {
  loadAppSettings();
  appSettings.openAtLogin = Boolean(on);
  saveAppSettings();
  if (canOpenAtLogin()) app.setLoginItemSettings(trayPolicy.loginItemSettings(on));
}
/** Aplica a preferência salva (padrão: ligado) ao item de login do Windows. */
function applyOpenAtLogin() {
  if (canOpenAtLogin()) app.setLoginItemSettings(trayPolicy.loginItemSettings(loadAppSettings().openAtLogin));
}
function desktopSettings() {
  loadAppSettings();
  return {
    closeToTray: appSettings.closeToTray,
    openAtLogin: openAtLogin(),
    canOpenAtLogin: canOpenAtLogin(),
    portable: isPortable,
  };
}
function quitApp() {
  // Sair de verdade: autoInstallOnAppQuit instala a atualização baixada.
  isQuitting = true;
  app.quit();
}
function installUpdateNow() {
  const up = getUpdater();
  if (!up || updateState.status !== 'ready') return;
  isQuitting = true;
  setImmediate(() => up.quitAndInstall(true, true));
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
  tray.setToolTip(updateState.status === 'ready' ? `LocalDrive Studio — versão ${updateState.version} pronta: reinicie para atualizar` : remoteOn ? 'LocalDrive Studio — acesso pelo celular ligado' : 'LocalDrive Studio');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir LocalDrive Studio', click: showMainWindow },
      (() => {
        const item = trayPolicy.trayUpdateItem(updateState.status, updateState.version);
        return {
          label: item.label,
          enabled: item.action !== 'none' && !isPortable,
          click: () => (item.action === 'install' ? installUpdateNow() : void checkForUpdates()),
        };
      })(),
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
      { label: 'Fechar para a bandeja de ícones ocultos', type: 'checkbox', checked: desktopSettings().closeToTray, click: (item) => { appSettings.closeToTray = item.checked; saveAppSettings(); } },
      ...(desktopSettings().canOpenAtLogin
        ? [{ label: 'Abrir ao iniciar o Windows', type: 'checkbox', checked: openAtLogin(), click: (item) => setOpenAtLogin(item.checked) }]
        : []),
      { type: 'separator' },
      { label: updateState.status === 'ready' ? 'Sair e instalar atualização' : 'Sair', click: quitApp },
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
// Every path is checked by nativeFsGuard against the folders the user
// connected, following symlinks/junctions with realpath: a link inside a
// connected folder cannot redirect an operation outside it. Deletion goes
// to the Recycle Bin (never permanent), copy/rename/extract refuse to
// overwrite and report a conflict instead.
const { execFile } = require('node:child_process');
const nativeFsGuard = require('./nativeFsGuard.cjs');
const { copyFileWithProgress } = require('./copyProgress.cjs');

function approvedNativePath(event, targetPath, options) {
  fromApp(event);
  return nativeFsGuard.resolveApprovedPath(targetPath, loadKnownFolders(), options);
}

const conflictResult = (name) => ({
  ok: false,
  conflict: true,
  error: `Já existe um item com esse nome: ${name}. Nada foi sobrescrito.`,
});

/** Large copies in progress: job id -> cancel requested. */
const activeCopies = new Map();

const nativeFsHandlers = {
  'ld:fs:list-dir': async (event, dirAbs) => {
    const approved = await approvedNativePath(event, dirAbs, { mustExist: true, allowRoot: true });
    const st = await fs.promises.stat(approved.path);
    if (!st.isDirectory()) throw new Error('O caminho não é uma pasta.');
    return nativeFsGuard.listDirectory(approved.path);
  },
  'ld:fs:stat': async (event, targetAbs) => {
    const approved = await approvedNativePath(event, targetAbs, { mustExist: true, allowRoot: true });
    const st = await fs.promises.stat(approved.path);
    return {
      isDirectory: st.isDirectory(),
      size: st.size,
      lastModified: Math.floor(st.mtimeMs),
      isSymlink: approved.isSymlink,
    };
  },
  // With a job id (large files) the copy reports progress and can be cancelled.
  'ld:fs:copy-file': async (event, srcAbs, destAbs, jobId) => {
    const src = await approvedNativePath(event, srcAbs, { mustExist: true, allowRoot: false });
    const srcStat = await fs.promises.stat(src.path);
    if (!srcStat.isFile()) throw new Error('Só arquivos podem ser copiados por aqui.');
    const dest = await approvedNativePath(event, destAbs, { mustExist: false, allowRoot: true, followFinalSymlink: false });
    if (dest.exists) return { ...conflictResult(path.basename(dest.path)), size: 0, lastModified: 0 };
    const parentReal = await nativeFsGuard.ensureApprovedDirectory(path.dirname(path.resolve(destAbs)), loadKnownFolders());
    const destFinal = path.join(parentReal, path.basename(dest.path));
    try {
      if (jobId) {
        activeCopies.set(jobId, false);
        try {
          await copyFileWithProgress(src.path, destFinal, {
            onDelta: (delta) => {
              if (!event.sender.isDestroyed()) event.sender.send('ld:fs:copy-progress', { id: jobId, delta });
            },
            isCancelled: () => activeCopies.get(jobId) === true,
          });
        } finally {
          activeCopies.delete(jobId);
        }
      } else {
        // COPYFILE_EXCL: never truncate an existing destination.
        await fs.promises.copyFile(src.path, destFinal, fs.constants.COPYFILE_EXCL);
      }
    } catch (err) {
      if (err && err.code === 'EEXIST') return { ...conflictResult(path.basename(destFinal)), size: 0, lastModified: 0 };
      throw err;
    }
    const st = await fs.promises.stat(destFinal);
    return { ok: true, size: st.size, lastModified: Math.floor(st.mtimeMs) };
  },
  'ld:fs:copy-cancel': async (event, jobId) => {
    fromApp(event);
    if (activeCopies.has(jobId)) activeCopies.set(jobId, true);
  },
  'ld:fs:mkdir': async (event, dirAbs) => {
    fromApp(event);
    await nativeFsGuard.ensureApprovedDirectory(dirAbs, loadKnownFolders());
    return { ok: true };
  },
  'ld:fs:rename': async (event, oldAbs, newAbs) => {
    const oldApproved = await approvedNativePath(event, oldAbs, { mustExist: true, allowRoot: false, followFinalSymlink: false });
    const dest = await approvedNativePath(event, newAbs, { mustExist: false, allowRoot: true, followFinalSymlink: false });
    if (dest.exists) return conflictResult(path.basename(dest.path));
    const parentReal = await nativeFsGuard.ensureApprovedDirectory(path.dirname(path.resolve(newAbs)), loadKnownFolders());
    const destFinal = path.join(parentReal, path.basename(dest.path));
    const oldStat = await fs.promises.lstat(oldApproved.path);
    if (oldStat.isDirectory() && nativeFsGuard.isInside(destFinal, oldApproved.path)) {
      throw new Error('Uma pasta não pode ser movida para dentro dela mesma.');
    }
    // Re-check right before renaming: rename(2) would silently replace an
    // existing destination on POSIX (Windows already refuses).
    const appeared = await fs.promises.lstat(destFinal).catch(() => null);
    if (appeared) return conflictResult(path.basename(destFinal));
    await fs.promises.rename(oldApproved.path, destFinal);
    return { ok: true };
  },
  // `recursive` is kept for bridge compatibility: the Recycle Bin always
  // takes the whole item. There is no permanent-delete fallback — if the
  // trash refuses, the caller gets an error and nothing is erased.
  'ld:fs:remove': async (event, targetAbs, _recursive) => {
    const approved = await approvedNativePath(event, targetAbs, { mustExist: false, allowRoot: false, followFinalSymlink: false });
    if (!approved.exists) return { ok: true }; // already gone
    try {
      await shell.trashItem(approved.path);
    } catch {
      throw new Error('Não foi possível mover para a Lixeira. Nada foi apagado permanentemente.');
    }
    return { ok: true };
  },
  'ld:fs:extract-archive': async (event, archiveAbs, destAbs, password) => {
    const pw = typeof password === 'string' ? password.slice(0, 256) : '';
    const srcApproved = await approvedNativePath(event, archiveAbs, { mustExist: true, allowRoot: false });
    const src = srcApproved.path;
    const srcStat = await fs.promises.stat(src);
    if (!srcStat.isFile()) return { ok: false, error: 'O arquivo compactado não foi encontrado.' };
    const ext = nativeFsGuard.archiveExtension(src);
    if (!ext) {
      return { ok: false, error: `Formato não suportado para extração nativa. Use: ${nativeFsGuard.ARCHIVE_EXTENSIONS.join(', ')}.` };
    }
    fromApp(event);
    const dest = await nativeFsGuard.ensureApprovedDirectory(destAbs, loadKnownFolders());

    const runTool = (cmd, args, { timeout = 180000, maxBuffer = 16 * 1024 * 1024 } = {}) =>
      new Promise((resolve, reject) => {
        execFile(cmd, args, { windowsHide: true, timeout, maxBuffer }, (err, stdout, stderr) => {
          if (err) {
            const failure = new Error(nativeFsGuard.redactPassword((stderr && stderr.trim()) || err.message, pw));
            failure.code = err.code;
            reject(failure);
          } else resolve(stdout || '');
        });
      });
    const listOpts = { timeout: 60000, maxBuffer: 64 * 1024 * 1024 };

    // Each candidate can LIST before extracting, so unsafe entries (absolute
    // paths, '..', drive letters, link entries) are refused up front instead
    // of trusting each extractor's own Zip-Slip behavior. Extraction itself
    // goes to a fresh temporary folder inside the destination — the '-y' /
    // '-o+' overwrite flags can only affect that empty folder — and the
    // result is validated and moved without overwriting anything.
    const tarArgs = (tmp) => nativeFsGuard.archiveToolArgs('tar', src, tmp, pw);
    const tarTool = {
      name: 'tar',
      list: async () => {
        const entries = nativeFsGuard.parseTarList(await runTool('tar', tarArgs().list, listOpts));
        const verbose = nativeFsGuard.parseTarVerbose(await runTool('tar', tarArgs().listVerbose, listOpts));
        return { entries, hasLink: verbose.hasLink, unreadable: verbose.count !== entries.length };
      },
      extract: (tmp) => runTool('tar', tarArgs(tmp).extract),
    };
    const sevenZipTool = (cmd) => ({
      name: '7z',
      list: async () => nativeFsGuard.parse7zList(await runTool(cmd, nativeFsGuard.archiveToolArgs('7z', src, '', pw).list, listOpts)),
      extract: (tmp) => runTool(cmd, nativeFsGuard.archiveToolArgs('7z', src, tmp, pw).extract),
    });
    const unrarTool = (cmd) => ({
      name: 'UnRAR',
      list: async () => {
        const args = nativeFsGuard.archiveToolArgs('unrar', src, '', pw);
        try {
          const technical = nativeFsGuard.parseUnrarTechnical(await runTool(cmd, args.listTechnical, listOpts));
          if (technical.entries.length) return technical;
        } catch (err) {
          if (err && err.code === 'ENOENT') throw err;
        }
        return { entries: nativeFsGuard.parseUnrarList(await runTool(cmd, args.list, listOpts)), hasLink: false };
      },
      extract: (tmp) => runTool(cmd, nativeFsGuard.archiveToolArgs('unrar', src, tmp, pw).extract),
    });

    const sevenZipCandidates =
      process.platform === 'win32'
        ? ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe', '7z'].map(sevenZipTool)
        : [sevenZipTool('7z')];
    const unrarCandidates =
      ext === '.rar'
        ? process.platform === 'win32'
          ? [unrarTool('C:\\Program Files\\WinRAR\\UnRAR.exe'), unrarTool('unrar')]
          : [unrarTool('unrar')]
        : [];
    const isTarFamily = ext === '.tar' || ext === '.tgz' || ext === '.tar.gz';
    const candidates = isTarFamily
      ? [tarTool, ...sevenZipCandidates]
      : [...sevenZipCandidates, ...unrarCandidates, tarTool];

    // Only ever deletes the temporary folder this handler just created.
    const cleanupTemp = async (tmp) => {
      if (path.dirname(tmp) !== dest || !path.basename(tmp).startsWith('.localdrive-extract-')) return;
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    };

    let lastErr = null;
    for (const tool of candidates) {
      let listing;
      try {
        listing = await tool.list();
      } catch (err) {
        lastErr = err; // tool missing or cannot read this format: try the next
        if (nativeFsGuard.isPasswordError(err.message)) break;
        continue;
      }
      // A listing we could read but must refuse: abort instead of letting
      // another extractor have a go at the same unsafe archive.
      if (listing.unreadable || listing.hasLink) {
        return { ok: false, error: 'O arquivo compactado contém links ou entradas que não puderam ser conferidas; nada foi extraído por segurança.' };
      }
      if (listing.entries.length > nativeFsGuard.EXTRACT_ENTRY_LIMIT) {
        return { ok: false, error: `O arquivo compactado tem mais de ${nativeFsGuard.EXTRACT_ENTRY_LIMIT} itens.` };
      }
      const checked = nativeFsGuard.validateArchiveEntries(listing.entries);
      if (!checked.ok) {
        return { ok: false, error: `O arquivo compactado contém caminhos inseguros (ex.: "${checked.invalid[0]}"); nada foi extraído.` };
      }

      const tmp = await fs.promises.mkdtemp(path.join(dest, '.localdrive-extract-'));
      try {
        await tool.extract(tmp);
      } catch (err) {
        await cleanupTemp(tmp); // never retry the next tool over a partial extraction
        lastErr = err;
        if (nativeFsGuard.isPasswordError(err.message)) break;
        continue;
      }
      let tree;
      try {
        tree = await nativeFsGuard.validateExtractedTree(tmp);
      } catch (err) {
        await cleanupTemp(tmp);
        return { ok: false, error: err instanceof Error ? err.message : 'O conteúdo extraído não passou na conferência de segurança.' };
      }
      const conflicts = await nativeFsGuard.findExtractConflicts(dest, tree);
      if (conflicts.length) {
        await cleanupTemp(tmp);
        return {
          ok: false,
          conflict: true,
          conflicts: conflicts.slice(0, 20),
          error: `Já existe um item com esse nome: ${conflicts[0]}${conflicts.length > 1 ? ` (e mais ${conflicts.length - 1})` : ''}. Nada foi extraído nem sobrescrito.`,
        };
      }
      try {
        await nativeFsGuard.moveExtractedTree(tmp, dest, tree);
      } catch (err) {
        await cleanupTemp(tmp);
        if (err && err.code === 'EEXIST') return { ok: false, conflict: true, error: err.message };
        return { ok: false, error: err instanceof Error ? err.message : 'Não foi possível mover os arquivos extraídos.' };
      }
      await cleanupTemp(tmp);
      return { ok: true, tool: tool.name };
    }
    const rawError = lastErr instanceof Error ? lastErr.message : '';
    return {
      ok: false,
      needsPassword: nativeFsGuard.isPasswordError(rawError),
      error:
        nativeFsGuard.describeArchiveError(rawError, src) ||
        rawError ||
        'Nenhum extrator nativo (7-Zip / UnRAR / tar) encontrado. Instale o 7-Zip ou o WinRAR e tente de novo.',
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
    if (trayPolicy.shouldHideOnClose({ isQuitting, closeToTray: loadAppSettings().closeToTray, hasTray: Boolean(tray) })) {
      event.preventDefault();
      mainWindow.hide(); // só esconde: não encerra nem instala atualização
      if (!appSettings.trayHintShown) {
        appSettings.trayHintShown = true;
        saveAppSettings();
        if (Notification.isSupported()) {
          const note = new Notification({ title: APP_TITLE, body: trayPolicy.TRAY_HINT });
          note.on('click', () => showMainWindow());
          note.show();
        }
      }
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Links to other sites open in the normal browser; the app's own pages
  // (print views, previews) open in a new app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // O login do Google Drive abre no navegador padrão: o Google recusa
    // login em janela embutida e o retorno (callback) volta para o servidor
    // local, que persiste a sessão; o app percebe pelo polling de refresh.
    if (isGoogleDriveAuthStartUrl(url, appUrl)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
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
  player?.kill();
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
  loadAppSettings();
  applyOpenAtLogin();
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
