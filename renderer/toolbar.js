// Skydive Toolbar Controller — handles Gemini 4 Live audio/video streaming,
// dynamic window resizing, waveform visualization, safety prompts, and actions.

const shell = document.getElementById('shell');
const orb = document.getElementById('orb');
const waveformBars = Array.from(document.querySelectorAll('#waveform span'));
const promptInput = document.getElementById('prompt-input');
const statusChip = document.getElementById('status-chip');

const btnMic = document.getElementById('btn-mic');
const btnScreen = document.getElementById('btn-screen');
const btnPause = document.getElementById('btn-pause');
const btnDemo = document.getElementById('btn-demo');
const btnLog = document.getElementById('btn-log');
const btnSettings = document.getElementById('btn-settings');
const btnClose = document.getElementById('btn-close');

const confirmCard = document.getElementById('confirm-card');
const confirmTitle = document.getElementById('confirm-title');
const confirmDetail = document.getElementById('confirm-detail');
const confirmAllow = document.getElementById('confirm-allow');
const confirmDeny = document.getElementById('confirm-deny');

const logDrawer = document.getElementById('log-drawer');
const logList = document.getElementById('log-list');
const btnClearLog = document.getElementById('btn-clear-log');

const settingsDrawer = document.getElementById('settings-drawer');
const keysSummaryBadge = document.getElementById('keys-summary-badge');
const btnAddKey = document.getElementById('btn-add-key');
const btnTestAllKeys = document.getElementById('btn-test-all-keys');
const keyEditor = document.getElementById('key-editor');
const keyEditLabel = document.getElementById('key-edit-label');
const keyEditSecret = document.getElementById('key-edit-secret');
const keyEditorError = document.getElementById('key-editor-error');
const btnKeyCancel = document.getElementById('btn-key-cancel');
const btnKeySave = document.getElementById('btn-key-save');
const keysList = document.getElementById('keys-list');
const keysGlobalStatus = document.getElementById('keys-global-status');
const cfgModel = document.getElementById('cfg-model');
const cfgThinking = document.getElementById('cfg-thinking');
const cfgVoice = document.getElementById('cfg-voice');
const cfgFps = document.getElementById('cfg-fps');
const cfgControl = document.getElementById('cfg-control');
const cfgSafety = document.getElementById('cfg-safety');
const btnSaveCfg = document.getElementById('btn-save-cfg');
const saveStatus = document.getElementById('save-status');
const btnQuit = document.getElementById('btn-quit');

let editingKeyId = null;
let cachedKeysPayload = { keys: [], summary: null, hasEnvKey: false };
let cooldownDisplayTimer = null;

let config = null;
let sessionActive = false;
let isPaused = false;
let screenEnabled = true;
let currentState = 'idle';

// Audio capture & playback
let micStream = null;
let micAudioCtx = null;
let micNode = null;
let playAudioCtx = null;
let nextPlayTime = 0;
let activeSources = [];

// Screen capture (adaptive frame diffing)
let screenStream = null;
let screenVideo = null;
let screenCanvas = null;
let screenCtx = null;
let diffCanvas = null;
let diffCtx = null;
let prevThumb = null;
let lastFrameSentAt = 0;
let screenTimer = null;
let postActionTimer = null;

// Transcript grouping
let lastLogKind = null;
let lastLogEl = null;
let lastLogAt = 0;

// Safety confirmation queue
let pendingConfirmResolver = null;

// ---------- UI helpers ----------
let lastToolbarHeight = 0;
function resizeToFit() {
  requestAnimationFrame(() => {
    const rect = shell.getBoundingClientRect();
    const targetH = Math.ceil(rect.height) + 6;
    if (Math.abs(targetH - lastToolbarHeight) > 2) {
      lastToolbarHeight = targetH;
      window.skydive.resizeToolbar(560, targetH);
    }
  });
}

function setState(state, label) {
  currentState = state;
  orb.className = `orb ${state}`;
  statusChip.textContent = label || state.charAt(0).toUpperCase() + state.slice(1);
  statusChip.className = `status-chip ${state === 'paused' ? 'paused' : ''}`;
  window.skydive.setActiveState(state);
}

