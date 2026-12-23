const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

class InputController {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.nextId = 1;
    this.pending = new Map();
    this.screenSize = { width: 1920, height: 1080 };
    this.lastAiCursor = null;
    this.ignoreOverrideUntil = 0;
  }

  start() {
    if (this.proc) return;
    if (process.platform !== 'win32') return;

    const scriptPath = path.join(__dirname, 'win-input-helper.ps1');
    this.proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );

    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line);
        if (msg.ready) {
          this.ready = true;
          this.screenSize = { width: msg.width || 1920, height: msg.height || 1080 };
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject, timer } = this.pending.get(msg.id);
          clearTimeout(timer);
          this.pending.delete(msg.id);
          if (msg.ok) resolve(msg);
          else reject(new Error(msg.error || 'Input action failed'));
        }
      } catch (_) {
        // Ignore non-JSON log lines
      }
    });

    this.proc.on('exit', () => {
      this.ready = false;
      this.proc = null;
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Input helper exited'));
      }
      this.pending.clear();
    });
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch (_) {}
      this.proc = null;
      this.ready = false;
    }
  }

  send(action, payload = {}, timeoutMs = 4000) {
    if (!this.proc) this.start();
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.reject(new Error('Windows input helper is not available'));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Input action timed out: ${action}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      const line = JSON.stringify({ id, action, ...payload }) + '\n';
      this.proc.stdin.write(line);
    });
  }

  markAiMove(x, y) {
    this.lastAiCursor = { x: Math.round(x), y: Math.round(y) };
    this.ignoreOverrideUntil = Date.now() + 260;
  }

  async getCursor() {
    return this.send('get_cursor');
  }

  async move(x, y) {
    this.markAiMove(x, y);
    return this.send('move', { x, y });
  }

  async click(x, y, button = 'left') {
    this.markAiMove(x, y);
    return this.send('click', { x, y, button });
  }

  async doubleClick(x, y) {
    this.markAiMove(x, y);
    return this.send('double_click', { x, y });
  }

  async drag(x1, y1, x2, y2) {
    this.markAiMove(x2, y2);
    return this.send('drag', { x1, y1, x2, y2 });
  }

  async scroll(delta, x = null, y = null) {
    if (x !== null && y !== null) this.markAiMove(x, y);
    return this.send('scroll', { delta, x, y });
  }

  async typeText(text) {
    return this.send('type', { text });
  }

  async pressKey(key) {
    return this.send('hotkey', { keys: toSendKeys(key) });
  }

  async openApp(target) {
    return this.send('open_app', { target });
  }
}

function toSendKeys(combo) {
  if (!combo) return '';
  const parts = String(combo)
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);

  const map = {
    enter: '{ENTER}',
    return: '{ENTER}',
    tab: '{TAB}',
    esc: '{ESC}',
    escape: '{ESC}',
    backspace: '{BACKSPACE}',
    delete: '{DELETE}',
    del: '{DELETE}',
    space: ' ',
    up: '{UP}',
    down: '{DOWN}',
    left: '{LEFT}',
    right: '{RIGHT}',
    home: '{HOME}',
    end: '{END}',
    pageup: '{PGUP}',
    pagedown: '{PGDN}',
    f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}',
    f5: '{F5}', f6: '{F6}', f7: '{F7}', f8: '{F8}',
    f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}'
  };

  let prefix = '';
  const main = [];
  for (const part of parts) {
    if (part === 'ctrl' || part === 'control') prefix += '^';
    else if (part === 'alt') prefix += '%';
    else if (part === 'shift') prefix += '+';
    else if (map[part]) main.push(map[part]);
    else if (part.length === 1) main.push(part);
    else main.push(`{${part.toUpperCase()}}`);
  }

  if (main.length === 0) return prefix;
  if (prefix && main.length === 1 && main[0].length === 1) {
    return `${prefix}(${main[0]})`;
  }
  return `${prefix}${main.join('')}`;
}

module.exports = { InputController };
