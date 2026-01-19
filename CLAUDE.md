# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Chrome extension (Manifest V3) that provides an AI mock interviewer for LeetCode problems. The interviewer watches you code in real-time, asks questions, and provides FAANG-style grading.

## Development

**No build step required for most changes** - vanilla JS loaded directly by Chrome.

**Avatar bundle (only rebuild when avatar-window-src.js changes):**
```bash
npm install
npm run bundle
```

**Load in Chrome:**
1. Go to `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked" and select the repo folder
4. After changes, click the refresh icon on the extension card

## Architecture

### Content Script Loading (manifest.json)

On LeetCode problem pages (`leetcode.com/problems/*`):
utils.js → storage.js → audio.js → silero-vad.js → clips.js → interviewer.js → content.js

### Core Classes

- **`LeetCodeInterviewer`** (content.js): Main UI controller. Creates floating panel, manages interview lifecycle.
- **`LeetCodeStorage`** (storage.js): Chrome storage wrapper for settings and interview history.
- **`VirtualInterviewer`** (interviewer.js): Orchestrates interviews. Calls Gemini via OpenRouter, Whisper via Groq.
- **`AudioManager`** (audio.js): Recording, TTS playback, barge-in support.
- **`SileroVAD`** (silero-vad.js): Voice activity detection using ONNX model.

### Background Service Worker

`background.js`: Opens settings/avatar windows, relays messages between content scripts and avatar.

### Avatar System

- `avatar-window.html`: Popup window hosting 3D interviewer
- `avatar-window-src.js`: Three.js + @pixiv/three-vrm source
- `avatar-window.js`: Bundled output

### Data Storage Keys

- `interviewer_settings`: API keys, Pavlok config, timer settings
- `interview_sessions`: Interview history with grades
- `weakness_profile`: Aggregated performance by category

## API Integrations

- **OpenRouter** (Gemini 2.5 Flash): LLM for interviewer responses
- **Groq** (Whisper): Speech-to-text
- **Inworld AI** (optional): TTS voice
- **Pavlok** (optional): Physical feedback device
