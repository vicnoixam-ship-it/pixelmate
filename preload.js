// Bridges the toolbar UI to the main process. Websites in tabs never get this.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('brozer', {
  send: (channel, ...args) => ipcRenderer.send(channel, ...args),
  on: (channel, fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args)),
  platform: process.platform,
});
