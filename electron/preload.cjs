const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("scopeDesktop", {
  isElectron: true,
  readView: (frameName) => ipcRenderer.invoke("scope:readView", frameName),
  inspectAt: (frameName, point) => ipcRenderer.invoke("scope:inspectAt", frameName, point),
  readLinks: (frameName) => ipcRenderer.invoke("scope:readLinks", frameName),
  captureRect: (rect) => ipcRenderer.invoke("scope:captureRect", rect),
});
