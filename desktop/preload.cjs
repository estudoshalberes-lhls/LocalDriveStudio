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
  },
  /** Shows the item selected in Explorer / Finder / the file manager. */
  showInFolder: (absPath) => ipcRenderer.invoke('ld:show-in-folder', String(absPath)),
});
