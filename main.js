const {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  desktopCapturer,
  Tray,
  Menu,
  nativeImage,
  safeStorage
} = require('electron');
const path = require('path');
const fs = require('fs');
const { InputController } = require('./src/input-controller');
const { GeminiLiveBridge } = require('./src/gemini-live');
const { ApiKeyManager } = require('./src/api-key-manager');

let toolbarWindow = null;
let overlayWindow = null;
let tray = null;
let currentState = 'idle';
let overrideTimer = null;

const inputController = new InputController();
let keyManagerInitialized = false;
const keyManager = new ApiKeyManager({
  storePath: null,
  safeStorage,
  onChange: (payload) => {
    if (toolbarWindow && !toolbarWindow.isDestroyed()) {
      toolbarWindow.webContents.send('apikeys:updated', payload);
    }
  }
});
const liveBridge = new GeminiLiveBridge((evt) => {
  if (toolbarWindow && !toolbarWindow.isDestroyed()) {
    toolbarWindow.webContents.send('live:event', evt);
  }
}, keyManager);

function ensureKeyManagerLoaded() {
  if (keyManagerInitialized) return;
  keyManager.storePath = path.join(app.getPath('userData'), 'aerodive-keys.json');
  let legacyApiKey = '';
  try {
    const target = fs.existsSync(getConfigPath()) ? getConfigPath() : getLegacyConfigPath();
    if (fs.existsSync(target)) {
      const saved = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (saved && typeof saved.apiKey === 'string' && saved.apiKey.trim()) {
        legacyApiKey = saved.apiKey.trim();
      }
    }
  } catch (_) {}

  keyManager.load(legacyApiKey);
  keyManagerInitialized = true;

  // Remove plaintext legacy apiKey from config file once migrated to encrypted store
  if (legacyApiKey) {
    try {
      const target = getConfigPath();
      if (fs.existsSync(target)) {
        const saved = JSON.parse(fs.readFileSync(target, 'utf8'));
        if (saved && 'apiKey' in saved) {
          delete saved.apiKey;
          fs.writeFileSync(target, JSON.stringify(saved, null, 2), 'utf8');
        }
      }
    } catch (_) {}
  }
}

function getConfigPath() {
  return path.join(app.getPath('userData'), 'aerodive-config.json');
}

function getLegacyConfigPath() {
  return path.join(app.getPath('userData'), 'skydive-config.json');
}

function loadConfig() {
  const defaults = {
    model: 'gemini-4-live',
    voice: 'Zephyr',
    thinkingLevel: 'minimal',
    fps: 1,
    safetyConfirm: true,
    controlEnabled: true,
    proactiveVideo: false,
    shortcut: 'Control+Space'
  };
  try {
    const target = fs.existsSync(getConfigPath()) ? getConfigPath() : getLegacyConfigPath();
    const raw = fs.readFileSync(target, 'utf8');
    const saved = JSON.parse(raw);
    const { apiKey: _ignoredLegacyKey, ...rest } = saved;
    return { ...defaults, ...rest };
  } catch (_) {
    return defaults;
  }
}

function saveConfig(patch) {
  const current = loadConfig();
  const next = { ...current, ...patch };
  try {
    fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true });
    fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to save config:', err);
  }
  return next;
}

