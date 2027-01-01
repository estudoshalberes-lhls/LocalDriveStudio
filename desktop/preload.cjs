/*
 * LocalDrive Studio desktop — the only bridge between the page and the OS.
 * Exposes a few named calls; every path is re-checked in the main process.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('localDriveDesktop', {
  /** Absolute path of a File read from a folder the user connected ('' if unknown). */
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  /** Opens a file or folder with the program the computer uses for it. */
  openPath: (absPath) => ipcRenderer.invoke('ld:open-path', String(absPath)),
  /** Absolute path of a connected folder, matched by name + a few entries inside it. */
  resolveFolder: (name, sampleNames, allowPrompt) =>
    ipcRenderer.invoke('ld:resolve-folder', String(name), Array.isArray(sampleNames) ? sampleNames.slice(0, 8).map(String) : [], Boolean(allowPrompt)),
  /** "Acesso pelo celular": share folders with a phone on the same Wi-Fi. */
  remote: {
    status: () => ipcRenderer.invoke('ld:remote:status'),
    setEnabled: (on) => ipcRenderer.invoke('ld:remote:set-enabled', Boolean(on)),
    addFolder: (writable) => ipcRenderer.invoke('ld:remote:add-folder', Boolean(writable)),
    addConnected: (name, samples, writable) =>
      ipcRenderer.invoke('ld:remote:add-connected', String(name), Array.isArray(samples) ? samples.slice(0, 8).map(String) : [], Boolean(writable)),
    updateShare: (id, writable) => ipcRenderer.invoke('ld:remote:update-share', String(id), Boolean(writable)),
    removeShare: (id) => ipcRenderer.invoke('ld:remote:remove-share', String(id)),
    newCode: () => ipcRenderer.invoke('ld:remote:new-code'),
    revoke: (id) => ipcRenderer.invoke('ld:remote:revoke', String(id)),
    setAutoStart: (on) => ipcRenderer.invoke('ld:remote:set-autostart', Boolean(on)),
    setOrganizer: (absPath) => ipcRenderer.invoke('ld:remote:set-organizer', String(absPath)),
    setOrganizerOnPhone: (on) => ipcRenderer.invoke('ld:remote:set-organizer-on-phone', Boolean(on)),
  },
  /** Updates: check, download in the background and install on restart. */
  update: {
    state: () => ipcRenderer.invoke('ld:update:state'),
    check: () => ipcRenderer.invoke('ld:update:check'),
    download: () => ipcRenderer.invoke('ld:update:download'),
    install: () => ipcRenderer.invoke('ld:update:install'),
    setAutoCheck: (on) => ipcRenderer.invoke('ld:update:set-auto', Boolean(on)),
    onState: (cb) => {
      const listener = (_e, state) => cb(state);
      ipcRenderer.on('ld:update:state', listener);
      return () => ipcRenderer.removeListener('ld:update:state', listener);
    },
  },
  /** Watch progress shared with phones (absolute paths). */
  progress: {
    list: (absRoot) => ipcRenderer.invoke('ld:progress:list', String(absRoot)),
    put: (absPath, rec) => ipcRenderer.invoke('ld:progress:put', String(absPath), rec ?? null),
  },
  /** Optional mpv player (opt-in in Ferramentas): reads the file in place. Videos play in the viewer by default. */
  player: {
    available: () => ipcRenderer.invoke('ld:player:available'),
    open: (files, index, tag) => ipcRenderer.invoke('ld:player:open', files, index, tag),
    onProgress: (cb) => {
      const listener = (_e, progress) => cb(progress);
      ipcRenderer.on('ld:player:progress', listener);
      return () => ipcRenderer.removeListener('ld:player:progress', listener);
    },
  },
  /** Tray / start with Windows. */
  desktop: {
    settings: () => ipcRenderer.invoke('ld:desktop:settings'),
    setCloseToTray: (on) => ipcRenderer.invoke('ld:desktop:set-close-to-tray', Boolean(on)),
    setOpenAtLogin: (on) => ipcRenderer.invoke('ld:desktop:set-open-at-login', Boolean(on)),
    focus: () => ipcRenderer.invoke('ld:desktop:focus'),
    /** Paints the window frame the theme's color (no black border). */
    setWindowBackground: (color) => ipcRenderer.invoke('ld:desktop:set-window-background', String(color)),
  },
  /** Shows the item selected in Explorer / Finder / the file manager. */
  showInFolder: (absPath) => ipcRenderer.invoke('ld:show-in-folder', String(absPath)),
  /** Fast native disk I/O & archive extraction inside approved folders. */
  nativeFs: {
    listDir: (dirAbs) => ipcRenderer.invoke('ld:fs:list-dir', String(dirAbs)),
    stat: (targetAbs) => ipcRenderer.invoke('ld:fs:stat', String(targetAbs)),
    copyFile: (srcAbs, destAbs) => ipcRenderer.invoke('ld:fs:copy-file', String(srcAbs), String(destAbs)),
    /** Large file: progress by piece; `cancel()` removes the unfinished copy. */
    copyFileLarge: (srcAbs, destAbs, onProgress) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const listener = (_event, message) => {
        if (message && message.id === id) onProgress(message.delta);
      };
      ipcRenderer.on('ld:fs:copy-progress', listener);
      return {
        done: ipcRenderer
          .invoke('ld:fs:copy-file', String(srcAbs), String(destAbs), id)
          .finally(() => ipcRenderer.removeListener('ld:fs:copy-progress', listener)),
        cancel: () => ipcRenderer.invoke('ld:fs:copy-cancel', id),
      };
    },
    mkdir: (dirAbs) => ipcRenderer.invoke('ld:fs:mkdir', String(dirAbs)),
    rename: (oldAbs, newAbs) => ipcRenderer.invoke('ld:fs:rename', String(oldAbs), String(newAbs)),
    remove: (targetAbs, recursive) => ipcRenderer.invoke('ld:fs:remove', String(targetAbs), Boolean(recursive)),
    extractArchive: (archiveAbs, destAbs, password) =>
      ipcRenderer.invoke('ld:fs:extract-archive', String(archiveAbs), String(destAbs), password ? String(password) : ''),
  },
});
