// Audio utilities for virtual interviewer
// Handles push-to-talk recording and TTS playback

class AudioManager {
  constructor() {
    this.mediaRecorder = null;
    this.audioChunks = [];
    this.isRecording = false;
    this.audioContext = null;
    this.audioQueue = [];
    this.isPlaying = false;
    this.onRecordingStart = null;
    this.onRecordingStop = null;
    this.onPlaybackStart = null;
    this.onPlaybackEnd = null;

    // Voice activity detection
    this.analyser = null;
    this.lastVoiceActivity = 0;
    this.voiceActivityThreshold = 50; // Higher threshold to reduce false positives
    this.mediaStream = null;

    // For barge-in (interruption)
    this.currentSource = null;
    this.currentlyPlayingText = null; // Track what text is being spoken
  }

  // Initialize audio context (must be called after user interaction)
  async init() {
    if (!this.audioContext) {
      this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    return this.audioContext.state === 'running' || await this.audioContext.resume();
  }

  // Request microphone permission and set up MediaRecorder
  async requestMicrophoneAccess() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true
        }
      });

      this.mediaStream = stream;

      // Use webm format which is widely supported
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';

      this.mediaRecorder = new MediaRecorder(stream, { mimeType });

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          this.audioChunks.push(event.data);
        }
      };

      // Set up voice activity detection
      await this.setupVoiceActivityDetection(stream);

      return true;
    } catch (error) {
      console.error('Microphone access denied:', error);
      return false;
    }
  }

  // Set up voice activity detection using Web Audio API
  async setupVoiceActivityDetection(stream) {
    try {
      await this.init();
      const source = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);

      // Start monitoring audio levels
      this.monitorVoiceActivity();
    } catch (error) {
      console.error('Failed to set up voice activity detection:', error);
    }
  }

  // Continuously monitor audio levels
  monitorVoiceActivity() {
    if (!this.analyser) return;

    const dataArray = new Uint8Array(this.analyser.frequencyBinCount);

    const checkLevel = () => {
      if (!this.analyser) return;

      this.analyser.getByteFrequencyData(dataArray);

      // Calculate average volume level
      const average = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;

      // If above threshold, user is speaking
      if (average > this.voiceActivityThreshold) {
        this.lastVoiceActivity = Date.now();
        this.hasDetectedSpeech = true; // Mark that we've heard speech
      }

      // Keep monitoring
      requestAnimationFrame(checkLevel);
    };

    checkLevel();
  }

  // Check if user has been silent for at least N milliseconds
  // Only returns true if we've detected speech first (prevents immediate auto-send)
  isSilent(durationMs = 2000) {
    // Must have detected speech first
    if (!this.hasDetectedSpeech) return false;
    return Date.now() - this.lastVoiceActivity > durationMs;
  }

  // Get time since last voice activity
  timeSinceVoiceActivity() {
    return Date.now() - this.lastVoiceActivity;
  }

  // Start recording
  async startRecording() {
    if (!this.mediaRecorder) {
      const hasAccess = await this.requestMicrophoneAccess();
      if (!hasAccess) return false;
    }

    if (this.isRecording) return false;

    this.audioChunks = [];
    this.mediaRecorder.start(100); // Collect data every 100ms
    this.isRecording = true;

    // Reset voice activity timestamp so we don't auto-send immediately
    this.lastVoiceActivity = Date.now();
    this.hasDetectedSpeech = false; // Track if user has spoken at all

    if (this.onRecordingStart) {
      this.onRecordingStart();
    }

    return true;
  }

  // Stop recording and return base64 audio
  async stopRecording() {
    return new Promise((resolve) => {
      if (!this.mediaRecorder || !this.isRecording) {
        resolve(null);
        return;
      }

      this.mediaRecorder.onstop = async () => {
        this.isRecording = false;

        if (this.onRecordingStop) {
          this.onRecordingStop();
        }

        if (this.audioChunks.length === 0) {
          resolve(null);
          return;
        }

        const audioBlob = new Blob(this.audioChunks, { type: 'audio/webm' });
        const base64 = await this.blobToBase64(audioBlob);
        resolve({
          base64: base64,
          mimeType: 'audio/webm',
          blob: audioBlob
        });
      };

      this.mediaRecorder.stop();
    });
  }

  // Convert blob to base64
  blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        // Remove the data URL prefix
        const base64 = reader.result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  // Play audio from TTS response
  async playAudio(audioData) {
    await this.init();

    // Add to queue
    this.audioQueue.push(audioData);

    // If not already playing, start processing queue
    if (!this.isPlaying) {
      await this.processAudioQueue();
    }
  }

  // Process audio queue
  async processAudioQueue() {
    if (this.audioQueue.length === 0) {
      this.isPlaying = false;
      if (this.onPlaybackEnd) {
        this.onPlaybackEnd();
      }
      return;
    }

    this.isPlaying = true;
    if (this.onPlaybackStart) {
      this.onPlaybackStart();
    }

    const audioData = this.audioQueue.shift();

    try {
      let audioBuffer;

      if (audioData instanceof ArrayBuffer) {
        audioBuffer = await this.audioContext.decodeAudioData(audioData);
      } else if (audioData instanceof Blob) {
        const arrayBuffer = await audioData.arrayBuffer();
        audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);
      } else if (typeof audioData === 'string') {
        // Base64 string
        const binaryString = atob(audioData);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        audioBuffer = await this.audioContext.decodeAudioData(bytes.buffer);
      }

      const source = this.audioContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.audioContext.destination);

      // Track current source for barge-in
      this.currentSource = source;

      source.onended = () => {
        this.currentSource = null;
        this.processAudioQueue();
      };

      source.start(0);
    } catch (error) {
      console.error('Error playing audio:', error);
      // Continue with next item in queue
      this.processAudioQueue();
    }
  }

  // Play audio from URL (for testing)
  async playFromUrl(url) {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    await this.playAudio(arrayBuffer);
  }

  // Stop all playback (destructive - closes audio context)
  stopPlayback() {
    this.audioQueue = [];
    this.isPlaying = false;
    this.currentSource = null;
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
  }

  // Interrupt current playback (gentle - for barge-in)
  // Stops audio immediately but keeps context alive for future playback
  interrupt() {
    // Clear pending audio
    this.audioQueue = [];

    // Stop currently playing audio
    if (this.currentSource) {
      try {
        this.currentSource.stop(0);
      } catch (e) {
        // Source may already be stopped
      }
      this.currentSource = null;
    }

    // Update state
    this.isPlaying = false;
    this.currentlyPlayingText = null;

    // Trigger end callback
    if (this.onPlaybackEnd) {
      this.onPlaybackEnd();
    }
  }

  // Check if recording is active
  get recording() {
    return this.isRecording;
  }

  // Check if playback is active
  get playing() {
    return this.isPlaying;
  }
}

