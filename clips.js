// Pre-recorded audio clips for instant playback (no TTS latency)
// Run `node generate-clips.js` to populate this file
// Uses Inworld AI TTS (Luna voice) - same voice as live TTS

const AUDIO_CLIPS = {
  // Clips will be generated here as base64 strings
  // Example: mmhm: "UklGRk4AAABXQVZFZm10IBAAAA..."
};

// Export for use in content script
if (typeof window !== 'undefined') {
  window.AUDIO_CLIPS = AUDIO_CLIPS;
}
