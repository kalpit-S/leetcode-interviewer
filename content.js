// Content script that runs on LeetCode problem pages

class LeetCodeInterviewer {
  constructor() {
    this.problemSlug = null;
    this.problemTitle = null;
    this.problemDifficulty = null;
    this.isInitialized = false;

    // Floating UI
    this.floatingBox = null;
    this.isCollapsed = false;

    // Interview state
    this.audioManager = null;
    this.interviewer = null;
    this.interviewState = 'idle'; // idle, starting, active, recording, processing, speaking, grading, completed
    this.sileroVAD = null;
    this.holdingToContinue = false;
    this.interviewTimerInterval = null;
    this.interviewStartTime = null;
    this.codeCheckInterval = null;
    this.avatarOverlay = null;
    this.avatarIframe = null;
    this.recordingTimeout = null;
    this.lastCode = '';

    this.init();
  }

  init() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.initialize());
    } else {
      this.initialize();
    }
  }

  async initialize() {
    this.problemSlug = Utils.extractProblemSlug(window.location.href);

    if (!this.problemSlug) {
      console.log('Not a valid LeetCode problem page');
      return;
    }

    // Extract problem title from the page
    this.extractProblemTitle();

    // Create floating UI
    await this.createFloatingUI();

    this.isInitialized = true;
    console.log(`LeetCode AI Interviewer: Initialized on problem ${this.problemSlug}`);

    // Listen for messages
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      this.handleMessage(request, sender, sendResponse);
      return true;
    });

    // Check for auto-start interview param
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('interview') === 'true') {
      setTimeout(() => this.startInterview(), 2000);
    }
  }

  extractProblemTitle() {
    // Try to find the title in the page
    const titleElement = document.querySelector('[data-cy="question-title"]') ||
                         document.querySelector('.text-title-large') ||
                         document.querySelector('div[class*="text-title"]');

    if (titleElement) {
      this.problemTitle = titleElement.textContent.trim();
    } else {
      this.problemTitle = Utils.formatTitle(this.problemSlug);
    }

    // Try to get difficulty
    const diffElement = document.querySelector('[diff]') ||
                        document.querySelector('div[class*="text-difficulty"]');
    if (diffElement) {
      const text = diffElement.textContent.toLowerCase();
      if (text.includes('easy')) this.problemDifficulty = 'Easy';
      else if (text.includes('medium')) this.problemDifficulty = 'Medium';
      else if (text.includes('hard')) this.problemDifficulty = 'Hard';
    }
  }

  async createFloatingUI() {
    this.floatingBox = document.createElement('div');
    this.floatingBox.id = 'lc-interviewer-float';
    this.floatingBox.innerHTML = this.getFloatingUIHTML();
    this.addFloatingUIStyles();
    document.body.appendChild(this.floatingBox);

    // Set problem title safely (avoid XSS)
    const titleEl = this.floatingBox.querySelector('#sr-problem-title');
    if (titleEl) titleEl.textContent = this.problemTitle || 'Loading...';

    await this.bindFloatingUIEvents();
    this.checkApiKeys();
  }

  getFloatingUIHTML() {
    return `
      <div class="sr-panel-tab" id="sr-panel-tab">
        <span>🎙️ AI Interviewer</span>
      </div>

      <div class="sr-panel-content" id="sr-panel-content">
        <div class="sr-panel-header">
          <div class="sr-panel-title">
            <span class="sr-problem-title" id="sr-problem-title"></span>
          </div>
          <button class="sr-collapse-btn" id="sr-collapse-btn" title="Collapse">✕</button>
        </div>

        <div class="sr-panel-body" id="sr-panel-body">
          <div class="sr-interview-section" id="sr-interview-section">
            <div class="sr-interview-content" id="sr-interview-content">
              <div class="sr-interview-idle" id="sr-interview-idle">
                <div class="sr-interview-timer" id="sr-interview-timer" style="display: none;">00:00</div>
                <button class="sr-interview-start-btn" id="sr-interview-start-btn">🎙️ Start Interview</button>
                <div class="sr-interview-hint">Practice with an AI interviewer who watches you code</div>
              </div>
              <div class="sr-interview-active" id="sr-interview-active" style="display: none;">
                <div class="sr-interview-timer" id="sr-interview-timer-active">00:00</div>
                <div class="sr-interview-status" id="sr-interview-status">Ready</div>
                <div class="sr-interview-ptt-hint" id="sr-interview-ptt-hint">Press <kbd>\`</kbd> to talk</div>
                <button class="sr-interview-end-btn" id="sr-interview-end-btn">End Interview</button>
              </div>
              <div class="sr-interview-no-keys" id="sr-interview-no-keys" style="display: none;">
                <div class="sr-interview-warning">⚠️ API keys not configured</div>
                <a href="#" id="sr-open-settings-link">Open Settings</a>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  addFloatingUIStyles() {
    if (document.getElementById('sr-floating-styles')) return;

    const styles = document.createElement('style');
    styles.id = 'sr-floating-styles';
    styles.textContent = `
      :root {
        --sr-bg: #0a0a0b;
        --sr-card: #141416;
        --sr-card-hover: #1a1a1d;
        --sr-border: #2a2a2d;
        --sr-text: #fafafa;
        --sr-text-muted: #71717a;
        --sr-accent: #3b82f6;
        --sr-success: #22c55e;
        --sr-warning: #f59e0b;
        --sr-danger: #ef4444;
      }

      #lc-interviewer-float {
        position: fixed;
        bottom: 20px;
        right: 20px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 13px;
        z-index: 10000;
        color: var(--sr-text);
      }

      .sr-panel-tab {
        position: absolute;
        bottom: 0;
        right: 0;
        background: var(--sr-accent);
        color: white;
        padding: 10px 14px;
        border-radius: 10px;
        cursor: pointer;
        font-size: 12px;
        font-weight: 500;
        transition: all 0.2s ease;
        display: none;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
      }

      .sr-panel-tab:hover {
        background: #2563eb;
        transform: scale(1.05);
      }

      #lc-interviewer-float.collapsed .sr-panel-tab {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      #lc-interviewer-float.collapsed .sr-panel-content {
        display: none;
      }

      .sr-panel-content {
        width: 280px;
        background: var(--sr-card);
        border: 1px solid var(--sr-border);
        border-radius: 12px;
        box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      .sr-panel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        background: var(--sr-bg);
        border-bottom: 1px solid var(--sr-border);
        border-radius: 12px 12px 0 0;
        cursor: grab;
      }

      .sr-panel-header:active {
        cursor: grabbing;
      }

      .sr-panel-title {
        font-weight: 600;
        color: var(--sr-text);
        min-width: 0;
        flex: 1;
      }

      .sr-problem-title {
        font-size: 13px;
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .sr-collapse-btn {
        background: transparent;
        border: none;
        color: var(--sr-text-muted);
        cursor: pointer;
        font-size: 14px;
        padding: 4px 8px;
        border-radius: 6px;
        transition: all 0.15s;
      }

      .sr-collapse-btn:hover {
        background: var(--sr-card-hover);
        color: var(--sr-text);
      }

      .sr-panel-body {
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      .sr-interview-section {
        padding: 12px;
        background: var(--sr-bg);
        border-radius: 8px;
        border: 1px solid var(--sr-border);
      }

      .sr-interview-idle, .sr-interview-active {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 10px;
      }

      .sr-interview-start-btn {
        width: 100%;
        padding: 12px 16px;
        background: linear-gradient(135deg, #3b82f6, #8b5cf6);
        color: white;
        border: none;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.2s;
      }

      .sr-interview-start-btn:hover {
        transform: translateY(-1px);
        box-shadow: 0 4px 12px rgba(59, 130, 246, 0.4);
      }

      .sr-interview-hint {
        font-size: 11px;
        color: var(--sr-text-muted);
        text-align: center;
      }

      .sr-interview-timer {
        font-size: 24px;
        font-weight: 700;
        font-family: 'SF Mono', Monaco, monospace;
        color: var(--sr-text);
      }

      .sr-interview-status {
        font-size: 12px;
        color: var(--sr-text-muted);
        padding: 4px 12px;
        background: var(--sr-card);
        border-radius: 20px;
      }

      .sr-interview-status.recording {
        background: var(--sr-danger);
        color: white;
      }

      .sr-interview-status.speaking {
        background: var(--sr-accent);
        color: white;
      }

      .sr-interview-status.processing {
        background: var(--sr-warning);
        color: black;
      }

      .sr-interview-ptt-hint {
        font-size: 11px;
        color: var(--sr-text-muted);
      }

      .sr-interview-ptt-hint kbd {
        background: var(--sr-card);
        padding: 2px 6px;
        border-radius: 4px;
        font-family: monospace;
        border: 1px solid var(--sr-border);
      }

      .sr-interview-end-btn {
        width: 100%;
        padding: 10px 16px;
        background: var(--sr-danger);
        color: white;
        border: none;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        margin-top: 8px;
      }

      .sr-interview-end-btn:hover {
        background: #dc2626;
      }

      .sr-interview-no-keys {
        text-align: center;
        padding: 10px;
      }

      .sr-interview-warning {
        color: var(--sr-warning);
        font-size: 12px;
        margin-bottom: 8px;
      }

      .sr-interview-no-keys a {
        color: var(--sr-accent);
        text-decoration: none;
        font-size: 12px;
      }

      .sr-interview-no-keys a:hover {
        text-decoration: underline;
      }

      .sr-notification {
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 12px 20px;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 500;
        z-index: 10001;
        animation: slideIn 0.3s ease;
        max-width: 350px;
      }

      .sr-notification.success {
        background: var(--sr-success);
        color: white;
      }

      .sr-notification.error {
        background: var(--sr-danger);
        color: white;
      }

      .sr-notification.warning {
        background: var(--sr-warning);
        color: black;
      }

      @keyframes slideIn {
        from {
          transform: translateX(100%);
          opacity: 0;
        }
        to {
          transform: translateX(0);
          opacity: 1;
        }
      }
    `;
    document.head.appendChild(styles);
  }

  async bindFloatingUIEvents() {
    // Collapse button
    const collapseBtn = this.floatingBox.querySelector('#sr-collapse-btn');
    collapseBtn?.addEventListener('click', () => {
      this.isCollapsed = true;
      this.floatingBox.classList.add('collapsed');
    });

    // Tab to expand
    const tab = this.floatingBox.querySelector('#sr-panel-tab');
    tab?.addEventListener('click', () => {
      this.isCollapsed = false;
      this.floatingBox.classList.remove('collapsed');
    });

    // Start interview button
    const startBtn = this.floatingBox.querySelector('#sr-interview-start-btn');
    startBtn?.addEventListener('click', () => this.startInterview());

    // End interview button
    const endBtn = this.floatingBox.querySelector('#sr-interview-end-btn');
    endBtn?.addEventListener('click', () => this.endInterview());

    // Settings link
    const settingsLink = this.floatingBox.querySelector('#sr-open-settings-link');
    settingsLink?.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.runtime.sendMessage({ action: 'openSettings' });
    });

    // Make panel draggable
    this.makeFloatingBoxDraggable();
  }

  makeFloatingBoxDraggable() {
    const header = this.floatingBox.querySelector('.sr-panel-header');
    if (!header) return;

    let isDragging = false;
    let startX, startY, startRight, startBottom;

    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const rect = this.floatingBox.getBoundingClientRect();
      startRight = window.innerWidth - rect.right;
      startBottom = window.innerHeight - rect.bottom;
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;
      this.floatingBox.style.right = Math.max(0, startRight - deltaX) + 'px';
      this.floatingBox.style.bottom = Math.max(0, startBottom - deltaY) + 'px';
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
    });
  }

  async checkApiKeys() {
    const settings = await LeetCodeStorage.getSettings();
    const idleSection = this.floatingBox?.querySelector('#sr-interview-idle');
    const noKeysSection = this.floatingBox?.querySelector('#sr-interview-no-keys');

    if (settings.openrouterApiKey && settings.interviewModel && settings.groqApiKey) {
      if (idleSection) idleSection.style.display = 'flex';
      if (noKeysSection) noKeysSection.style.display = 'none';
    } else {
      if (idleSection) idleSection.style.display = 'none';
      if (noKeysSection) noKeysSection.style.display = 'block';
    }
  }

  handleMessage(request, sender, sendResponse) {
    if (request.action === 'startInterview') {
      this.startInterview();
      sendResponse({ success: true });
    }
    if (request.action === 'endInterview') {
      this.endInterview();
      sendResponse({ success: true });
    }
  }

  // ==================== INTERVIEW METHODS ====================

  async startInterview() {
    try {
      const settings = await LeetCodeStorage.getSettings();
      if (!settings.openrouterApiKey || !settings.interviewModel || !settings.groqApiKey) {
        this.showNotification('API keys or model not configured. Please configure in settings.', 'error');
        return;
      }

      // Initialize audio manager
      this.audioManager = new AudioManager();
      await this.audioManager.init();

      // Request microphone access
      const hasAccess = await this.audioManager.requestMicrophoneAccess();
      if (!hasAccess) {
        this.showNotification('Microphone access denied. Please allow microphone access.', 'error');
        return;
      }

      // Initialize interviewer
      this.interviewer = new VirtualInterviewer({
        openrouterApiKey: settings.openrouterApiKey,
        interviewModel: settings.interviewModel,
        inworldApiKey: settings.inworldApiKey,
        groqApiKey: settings.groqApiKey,
        customPrompt: settings.customPrompt,
        audioManager: this.audioManager,
        onStateChange: (state) => this.updateInterviewState(state),
        onTranscript: (msg) => this.addToTranscript(msg),
        onError: (err) => this.showNotification(err.message, 'error'),
        onExpression: (expr) => this.sendToAvatarWindow('expression', expr),
        onPavlok: settings.pavlokEnabled ? (data) => this.triggerPavlok(data, settings) : null
      });

      // Set up audio callbacks
      this.audioManager.onPlaybackStart = () => this.updateInterviewState('speaking');
      this.audioManager.onPlaybackEnd = () => {
        this.updateInterviewState('active');
        if (this.sileroVAD?.ready && this.interviewer?.isActive) {
          setTimeout(() => {
            this.sileroVAD.start();
          }, 300);
        }
      };

      // Initialize Silero VAD
      await this.initSileroVAD();

      // Set up hold-to-continue
      this.setupHoldToContinue();

      // Extract problem data
      const problemData = this.extractProblemData();

      // Update UI
      const idleEl = this.floatingBox.querySelector('#sr-interview-idle');
      const activeEl = this.floatingBox.querySelector('#sr-interview-active');
      if (idleEl) idleEl.style.display = 'none';
      if (activeEl) activeEl.style.display = 'flex';
      this.updateInterviewState('starting');

      // Open avatar window
      await this.openAvatarWindow();

      // Start interview timer
      this.startInterviewTimer();

      // Start code change detection
      this.startCodeChangeDetection();

      // Start the interview
      await this.interviewer.startInterview(problemData);

    } catch (error) {
      console.error('Failed to start interview:', error);
      this.showNotification(`Failed to start interview: ${error.message}`, 'error');
      this.resetInterviewUI();
    }
  }

  async initSileroVAD() {
    try {
      console.log('[Interview] Initializing Silero VAD...');

      this.sileroVAD = new SileroVAD({
        positiveSpeechThreshold: 0.7,
        negativeSpeechThreshold: 0.35,
        redemptionFrames: 16,
        minSpeechFrames: 5,

        onSpeechStart: () => {
          console.log('[Interview] Speech started');

          if (this.interviewer?.logger) {
            this.interviewer.logger.log('VAD_SPEECH_START');
          }

          // Barge-in
          if (this.audioManager?.isPlaying && this.interviewer?.isActive) {
            console.log('[Interview] Barge-in: interrupting');
            const interruptedText = this.audioManager.currentlyPlayingText || '';
            this.audioManager.interrupt();
            this.sendToAvatarWindow('speaking', false);
            if (this.interviewer?.logger) {
              this.interviewer.logger.log('BARGE_IN', { interruptedText });
            }
          }

          if (!this.audioManager.isRecording && this.interviewer?.isActive) {
            this.audioManager.startRecording();
            this.updateInterviewState('recording');

            clearTimeout(this.recordingTimeout);
            this.recordingTimeout = setTimeout(async () => {
              if (this.audioManager?.isRecording) {
                console.warn('[Interview] Recording timeout');
                const audioData = await this.audioManager.stopRecording();
                if (audioData && this.sileroVAD) {
                  this.sileroVAD.pause();
                  await this.handleUserAudio(audioData);
                } else {
                  this.updateInterviewState('active');
                }
              }
            }, 30000);
          }
        },

        onSpeechEnd: async () => {
          console.log('[Interview] Speech ended');
          clearTimeout(this.recordingTimeout);

          if (this.interviewer?.logger) {
            this.interviewer.logger.log('VAD_SPEECH_END');
          }

          if (this.holdingToContinue) {
            console.log('[Interview] Holding to continue');
            return;
          }

          if (this.audioManager.isRecording) {
            const audioData = await this.audioManager.stopRecording();
            if (audioData) {
              this.sileroVAD.pause();
              await this.handleUserAudio(audioData);
            }
          }
        },

        onError: (error) => {
          console.error('[Interview] VAD error:', error);
          this.showNotification('VAD error - using manual mode', 'error');
        }
      });

      const ready = await this.sileroVAD.init();
      if (ready) {
        console.log('[Interview] Silero VAD ready');
      } else {
        console.warn('[Interview] VAD failed, using manual mode');
        this.sileroVAD = null;
      }
    } catch (error) {
      console.error('[Interview] Failed to init VAD:', error);
      this.sileroVAD = null;
    }
  }

  setupHoldToContinue() {
    const vadAvailable = this.sileroVAD?.ready;

    const keydownHandler = (e) => {
      if (e.key === '`' && !e.repeat && this.interviewer?.isActive) {
        this.holdingToContinue = true;

        if (!vadAvailable && !this.audioManager.isRecording) {
          this.audioManager.startRecording();
          this.updateInterviewState('recording');
        }
      }
    };

    const keyupHandler = async (e) => {
      if (e.key === '`' && this.interviewer?.isActive) {
        this.holdingToContinue = false;

        if (this.audioManager.isRecording) {
          const audioData = await this.audioManager.stopRecording();
          if (audioData) {
            if (this.sileroVAD) this.sileroVAD.pause();
            await this.handleUserAudio(audioData);
          }
        }
      }
    };

    document.addEventListener('keydown', keydownHandler);
    document.addEventListener('keyup', keyupHandler);

    this.pttKeyDownHandler = keydownHandler;
    this.pttKeyUpHandler = keyupHandler;
  }

  async handleUserAudio(audioData) {
    this.updateInterviewState('processing');
    try {
      await this.interviewer.processUserAudio(audioData);
    } catch (error) {
      console.error('[Interview] Error processing audio:', error);
      this.showNotification('Error processing speech', 'error');
    }

    if (this.sileroVAD?.ready && this.interviewer?.isActive) {
      setTimeout(() => this.sileroVAD.start(), 300);
    }
    this.updateInterviewState('active');
  }

  startInterviewTimer() {
    this.interviewStartTime = Date.now();
    const timerEl = this.floatingBox.querySelector('#sr-interview-timer-active');

    this.interviewTimerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.interviewStartTime) / 1000);
      if (timerEl) timerEl.textContent = Utils.formatTime(elapsed);

      // Send to avatar window
      this.sendToAvatarWindow('timer', Utils.formatTime(elapsed));
    }, 1000);
  }

  startCodeChangeDetection() {
    this.lastCheckedCode = '';
    this.lastCodeComment = Date.now();

    this.codeCheckInterval = setInterval(async () => {
      if (!this.interviewer?.isActive) return;
      if (this.interviewState === 'processing' || this.interviewState === 'speaking' || this.interviewState === 'grading') return;

      // Rate limit: don't comment on code more than once per 60 seconds
      if (Date.now() - this.lastCodeComment < 60000) return;

      const currentCode = this.extractCurrentCode();
      if (currentCode === this.lastCheckedCode) return;
      this.lastCheckedCode = currentCode;

      // Let the interviewer decide if it wants to comment
      const response = await this.interviewer.processCodeChange(currentCode);

      if (response) {
        this.lastCodeComment = Date.now();
        await this.handleInterviewerInterrupt(response);
      }
    }, 5000);
  }

  async handleInterviewerInterrupt(response) {
    // Stop recording if active
    if (this.audioManager?.isRecording) {
      await this.audioManager.stopRecording();
    }

    // Add to transcript and speak
    this.addToTranscript({ role: 'assistant', content: response });

    if (this.audioManager) {
      await this.interviewer.speakText(response);
    } else if (this.sileroVAD?.ready) {
      setTimeout(() => this.sileroVAD.start(), 500);
    }
  }

  extractCurrentCode() {
    // Monaco editor
    const monacoLines = document.querySelectorAll('.view-line');
    if (monacoLines.length > 0) {
      return Array.from(monacoLines).map(line => line.textContent).join('\n');
    }

    // Fallback to textarea
    const textarea = document.querySelector('textarea[name="code"]');
    if (textarea) return textarea.value;

    return '';
  }

  extractProblemData() {
    const descriptionEl = document.querySelector('[data-track-load="description_content"]') ||
                          document.querySelector('.elfjS');
    const description = descriptionEl?.textContent || '';

    return {
      slug: this.problemSlug,
      title: this.problemTitle || Utils.formatTitle(this.problemSlug),
      difficulty: this.problemDifficulty || 'Medium',
      description: description.substring(0, 3000),
      currentCode: this.extractCurrentCode()
    };
  }

  async endInterview() {
    if (!this.interviewer || !this.interviewer.isActive) {
      this.resetInterviewUI();
      return;
    }

    try {
      if (this.sileroVAD) this.sileroVAD.pause();
      if (this.audioManager?.isRecording) {
        await this.audioManager.stopRecording();
      }

      this.updateInterviewState('grading');

      const finalCode = this.extractCurrentCode();
      const session = await this.interviewer.endInterview(finalCode);

      // Save the session
      await LeetCodeStorage.saveInterviewSession(session);

      // Show results
      this.showInterviewResults(session);

      this.resetInterviewUI();

    } catch (error) {
      console.error('Error ending interview:', error);
      this.showNotification(`Error: ${error.message}`, 'error');
      this.resetInterviewUI();
    }
  }

  async triggerPavlok(data, settings) {
    if (!settings.pavlokApiToken) return;

    const { type, level } = data;
    const stimulusTypeMap = { 'beep': 'beep', 'vibrate': 'vibe', 'zap': 'zap' };
    const stimulusType = stimulusTypeMap[type] || 'beep';

    let intensity;
    if (type === 'zap') {
      const effectiveLevel = Math.min(level, settings.pavlokMaxZap || 3);
      const levelMultiplier = { 1: 1.0, 2: 1.25, 3: 1.5 };
      intensity = Math.round(50 * levelMultiplier[effectiveLevel]);
    } else if (type === 'vibrate') {
      intensity = 80;
    } else {
      intensity = 50;
    }

    intensity = Math.min(100, Math.max(1, intensity));
    console.log(`[Pavlok] Triggering ${stimulusType} at ${intensity}`);

    try {
      await fetch('https://api.pavlok.com/api/v5/stimulus/send', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${settings.pavlokApiToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          stimulus: {
            stimulusType,
            stimulusValue: intensity,
            reason: `Interview: ${type}${level > 1 ? `:${level}` : ''}`
          }
        })
      });
    } catch (error) {
      console.error('[Pavlok] Failed:', error);
    }
  }

  async openAvatarWindow() {
    try {
      // Create floating iframe overlay on the page
      if (this.avatarOverlay) return;

      // Create container
      this.avatarOverlay = document.createElement('div');
      this.avatarOverlay.id = 'lc-avatar-overlay';
      this.avatarOverlay.innerHTML = `
        <div class="avatar-header">
          <span class="avatar-title">Interviewer</span>
          <div class="avatar-controls">
            <button class="avatar-minimize" title="Minimize">−</button>
            <button class="avatar-close" title="Close">×</button>
          </div>
        </div>
        <iframe src="${chrome.runtime.getURL('avatar-window.html')}" frameborder="0"></iframe>
        <div class="avatar-resize-handle"></div>
      `;

      // Add styles
      const style = document.createElement('style');
      style.id = 'lc-avatar-overlay-styles';
      style.textContent = `
        #lc-avatar-overlay {
          position: fixed;
          top: 20px;
          right: 20px;
          width: 380px;
          height: 480px;
          min-width: 280px;
          min-height: 320px;
          background: #1a1a2e;
          border-radius: 12px;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
          z-index: 10001;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          border: 1px solid #2a2a3e;
        }
        #lc-avatar-overlay.minimized {
          height: 40px !important;
          min-height: 40px !important;
        }
        #lc-avatar-overlay.minimized iframe,
        #lc-avatar-overlay.minimized .avatar-resize-handle {
          display: none;
        }
        #lc-avatar-overlay .avatar-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 8px 12px;
          background: #141428;
          cursor: grab;
          user-select: none;
          flex-shrink: 0;
        }
        #lc-avatar-overlay .avatar-header:active {
          cursor: grabbing;
        }
        #lc-avatar-overlay .avatar-title {
          font-size: 13px;
          font-weight: 600;
          color: #e0e0e0;
        }
        #lc-avatar-overlay .avatar-controls {
          display: flex;
          gap: 6px;
        }
        #lc-avatar-overlay .avatar-controls button {
          width: 24px;
          height: 24px;
          border: none;
          border-radius: 6px;
          background: rgba(255,255,255,0.1);
          color: #a0a0a0;
          cursor: pointer;
          font-size: 16px;
          line-height: 1;
          transition: all 0.15s;
        }
        #lc-avatar-overlay .avatar-controls button:hover {
          background: rgba(255,255,255,0.2);
          color: white;
        }
        #lc-avatar-overlay .avatar-close:hover {
          background: #ef4444;
        }
        #lc-avatar-overlay iframe {
          flex: 1;
          width: 100%;
          border: none;
        }
        #lc-avatar-overlay .avatar-resize-handle {
          position: absolute;
          bottom: 0;
          right: 0;
          width: 20px;
          height: 20px;
          cursor: nwse-resize;
          background: linear-gradient(135deg, transparent 50%, rgba(255,255,255,0.1) 50%);
        }
      `;
      document.head.appendChild(style);
      document.body.appendChild(this.avatarOverlay);

      // Get elements
      const header = this.avatarOverlay.querySelector('.avatar-header');
      const minimizeBtn = this.avatarOverlay.querySelector('.avatar-minimize');
      const closeBtn = this.avatarOverlay.querySelector('.avatar-close');
      const resizeHandle = this.avatarOverlay.querySelector('.avatar-resize-handle');
      this.avatarIframe = this.avatarOverlay.querySelector('iframe');

      // Dragging
      let isDragging = false;
      let dragStartX, dragStartY, startTop, startRight;

      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return;
        isDragging = true;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        const rect = this.avatarOverlay.getBoundingClientRect();
        startTop = rect.top;
        startRight = window.innerWidth - rect.right;
        e.preventDefault();
      });

      document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        this.avatarOverlay.style.top = Math.max(0, startTop + dy) + 'px';
        this.avatarOverlay.style.right = Math.max(0, startRight - dx) + 'px';
      });

      document.addEventListener('mouseup', () => { isDragging = false; });

      // Resizing
      let isResizing = false;
      let resizeStartX, resizeStartY, startWidth, startHeight;

      resizeHandle.addEventListener('mousedown', (e) => {
        isResizing = true;
        resizeStartX = e.clientX;
        resizeStartY = e.clientY;
        startWidth = this.avatarOverlay.offsetWidth;
        startHeight = this.avatarOverlay.offsetHeight;
        e.preventDefault();
        e.stopPropagation();
      });

      document.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const dx = e.clientX - resizeStartX;
        const dy = e.clientY - resizeStartY;
        this.avatarOverlay.style.width = Math.max(280, startWidth + dx) + 'px';
        this.avatarOverlay.style.height = Math.max(320, startHeight + dy) + 'px';
      });

      document.addEventListener('mouseup', () => { isResizing = false; });

      // Minimize/Close
      minimizeBtn.addEventListener('click', () => {
        this.avatarOverlay.classList.toggle('minimized');
        minimizeBtn.textContent = this.avatarOverlay.classList.contains('minimized') ? '+' : '−';
      });

      closeBtn.addEventListener('click', () => {
        this.endInterview();
      });

      // Wait for iframe to load then clear transcript
      this.avatarIframe.addEventListener('load', () => {
        setTimeout(() => this.sendToAvatarWindow('clearTranscript', true), 300);
      });

    } catch (error) {
      console.error('[Interview] Failed to open avatar overlay:', error);
    }
  }

  async closeAvatarWindow() {
    if (this.avatarOverlay) {
      this.avatarOverlay.remove();
      this.avatarOverlay = null;
      this.avatarIframe = null;
    }
    const style = document.getElementById('lc-avatar-overlay-styles');
    if (style) style.remove();
  }

  sendToAvatarWindow(type, value) {
    if (!this.avatarIframe?.contentWindow) return;
    this.avatarIframe.contentWindow.postMessage({ type, value }, '*');
  }

  updateInterviewState(state) {
    this.interviewState = state;
    this.sendToAvatarWindow('speaking', state === 'speaking');
    this.sendToAvatarWindow('listening', state === 'recording');

    const statusEl = this.floatingBox?.querySelector('#sr-interview-status');
    if (!statusEl) return;

    statusEl.className = 'sr-interview-status';

    const stateLabels = {
      'idle': 'Ready',
      'starting': 'Starting...',
      'active': 'Listening',
      'recording': '🔴 Recording',
      'processing': 'Processing...',
      'speaking': '🔊 Speaking',
      'grading': 'Grading...',
      'completed': 'Completed'
    };

    statusEl.textContent = stateLabels[state] || state;
    if (state === 'recording') statusEl.classList.add('recording');
    if (state === 'speaking') statusEl.classList.add('speaking');
    if (state === 'processing') statusEl.classList.add('processing');
  }

  addToTranscript(msg) {
    if (!this.avatarIframe?.contentWindow) return;
    this.avatarIframe.contentWindow.postMessage({
      type: 'transcript',
      role: msg.role,
      text: msg.content
    }, '*');
  }

  showInterviewResults(session) {
    const grade = session.grade;
    if (!grade) return;

    const verdict = grade.verdict || 'UNKNOWN';
    const score = grade.overallScore?.toFixed(1) || '?';

    let message = `Interview Complete!\n\nVerdict: ${verdict}\nScore: ${score}/10`;

    if (grade.suggestions?.length > 0) {
      message += `\n\nFeedback:\n• ${grade.suggestions.slice(0, 3).join('\n• ')}`;
    }

    alert(message);
  }

  resetInterviewUI() {
    // Stop timers and intervals
    if (this.interviewTimerInterval) {
      clearInterval(this.interviewTimerInterval);
      this.interviewTimerInterval = null;
    }
    if (this.codeCheckInterval) {
      clearInterval(this.codeCheckInterval);
      this.codeCheckInterval = null;
    }
    clearTimeout(this.recordingTimeout);

    // Clean up VAD
    if (this.sileroVAD) {
      this.sileroVAD.destroy();
      this.sileroVAD = null;
    }

    // Remove PTT handlers
    if (this.pttKeyDownHandler) {
      document.removeEventListener('keydown', this.pttKeyDownHandler);
      this.pttKeyDownHandler = null;
    }
    if (this.pttKeyUpHandler) {
      document.removeEventListener('keyup', this.pttKeyUpHandler);
      this.pttKeyUpHandler = null;
    }

    // Close avatar window
    this.closeAvatarWindow();

    // Reset audio
    if (this.audioManager) {
      this.audioManager.cleanup?.();
      this.audioManager = null;
    }

    // Reset interviewer
    this.interviewer = null;
    this.interviewState = 'idle';
    this.lastCode = '';

    // Update UI
    const idleSection = this.floatingBox?.querySelector('#sr-interview-idle');
    const activeSection = this.floatingBox?.querySelector('#sr-interview-active');
    if (idleSection) idleSection.style.display = 'flex';
    if (activeSection) activeSection.style.display = 'none';

    this.checkApiKeys();
  }

  showNotification(message, type = 'success') {
    const existing = document.querySelector('.sr-notification');
    if (existing) existing.remove();

    const notification = document.createElement('div');
    notification.className = `sr-notification ${type}`;
    notification.textContent = message;
    document.body.appendChild(notification);

    setTimeout(() => notification.remove(), 4000);
  }
}

// Initialize
new LeetCodeInterviewer();