// Push-to-talk controller
class PushToTalkController {
  constructor(audioManager, options = {}) {
    this.audioManager = audioManager;
    this.key = options.key || '`'; // Backtick by default
    this.keyCode = options.keyCode || 192;
    this.isEnabled = false;
    this.isKeyDown = false;
    this.onRecordingComplete = options.onRecordingComplete || null;
    this.onStateChange = options.onStateChange || null;

    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
  }

  // Enable push-to-talk
  enable() {
    if (this.isEnabled) return;

    document.addEventListener('keydown', this.handleKeyDown);
    document.addEventListener('keyup', this.handleKeyUp);
    this.isEnabled = true;

    if (this.onStateChange) {
      this.onStateChange('enabled');
    }
  }

  // Disable push-to-talk
  disable() {
    if (!this.isEnabled) return;

    document.removeEventListener('keydown', this.handleKeyDown);
    document.removeEventListener('keyup', this.handleKeyUp);
    this.isEnabled = false;

    // Stop any active recording
    if (this.audioManager.isRecording) {
      this.audioManager.stopRecording();
    }

    if (this.onStateChange) {
      this.onStateChange('disabled');
    }
  }

  // Handle key down
  async handleKeyDown(event) {
    // Check if the key matches (backtick)
    if (event.key !== this.key && event.keyCode !== this.keyCode) return;

    // Don't trigger if typing in an input field (except Monaco which we handle specially)
    const activeElement = document.activeElement;
    const isInInput = activeElement && (
      activeElement.tagName === 'INPUT' ||
      activeElement.tagName === 'TEXTAREA' ||
      activeElement.isContentEditable
    );

    // Allow in Monaco editor (it's a special textarea)
    const isInMonaco = activeElement?.closest('.monaco-editor');

    if (isInInput && !isInMonaco) return;

    // Prevent default only if we're handling this key
    event.preventDefault();
    event.stopPropagation();

    // Ignore if already recording (key repeat)
    if (this.isKeyDown) return;

    this.isKeyDown = true;

    // Start recording
    const started = await this.audioManager.startRecording();
    if (started && this.onStateChange) {
      this.onStateChange('recording');
    }
  }

  // Handle key up
  async handleKeyUp(event) {
    if (event.key !== this.key && event.keyCode !== this.keyCode) return;

    event.preventDefault();
    event.stopPropagation();

    if (!this.isKeyDown) return;

    this.isKeyDown = false;

    // Stop recording and get audio
    const audioData = await this.audioManager.stopRecording();

    if (this.onStateChange) {
      this.onStateChange('processing');
    }

    if (audioData && this.onRecordingComplete) {
      this.onRecordingComplete(audioData);
    }
  }
}

// Export for use in content script
if (typeof window !== 'undefined') {
  window.AudioManager = AudioManager;
  window.PushToTalkController = PushToTalkController;
}
