// Silero VAD wrapper using @ricky0123/vad-web
// Communicates with page-injected script via CustomEvents
// (Content scripts can't access page globals directly)

class SileroVAD {
  constructor(options = {}) {
    this.isReady = false;
    this.isListening = false;

    // Callbacks
    this.onSpeechStart = options.onSpeechStart || null;
    this.onSpeechEnd = options.onSpeechEnd || null;
    this.onError = options.onError || null;

    // Get extension base URL
    this.extensionURL = typeof chrome !== 'undefined' && chrome.runtime
      ? chrome.runtime.getURL('')
      : '';

    // Bind event handlers
    this._onVadReady = this._onVadReady.bind(this);
    this._onVadError = this._onVadError.bind(this);
    this._onSpeechStart = this._onSpeechStart.bind(this);
    this._onSpeechEnd = this._onSpeechEnd.bind(this);
  }

  // Initialize by injecting page script
  async init() {
    return new Promise((resolve) => {
      console.log('[SileroVAD] Injecting page script...');

      // Set up event listeners before injecting
      window.addEventListener('vad-ready', this._onVadReady);
      window.addEventListener('vad-error', this._onVadError);
      window.addEventListener('vad-speech-start', this._onSpeechStart);
      window.addEventListener('vad-speech-end', this._onSpeechEnd);

      // Store resolve for the ready handler
      this._initResolve = resolve;

      // Set timeout for initialization
      this._initTimeout = setTimeout(() => {
        console.error('[SileroVAD] Initialization timed out');
        this._cleanup();
        if (this.onError) this.onError(new Error('Initialization timed out'));
        resolve(false);
      }, 15000);

      // Inject the page script
      const script = document.createElement('script');
      script.src = this.extensionURL + 'vad/vad-page-script.js';
      script.dataset.extensionUrl = this.extensionURL;
      script.onerror = (e) => {
        console.error('[SileroVAD] Failed to load page script:', e);
        clearTimeout(this._initTimeout);
        this._cleanup();
        if (this.onError) this.onError(new Error('Failed to load page script'));
        resolve(false);
      };
      document.head.appendChild(script);
    });
  }

  _onVadReady() {
    console.log('[SileroVAD] Received ready signal from page');
    clearTimeout(this._initTimeout);
    this.isReady = true;
    if (this._initResolve) {
      this._initResolve(true);
      this._initResolve = null;
    }
  }

  _onVadError(e) {
    console.error('[SileroVAD] Error from page:', e.detail?.message);
    clearTimeout(this._initTimeout);
    this._cleanup();
    if (this.onError) this.onError(new Error(e.detail?.message || 'Unknown error'));
    if (this._initResolve) {
      this._initResolve(false);
      this._initResolve = null;
    }
  }

  _onSpeechStart() {
    console.log('[SileroVAD] Speech started');
    if (this.onSpeechStart) {
      this.onSpeechStart();
    }
  }

  _onSpeechEnd(e) {
    const audioArray = e.detail?.audio;
    console.log('[SileroVAD] Speech ended, samples:', audioArray?.length || 0);

    if (this.onSpeechEnd) {
      // Convert back to Float32Array if needed
      const audio = audioArray ? new Float32Array(audioArray) : null;
      this.onSpeechEnd(audio);
    }
  }

  // Send control command to page script
  _sendControl(action) {
    window.dispatchEvent(new CustomEvent('vad-control', {
      detail: { action }
    }));
  }

  // Start listening
  start() {
    if (!this.isReady) {
      console.warn('[SileroVAD] Not ready, cannot start');
      return false;
    }

    if (this.isListening) {
      return true;
    }

    this._sendControl('start');
    this.isListening = true;
    console.log('[SileroVAD] Started listening');
    return true;
  }

  // Pause listening
  pause() {
    if (!this.isListening) return;

    this._sendControl('pause');
    this.isListening = false;
    console.log('[SileroVAD] Paused');
  }

  // Clean up event listeners
  _cleanup() {
    window.removeEventListener('vad-ready', this._onVadReady);
    window.removeEventListener('vad-error', this._onVadError);
    window.removeEventListener('vad-speech-start', this._onSpeechStart);
    window.removeEventListener('vad-speech-end', this._onSpeechEnd);
  }

  // Stop and release resources
  destroy() {
    this._sendControl('destroy');
    this._cleanup();
    this.isReady = false;
    this.isListening = false;
    console.log('[SileroVAD] Destroyed');
  }

  // Check if currently listening
  get listening() {
    return this.isListening;
  }

  // Check if ready
  get ready() {
    return this.isReady;
  }
}

// Export for use in content script
if (typeof window !== 'undefined') {
  window.SileroVAD = SileroVAD;
}
