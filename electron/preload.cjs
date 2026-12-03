const { contextBridge, ipcRenderer } = require("electron");

const isTrustedScopeTop =
  window === window.top &&
  (location.protocol === "http:" || location.protocol === "https:") &&
  (location.hostname === "127.0.0.1" || location.hostname === "localhost");

if (isTrustedScopeTop) {
  contextBridge.exposeInMainWorld("scopeDesktop", {
    isElectron: true,
    readView: (frameName, urlHint) => ipcRenderer.invoke("scope:readView", frameName, urlHint),
    inspectAt: (frameName, point, urlHint) =>
      ipcRenderer.invoke("scope:inspectAt", frameName, point, urlHint),
    readLinks: (frameName, urlHint) => ipcRenderer.invoke("scope:readLinks", frameName, urlHint),
    captureRect: (rect) => ipcRenderer.invoke("scope:captureRect", rect),
  });
}
