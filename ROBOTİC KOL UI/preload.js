const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  listPorts: () => ipcRenderer.invoke("serial:list"),
  connectSerial: (payload) => ipcRenderer.invoke("serial:connect", payload),
  sendSerial: (payload) => ipcRenderer.invoke("serial:send", payload),
  disconnectSerial: () => ipcRenderer.invoke("serial:disconnect"),
  sendTextCommand: (payload) => ipcRenderer.invoke("command:sendText", payload),
  onSerialData: (listener) => {
    const wrappedListener = (_event, payload) => listener(payload);
    ipcRenderer.on("serial:data", wrappedListener);
    return () => ipcRenderer.removeListener("serial:data", wrappedListener);
  }
});
