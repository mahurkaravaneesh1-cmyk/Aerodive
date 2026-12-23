const { GoogleGenAI } = require('@google/genai');
const { SKYDIVE_FUNCTION_DECLARATIONS, SKYDIVE_SYSTEM_INSTRUCTION } = require('./tools');

class GeminiLiveBridge {
  constructor(emit, keyManager = null) {
    this.emit = emit;
    this.keyManager = keyManager;
    this.session = null;
    this.connected = false;
    this.currentKey = null;
    this.lastCfg = null;
    this._manualDisconnect = false;
    this._failoverInProgress = false;
  }

  async connect(cfg) {
    this._manualDisconnect = false;
    this.lastCfg = cfg;
    await this._closeQuietly();

    if (!this.keyManager) {
      const apiKey = (cfg.apiKey || process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        throw new Error('Missing Gemini API key. Open Settings (gear icon) and add your key.');
      }
      await this._openSession(cfg, { id: null, label: 'Default', apiKey });
      return { ok: true };
    }

    const attemptedIds = new Set();
    let lastRotationReason = '';

    // Round-robin through available keys; never retry an already-attempted key in the same connect call
    while (true) {
      const keyEntry = this.keyManager.getNextAvailableKey(attemptedIds);

      if (!keyEntry) {
        // Optional fallback to GEMINI_API_KEY env var only if no keys are configured at all
        const envKey = (process.env.GEMINI_API_KEY || '').trim();
        if (this.keyManager.keys.length === 0 && envKey && !attemptedIds.has('__env__')) {
          attemptedIds.add('__env__');
          await this._openSession(cfg, { id: null, label: 'GEMINI_API_KEY env', apiKey: envKey });
          return { ok: true, keyLabel: 'GEMINI_API_KEY env' };
        }

        const errMsg = this.keyManager.getAvailabilityError();
        throw new Error(lastRotationReason ? `${errMsg} (Last error: ${lastRotationReason})` : errMsg);
      }

      attemptedIds.add(keyEntry.id);

      try {
        await this._openSession(cfg, keyEntry);
        return {
          ok: true,
          keyId: keyEntry.id,
          keyLabel: keyEntry.label,
          maskedKey: keyEntry.maskedKey
        };
      } catch (err) {
        const kind = this.keyManager.classifyError(err);
        if (kind === 'rate_limit') {
          const cooldownMs = this.keyManager.parseRetryAfterMs(err);
          this.keyManager.markExhausted(keyEntry.id, {
            cooldownMs,
            reason: err.message || '429 RESOURCE_EXHAUSTED'
          });
          lastRotationReason = `${keyEntry.label}: 429 RESOURCE_EXHAUSTED`;
          this.emit({
            type: 'keyRotated',
            from: keyEntry.label,
            reason: '429 RESOURCE_EXHAUSTED'
          });
          continue;
        }

        if (kind === 'invalid_key') {
          this.keyManager.markInvalid(keyEntry.id, err.message || 'Invalid API key');
          lastRotationReason = `${keyEntry.label}: Invalid API key`;
          this.emit({
            type: 'keyRotated',
            from: keyEntry.label,
            reason: 'Invalid API key'
          });
          continue;
        }

        this.keyManager.clearActiveKey(keyEntry.id);
        throw err;
      }
    }
  }

