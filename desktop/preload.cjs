/*
 * LocalDrive Studio desktop — the only bridge between the page and the OS.
 * Exposes four calls; every path is re-checked in the main process.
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
  /** Shows the item selected in Explorer / Finder / the file manager. */
  showInFolder: (absPath) => ipcRenderer.invoke('ld:show-in-folder', String(absPath)),
});
