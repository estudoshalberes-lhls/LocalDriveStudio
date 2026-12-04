/**
 * LocalDrive Studio for the desktop (Windows, macOS, Linux).
 *
 * Starts the same server `npm start` runs (bundled into server.mjs, in
 * production mode) and shows the app in its own window. The window is the
 * Chromium engine, so everything that works in Chrome — opening folders on
 * disk, saving in place, video, PDF, WebAssembly — works here too.
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// A fixed port keeps the same origin on every launch, so connected folders,
// settings, notes and playlists stored by the browser engine are kept.
const PREFERRED_PORT = 47821;
const APP_TITLE = 'LocalDrive Studio';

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
      : process.platform === 'darwin'
        ? ['/System', '/Library', '/usr', '/bin', '/sbin', '/private', '/Applications', path.join(app.getPath('home'), 'Library')]
        : ['/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot', '/dev', '/proc', '/sys', '/var', '/run', '/snap'];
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
  '.jar', '.appref-ms', '.msc', '.sh', '.command', '.app', '.desktop', '.run', '.appimage',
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

ipcMain.handle('ld:resolve-folder', async (event, name, samples, allowPrompt) => {
  if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Origem não permitida.');
  const safeSamples = (Array.isArray(samples) ? samples : [])
    .filter((s) => typeof s === 'string' && s && !s.includes('/') && !s.includes('\\') && s !== '..')
    .slice(0, 8);
  const hit = loadKnownFolders().find((dir) => folderMatches(dir, name, safeSamples));
  if (hit) return hit;
  if (!allowPrompt) return '';
  // Not seen yet (e.g. connected before this version): ask the user once.
  const win = BrowserWindow.fromWebContents(event.sender);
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
});

ipcMain.handle('ld:show-in-folder', (event, target) => {
  shell.showItemInFolder(checkLocalPath(event, target));
  return { ok: true };
});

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
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', () => saveWindowState(mainWindow));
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

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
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
  } catch (err) {
    dialog.showErrorBox(APP_TITLE, 'Não foi possível iniciar o LocalDrive Studio.\n\n' + (err && err.message ? err.message : String(err)));
    app.quit();
    return;
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