function createOverlayWindow() {
  const primary = screen.getPrimaryDisplay();
  const { x, y, width, height } = primary.bounds;

  overlayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

function createToolbarWindow() {
  const primary = screen.getPrimaryDisplay();
  const width = 560;
  const height = 72;
  const x = Math.round(primary.workArea.x + (primary.workArea.width - width) / 2);
  const y = primary.workArea.y + 18;
  const iconPath = path.join(__dirname, 'assets', 'aerodive.png');

  toolbarWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    title: 'Aerodive',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  toolbarWindow.setAlwaysOnTop(true, 'screen-saver');
  toolbarWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  toolbarWindow.loadFile(path.join(__dirname, 'renderer', 'toolbar.html'));
  toolbarWindow.on('closed', () => {
    toolbarWindow = null;
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'aerodive.png');
  const icon = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('Aerodive (Ctrl+Space)');
  const menu = Menu.buildFromTemplate([
    {
      label: 'Show Aerodive (Ctrl+Space)',
      click: () => toggleToolbar()
    },
    {
      label: 'Emergency Pause (Ctrl+Shift+X)',
      click: () => {
        if (toolbarWindow) toolbarWindow.webContents.send('skydive:emergency-stop');
      }
    },
    { type: 'separator' },
    { label: 'Quit Aerodive', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => toggleToolbar());
}

function toggleToolbar() {
  if (!toolbarWindow) {
    createToolbarWindow();
    return;
  }
  if (toolbarWindow.isVisible()) {
    toolbarWindow.focus();
    toolbarWindow.webContents.send('skydive:summon');
  } else {
    toolbarWindow.show();
    toolbarWindow.focus();
    toolbarWindow.webContents.send('skydive:summon');
  }
}

function startOverrideWatcher() {
  if (overrideTimer) return;
  overrideTimer = setInterval(async () => {
    if (currentState !== 'acting' || !inputController.lastAiCursor) return;
    if (Date.now() < inputController.ignoreOverrideUntil) return;
    try {
      const pos = await inputController.getCursor();
      const dx = Math.abs(pos.x - inputController.lastAiCursor.x);
      const dy = Math.abs(pos.y - inputController.lastAiCursor.y);
      if (dx > 28 || dy > 28) {
        currentState = 'paused';
        inputController.lastAiCursor = null;
        if (toolbarWindow && !toolbarWindow.isDestroyed()) {
          toolbarWindow.webContents.send('skydive:user-override');
        }
        if (overlayWindow && !overlayWindow.isDestroyed()) {
          overlayWindow.webContents.send('overlay:event', { type: 'state', state: 'paused' });
        }
      }
    } catch (_) {}
  }, 150);
}

function toScreenCoords(normX, normY) {
  const { bounds } = screen.getPrimaryDisplay();
  const nx = Math.max(0, Math.min(1000, Number(normX) || 0));
  const ny = Math.max(0, Math.min(1000, Number(normY) || 0));
  return {
    x: Math.round(bounds.x + (nx / 1000) * bounds.width),
    y: Math.round(bounds.y + (ny / 1000) * bounds.height),
    nx,
    ny
  };
}

function emitOverlay(event) {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send('overlay:event', event);
  }
}

// IPC Handlers
ipcMain.handle('config:get', () => {
  ensureKeyManagerLoaded();
  return {
    ...loadConfig(),
    hasEnvKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    keySummary: keyManager.getSummary()
  };
});
ipcMain.handle('config:save', (_, patch) => saveConfig(patch));

// API Key Pool IPC Handlers
ipcMain.handle('apikeys:list', () => {
  ensureKeyManagerLoaded();
  return {
    keys: keyManager.getKeysForUI(),
    summary: keyManager.getSummary(),
    hasEnvKey: Boolean((process.env.GEMINI_API_KEY || '').trim())
  };
});
ipcMain.handle('apikeys:add', (_, payload) => {
  ensureKeyManagerLoaded();
  return keyManager.addKey(payload);
});
ipcMain.handle('apikeys:update', (_, { id, label, apiKey, enabled }) => {
  ensureKeyManagerLoaded();
  return keyManager.updateKey(id, { label, apiKey, enabled });
});
ipcMain.handle('apikeys:delete', (_, id) => {
  ensureKeyManagerLoaded();
  return keyManager.deleteKey(id);
});
ipcMain.handle('apikeys:toggle', (_, { id, enabled }) => {
  ensureKeyManagerLoaded();
  return keyManager.toggleKey(id, enabled);
});
ipcMain.handle('apikeys:test', async (_, id) => {
  ensureKeyManagerLoaded();
  return keyManager.testKey(id);
});
ipcMain.handle('apikeys:test-all', async () => {
  ensureKeyManagerLoaded();
  return keyManager.testAllKeys();
});

ipcMain.handle('screen:get-source', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1, height: 1 }
  });
  const primary = sources[0];
  return primary ? { id: primary.id, name: primary.name } : null;
});

ipcMain.on('toolbar:resize', (_, { width, height }) => {
  if (!toolbarWindow || toolbarWindow.isDestroyed()) return;
  const bounds = toolbarWindow.getBounds();
  const primary = screen.getPrimaryDisplay();
  const maxAllowedH = Math.min(680, Math.max(420, primary.workArea.height - 40));
  const newW = Math.max(360, Math.min(760, Math.round(width)));
  const newH = Math.max(68, Math.min(maxAllowedH, Math.round(height)));
  const deltaW = Math.round((newW - bounds.width) / 2);
  toolbarWindow.setBounds({
    x: bounds.x - deltaW,
    y: bounds.y,
    width: newW,
    height: newH
  });
});

ipcMain.on('toolbar:hide', () => {
  if (toolbarWindow && !toolbarWindow.isDestroyed()) {
    toolbarWindow.hide();
  }
});

ipcMain.handle('live:connect', async () => {
  ensureKeyManagerLoaded();
  const cfg = loadConfig();
  return liveBridge.connect(cfg);
});
ipcMain.handle('live:disconnect', async () => {
  await liveBridge.disconnect();
  return { ok: true };
});
ipcMain.on('live:audio', (_, base64) => liveBridge.sendAudio(base64));
ipcMain.on('live:video', (_, base64) => liveBridge.sendVideo(base64));
ipcMain.on('live:text', (_, text) => liveBridge.sendText(text));
ipcMain.on('live:tool-response', (_, responses) => liveBridge.sendToolResponse(responses));

