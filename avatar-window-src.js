import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';

class AvatarManager {
  constructor() {
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.vrm = null;
    this.clock = new THREE.Clock();
    this.isSpeaking = false;
    this.isListening = false;
    this.mouthOpenness = 0;

    // Listening animation
    this.listeningNodPhase = 0;
    this.lastListeningNod = 0;

    // Triggered expression (from model)
    this.triggeredExpression = null;
    this.triggeredExpressionTime = 0;
    this.triggeredExpressionDuration = 2.5; // How long triggered expressions last

    // Natural animation timers
    this.time = 0;
    this.nextBlinkTime = 3 + Math.random() * 4;
    this.nextExpressionChange = 5 + Math.random() * 10;
    this.currentExpression = 'neutral';

    // Smooth head movement
    this.headTargetX = 0;
    this.headTargetY = 0;
    this.headCurrentX = 0;
    this.headCurrentY = 0;
    this.nextHeadMove = 2 + Math.random() * 3;

    // Eye movement
    this.eyeTargetX = 0;
    this.eyeTargetY = 0;
    this.eyeCurrentX = 0;
    this.eyeCurrentY = 0;
    this.nextEyeMove = 0.5 + Math.random() * 2;

    // Breathing
    this.breathPhase = 0;

    // Speaking dynamics
    this.speakingNodPhase = 0;

    // Nod cooldown (prevent rapid repeated nods)
    this.lastNodTime = 0;
    this.nodCooldown = 0.8; // seconds between nods
    this.isNodding = false; // Flag to prevent animation conflicts
  }

  async init() {
    // Create scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1a2e);

    // Camera setup
    const container = document.getElementById('canvas-container');
    const aspect = container.clientWidth / container.clientHeight;
    this.camera = new THREE.PerspectiveCamera(20, aspect, 0.1, 20);
    this.camera.position.set(0, 1.6, 2.2);
    this.camera.lookAt(0, 1.5, 0);

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(1, 1, 1);
    this.scene.add(directionalLight);

    const fillLight = new THREE.DirectionalLight(0x9090ff, 0.3);
    fillLight.position.set(-1, -0.5, 1);
    this.scene.add(fillLight);

    // Handle resize
    window.addEventListener('resize', () => this.onResize());

    // Load VRM model
    await this.loadVRM();

    // Hide loading indicator
    document.getElementById('loading').style.display = 'none';

    // Start render loop
    this.animate();

    // Listen for messages
    this.setupMessageListener();
  }

  async loadVRM() {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    const modelUrl = chrome.runtime.getURL('avatar/model.vrm');

    try {
      const gltf = await loader.loadAsync(modelUrl);
      this.vrm = gltf.userData.vrm;

      if (this.vrm) {
        // Rotate to face camera
        this.vrm.scene.rotation.y = Math.PI;
        this.scene.add(this.vrm.scene);

        // Set natural arm pose (bring arms down from T-pose)
        this.setNaturalArmPose();

        console.log('[Avatar] VRM loaded successfully');
      } else {
        throw new Error('VRM not found in file');
      }
    } catch (error) {
      console.error('[Avatar] Failed to load VRM:', error);
      document.getElementById('loading').textContent = 'Failed: ' + error.message;
    }
  }

