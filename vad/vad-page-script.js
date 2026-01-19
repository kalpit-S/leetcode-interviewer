// This script runs in the PAGE context (not content script)
// It handles Silero VAD and communicates with content script via CustomEvents

(async function() {
  const EXTENSION_URL = document.currentScript.dataset.extensionUrl;

  console.log('[VAD-Page] Initializing with extension URL:', EXTENSION_URL);

  // Load a script and wait for it
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  try {
    // Load ONNX Runtime
    console.log('[VAD-Page] Loading ONNX Runtime...');
    await loadScript(EXTENSION_URL + 'vad/ort.min.js');
    console.log('[VAD-Page] ONNX loaded, ort:', typeof window.ort);

    // Configure WASM paths
    if (window.ort?.env?.wasm) {
      window.ort.env.wasm.wasmPaths = EXTENSION_URL + 'vad/';
    }

    // Load VAD bundle
    console.log('[VAD-Page] Loading VAD bundle...');
    await loadScript(EXTENSION_URL + 'vad/bundle.min.js');
    console.log('[VAD-Page] VAD loaded, vad:', typeof window.vad);

    if (!window.vad?.MicVAD) {
      throw new Error('MicVAD not found');
    }

    // Create VAD instance
    console.log('[VAD-Page] Creating MicVAD instance...');
    const vadInstance = await window.vad.MicVAD.new({
      positiveSpeechThreshold: 0.6,
      negativeSpeechThreshold: 0.4,
      redemptionFrames: 12,
      minSpeechFrames: 4,
      modelURL: EXTENSION_URL + 'vad/silero_vad.onnx',
      workletURL: EXTENSION_URL + 'vad/vad.worklet.bundle.min.js',

      onSpeechStart: () => {
        console.log('[VAD-Page] Speech started');
        window.dispatchEvent(new CustomEvent('vad-speech-start'));
      },

      onSpeechEnd: (audio) => {
        console.log('[VAD-Page] Speech ended, samples:', audio?.length);
        // Convert Float32Array to regular array for transfer
        const audioArray = audio ? Array.from(audio) : null;
        window.dispatchEvent(new CustomEvent('vad-speech-end', {
          detail: { audio: audioArray }
        }));
      },

      onVADMisfire: () => {
        console.log('[VAD-Page] VAD misfire');
        window.dispatchEvent(new CustomEvent('vad-misfire'));
      }
    });

    // Store instance for control
    window.__vadInstance = vadInstance;

    // Listen for control commands from content script
    window.addEventListener('vad-control', (e) => {
      const { action } = e.detail;
      console.log('[VAD-Page] Control:', action);

      if (action === 'start' && window.__vadInstance) {
        window.__vadInstance.start();
      } else if (action === 'pause' && window.__vadInstance) {
        window.__vadInstance.pause();
      } else if (action === 'destroy' && window.__vadInstance) {
        window.__vadInstance.destroy();
        window.__vadInstance = null;
      }
    });

    // Signal ready
    console.log('[VAD-Page] VAD ready!');
    window.dispatchEvent(new CustomEvent('vad-ready'));

  } catch (error) {
    console.error('[VAD-Page] Failed to initialize:', error);
    window.dispatchEvent(new CustomEvent('vad-error', {
      detail: { message: error.message }
    }));
  }
})();