ipcMain.on('app:quit', () => app.quit());

ipcMain.on('skydive:state', (_, state) => {
  currentState = state;
  emitOverlay({ type: 'state', state });
  if (state !== 'acting') {
    inputController.lastAiCursor = null;
  }
});

ipcMain.on('overlay:event', (_, event) => emitOverlay(event));

ipcMain.handle('action:execute', async (_, { name, args }) => {
  const cfg = loadConfig();
  try {
    switch (name) {
      case 'mouse_move': {
        const pt = toScreenCoords(args.x, args.y);
        emitOverlay({ type: 'cursor_move', nx: pt.nx, ny: pt.ny, label: args.label || '' });
        if (cfg.controlEnabled) await inputController.move(pt.x, pt.y);
        return { ok: true, x: pt.nx, y: pt.ny };
      }
      case 'mouse_click': {
        const pt = toScreenCoords(args.x, args.y);
        const btn = args.button || 'left';
        emitOverlay({ type: 'cursor_move', nx: pt.nx, ny: pt.ny, label: args.label || '' });
        emitOverlay({ type: 'cursor_click', nx: pt.nx, ny: pt.ny, button: btn });
        if (cfg.controlEnabled) {
          await sleep(75);
          await inputController.click(pt.x, pt.y, btn);
        }
        return { ok: true, clicked: { x: pt.nx, y: pt.ny, button: btn } };
      }
      case 'double_click': {
        const pt = toScreenCoords(args.x, args.y);
        emitOverlay({ type: 'cursor_move', nx: pt.nx, ny: pt.ny, label: args.label || '' });
        emitOverlay({ type: 'cursor_click', nx: pt.nx, ny: pt.ny, button: 'left', double: true });
        if (cfg.controlEnabled) {
          await sleep(75);
          await inputController.doubleClick(pt.x, pt.y);
        }
        return { ok: true, double_clicked: { x: pt.nx, y: pt.ny } };
      }
      case 'mouse_drag': {
        const p1 = toScreenCoords(args.x1, args.y1);
        const p2 = toScreenCoords(args.x2, args.y2);
        emitOverlay({
          type: 'cursor_drag',
          x1: p1.nx,
          y1: p1.ny,
          x2: p2.nx,
          y2: p2.ny,
          label: args.label || ''
        });
        if (cfg.controlEnabled) await inputController.drag(p1.x, p1.y, p2.x, p2.y);
        return { ok: true, dragged: true };
      }
      case 'scroll_screen': {
        const hasPos = args.x !== undefined && args.y !== undefined;
        const pt = hasPos ? toScreenCoords(args.x, args.y) : null;
        if (pt) emitOverlay({ type: 'cursor_move', nx: pt.nx, ny: pt.ny, label: args.delta < 0 ? 'Scroll down' : 'Scroll up' });
        if (cfg.controlEnabled) {
          await inputController.scroll(args.delta || -360, pt ? pt.x : null, pt ? pt.y : null);
        }
        return { ok: true, delta: args.delta };
      }
      case 'type_text': {
        if (cfg.controlEnabled) await inputController.typeText(args.text || '');
        return { ok: true, typed: (args.text || '').length };
      }
      case 'press_key': {
        if (cfg.controlEnabled) await inputController.pressKey(args.keys || '');
        return { ok: true, keys: args.keys };
      }
      case 'open_app': {
        if (cfg.controlEnabled) await inputController.openApp(args.target || '');
        return { ok: true, opened: args.target };
      }
      case 'highlight_box': {
        emitOverlay({ type: 'highlight_box', ...args });
        return { ok: true, highlighted: true };
      }
      case 'draw_callout': {
        emitOverlay({ type: 'draw_callout', ...args });
        return { ok: true, callout: true };
      }
      case 'clear_annotations': {
        emitOverlay({ type: 'clear_annotations' });
        return { ok: true, cleared: true };
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.aerodive.desktop');
  }
  ensureKeyManagerLoaded();
  inputController.start();
  createOverlayWindow();
  createToolbarWindow();
  createTray();
  startOverrideWatcher();

  globalShortcut.register('Control+Space', () => toggleToolbar());
  globalShortcut.register('CommandOrControl+Shift+X', () => {
    if (toolbarWindow && !toolbarWindow.isDestroyed()) {
      toolbarWindow.webContents.send('skydive:emergency-stop');
    }
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (overrideTimer) clearInterval(overrideTimer);
  keyManager.stopCooldownWatcher();
  liveBridge.disconnect();
  inputController.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