  onResize() {
    const container = document.getElementById('canvas-container');
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  // Helper to get bone node (handles different VRM versions)
  getBone(name) {
    if (!this.vrm?.humanoid) return null;

    // Try normalized human bones (three-vrm v3)
    const normalizedBones = this.vrm.humanoid._normalizedHumanBones?.humanBones;
    if (normalizedBones?.[name]?.node) {
      return normalizedBones[name].node;
    }

    // Try raw human bones
    const rawBones = this.vrm.humanoid._rawHumanBones?.humanBones;
    if (rawBones?.[name]?.node) {
      return rawBones[name].node;
    }

    // Fall back to method API
    if (typeof this.vrm.humanoid.getNormalizedBoneNode === 'function') {
      return this.vrm.humanoid.getNormalizedBoneNode(name);
    }
    if (typeof this.vrm.humanoid.getRawBoneNode === 'function') {
      return this.vrm.humanoid.getRawBoneNode(name);
    }

    return null;
  }

  // Set natural arm pose (arms down, slightly bent)
  setNaturalArmPose() {
    const leftUpperArm = this.getBone('leftUpperArm');
    const rightUpperArm = this.getBone('rightUpperArm');
    const leftLowerArm = this.getBone('leftLowerArm');
    const rightLowerArm = this.getBone('rightLowerArm');

    // Bring arms down from T-pose
    if (leftUpperArm) {
      leftUpperArm.rotation.z = 1.1; // Rotate down
      leftUpperArm.rotation.x = 0.1; // Slightly forward
    }
    if (rightUpperArm) {
      rightUpperArm.rotation.z = -1.1; // Rotate down (opposite direction)
      rightUpperArm.rotation.x = 0.1;
    }

    // Bend elbows slightly
    if (leftLowerArm) {
      leftLowerArm.rotation.y = -0.3;
    }
    if (rightLowerArm) {
      rightLowerArm.rotation.y = 0.3;
    }
  }

  // Subtle arm movement
  updateArmMovement(delta) {
    if (!this.vrm?.humanoid) return;

    const leftUpperArm = this.getBone('leftUpperArm');
    const rightUpperArm = this.getBone('rightUpperArm');

    // Very subtle arm sway
    const sway = Math.sin(this.time * 0.5) * 0.02;

    if (leftUpperArm) {
      leftUpperArm.rotation.x = 0.1 + sway;
    }
    if (rightUpperArm) {
      rightUpperArm.rotation.x = 0.1 - sway;
    }
  }

  // Subtle shoulder movement
  updateShoulders(delta) {
    if (!this.vrm?.humanoid) return;

    const leftShoulder = this.getBone('leftShoulder');
    const rightShoulder = this.getBone('rightShoulder');

    // Subtle shoulder movement synced with breathing
    const breathOffset = Math.sin(this.breathPhase) * 0.015;

    if (leftShoulder) {
      leftShoulder.rotation.z = breathOffset;
    }
    if (rightShoulder) {
      rightShoulder.rotation.z = -breathOffset;
    }
  }

  animate() {
    requestAnimationFrame(() => this.animate());

    const delta = this.clock.getDelta();
    this.time += delta;

    if (this.vrm) {
      try {
        this.vrm.update(delta);
        this.updateBlink(delta);
        this.updateEyeMovement(delta);
        this.updateHeadMovement(delta);
        this.updateBreathing(delta);
        this.updateExpressions(delta);
        this.updateMouthForSpeech(delta);
        this.updateBodySway(delta);
        this.updateArmMovement(delta);
        this.updateShoulders(delta);
        this.updateListening(delta);
        this.updateTriggeredExpression(delta);
      } catch (e) {
        console.error('[Avatar] Animation error:', e);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  // Natural blinking - 3-7 seconds between blinks
  updateBlink(delta) {
    if (!this.vrm?.expressionManager) return;

    if (this.time >= this.nextBlinkTime) {
      this.doBlink();

      // Occasional double blink (20% chance)
      if (Math.random() < 0.2) {
        setTimeout(() => this.doBlink(), 150);
      }

      this.nextBlinkTime = this.time + 3 + Math.random() * 4;
    }
  }

  doBlink() {
    if (!this.vrm?.expressionManager) return;

    const blinkDuration = 0.12;
    let elapsed = 0;

    const blinkInterval = setInterval(() => {
      elapsed += 0.016;
      const t = elapsed / blinkDuration;

      if (t < 0.4) {
        this.vrm.expressionManager.setValue('blink', t * 2.5);
      } else if (t < 1) {
        this.vrm.expressionManager.setValue('blink', 1 - (t - 0.4) * 1.67);
      } else {
        this.vrm.expressionManager.setValue('blink', 0);
        clearInterval(blinkInterval);
      }
    }, 16);
  }

  // Eye movement - eyes move more frequently than head
  updateEyeMovement(delta) {
    if (!this.vrm?.expressionManager) return;

    if (this.time >= this.nextEyeMove) {
      // Look around subtly
      this.eyeTargetX = (Math.random() - 0.5) * 0.6;
      this.eyeTargetY = (Math.random() - 0.5) * 0.4;
      this.nextEyeMove = this.time + 0.5 + Math.random() * 2;
    }

    // Smooth interpolation
    const lerpSpeed = 8 * delta;
    this.eyeCurrentX += (this.eyeTargetX - this.eyeCurrentX) * lerpSpeed;
    this.eyeCurrentY += (this.eyeTargetY - this.eyeCurrentY) * lerpSpeed;

    // Apply via lookLeft/lookRight and lookUp/lookDown expressions
    if (this.eyeCurrentX > 0) {
      this.vrm.expressionManager.setValue('lookRight', this.eyeCurrentX);
      this.vrm.expressionManager.setValue('lookLeft', 0);
    } else {
      this.vrm.expressionManager.setValue('lookLeft', -this.eyeCurrentX);
      this.vrm.expressionManager.setValue('lookRight', 0);
    }

    if (this.eyeCurrentY > 0) {
      this.vrm.expressionManager.setValue('lookUp', this.eyeCurrentY);
      this.vrm.expressionManager.setValue('lookDown', 0);
    } else {
      this.vrm.expressionManager.setValue('lookDown', -this.eyeCurrentY);
      this.vrm.expressionManager.setValue('lookUp', 0);
    }
  }

  // Natural head movement
  updateHeadMovement(delta) {
    if (!this.vrm?.humanoid) return;

    if (this.time >= this.nextHeadMove) {
      this.headTargetY = (Math.random() - 0.5) * 0.15;
      this.headTargetX = (Math.random() - 0.5) * 0.08;

      // Occasional nod when not speaking
      if (!this.isSpeaking && Math.random() < 0.3) {
        this.doNod();
      }

      this.nextHeadMove = this.time + 2 + Math.random() * 4;
    }

    const lerpSpeed = 2 * delta;
    this.headCurrentX += (this.headTargetX - this.headCurrentX) * lerpSpeed;
    this.headCurrentY += (this.headTargetY - this.headCurrentY) * lerpSpeed;

    // Don't override head rotation during nod animation
    if (this.isNodding) return;

    const head = this.getBone('head');
    const neck = this.getBone('neck');

    if (head) {
      head.rotation.x = this.headCurrentX;
      head.rotation.y = this.headCurrentY * 0.6;
      head.rotation.z = Math.sin(this.time * 0.3) * 0.01;
    }

    if (neck) {
      neck.rotation.y = this.headCurrentY * 0.4;
    }
  }

  doNod() {
    // Cooldown check to prevent rapid repeated nods
    if (this.time - this.lastNodTime < this.nodCooldown) return;
    if (this.isNodding) return;

    this.lastNodTime = this.time;
    this.isNodding = true;

    const head = this.getBone('head');
    if (!head) return;

    const startX = this.headCurrentX;
    let elapsed = 0;
    const nodDuration = 0.4;

    const nodInterval = setInterval(() => {
      elapsed += 0.016;
      const t = elapsed / nodDuration;

      if (t < 1) {
        head.rotation.x = startX + Math.sin(t * Math.PI) * 0.1;
      } else {
        head.rotation.x = startX;
        this.isNodding = false;
        clearInterval(nodInterval);
      }
    }, 16);
  }

  // Subtle breathing
  updateBreathing(delta) {
    if (!this.vrm?.humanoid) return;

    this.breathPhase += delta * 0.8;

    const chest = this.getBone('chest');
    const spine = this.getBone('spine');

    const breathAmount = Math.sin(this.breathPhase) * 0.01;

    if (chest) {
      chest.rotation.x = breathAmount;
    }
    if (spine) {
      spine.rotation.x = breathAmount * 0.5;
    }
  }

  // Subtle body sway
  updateBodySway(delta) {
    if (!this.vrm?.humanoid) return;

    const hips = this.getBone('hips');

    if (hips) {
      hips.rotation.z = Math.sin(this.time * 0.4) * 0.008;
    }
  }

  // Occasional expression changes
  updateExpressions(delta) {
    if (!this.vrm?.expressionManager) return;

    if (this.time >= this.nextExpressionChange) {
      const expressions = ['neutral', 'happy', 'relaxed'];
      const newExpression = expressions[Math.floor(Math.random() * expressions.length)];
      this.transitionExpression(newExpression);
      this.nextExpressionChange = this.time + 8 + Math.random() * 15;
    }
  }

  transitionExpression(targetExpression) {
    if (!this.vrm?.expressionManager) return;

    // Reset current expression
    if (this.currentExpression !== 'neutral') {
      this.vrm.expressionManager.setValue(this.currentExpression, 0);
    }

    // Set new expression (subtle intensity)
    if (targetExpression !== 'neutral') {
      this.vrm.expressionManager.setValue(targetExpression, 0.3);
    }

    this.currentExpression = targetExpression;
  }

  updateMouthForSpeech(delta) {
    if (!this.vrm?.expressionManager) return;

    if (this.isSpeaking) {
      // Mouth animation
      const base = 0.25;
      const variation = Math.sin(Date.now() * 0.012) * 0.15 +
                       Math.sin(Date.now() * 0.019) * 0.1 +
                       Math.random() * 0.05;
      this.mouthOpenness = base + variation;

      if (Math.random() < 0.02) {
        this.mouthOpenness = 0.5 + Math.random() * 0.2;
      }

      // Subtle head nods while speaking (for emphasis, only if not in a nod animation)
      this.speakingNodPhase += delta * 3;
      if (!this.isNodding) {
        const head = this.getBone('head');
        if (head) {
          head.rotation.x = this.headCurrentX + Math.sin(this.speakingNodPhase) * 0.02;
        }
      }

      // Occasional eyebrow raise while speaking
      const browRaise = Math.sin(Date.now() * 0.003) * 0.15 + 0.1;
      this.vrm.expressionManager.setValue('surprised', browRaise * 0.3);

    } else {
      // Close mouth quickly when not speaking (faster decay)
      this.mouthOpenness = Math.max(0, this.mouthOpenness - delta * 20);
      this.vrm.expressionManager.setValue('surprised', 0);
    }

    this.vrm.expressionManager.setValue('aa', this.mouthOpenness);

    if (this.isSpeaking) {
      this.vrm.expressionManager.setValue('oh', Math.sin(Date.now() * 0.008) * 0.15 + 0.1);
    } else {
      // Close 'oh' mouth shape too
      const currentOh = this.vrm.expressionManager.getValue('oh') || 0;
      this.vrm.expressionManager.setValue('oh', Math.max(0, currentOh - delta * 12));
    }
  }

  // Listening animation - subtle acknowledgment while user speaks
  updateListening(delta) {
    if (!this.isListening || !this.vrm?.humanoid) return;

    const head = this.getBone('head');
    if (!head) return;

    // Periodic gentle nods while listening
    this.listeningNodPhase += delta;

    // Nod every 4-7 seconds while listening (was 1.5-2.5 - way too frequent)
    if (this.listeningNodPhase - this.lastListeningNod > 4 + Math.random() * 3) {
      this.lastListeningNod = this.listeningNodPhase;
      this.doListeningNod();
    }

    // Very slight attentive lean (only if not nodding)
    if (!this.isNodding) {
      const lean = Math.sin(this.listeningNodPhase * 0.3) * 0.01; // Slower, smaller
      head.rotation.x = this.headCurrentX + lean;
    }
  }

  doListeningNod() {
    if (this.isNodding) return;
    this.isNodding = true;

    const head = this.getBone('head');
    if (!head) {
      this.isNodding = false;
      return;
    }

    const startX = head.rotation.x;
    let elapsed = 0;
    const nodDuration = 0.4; // Slower nod (was 0.3)

    const nodInterval = setInterval(() => {
      elapsed += 0.016;
      const t = elapsed / nodDuration;

      if (t < 1) {
        // Gentle down-up nod (smaller amplitude)
        head.rotation.x = startX + Math.sin(t * Math.PI) * 0.04; // Was 0.08
      } else {
        this.isNodding = false;
        clearInterval(nodInterval);
      }
    }, 16);
  }

  // Expression presets that the model can trigger
  triggerExpression(expressionName) {
    console.log('[Avatar] Triggering expression:', expressionName);
    this.triggeredExpression = expressionName;
    this.triggeredExpressionTime = this.time;

    // Apply the expression immediately
    this.applyTriggeredExpression(expressionName);
  }

  applyTriggeredExpression(expressionName) {
    if (!this.vrm?.expressionManager) return;

    // Reset previous expressions
    this.vrm.expressionManager.setValue('happy', 0);
    this.vrm.expressionManager.setValue('sad', 0);
    this.vrm.expressionManager.setValue('angry', 0);
    this.vrm.expressionManager.setValue('surprised', 0);
    this.vrm.expressionManager.setValue('relaxed', 0);

    switch (expressionName) {
      case 'nod':
        // Just do a nod, no expression change
        this.doNod();
        break;

      case 'thinking':
        // Look up slightly, relaxed expression
        this.vrm.expressionManager.setValue('relaxed', 0.3);
        this.eyeTargetY = 0.3;
        this.headTargetX = -0.05;
        this.headTargetY = 0.1;
        break;

      case 'skeptical':
        // Slight squint (use surprised inversely), head tilt
        this.vrm.expressionManager.setValue('relaxed', 0.2);
        this.headTargetY = 0.1;
        this.headTargetX = 0.03;
        // Asymmetric eye
        this.vrm.expressionManager.setValue('blinkLeft', 0.3);
        setTimeout(() => {
          if (this.triggeredExpression === 'skeptical') {
            this.vrm.expressionManager.setValue('blinkLeft', 0);
          }
        }, 500);
        break;

      case 'impressed':
        this.vrm.expressionManager.setValue('surprised', 0.4);
        this.vrm.expressionManager.setValue('happy', 0.3);
        this.eyeTargetY = 0.1;
        this.doNod();
        break;

      case 'smile':
        this.vrm.expressionManager.setValue('happy', 0.5);
        break;

      case 'serious':
        this.vrm.expressionManager.setValue('relaxed', 0.1);
        this.headTargetX = 0.02;
        // Slight furrow (narrowed eyes)
        this.vrm.expressionManager.setValue('blink', 0.15);
        setTimeout(() => {
          if (this.triggeredExpression === 'serious') {
            this.vrm.expressionManager.setValue('blink', 0);
          }
        }, 300);
        break;

      case 'confused':
        this.vrm.expressionManager.setValue('surprised', 0.3);
        this.headTargetY = 0.15;
        this.headTargetX = -0.03;
        break;

      case 'neutral':
      default:
        // Just reset, which we already did above
        break;
    }
  }

  // Update triggered expression (fade out over time)
  updateTriggeredExpression(delta) {
    if (!this.triggeredExpression) return;
    if (!this.vrm?.expressionManager) return;

    const elapsed = this.time - this.triggeredExpressionTime;

    // After duration, fade back to neutral
    if (elapsed > this.triggeredExpressionDuration) {
      // Reset all expression values to neutral
      this.vrm.expressionManager.setValue('happy', 0);
      this.vrm.expressionManager.setValue('sad', 0);
      this.vrm.expressionManager.setValue('angry', 0);
      this.vrm.expressionManager.setValue('surprised', 0);
      this.vrm.expressionManager.setValue('relaxed', 0);
      this.vrm.expressionManager.setValue('blinkLeft', 0);

      // Force mouth closed
      this.vrm.expressionManager.setValue('aa', 0);
      this.vrm.expressionManager.setValue('oh', 0);
      this.mouthOpenness = 0;

      // Reset head position targets to neutral range
      this.headTargetX = (Math.random() - 0.5) * 0.05;
      this.headTargetY = (Math.random() - 0.5) * 0.1;

      this.triggeredExpression = null;
      console.log('[Avatar] Expression reset to neutral');
    }
  }

  setSpeaking(speaking) {
    this.isSpeaking = speaking;

    const indicator = document.getElementById('speaking-indicator');
    const statusText = document.getElementById('status-text');

    if (speaking) {
      indicator.classList.add('speaking');
      statusText.textContent = 'Speaking...';
    } else {
      indicator.classList.remove('speaking');
      statusText.textContent = 'Listening';
    }
  }

  setListening(listening) {
    this.isListening = listening;

    const statusText = document.getElementById('status-text');

    if (listening) {
      statusText.textContent = 'Listening...';
      this.listeningNodPhase = 0;
      this.lastListeningNod = 0;
    }
  }

  setTimer(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    document.getElementById('timer').textContent =
      `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  setupMessageListener() {
    // Handle messages from postMessage (iframe mode) and chrome.runtime (popup mode)
    const handleMessage = (message) => {
      console.log('[Avatar] Received message:', message);

      switch (message.type) {
        case 'speaking':
          this.setSpeaking(message.value);
          break;
        case 'listening':
          this.setListening(message.value);
          break;
        case 'expression':
          this.triggerExpression(message.value);
          break;
        case 'timer':
          this.setTimer(message.value);
          break;
        case 'status':
          document.getElementById('status-text').textContent = message.value;
          break;
        case 'transcript':
          this.addTranscriptEntry(message.role, message.text);
          break;
        case 'clearTranscript':
          document.getElementById('transcript').innerHTML = '';
          break;
      }
    };

    // Listen for postMessage (from parent iframe)
    window.addEventListener('message', (event) => {
      if (event.data && event.data.type) {
        handleMessage(event.data);
      }
    });

    // Also listen for chrome.runtime messages (popup mode fallback)
    if (chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        handleMessage(message);
      });
    }
  }

  addTranscriptEntry(role, text) {
    const transcript = document.getElementById('transcript');
    const entry = document.createElement('div');
    entry.className = `transcript-entry ${role === 'assistant' ? 'interviewer' : 'user'}`;

    const roleLabel = document.createElement('div');
    roleLabel.className = 'transcript-role';
    roleLabel.textContent = role === 'assistant' ? 'Interviewer' : 'You';

    // Convert Pavlok tags to emojis
    let displayText = text
      .replace(/\[zap(?::\d+)?\]/gi, '⚡')
      .replace(/\[vibrate\]/gi, '📳')
      .replace(/\[beep\]/gi, '🔔');

    const content = document.createElement('div');
    content.textContent = displayText;

    entry.appendChild(roleLabel);
    entry.appendChild(content);
    transcript.appendChild(entry);

    // Scroll to bottom
    const container = document.getElementById('transcript-container');
    container.scrollTop = container.scrollHeight;
  }
}

// Initialize
const avatarManager = new AvatarManager();
avatarManager.init().catch(console.error);
