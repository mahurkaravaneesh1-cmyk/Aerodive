<p align="center">
  <img src="assets/aerodive.png" alt="Aerodive Logo" width="96" />
</p>

<h1 align="center">Aerodive</h1>

<p align="center">
  Real-time voice &amp; screen computer-use assistant for Windows powered by the <strong>Gemini 4 Live API</strong> (<code>gemini-4-live</code>, <code>v1beta</code>).
</p>

---

## Features
- **Floating Glassmorphic Toolbar** (`Ctrl+Space` to summon/focus, draggable orb handle, hide to system tray)
- **Live Voice + Screen Streaming** via Gemini 4 Live WebSocket (`16 kHz` PCM mic capture + `24 kHz` PCM voice playback + live desktop JPEG stream via `desktopCapturer`)
- **Multi-Key Google AI Studio Manager (8+ Slots)**:
  - Add, edit, delete, enable, and disable up to 16 API keys with masked display and encrypted local persistence (`safeStorage`)
  - Automatic round-robin rotation and seamless failover on `429 RESOURCE_EXHAUSTED`
  - Per-key usage tracking, cooldown timers with auto-recovery, and individual / **Test All** connection checks
- **Full-Screen Click-Through AI Overlay**:
  - Subtle screen-edge glow indicating Aerodive state (`listening`, `thinking`, `acting`, `paused`)
  - Dedicated smooth-gliding **AI cursor** with action badge
  - Click ripples, drag trails, pulsing **highlight boxes**, and numbered **callout annotations**
- **Real Windows Mouse & Keyboard Control** via a persistent low-latency PowerShell `user32.dll` helper (`src/win-input-helper.ps1`)
- **Instant Physical Override**: move your physical mouse while Aerodive is acting and it immediately pauses (*"You have control"*)
- **Emergency Stop**: `Ctrl+Shift+X` or the Pause button stops AI control and clears overlays
- **Human-in-the-Loop Safety Card**: pauses for explicit **Approve & Run / Deny** before sensitive actions
- **Built-in Demo Mode**: click **Demo** to preview the full AI cursor, highlights, callouts, drag path, and safety confirmation flow without an API key

## Prerequisites
- **Windows 10 / 11**
- **Node.js** (v18+ recommended)
- At least one **Google AI Studio (Gemini) API key**

## Quick Start
```powershell
git clone https://github.com/<your-username>/aerodive.git
cd aerodive
npm install
npm start
```

> **Windows PowerShell note:** If `npm` fails with an execution policy error, use `npm.cmd install` and `npm.cmd start`.

## First-Time Setup
1. Click **Demo** in the floating pill to preview the cursor & overlay animations right away (no API key needed).
2. Click the **gear icon (Settings)** → **+ Add Key** to add one or more Google AI Studio API keys (supports 8+ slots), then click **Test All** to verify them.
3. Click the **microphone button** (or press `Enter` after typing a command) to start a live Gemini 4 Live session.

## Project Structure
- `main.js` — Electron main process (floating toolbar, click-through overlay, tray, global shortcuts, mouse override watcher, IPC)
- `preload.js` — Secure `contextBridge` API
- `src/api-key-manager.js` — Encrypted multi-key pool, round-robin rotation, cooldown tracking, and connection tester
- `src/gemini-live.js` — `@google/genai` Live API bridge (`v1beta`, `gemini-4-live`) with automatic key failover
- `src/tools.js` — Non-blocking computer-use & visual overlay tool declarations
- `src/input-controller.js` + `src/win-input-helper.ps1` — Zero-native-dependency Windows input controller
- `renderer/toolbar.*` — Floating Aerodive pill, reactive waveform, transcript log, safety prompt, settings
- `renderer/overlay.*` — Transparent click-through AI cursor & annotation layer
- `renderer/pcm-worklet.js` — `AudioWorklet` for 16 kHz mono Int16 PCM mic streaming
- `renderer/demo-mode.js` — Interactive visual walkthrough
