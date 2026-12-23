const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('skydive', {
  // Config
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (patch) => ipcRenderer.invoke('config:save', patch),

  // API Key Pool Management
  getApiKeys: () => ipcRenderer.invoke('apikeys:list'),
  addApiKey: (payload) => ipcRenderer.invoke('apikeys:add', payload),
  updateApiKey: (id, patch) => ipcRenderer.invoke('apikeys:update', { id, ...patch }),
  deleteApiKey: (id) => ipcRenderer.invoke('apikeys:delete', id),
  toggleApiKey: (id, enabled) => ipcRenderer.invoke('apikeys:toggle', { id, enabled }),
  testApiKey: (id) => ipcRenderer.invoke('apikeys:test', id),
  testAllApiKeys: () => ipcRenderer.invoke('apikeys:test-all'),
  onApiKeysUpdated: (cb) => {
    const handler = (_, payload) => cb(payload);
    ipcRenderer.on('apikeys:updated', handler);
    return () => ipcRenderer.removeListener('apikeys:updated', handler);
  },

  // Screen capture sources
  getScreenSource: () => ipcRenderer.invoke('screen:get-source'),

  // Window sizing & controls
  resizeToolbar: (width, height) => ipcRenderer.send('toolbar:resize', { width, height }),
  setActiveState: (state) => ipcRenderer.send('skydive:state', state),
  hideToolbar: () => ipcRenderer.send('toolbar:hide'),
  quitApp: () => ipcRenderer.send('app:quit'),

  // Overlay commands (from toolbar -> main -> overlay)
  sendOverlay: (event) => ipcRenderer.send('overlay:event', event),
  onOverlay: (cb) => {
    const handler = (_, event) => cb(event);
    ipcRenderer.on('overlay:event', handler);
    return () => ipcRenderer.removeListener('overlay:event', handler);
  },

  // Execute OS computer-use actions
  executeAction: (name, args) => ipcRenderer.invoke('action:execute', { name, args }),

  // Gemini Live API bridge (runs in main process)
  liveConnect: () => ipcRenderer.invoke('live:connect'),
  liveDisconnect: () => ipcRenderer.invoke('live:disconnect'),
  liveSendAudio: (base64) => ipcRenderer.send('live:audio', base64),
  liveSendVideo: (base64) => ipcRenderer.send('live:video', base64),
  liveSendText: (text) => ipcRenderer.send('live:text', text),
  liveSendToolResponse: (responses) => ipcRenderer.send('live:tool-response', responses),
  onLiveEvent: (cb) => {
    const handler = (_, evt) => cb(evt);
    ipcRenderer.on('live:event', handler);
    return () => ipcRenderer.removeListener('live:event', handler);
  },

  // Events from main -> toolbar
  onUserOverride: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('skydive:user-override', handler);
    return () => ipcRenderer.removeListener('skydive:user-override', handler);
  },
  onSummon: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('skydive:summon', handler);
    return () => ipcRenderer.removeListener('skydive:summon', handler);
  },
  onEmergencyStop: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('skydive:emergency-stop', handler);
    return () => ipcRenderer.removeListener('skydive:emergency-stop', handler);
  }
});
