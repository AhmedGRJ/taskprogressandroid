// Preload for the always-on-top mini timer window: it can only receive timer state and send back a few commands.
const { contextBridge, ipcRenderer } = require('electron');
const OK = new Set(['toggle', 'finish', 'stop', 'more', 'open']);
contextBridge.exposeInMainWorld('pomoWidget', {
  onState: (cb) => ipcRenderer.on('pomo:state', (_e, s) => cb(s)),
  cmd: (c) => { if (OK.has(c)) ipcRenderer.send('pomo:cmd', c); },
  close: () => ipcRenderer.send('pomo:close')
});
