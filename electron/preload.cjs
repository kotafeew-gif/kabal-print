const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kabalAPI', {
  loadOrders: () => ipcRenderer.invoke('load-orders'),
  claimOrder: (data) => ipcRenderer.invoke('claim-order', data),
  claimOrders: (data) => ipcRenderer.invoke('claim-orders', data),
  unclaimOrder: (data) => ipcRenderer.invoke('unclaim-order', data),
  completeOrder: (data) => ipcRenderer.invoke('complete-order', data),
  savePaperQty: (data) => ipcRenderer.invoke('save-paper-qty', data),
  setOrderStatus: (data) => ipcRenderer.invoke('set-order-status', data),
  markOrderReady: (data) => ipcRenderer.invoke('mark-order-ready', data),
  clearOrderReady: (data) => ipcRenderer.invoke('clear-order-ready', data),
  saveSettings: (data) => ipcRenderer.invoke('save-settings', data),
  openFolder: (folderPath) => ipcRenderer.invoke('open-folder', folderPath),
  printOrderDocument: (data) => ipcRenderer.invoke('print-order-document', data),
  printCutLayout: (data) => ipcRenderer.invoke('print-cut-layout', data),
  getUpdateState: () => ipcRenderer.invoke('get-update-state'),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  downloadUpdate: () => ipcRenderer.invoke('download-update'),
  dismissUpdate: () => ipcRenderer.invoke('dismiss-update'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  getAppVersion: () => ipcRenderer.invoke('app-version'),
  onUpdateStatus: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('update-status', handler);
    return () => ipcRenderer.removeListener('update-status', handler);
  },
});