function updateWaveform(level) {
  const clamped = Math.max(0.08, Math.min(1, level));
  waveformBars.forEach((bar, i) => {
    const wobble = 0.55 + Math.sin(Date.now() * 0.015 + i * 1.4) * 0.45;
    const px = Math.round(4 + clamped * wobble * 16);
    bar.style.height = `${px}px`;
  });
}

function addLog(kind, text) {
  const empty = logList.querySelector('.log-empty');
  if (empty) empty.remove();

  // Merge consecutive streaming transcript chunks for clean, fast rendering
  const now = Date.now();
  if ((kind === 'user' || kind === 'ai') && lastLogKind === kind && lastLogEl && now - lastLogAt < 4500) {
    const needsSpace = lastLogEl.textContent && !lastLogEl.textContent.endsWith(' ') && !text.startsWith(' ');
    lastLogEl.textContent += (needsSpace ? ' ' : '') + text;
    lastLogAt = now;
    logList.scrollTop = logList.scrollHeight;
    return;
  }

  const el = document.createElement('div');
  el.className = `log-item ${kind}`;
  el.textContent = text;
  logList.appendChild(el);
  lastLogKind = kind;
  lastLogEl = el;
  lastLogAt = now;

  logList.scrollTop = logList.scrollHeight;
  while (logList.children.length > 60) {
    logList.removeChild(logList.firstChild);
  }
}

function toggleDrawer(target) {
  const isHidden = target.classList.contains('hidden');
  logDrawer.classList.add('hidden');
  settingsDrawer.classList.add('hidden');
  if (isHidden) target.classList.remove('hidden');
  resizeToFit();
}

function requestConfirm(title, detail) {
  return new Promise((resolve) => {
    pendingConfirmResolver = resolve;
    confirmTitle.textContent = title || 'Confirm Action';
    confirmDetail.textContent = detail || 'Approve this action?';
    confirmCard.classList.remove('hidden');
    resizeToFit();
  });
}

function finishConfirm(allowed) {
  confirmCard.classList.add('hidden');
  resizeToFit();
  if (pendingConfirmResolver) {
    const r = pendingConfirmResolver;
    pendingConfirmResolver = null;
    r(allowed);
  }
}

confirmAllow.addEventListener('click', () => finishConfirm(true));
confirmDeny.addEventListener('click', () => finishConfirm(false));

// ---------- Base64 helpers ----------
function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToInt16(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

// ---------- Audio playback (24kHz PCM) ----------
function ensurePlaybackContext() {
  if (!playAudioCtx) {
    playAudioCtx = new AudioContext({ sampleRate: 24000 });
    nextPlayTime = playAudioCtx.currentTime;
  }
  if (playAudioCtx.state === 'suspended') playAudioCtx.resume();
}

function playPcm24k(base64) {
  ensurePlaybackContext();
  const int16 = base64ToInt16(base64);
  const float32 = new Float32Array(int16.length);
  let sum = 0;
  for (let i = 0; i < int16.length; i++) {
    const s = int16[i] / 0x8000;
    float32[i] = s;
    sum += s * s;
  }
  const rms = Math.sqrt(sum / Math.max(1, float32.length));
  updateWaveform(Math.min(1, rms * 3.5));

  const buffer = playAudioCtx.createBuffer(1, float32.length, 24000);
  buffer.getChannelData(0).set(float32);

  const src = playAudioCtx.createBufferSource();
  src.buffer = buffer;
  src.connect(playAudioCtx.destination);

  activeSources.push(src);
  src.onended = () => {
    const idx = activeSources.indexOf(src);
    if (idx !== -1) activeSources.splice(idx, 1);
  };

  const startAt = Math.max(playAudioCtx.currentTime, nextPlayTime);
  src.start(startAt);
  nextPlayTime = startAt + buffer.duration;
}

function clearPlaybackQueue() {
  // Stop queued nodes immediately without destroying the AudioContext (zero-latency barge-in)
  for (const src of activeSources) {
    try {
      src.onended = null;
      src.stop();
      src.disconnect();
    } catch (_) {}
  }
  activeSources = [];
  if (playAudioCtx) {
    nextPlayTime = playAudioCtx.currentTime;
  }
}

// ---------- Microphone capture (16kHz PCM) ----------
async function startMic() {
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  });
  micAudioCtx = new AudioContext();
  await micAudioCtx.audioWorklet.addModule('pcm-worklet.js');
  const source = micAudioCtx.createMediaStreamSource(micStream);
  micNode = new AudioWorkletNode(micAudioCtx, 'pcm-processor');
  micNode.port.onmessage = (e) => {
    const { pcm, rms } = e.data;
    if (typeof rms === 'number' && !isPaused) {
      updateWaveform(Math.min(1, rms * 6));
    }
    if (pcm && sessionActive && !isPaused) {
      window.skydive.liveSendAudio(arrayBufferToBase64(pcm));
    }
  };
  source.connect(micNode);
}