  async _openSession(cfg, keyEntry) {
    const ai = new GoogleGenAI({
      apiKey: keyEntry.apiKey,
      httpOptions: { apiVersion: 'v1beta' }
    });

    const thinkingLevel = cfg.thinkingLevel || 'minimal';
    const liveConfig = {
      responseModalities: ['AUDIO'],
      systemInstruction: {
        parts: [{ text: SKYDIVE_SYSTEM_INSTRUCTION }]
      },
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: cfg.voice || 'Zephyr'
          }
        }
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      tools: [{ functionDeclarations: SKYDIVE_FUNCTION_DECLARATIONS }]
    };

    if (thinkingLevel && thinkingLevel !== 'minimal') {
      liveConfig.thinkingConfig = { thinkingLevel };
    }

    if (cfg.proactiveVideo) {
      liveConfig.proactivity = { proactiveVideo: true };
    }

    this.currentKey = keyEntry;

    this.session = await ai.live.connect({
      model: cfg.model || 'gemini-4-live',
      config: liveConfig,
      callbacks: {
        onopen: () => {
          this.connected = true;
          this.emit({
            type: 'open',
            keyLabel: keyEntry.label,
            maskedKey: keyEntry.maskedKey || ''
          });
        },
        onmessage: (msg) => this.handleMessage(msg),
        onerror: (err) => {
          const msg = err?.message || String(err);
          this._handleRuntimeError(err, msg);
        },
        onclose: (evt) => {
          const code = evt?.code || 0;
          const reason = evt?.reason || '';
          this.connected = false;
          this.session = null;

          if (this._manualDisconnect || this._failoverInProgress) {
            return;
          }

          // Check if close reason indicates quota/rate limit or invalid key
          if (this.keyManager && this.currentKey && this.currentKey.id) {
            const kind = this.keyManager.classifyError({ status: code, message: reason });
            if (kind === 'rate_limit' || kind === 'invalid_key') {
              this._attemptMidSessionFailover(kind, reason || `Code ${code}`);
              return;
            }
            this.keyManager.clearActiveKey(this.currentKey.id);
          }

          this.emit({
            type: 'close',
            code,
            reason
          });
        }
      }
    });
  }

  _handleRuntimeError(err, msg) {
    if (this.keyManager && this.currentKey && this.currentKey.id && !this._manualDisconnect) {
      const kind = this.keyManager.classifyError(err);
      if ((kind === 'rate_limit' || kind === 'invalid_key') && !this._failoverInProgress) {
        this._attemptMidSessionFailover(kind, msg, err);
        return;
      }
    }
    this.emit({ type: 'error', message: msg });
  }

  async _attemptMidSessionFailover(kind, reason, errObj = null) {
    if (this._failoverInProgress || this._manualDisconnect) return;
    this._failoverInProgress = true;

    const failedKey = this.currentKey;
    try {
      if (this.keyManager && failedKey && failedKey.id) {
        if (kind === 'rate_limit') {
          const cooldownMs = this.keyManager.parseRetryAfterMs(errObj || { message: reason });
          this.keyManager.markExhausted(failedKey.id, { cooldownMs, reason });
        } else if (kind === 'invalid_key') {
          this.keyManager.markInvalid(failedKey.id, reason);
        }
      }

      await this._closeQuietly();

      const res = await this.connect(this.lastCfg);
      this.emit({
        type: 'keyRotated',
        from: failedKey ? failedKey.label : 'Previous key',
        to: res.keyLabel || 'Next key',
        reason: kind === 'rate_limit' ? '429 RESOURCE_EXHAUSTED' : 'Invalid API key',
        seamless: true
      });
    } catch (failErr) {
      const msg = failErr?.message || String(failErr);
      this.emit({ type: 'error', message: msg });
      this.emit({ type: 'close', code: 429, reason: msg });
    } finally {
      this._failoverInProgress = false;
    }
  }

  handleMessage(msg) {
    if (!msg) return;

    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) {
        this.emit({ type: 'interrupted' });
      }
      if (sc.interactionStatus) {
        this.emit({ type: 'interactionStatus', status: sc.interactionStatus });
      }
      if (sc.inputTranscription && sc.inputTranscription.text) {
        this.emit({ type: 'inputTranscript', text: sc.inputTranscription.text });
      }
      if (sc.outputTranscription && sc.outputTranscription.text) {
        this.emit({ type: 'outputTranscript', text: sc.outputTranscription.text });
      }
      if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData && part.inlineData.data) {
            this.emit({
              type: 'audio',
              data: part.inlineData.data,
              mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000'
            });
          }
        }
      }
      if (sc.turnComplete) {
        this.emit({ type: 'turnComplete' });
      }
    }

    if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
      this.emit({ type: 'toolCalls', calls: msg.toolCall.functionCalls });
    }

    if (msg.goAway) {
      this.emit({ type: 'goAway', timeLeft: msg.goAway.timeLeft });
    }
  }

  sendAudio(base64Pcm) {
    if (!this.session || !this.connected) return;
    try {
      this.session.sendRealtimeInput({
        audio: { data: base64Pcm, mimeType: 'audio/pcm;rate=16000' }
      });
    } catch (_) {}
  }

  sendVideo(base64Jpeg) {
    if (!this.session || !this.connected) return;
    try {
      this.session.sendRealtimeInput({
        video: { data: base64Jpeg, mimeType: 'image/jpeg' }
      });
    } catch (_) {}
  }

  sendText(text) {
    if (!this.session || !this.connected) return;
    this.session.sendRealtimeInput({ text });
  }

  sendToolResponse(functionResponses) {
    if (!this.session || !this.connected) return;
    try {
      this.session.sendToolResponse({ functionResponses });
    } catch (err) {
      this.emit({ type: 'error', message: `Tool response error: ${err.message}` });
    }
  }

  async _closeQuietly() {
    if (this.session) {
      try {
        this.session.close();
      } catch (_) {}
      this.session = null;
    }
    this.connected = false;
  }

  async disconnect() {
    this._manualDisconnect = true;
    await this._closeQuietly();
    if (this.keyManager && this.currentKey && this.currentKey.id) {
      this.keyManager.clearActiveKey(this.currentKey.id);
    }
    this.currentKey = null;
  }
}

module.exports = { GeminiLiveBridge };
