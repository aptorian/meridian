const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  onOAuthCallback: (callback) => subscribe("oauth-callback", callback),
  onUpdateAvailable: (callback) => subscribe("update-available", callback),
  prepareLoopbackAuth: () => ipcRenderer.invoke("auth-loopback-prepare"),
  waitLoopbackAuth: (sessionId, authUrl) => ipcRenderer.invoke("auth-loopback-wait", { sessionId, authUrl }),
  cancelLoopbackAuth: (sessionId) => ipcRenderer.invoke("auth-loopback-cancel", sessionId),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  minimize: () => ipcRenderer.send("window-minimize"),
  maximize: () => ipcRenderer.send("window-maximize"),
  close: () => ipcRenderer.send("window-close"),
  isMaximized: () => ipcRenderer.invoke("window-is-maximized"),
});