function stopMic() {
  if (micNode) {
    micNode.disconnect();
    micNode = null;
  }
  if (micAudioCtx) {
    micAudioCtx.close().catch(() => {});
    micAudioCtx = null;
  }
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
}

// ---------- Live Screen Capture ----------
async function startScreenCapture() {
  stopScreenCapture();
  if (!screenEnabled) return;
  const source = await window.skydive.getScreenSource();
  if (!source) return;

  screenStream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: source.id,
        maxWidth: 1280,
        maxHeight: 720,
        maxFrameRate: 5
      }
    }
  });

  screenVideo = document.createElement('video');
  screenVideo.srcObject = screenStream;
  screenVideo.muted = true;
  await screenVideo.play();

  screenCanvas = document.createElement('canvas');
  screenCtx = screenCanvas.getContext('2d', { alpha: false });
  diffCanvas = document.createElement('canvas');
  diffCanvas.width = 32;
  diffCanvas.height = 18;
  diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
  prevThumb = null;
  lastFrameSentAt = 0;

  const fps = Math.max(0.25, Math.min(3, Number(config?.fps) || 1));
  const intervalMs = Math.round(1000 / fps);

  const captureFrame = (force = false) => {
    if (!sessionActive || isPaused || !screenEnabled || !screenVideo || screenVideo.readyState < 2) return;

    // Adaptive frame deduplication: skip unchanged frames (send keepalive every 8s)
    const now = Date.now();
    diffCtx.drawImage(screenVideo, 0, 0, 32, 18);
    const thumb = diffCtx.getImageData(0, 0, 32, 18).data;
    if (!force && prevThumb && now - lastFrameSentAt < 8000) {
      let diff = 0;
      const samples = thumb.length / 4;
      for (let i = 0; i < thumb.length; i += 4) {
        diff += Math.abs(thumb[i] - prevThumb[i]) +
                Math.abs(thumb[i + 1] - prevThumb[i + 1]) +
                Math.abs(thumb[i + 2] - prevThumb[i + 2]);
      }
      const avgDiff = diff / (samples * 3);
      if (avgDiff < 2.2) return;
    }
    prevThumb = new Uint8ClampedArray(thumb);
    lastFrameSentAt = now;

    const vw = screenVideo.videoWidth || 1280;
    const vh = screenVideo.videoHeight || 720;
    const targetW = Math.min(1024, vw);
    const targetH = Math.round((vh / vw) * targetW);
    if (screenCanvas.width !== targetW || screenCanvas.height !== targetH) {
      screenCanvas.width = targetW;
      screenCanvas.height = targetH;
    }
    screenCtx.drawImage(screenVideo, 0, 0, targetW, targetH);
    const dataUrl = screenCanvas.toDataURL('image/jpeg', 0.6);
    const base64 = dataUrl.split(',')[1];
    if (base64) window.skydive.liveSendVideo(base64);
  };

  window.__skydiveCaptureNow = () => {
    clearTimeout(postActionTimer);
    postActionTimer = setTimeout(() => captureFrame(true), 170);
  };

  captureFrame(true);
  screenTimer = setInterval(() => captureFrame(false), intervalMs);
}

