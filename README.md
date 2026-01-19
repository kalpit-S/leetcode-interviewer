# LeetCode AI Interviewer

**A 3D avatar that conducts mock coding interviews while you solve LeetCode problems. It won't help you.**

Unlike tutoring tools, this interviewer is cold, professional, and deliberately unhelpful. It watches you code, asks probing questions, and stays silent when you're struggling. Optional Pavlok integration adds physical stakes.

**~$0.20 per interview** (varies by model and length).

## Features

### Real-Time Code Awareness
The interviewer watches your code **line by line** as you type:
- Notices bugs but won't point them out
- Asks probing questions about your approach mid-implementation
- Reacts naturally: "Hmm, are you sure about that?" or just silence
- Follows up on decisions you make in real-time

### Pavlok Integration (Optional)
Real interview pressure through physical feedback:
- `[vibrate]` - Warning for extended silence or "I don't know"
- `[zap:1]` - Bugs, wrong complexity analysis
- `[zap:2]` - Repeated mistakes
- `[zap:3]` - Asking for the answer

If you're practicing alone, it doesn't matter. If you get shocked when you mess up, you lock in.

### End-of-Interview Review
Comprehensive grading covering:
- What bugs you had and where
- Time/space complexity analysis
- Follow-up questions ("What if the input was streaming?")
- Edge case drilling
- Overall hire/no-hire verdict

### 3D Avatar Overlay
- Draggable, resizable interviewer floats on top of LeetCode
- Voice conversation with VAD or push-to-talk
- Barge-in support - interrupt mid-sentence
- Expressions: nods, thinking, skeptical, unimpressed

## Setup

> **Note:** GitHub distribution only, not on Chrome Web Store.

### 1. Install
```bash
git clone https://github.com/kalpit-S/leetcode-interviewer.git
cd leetcode-interviewer
npm install
```

Load in Chrome:
1. Go to `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked" and select the folder

### 2. Configure API Keys
Click the extension icon → Settings:
- **OpenRouter API Key** ([Get key](https://openrouter.ai/keys))
- **LLM Model** - Any OpenRouter model ID
- **Groq API Key** - For Whisper transcription ([Get key](https://console.groq.com/keys))
- **Inworld AI API Key** - For TTS voice ([Get key](https://studio.inworld.ai/))

### 3. Add a VRM Avatar
Place a `.vrm` file at `avatar/model.vrm`.

### 4. (Optional) Generate Audio Clips
For instant "mm-hm" / "okay" acknowledgments without TTS latency:
```bash
INWORLD_API_KEY=your_key node generate-clips.js
```

## Usage

1. Go to any LeetCode problem
2. Click **Start Interview** in the floating panel
3. Allow microphone access
4. The avatar appears - drag it anywhere

### Controls
| Key | Action |
|-----|--------|
| ` (backtick) | Push-to-talk / hold to extend |

### Tips
- Think out loud - silence gets noticed
- Don't ask for help - you'll regret it

## How It Works

- **OpenRouter** - LLM responses (you choose the model)
- **Groq Whisper** - Fast speech-to-text
- **Silero VAD** - Voice activity detection
- **Three.js + VRM** - Avatar rendering
- **Inworld AI** - Text-to-speech

## Privacy

- All data stored locally in Chrome storage
- API calls only to services you configure
- No tracking or analytics
- Export/import your data from Settings

## Why?

Mock interviews with friends are awkward. LeetCode premium is just timed problems. Real interview pressure comes from someone watching you struggle and not helping. This recreates that - and if you add a Pavlok, you'll actually feel it.

## License

MIT
