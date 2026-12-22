// Міст між віджетом і головним процесом: віджет бачить лише ці функції.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("radar", {
  getState: () => ipcRenderer.invoke("get-state"),
  getSettings: () => ipcRenderer.invoke("get-settings"),
  setSettings: (patch) => ipcRenderer.invoke("set-settings", patch),
  refresh: () => ipcRenderer.invoke("refresh"),
  testUrl: (u) => ipcRenderer.invoke("test-url", u),
  onState: (cb) => ipcRenderer.on("state", (_e, st) => cb(st)),
  onGoto: (cb) => ipcRenderer.on("goto", (_e, s) => cb(s)),
  open: (url) => ipcRenderer.send("open-external", url),
  openSettings: (section) => ipcRenderer.send("open-settings", section),
  markRead: (id) => ipcRenderer.send("mark-read", id),
  hide: (id) => ipcRenderer.send("hide-widget", id),
  resetPositions: () => ipcRenderer.send("reset-positions"),
});