function stopScreenCapture() {
  if (screenTimer) {
    clearInterval(screenTimer);
    screenTimer = null;
  }
  if (postActionTimer) {
    clearTimeout(postActionTimer);
    postActionTimer = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  screenVideo = null;
  prevThumb = null;
  window.__skydiveCaptureNow = null;
}

function formatRelativeTime(ts) {
  if (!ts) return 'Never used';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function showKeysGlobalStatus(message, tone = 'warn') {
  if (!message) {
    keysGlobalStatus.classList.add('hidden');
    keysGlobalStatus.textContent = '';
    return;
  }
  keysGlobalStatus.className = `keys-global-status ${tone}`;
  keysGlobalStatus.textContent = message;
  keysGlobalStatus.classList.remove('hidden');
  resizeToFit();
}

function renderApiKeys(payload) {
  if (!payload) return;
  cachedKeysPayload = payload;
  const keys = payload.keys || [];
  const summary = payload.summary || { total: keys.length, ready: 0, enabled: 0, exhausted: 0, minSlots: 8 };

  keysSummaryBadge.textContent = `${summary.ready}/${Math.max(summary.minSlots || 8, keys.length)} ready`;

  if (keys.length === 0) {
    keysList.innerHTML =
      '<div class="keys-empty">No API keys saved. Add keys (supports 8+ slots) for automatic round-robin rotation.</div>';
    stopCooldownDisplayTimer();
    resizeToFit();
    return;
  }

  keysList.innerHTML = '';
  let hasCooldown = false;

  for (const k of keys) {
    const row = document.createElement('div');
    row.className = `key-row ${!k.enabled ? 'is-disabled' : ''} ${k.status === 'active' ? 'is-active' : ''}`;

    let statusText = k.status.charAt(0).toUpperCase() + k.status.slice(1);
    if (k.status === 'exhausted' && k.cooldownRemainingMs > 0) {
      hasCooldown = true;
      const secs = Math.max(1, Math.ceil(k.cooldownRemainingMs / 1000));
      statusText = `Cooldown ${secs}s`;
    } else if (k.status === 'testing') {
      statusText = 'Testing...';
    }

    const main = document.createElement('div');
    main.className = 'key-main';

    const top = document.createElement('div');
    top.className = 'key-top';

    const dot = document.createElement('span');
    dot.className = `key-dot ${k.status}`;

    const label = document.createElement('span');
    label.className = 'key-label';
    label.textContent = `#${k.slot} ${k.label}`;

    const masked = document.createElement('span');
    masked.className = 'key-masked';
    masked.textContent = k.maskedKey;

    const pill = document.createElement('span');
    pill.className = `key-status-pill ${k.status}`;
    pill.textContent = statusText;

    top.append(dot, label, masked, pill);

    const meta = document.createElement('div');
    meta.className = 'key-meta';
    const metaParts = [`${k.usageCount || 0} uses`, formatRelativeTime(k.lastUsedAt)];
    if (k.lastError) metaParts.push(k.lastError);
    meta.textContent = metaParts.join(' • ');
    if (k.lastError) meta.title = k.lastError;

    main.append(top, meta);

    const actions = document.createElement('div');
    actions.className = 'key-row-actions';

    const btnToggle = document.createElement('button');
    btnToggle.type = 'button';
    btnToggle.className = 'mini-btn';
    btnToggle.textContent = k.enabled ? 'Disable' : 'Enable';
    btnToggle.title = k.enabled ? 'Disable key' : 'Enable key';
    btnToggle.addEventListener('click', async () => {
      await window.skydive.toggleApiKey(k.id, !k.enabled);
      await loadAndRenderApiKeys();
    });

    const btnTest = document.createElement('button');
    btnTest.type = 'button';
    btnTest.className = 'mini-btn';
    btnTest.textContent = 'Test';
    btnTest.disabled = k.status === 'testing';
    btnTest.addEventListener('click', async () => {
      const res = await window.skydive.testApiKey(k.id);
      showKeysGlobalStatus(`${k.label}: ${res.message || res.error}`, res.ok ? 'ok' : 'err');
      await loadAndRenderApiKeys();
    });

    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'mini-btn';
    btnEdit.textContent = 'Edit';
    btnEdit.addEventListener('click', () => openKeyEditor(k));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'mini-btn danger';
    btnDel.textContent = '×';
    btnDel.title = 'Delete key';
    btnDel.addEventListener('click', async () => {
      await window.skydive.deleteApiKey(k.id);
      if (editingKeyId === k.id) closeKeyEditor();
      await loadAndRenderApiKeys();
    });

    actions.append(btnToggle, btnTest, btnEdit, btnDel);
    row.append(main, actions);
    keysList.appendChild(row);
  }

  if (hasCooldown && !settingsDrawer.classList.contains('hidden')) {
    startCooldownDisplayTimer();
  } else {
    stopCooldownDisplayTimer();
  }

  resizeToFit();
}

function startCooldownDisplayTimer() {
  if (cooldownDisplayTimer) return;
  cooldownDisplayTimer = setInterval(async () => {
    if (settingsDrawer.classList.contains('hidden')) {
      stopCooldownDisplayTimer();
      return;
    }
    await loadAndRenderApiKeys();
  }, 1000);
}

function stopCooldownDisplayTimer() {
  if (cooldownDisplayTimer) {
    clearInterval(cooldownDisplayTimer);
    cooldownDisplayTimer = null;
  }
}

async function loadAndRenderApiKeys() {
  const data = await window.skydive.getApiKeys();
  renderApiKeys(data);
  return data;
}

function openKeyEditor(existingKey = null) {
  editingKeyId = existingKey ? existingKey.id : null;
  keyEditLabel.value = existingKey ? existingKey.label : `Key ${(cachedKeysPayload.keys?.length || 0) + 1}`;
  keyEditSecret.value = '';
  keyEditSecret.placeholder = existingKey
    ? `New key (leave blank to keep ${existingKey.maskedKey})`
    : 'AIza... API Key';
  keyEditorError.textContent = '';
  keyEditor.classList.remove('hidden');
  resizeToFit();
  keyEditSecret.focus();
}

function closeKeyEditor() {
  editingKeyId = null;
  keyEditLabel.value = '';
  keyEditSecret.value = '';
  keyEditorError.textContent = '';
  keyEditor.classList.add('hidden');
  resizeToFit();
}

// ---------- Session lifecycle ----------
async function startSession() {
  config = await window.skydive.getConfig();
  const keyData = await window.skydive.getApiKeys();
  const summary = keyData?.summary || { total: 0, ready: 0, enabled: 0 };

  if (summary.total === 0 && !keyData?.hasEnvKey) {
    toggleDrawer(settingsDrawer);
    await loadAndRenderApiKeys();
    addLog('warn', 'Add at least one Gemini API key in Settings, or click Demo to preview.');
    setState('paused', 'Need Key');
    return;
  }

  setState('thinking', 'Connecting');
  btnMic.classList.add('live');
  btnPause.classList.remove('hidden');

  try {
    const res = await window.skydive.liveConnect();
    sessionActive = true;
    isPaused = false;
    await startMic();
    await startScreenCapture();
    setState('listening', 'Live');
    const keyTag = res?.keyLabel ? ` (${res.keyLabel})` : '';
    addLog('ai', `Aerodive is live${keyTag}. Speak naturally or type a command.`);
  } catch (err) {
    addLog('warn', err.message || 'Failed to connect to Gemini Live API.');
    await stopSession();
  }
}

async function stopSession() {
  sessionActive = false;
  isPaused = false;
  btnMic.classList.remove('live');
  btnPause.classList.add('hidden');
  stopMic();
  stopScreenCapture();
  clearPlaybackQueue();
  if (playAudioCtx) {
    playAudioCtx.close().catch(() => {});
    playAudioCtx = null;
    nextPlayTime = 0;
  }
  await window.skydive.liveDisconnect();
  window.skydive.sendOverlay({ type: 'clear_annotations' });
  setState('idle', 'Ready');
  updateWaveform(0.08);
}

// ---------- Live events from Gemini ----------
window.skydive.onLiveEvent(async (evt) => {
  switch (evt.type) {
    case 'open':
      setState('listening', 'Live');
      break;
    case 'audio':
      if (!isPaused) playPcm24k(evt.data);
      break;
    case 'inputTranscript':
      addLog('user', evt.text);
      break;
    case 'outputTranscript':
      addLog('ai', evt.text);
      break;
    case 'interrupted':
      clearPlaybackQueue();
      setState('listening', 'Listening');
      break;
    case 'interactionStatus':
      if (evt.status === 'IN_PROGRESS') setState('thinking', 'Thinking');
      else if (sessionActive && !isPaused) setState('listening', 'Live');
      break;
    case 'error':
      addLog('warn', evt.message);
      break;
    case 'keyRotated':
      addLog(
        'tool',
        `API key rotated: ${evt.from}${evt.to ? ` → ${evt.to}` : ''} (${evt.reason || 'quota'})`
      );
      break;
    case 'close':
      if (sessionActive) {
        addLog('warn', `Session closed (${evt.code}) ${evt.reason || ''}`);
        await stopSession();
      }
      break;
    case 'toolCalls': {
      if (isPaused) return;
      setState('acting', 'Acting');
      const responses = [];
      for (const call of evt.calls) {
        const name = call.name;
        const args = call.args || {};

        if (name === 'request_confirmation') {
          setState('paused', 'Approval');
          addLog('warn', `Approval needed: ${args.title}`);
          const approved = await requestConfirm(args.title, args.detail);
          responses.push({
            id: call.id,
            name,
            response: { approved }
          });
          setState(approved ? 'acting' : 'listening', approved ? 'Approved' : 'Denied');
          continue;
        }

        addLog('tool', `${name}(${JSON.stringify(args)})`);
        const result = await window.skydive.executeAction(name, args);
        responses.push({
          id: call.id,
          name,
          response: result
        });
      }
      window.skydive.liveSendToolResponse(responses);
      // Immediately send a fresh desktop frame after an action so Gemini reacts faster
      if (window.__skydiveCaptureNow) window.__skydiveCaptureNow();
      if (sessionActive && !isPaused) {
        setTimeout(() => {
          if (currentState === 'acting' && sessionActive && !isPaused) {
            setState('listening', 'Live');
          }
        }, 700);
      }
      break;
    }
  }
});

// ---------- Button & shortcut handlers ----------
btnMic.addEventListener('click', async () => {
  if (sessionActive) await stopSession();
  else await startSession();
});

btnScreen.addEventListener('click', async () => {
  screenEnabled = !screenEnabled;
  btnScreen.classList.toggle('active', screenEnabled);
  if (sessionActive) {
    if (screenEnabled) await startScreenCapture();
    else stopScreenCapture();
  }
  addLog('tool', screenEnabled ? 'Screen vision ON' : 'Screen vision OFF');
});

btnPause.addEventListener('click', () => {
  if (!sessionActive) return;
  isPaused = !isPaused;
  if (isPaused) {
    clearPlaybackQueue();
    setState('paused', 'Paused');
    addLog('warn', 'Paused — you have full control.');
  } else {
    setState('listening', 'Live');
    addLog('ai', 'Resumed.');
  }
});

btnDemo.addEventListener('click', async () => {
  if (logDrawer.classList.contains('hidden')) toggleDrawer(logDrawer);
  await window.runSkydiveDemo({ setState, addLog, requestConfirm });
});

btnLog.addEventListener('click', () => toggleDrawer(logDrawer));
btnClearLog.addEventListener('click', () => {
  logList.innerHTML = '<div class="log-empty">Transcript cleared.</div>';
  lastLogKind = null;
  lastLogEl = null;
});

btnSettings.addEventListener('click', async () => {
  config = await window.skydive.getConfig();
  cfgModel.value = config.model || 'gemini-4-live';
  cfgThinking.value = config.thinkingLevel || 'minimal';
  cfgVoice.value = config.voice || 'Zephyr';
  cfgFps.value = String(config.fps || 1);
  cfgControl.checked = config.controlEnabled !== false;
  cfgSafety.checked = config.safetyConfirm !== false;
  saveStatus.textContent = '';
  showKeysGlobalStatus('');
  closeKeyEditor();
  toggleDrawer(settingsDrawer);
  if (!settingsDrawer.classList.contains('hidden')) {
    await loadAndRenderApiKeys();
  }
});

btnAddKey.addEventListener('click', () => openKeyEditor(null));
btnKeyCancel.addEventListener('click', () => closeKeyEditor());

btnKeySave.addEventListener('click', async () => {
  const label = keyEditLabel.value.trim();
  const apiKey = keyEditSecret.value.trim();
  keyEditorError.textContent = '';

  let res;
  if (editingKeyId) {
    res = await window.skydive.updateApiKey(editingKeyId, { label, apiKey: apiKey || undefined });
  } else {
    if (!apiKey) {
      keyEditorError.textContent = 'Please paste a Gemini API key.';
      return;
    }
    res = await window.skydive.addApiKey({ label, apiKey, enabled: true });
  }

  if (!res || !res.ok) {
    keyEditorError.textContent = res?.error || 'Failed to save key.';
    return;
  }

  closeKeyEditor();
  showKeysGlobalStatus('API key saved securely.', 'ok');
  await loadAndRenderApiKeys();
});

btnTestAllKeys.addEventListener('click', async () => {
  btnTestAllKeys.disabled = true;
  showKeysGlobalStatus('Testing all enabled API keys...', 'warn');
  try {
    const res = await window.skydive.testAllApiKeys();
    if (!res || res.total === 0) {
      showKeysGlobalStatus(res?.message || 'No enabled keys to test.', 'warn');
    } else {
      showKeysGlobalStatus(
        `Tested ${res.total} key(s): ${res.passed} ready, ${res.total - res.passed} failed.`,
        res.passed > 0 ? 'ok' : 'err'
      );
    }
  } finally {
    btnTestAllKeys.disabled = false;
    await loadAndRenderApiKeys();
  }
});

window.skydive.onApiKeysUpdated((payload) => {
  if (!settingsDrawer.classList.contains('hidden')) {
    renderApiKeys(payload);
  } else {
    cachedKeysPayload = { ...cachedKeysPayload, ...payload };
  }
});

btnSaveCfg.addEventListener('click', async () => {
  config = await window.skydive.saveConfig({
    model: cfgModel.value.trim() || 'gemini-4-live',
    thinkingLevel: cfgThinking.value,
    voice: cfgVoice.value,
    fps: Number(cfgFps.value) || 1,
    controlEnabled: cfgControl.checked,
    safetyConfirm: cfgSafety.checked
  });
  saveStatus.textContent = 'Saved!';
  setTimeout(() => (saveStatus.textContent = ''), 1800);
});

btnClose.addEventListener('click', () => window.skydive.hideToolbar());
btnQuit.addEventListener('click', () => window.skydive.quitApp());

promptInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') {
    const text = promptInput.value.trim();
    if (!text) return;
    promptInput.value = '';
    addLog('user', text);

    if (!sessionActive) {
      await startSession();
    }
    if (sessionActive) {
      window.skydive.liveSendText(text);
      setState('thinking', 'Working');
    }
  }
});

// Events from main process
window.skydive.onUserOverride(() => {
  if (!sessionActive) return;
  isPaused = true;
  clearPlaybackQueue();
  setState('paused', 'You have control');
  addLog('warn', 'Mouse movement detected — paused so you have control.');
});

window.skydive.onEmergencyStop(() => {
  if (sessionActive) {
    isPaused = true;
    clearPlaybackQueue();
    setState('paused', 'Stopped');
    window.skydive.sendOverlay({ type: 'clear_annotations' });
    addLog('warn', 'Emergency stop triggered.');
  }
});

window.skydive.onSummon(() => {
  promptInput.focus();
});

// Initial load + ResizeObserver for zero-jitter window sizing
new ResizeObserver(() => resizeToFit()).observe(shell);

(async () => {
  config = await window.skydive.getConfig();
  resizeToFit();
})();
