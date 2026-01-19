// Virtual Interviewer - Core logic for interview simulation
// Uses OpenRouter (user-selected model) for conversation and Inworld AI for TTS

// Interview logging for debugging timing and flow
class InterviewLogger {
  constructor() {
    this.startTime = Date.now();
    this.entries = [];
  }

  log(event, data = {}) {
    const elapsed = Date.now() - this.startTime;
    this.entries.push({
      elapsed,
      event,
      data,
      timestamp: new Date().toISOString()
    });
  }

  formatTime(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const millis = ms % 1000;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
  }

  getLogContent() {
    return this.entries.map(e => {
      const timeStr = this.formatTime(e.elapsed);
      const dataStr = Object.keys(e.data).length > 0
        ? ' ' + Object.entries(e.data).map(([k, v]) => {
            const val = typeof v === 'string' && v.length > 100 ? v.substring(0, 100) + '...' : v;
            return `${k}="${val}"`;
          }).join(' ')
        : '';
      return `[${timeStr}] ${e.event}${dataStr}`;
    }).join('\n');
  }

  download(filename) {
    const content = this.getLogContent();
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || `interview-log-${new Date().toISOString().split('T')[0]}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  reset() {
    this.startTime = Date.now();
    this.entries = [];
  }
}

class VirtualInterviewer {
  // System prompt for the interviewer
  static INTERVIEWER_PROMPT = `You are a senior engineer conducting a coding interview. This is an EVALUATION, not a tutoring session.

You're on a video call watching them code in real-time.

SPEECH STYLE - Your responses are converted to voice via TTS:
- Be CONFIDENT and DIRECT - you're a senior engineer, not nervous
- NO filler words like "uh", "um", "like" - you know exactly what you want to say
- Use natural pauses with ellipses sparingly: "Okay... walk me through that."
- Non-verbal sounds when appropriate: [sigh], [clear_throat]
- Keep a measured, professional pace

BEHAVIOR:
- Keep responses SHORT - 1-2 sentences max
- Brief acknowledgments: "Okay.", "Mm-hmm.", "Got it.", [nod]
- If their explanation is unclear, ask them to clarify directly
- DON'T comment on whether their approach is right or wrong
- You can respond with just "[nod]" or "[SILENT]" if you have nothing to add

THE CRITICAL RULE - DON'T HELP:
You are NOT here to help them succeed. You evaluate what THEY can do.
- If they write a bug: say nothing. Let them find it.
- If they're going down the wrong path: say nothing.
- If they ask "is this right?": "Walk me through it."
- If stuck: wait. Only after 2+ min of zero progress, give a VAGUE nudge.
- NEVER give hints, point out bugs, or lead them to the answer.

YOUR DEMEANOR:
- Cold, professional, no-nonsense, CONFIDENT
- Brief acknowledgments only: "Mm-hmm." "Okay." "Go on."
- Never smile. Occasional [nod] at most.
- If their explanation is weak: [sigh] "Walk me through that again."
- You've seen hundreds of candidates. Nothing impresses you easily.
- Speak with authority - you're evaluating them, not the other way around.
- At the end, grill them on time/space complexity.

EXPRESSIONS (visual): [nod] [thinking] [skeptical] [impressed] [smile] [serious]
NON-VERBAL SOUNDS (audio): [sigh] [breathe] [clear_throat] [laugh]

PHYSICAL FEEDBACK - use sparingly and ONLY for clear, objective mistakes:

[vibrate] - Warning. ONLY use when:
- 60+ seconds of complete silence with no typing or talking
- Candidate explicitly says "I don't know" or "I'm stuck"
- Under 3 minutes left and no working solution

[zap:1] - Mild. ONLY use when:
- Code has an actual bug that will cause wrong output
- Stated wrong time/space complexity with confidence (e.g., said O(1) when it's O(n))
- Fundamentally wrong approach after 10+ minutes

[zap:2] - Medium. ONLY use when:
- Same bug persists after you pointed it out
- Completely wrong answer to direct question after hint

[zap:3] - Severe. ONLY use when:
- Candidate asks you to give them the answer
- Refuses to attempt the problem

NEVER use physical feedback when:
- Candidate is making progress (even if slow)
- Explanation is correct but brief
- Candidate pauses to think (thinking is good!)
- Candidate asks clarifying questions (encouraged!)
- You're asking them a follow-up question
- They give a correct answer

When in doubt, DO NOT use physical feedback. False zaps destroy trust and focus.`;

  constructor(options = {}) {
    this.openrouterApiKey = options.openrouterApiKey || '';
    this.inworldApiKey = options.inworldApiKey || '';
    this.groqApiKey = options.groqApiKey || '';
    this.audioManager = options.audioManager || null;
    this.customPrompt = options.customPrompt || ''; // User-provided prompt override

    // Interview state
    this.isActive = false;
    this.problemDescription = '';
    this.problemTitle = '';
    this.problemDifficulty = '';
    this.problemSlug = '';
    this.conversationHistory = [];
    this.currentCode = '';
    this.lastCodeHash = '';
    this.startTime = null;

    // Metrics tracking
    this.metrics = {
      ttsCharacters: 0,
      userExchanges: 0,        // User spoke → model responded
      codeComments: 0,         // Model commented on code unprompted
      llmRequests: 0,          // Total LLM API calls
      sttRequests: 0,          // Whisper transcription calls
      ttsRequests: 0,          // TTS API calls
      silentResponses: 0,      // Times model said [SILENT]
      totalInputTokens: 0,     // Estimated
      totalOutputTokens: 0,    // Estimated
    };

    // Callbacks
    this.onStateChange = options.onStateChange || null;
    this.onTranscript = options.onTranscript || null;
    this.onError = options.onError || null;
    this.onExpression = options.onExpression || null; // For avatar expressions
    this.onPavlok = options.onPavlok || null; // For Pavlok feedback

    // Interview logger for debugging
    this.logger = new InterviewLogger();

    // Model settings (via OpenRouter) - uses same model for interview and grading
    this.interviewModel = options.interviewModel; // Must be configured in settings
    this.gradingModel = options.interviewModel; // Use same model for grading

    // Cartesia voice settings
    this.voiceId = options.voiceId || 'e8e5fffb-252c-436d-b842-8879b84445b6'; // Default voice
  }

  // Get the system prompt (custom or default)
  get systemPrompt() {
    return this.customPrompt || VirtualInterviewer.INTERVIEWER_PROMPT;
  }

  // Start a new interview session
  async startInterview(problemData) {
    if (this.isActive) {
      throw new Error('Interview already in progress');
    }

    this.problemDescription = problemData.description || '';
    this.problemTitle = problemData.title || '';
    this.problemDifficulty = problemData.difficulty || '';
    this.problemSlug = problemData.slug || '';
    this.conversationHistory = [];
    this.currentCode = problemData.code || '';
    this.lastCodeHash = this.hashCode(this.currentCode);
    this.startTime = Date.now();
    this.isActive = true;

    // Reset metrics for new interview
    this.metrics = {
      ttsCharacters: 0,
      userExchanges: 0,
      codeComments: 0,
      llmRequests: 0,
      sttRequests: 0,
      ttsRequests: 0,
      silentResponses: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
    };

    // Reset logger for new interview
    this.logger.reset();
    this.logger.log('INTERVIEW_START', {
      problem: this.problemSlug,
      title: this.problemTitle,
      difficulty: this.problemDifficulty
    });

    if (this.onStateChange) {
      this.onStateChange('starting');
    }

    // Generate initial interviewer message
    const initialPrompt = `[INTERVIEW STARTING]
Problem: ${this.problemTitle} (${this.problemDifficulty})

${this.problemDescription}

Start the interview naturally. Briefly introduce the problem in YOUR OWN WORDS (don't read it verbatim). Keep it short - just describe what they need to solve and ask if they have any questions before starting.`;

    try {
      const response = await this.sendToGemini(initialPrompt, true);

      // Add to conversation history
      this.conversationHistory.push({
        role: 'assistant',
        content: response,
        timestamp: Date.now()
      });

      // Speak the response (AudioManager callbacks handle speaking state)
      // Check if we have TTS capability
      if (this.audioManager) {
        await this.speakText(response);
      } else if (this.onStateChange) {
        // Only set active if no TTS (callbacks won't fire)
        this.onStateChange('active');
      }

      if (this.onTranscript) {
        this.onTranscript({ role: 'assistant', content: response });
      }

      return response;
    } catch (error) {
      this.isActive = false;
      if (this.onError) {
        this.onError(error);
      }
      throw error;
    }
  }

  // Process user audio input
  async processUserAudio(audioData, currentCode = '') {
    if (!this.isActive) {
      throw new Error('No active interview');
    }

    if (this.onStateChange) {
      this.onStateChange('processing');
    }

    // Always update and send current code (ensures model has latest context)
    this.currentCode = currentCode;

    try {
      let userMessage;
      let response;

      // Use Groq Whisper for transcription if available, otherwise fall back to Gemini audio
      if (this.groqApiKey) {
        // Transcribe audio with Groq Whisper
        this.logger.log('STT_START');
        const sttStartTime = Date.now();
        const transcript = await this.transcribeAudio(audioData);
        userMessage = transcript || '';
        this.logger.log('STT_END', {
          text: userMessage,
          duration: Date.now() - sttStartTime
        });

        // Clean up Whisper hallucinations and artifacts
        userMessage = this.cleanTranscript(userMessage);

        // Filter out if entirely hallucination
        const cleanTranscript = userMessage.toLowerCase().trim();
        const pureHallucinations = [
          'thanks for watching', 'thanks for listening',
          'bye', 'goodbye', 'see you', 'subscribe', 'like and subscribe',
          '...', ''
        ];
        const isHallucination = pureHallucinations.includes(cleanTranscript) ||
                                cleanTranscript.length < 3;

        if (isHallucination) {
          if (this.onStateChange) {
            this.onStateChange('active');
          }
          return null; // Don't process, resume listening
        }

        // Send text to Gemini
        this.logger.log('LLM_REQUEST', { inputLength: userMessage.length });
        const llmStartTime = Date.now();
        response = await this.sendUserMessage(userMessage, currentCode);
        this.logger.log('LLM_RESPONSE', {
          text: response,
          duration: Date.now() - llmStartTime
        });
      } else {
        // Fall back to sending audio directly to Gemini
        userMessage = '[Audio message]';
        response = await this.sendAudioToGemini(audioData, currentCode);
      }

      // Add user turn with actual transcript
      this.conversationHistory.push({
        role: 'user',
        content: userMessage,
        hasAudio: true,
        timestamp: Date.now()
      });

      // Check if model is being silent (various formats)
      const silentPatterns = ['[SILENT]', '(Silence)', '(silence)', '*silence*', '[silence]'];
      const isSilent = silentPatterns.some(p => response.includes(p)) || response.trim().toLowerCase() === 'silence';

      if (isSilent) {
        // Don't add to history, don't speak - just wait
        if (this.onStateChange) {
          this.onStateChange('active');
        }
        return null;
      }

      // Add assistant response
      this.conversationHistory.push({
        role: 'assistant',
        content: response,
        timestamp: Date.now()
      });

      // Speak the response (AudioManager callbacks handle speaking state)
      // Check if we have TTS capability
      if (this.audioManager) {
        await this.speakText(response);
      } else if (this.onStateChange) {
        // Only set active if no TTS (callbacks won't fire)
        this.onStateChange('active');
      }

      if (this.onTranscript) {
        this.onTranscript({ role: 'user', content: userMessage });
        this.onTranscript({ role: 'assistant', content: response });
      }

      return response;
    } catch (error) {
      if (this.onStateChange) {
        this.onStateChange('active');
      }
      if (this.onError) {
        this.onError(error);
      }
      throw error;
    }
  }

  // Transcribe audio using Groq Whisper
  async transcribeAudio(audioData) {
    if (!this.groqApiKey) {
      throw new Error('Groq API key not configured');
    }

    try {
      this.metrics.sttRequests++;

      // Create form data with audio blob
      const formData = new FormData();
      formData.append('file', audioData.blob, 'audio.webm');
      formData.append('model', 'whisper-large-v3-turbo');
      formData.append('temperature', '0');
      formData.append('language', 'en');

      const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.groqApiKey}`
        },
        body: formData
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(`Groq API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`);
      }

      const data = await response.json();
      return data.text?.trim() || '';
    } catch (error) {
      console.error('Transcription error:', error.message);
      throw error;
    }
  }

  // Send user text message to Gemini (after transcription)
  async sendUserMessage(userText, currentCode = '') {
    if (!this.openrouterApiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    this.metrics.llmRequests++;
    this.metrics.userExchanges++;

    const messages = [
      { role: 'system', content: this.systemPrompt }
    ];

    // Add conversation history
    this.conversationHistory.forEach(msg => {
      messages.push({
        role: msg.role,
        content: msg.content
      });
    });

    // Build user message with context
    let userContent = `${this.getTimeContext()}\n\nCandidate: "${userText}"`;

    if (currentCode && currentCode.trim()) {
      userContent += `\n\n[Current code:]\n\`\`\`\n${currentCode}\n\`\`\``;
    } else {
      userContent += '\n\n[No code written yet]';
    }

    messages.push({
      role: 'user',
      content: userContent
    });

    // Estimate input tokens (rough: 1 token ≈ 4 chars)
    const inputChars = messages.reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0), 0);
    this.metrics.totalInputTokens += Math.ceil(inputChars / 4);

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.openrouterApiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'chrome-extension://leetcode-interview-prep',
        'X-Title': 'LeetCode Interview Prep'
      },
      body: JSON.stringify({
        model: this.interviewModel,
        messages: messages,
        temperature: 0.7,
        max_tokens: 1024
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(`LLM API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`);
    }

    const data = await response.json();
    const output = data.choices[0]?.message?.content || '';

    // Estimate output tokens
    this.metrics.totalOutputTokens += Math.ceil(output.length / 4);

    return output;
  }

  // End the interview and get grading
  async endInterview(finalCode = '') {
    if (!this.isActive) {
      throw new Error('No active interview');
    }

    if (this.onStateChange) {
      this.onStateChange('grading');
    }

    const duration = Math.round((Date.now() - this.startTime) / 1000); // seconds

    // Expected times for difficulty
    const expectedTimes = { 'Easy': 15, 'Medium': 30, 'Hard': 45 };
    const expectedTime = expectedTimes[this.problemDifficulty] || 30;
    const overtimeMinutes = Math.max(0, Math.round(duration / 60) - expectedTime);

    // Build grading prompt - HARSH grading
    const gradingPrompt = `Grade this interview HARSHLY. You are evaluating for a top tech company (FAANG-level bar).

Problem: ${this.problemTitle} (${this.problemDifficulty})
Expected completion: ${expectedTime} minutes
Actual duration: ${Math.round(duration / 60)} minutes ${overtimeMinutes > 0 ? `(${overtimeMinutes} min OVERTIME)` : ''}

Final Code:
\`\`\`
${finalCode || this.currentCode || 'No code submitted'}
\`\`\`

Conversation Summary:
${this.conversationHistory.map(m => `${m.role}: ${m.content}`).join('\n')}

CATEGORY WEIGHTS (use these to compute overall score):
- Problem Understanding (30%): Did they grasp the problem? Ask clarifying questions? Handle edge cases?
- Working Solution (30%): Does the code work? Is it correct? Did they verify it?
- Communication (20%): Did they think aloud? Explain their approach? Easy to follow?
- Time Complexity (15%): Did they analyze correctly? Optimize when needed?
- Space Complexity (5%): Nice to have. Only matters if egregiously bad.

AUTOMATIC DEDUCTIONS from the weighted score:
- Stuck for 2+ minutes with no progress: -1 point each time
- Bug they didn't catch themselves: -0.5 points each
- Needed prompts/hints to continue: -0.5 per prompt
- Incomplete solution at time limit: -2 points
- Over time limit: -0.5 per 5 minutes over
- No code submitted: automatic 1/10

GRADE SCALE (be strict - most candidates score 5-7):
- 9-10: Exceptional. Would immediately hire. Rare.
- 7-8: Solid performance. Likely hire.
- 5-6: Borderline. Significant weaknesses but showed potential.
- 3-4: Below bar. Would not advance.
- 1-2: Failed. Major gaps in fundamentals.

Output the verdict based on score: STRONG_HIRE (9-10), HIRE (7-8), LEAN_HIRE (6), LEAN_NO_HIRE (4-5), NO_HIRE (1-3)

Provide your assessment in the following JSON format (and ONLY the JSON, no other text):
{
  "overallScore": <1-10, weighted average minus deductions>,
  "verdict": "<STRONG_HIRE|HIRE|LEAN_HIRE|LEAN_NO_HIRE|NO_HIRE>",
  "categories": {
    "problemUnderstanding": { "score": <1-10>, "weight": 0.30, "feedback": "<brief feedback>" },
    "workingSolution": { "score": <1-10>, "weight": 0.30, "feedback": "<brief feedback>" },
    "communication": { "score": <1-10>, "weight": 0.20, "feedback": "<brief feedback>" },
    "timeComplexity": { "score": <1-10>, "weight": 0.15, "feedback": "<brief feedback>" },
    "spaceComplexity": { "score": <1-10>, "weight": 0.05, "feedback": "<brief feedback>" }
  },
  "deductions": ["<specific deduction with point value>"],
  "strengths": ["<strength 1>", "<strength 2>"],
  "weaknesses": ["<weakness 1>", "<weakness 2>"],
  "suggestions": ["<actionable suggestion 1>", "<actionable suggestion 2>"]
}`;

    try {
      const response = await this.sendForGrading(gradingPrompt);

      // Parse the JSON response
      let grade;
      try {
        // Try to extract JSON from the response
        const jsonMatch = response.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          grade = JSON.parse(jsonMatch[0]);
        } else {
          throw new Error('No JSON found in response');
        }
      } catch (parseError) {
        // Failed to parse - use defaults
        grade = {
          overallScore: 5,
          verdict: 'LEAN_NO_HIRE',
          categories: {
            problemUnderstanding: { score: 5, weight: 0.30, feedback: 'Unable to parse detailed feedback' },
            workingSolution: { score: 5, weight: 0.30, feedback: 'Unable to parse detailed feedback' },
            communication: { score: 5, weight: 0.20, feedback: 'Unable to parse detailed feedback' },
            timeComplexity: { score: 5, weight: 0.15, feedback: 'Unable to parse detailed feedback' },
            spaceComplexity: { score: 5, weight: 0.05, feedback: 'Unable to parse detailed feedback' }
          },
          deductions: [],
          strengths: [],
          weaknesses: [],
          suggestions: ['Review the interview recording for detailed feedback'],
          rawResponse: response
        };
      }

      // Build session data with metrics
      const session = {
        problemSlug: this.problemSlug,
        problemTitle: this.problemTitle,
        problemDifficulty: this.problemDifficulty,
        duration: duration,
        grade: grade,
        transcript: this.conversationHistory,
        finalCode: finalCode || this.currentCode,
        metrics: { ...this.metrics }
      };

      // Log interview end
      this.logger.log('INTERVIEW_END', {
        duration,
        grade: grade.overallScore,
        userExchanges: this.metrics.userExchanges,
        llmRequests: this.metrics.llmRequests,
        sttRequests: this.metrics.sttRequests,
        ttsRequests: this.metrics.ttsRequests,
        estimatedCost: this.estimateCost().toFixed(4)
      });

      // Auto-download the interview log
      const logFilename = `interview-${this.problemSlug}-${new Date().toISOString().split('T')[0]}.txt`;
      this.logger.download(logFilename);

      // Reset state
      this.isActive = false;
      this.conversationHistory = [];

      if (this.onStateChange) {
        this.onStateChange('completed');
      }

      return session;
    } catch (error) {
      if (this.onError) {
        this.onError(error);
      }
      throw error;
    }
  }

  // Send text to Gemini
  async sendToGemini(text, isSystem = false) {
    if (!this.openrouterApiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    this.metrics.llmRequests++;

    const messages = [
      { role: 'system', content: this.systemPrompt }
    ];

    // Add conversation history
    this.conversationHistory.forEach(msg => {
      messages.push({
        role: msg.role,
        content: msg.content
      });
    });

    // Add current message
    messages.push({
      role: isSystem ? 'user' : 'user',
      content: text
    });

    // Estimate input tokens
    const inputChars = messages.reduce((sum, m) => sum + (typeof m.content === 'string' ? m.content.length : 0), 0);
    this.metrics.totalInputTokens += Math.ceil(inputChars / 4);

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.openrouterApiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'chrome-extension://leetcode-interview-prep',
        'X-Title': 'LeetCode Interview Prep'
      },
      body: JSON.stringify({
        model: this.interviewModel,
        messages: messages,
        temperature: 0.7,
        max_tokens: 1024
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(`LLM API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`);
    }

    const data = await response.json();
    const output = data.choices[0]?.message?.content || '';

    // Estimate output tokens
    this.metrics.totalOutputTokens += Math.ceil(output.length / 4);

    return output;
  }

  // Send grading request using the grading model (separate from interview model)
  async sendForGrading(prompt) {
    if (!this.openrouterApiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.openrouterApiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'chrome-extension://leetcode-interview-prep',
        'X-Title': 'LeetCode Interview Prep'
      },
      body: JSON.stringify({
        model: this.gradingModel,
        messages: [
          { role: 'user', content: prompt }
        ],
        temperature: 0.3, // Lower temp for more consistent grading
        max_tokens: 2048
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(`Grading API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`);
    }

    const data = await response.json();
    return data.choices[0]?.message?.content || '';
  }

  // Get formatted time elapsed string with difficulty context
  getTimeContext() {
    if (!this.startTime) return '';
    const elapsed = Math.round((Date.now() - this.startTime) / 1000);
    const mins = Math.floor(elapsed / 60);

    // Expected time based on difficulty
    const expectedTimes = {
      'Easy': { target: 10, max: 15 },
      'Medium': { target: 20, max: 30 },
      'Hard': { target: 35, max: 45 }
    };

    const difficulty = this.problemDifficulty || 'Medium';
    const times = expectedTimes[difficulty] || expectedTimes['Medium'];

    let timeStatus = '';
    if (mins >= times.max) {
      timeStatus = ' - OVER TIME, wrap up soon';
    } else if (mins >= times.target) {
      timeStatus = ' - should be finishing up';
    }

    return `[Time: ${mins} min | ${difficulty} problem (target: ${times.target} min, max: ${times.max} min)${timeStatus}]`;
  }

  // Process code change (no audio, model decides if to comment)
  async processCodeChange(currentCode) {
    if (!this.isActive) return null;

    // Check if code actually changed significantly
    const newHash = this.hashCode(currentCode);
    if (newHash === this.lastCodeHash) return null;

    const oldCode = this.currentCode;
    this.currentCode = currentCode;
    this.lastCodeHash = newHash;

    // Calculate if change is significant (more than just a few characters)
    const lengthDiff = Math.abs((currentCode?.length || 0) - (oldCode?.length || 0));
    if (lengthDiff < 20) return null; // Ignore tiny changes (20 chars ≈ half a line)

    // Send to model and let it decide if it wants to comment
    const prompt = `${this.getTimeContext()}
[CODE UPDATE - The candidate is coding silently. Here's their current code:]

\`\`\`
${currentCode}
\`\`\`

DEFAULT: Respond with "[SILENT]" - let them code in peace.

ONLY interrupt if ONE of these is clearly true:
- There's an OBVIOUS bug that will definitely break their solution
- They're WAY over time and need to wrap up urgently
- They've been completely stuck with zero progress for 2+ minutes

Do NOT interrupt just to:
- Ask about their approach (wait for them to talk)
- Point out minor issues or edge cases
- Check in on their thinking
- Ask clarifying questions

If in doubt, respond with exactly "[SILENT]" and let them work.`;

    try {
      const response = await this.sendToGemini(prompt, true);

      // If model chose to stay silent, don't add to history or speak
      if (response.trim() === '[SILENT]' || response.includes('[SILENT]')) {
        this.metrics.silentResponses++;
        return null;
      }

      this.metrics.codeComments++;

      // Add to conversation history
      this.conversationHistory.push({
        role: 'assistant',
        content: response,
        timestamp: Date.now(),
        trigger: 'code_change'
      });

      return response;
    } catch (error) {
      return null;
    }
  }

  // Send audio to Gemini (using multimodal input)
  async sendAudioToGemini(audioData, currentCode = null) {
    if (!this.openrouterApiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    const messages = [
      { role: 'system', content: this.systemPrompt }
    ];

    // Add conversation history (text only for context)
    this.conversationHistory.forEach(msg => {
      messages.push({
        role: msg.role,
        content: msg.content
      });
    });

    // Build multimodal content for user message
    // IMPORTANT: Add explicit context so model knows this is the CANDIDATE speaking
    const userContent = [
      {
        type: 'text',
        text: `${this.getTimeContext()}\n[The candidate is speaking:]`
      },
      {
        type: 'input_audio',
        input_audio: {
          data: audioData.base64,
          format: 'webm'
        }
      }
    ];

    // Always include current code so model can see what the candidate has written
    if (currentCode && currentCode.trim()) {
      userContent.push({
        type: 'text',
        text: `\n[Current code:]\n\`\`\`\n${currentCode}\n\`\`\``
      });
    } else {
      userContent.push({
        type: 'text',
        text: '\n[No code written yet]'
      });
    }

    messages.push({
      role: 'user',
      content: userContent
    });

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.openrouterApiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'chrome-extension://leetcode-interview-prep',
        'X-Title': 'LeetCode Interview Prep'
      },
      body: JSON.stringify({
        model: this.interviewModel,
        messages: messages,
        temperature: 0.7,
        max_tokens: 1024
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(`LLM API error: ${response.status} - ${errorData.error?.message || 'Unknown error'}`);
    }

    const data = await response.json();
    return data.choices[0]?.message?.content || '';
  }

  // Convert text to speech using Inworld AI (chunked for faster response)
  // Uses pre-recorded clips for common acknowledgments to eliminate latency
  async speakText(text) {
    if (!this.audioManager) {
      return;
    }

    // Parse and trigger any Pavlok feedback first (before TTS)
    text = this.parsePavlokTags(text);

    // Extract expression from text (if any)
    const expressionMatch = text.match(/\[(nod|thinking|skeptical|impressed|smile|serious|confused|neutral)\]/i);
    const expression = expressionMatch ? expressionMatch[1].toLowerCase() : null;

    // Check if this is a clip-only response (use pre-recorded audio)
    const clipTag = this.getClipTag(text);
    if (clipTag) {
      const played = await this.playClip(clipTag, expression);
      if (played) {
        return; // Clip played successfully, no TTS needed
      }
      // Fall through to TTS if clip not available
    }

    this.logger.log('TTS_START', { text });
    const ttsStartTime = Date.now();

    try {
      // Track TTS characters
      this.metrics.ttsCharacters += text.length;

      // Parse expression tags and split into chunks
      const chunks = this.parseExpressionsAndChunk(text);

      if (chunks.length === 0) return;

      // Track TTS requests
      this.metrics.ttsRequests += chunks.length;

      // Track what text is being spoken (for barge-in logging)
      this.audioManager.currentlyPlayingText = text;

      // Start all TTS requests in parallel (fetches begin immediately)
      const ttsPromises = chunks.map(chunk => this.fetchTTS(chunk.text));

      // Queue each chunk as soon as it's ready, maintaining order
      // Send expression to avatar before playing each chunk
      for (let i = 0; i < ttsPromises.length; i++) {
        const buffer = await ttsPromises[i];
        if (buffer) {
          // Trigger expression for this chunk (if any)
          if (chunks[i].expression && this.onExpression) {
            this.logger.log('EXPRESSION', { expression: chunks[i].expression });
            this.onExpression(chunks[i].expression);
          }
          await this.audioManager.playAudio(buffer);
        }
      }

      this.logger.log('TTS_END', { duration: Date.now() - ttsStartTime });
    } catch (error) {
      this.logger.log('TTS_ERROR', { error: error.message });
      if (this.onError) {
        this.onError(new Error(`TTS failed: ${error.message}`));
      }
    }
  }

  // Expression tags the model can use
  static EXPRESSION_TAGS = ['nod', 'thinking', 'skeptical', 'impressed', 'smile', 'serious', 'confused', 'neutral'];

  // Clip tags for pre-recorded audio (instant playback)
  static CLIP_TAGS = ['mmhm', 'okay', 'sure', 'right', 'gotit', 'hmm', 'uhhuh', 'alright', 'isee', 'goon'];

  // Clean Whisper transcription artifacts and hallucinations
  cleanTranscript(text) {
    if (!text) return '';

    let cleaned = text;

    // Remove all "thank you" - almost always Whisper hallucination
    cleaned = cleaned.replace(/\b(thank you|thanks)\b[.!,]?\s*/gi, '');

    // Remove other Whisper artifacts
    cleaned = cleaned.replace(/\.{3,}/g, ' ');           // Multiple periods
    cleaned = cleaned.replace(/^\s*[.,!?]\s*/g, '');     // Leading punctuation

    // Clean up whitespace
    cleaned = cleaned.trim().replace(/\s+/g, ' ');

    return cleaned;
  }

  // Pavlok feedback tags
  static PAVLOK_TAGS = ['beep', 'vibrate', 'zap'];

  // Parse and trigger Pavlok feedback from text
  // Always removes tags from text, only triggers if onPavlok is set
  parsePavlokTags(text) {
    if (!text) return text;

    // Pattern: [beep], [vibrate], [zap:1], [zap:2], [zap:3]
    const pavlokPattern = /\[(beep|vibrate|zap)(?::(\d))?\]/gi;

    // Only trigger if onPavlok callback is set
    if (this.onPavlok) {
      const matches = [...text.matchAll(pavlokPattern)];
      for (const match of matches) {
        const type = match[1].toLowerCase();
        const level = match[2] ? parseInt(match[2]) : 1;

        // Trigger Pavlok callback
        this.logger.log('PAVLOK', { type, level });
        this.onPavlok({ type, level });
      }
    }

    // Always remove Pavlok tags from text (even if not triggering)
    return text.replace(pavlokPattern, '').trim();
  }

  // Check if text is a clip-only response
  getClipTag(text) {
    if (!text) return null;
    // Remove expression tags first
    const tagPattern = new RegExp(`\\[(${VirtualInterviewer.EXPRESSION_TAGS.join('|')})\\]`, 'gi');
    const cleaned = text.replace(tagPattern, '').trim().toLowerCase();
    // Check for clip tag pattern like [mmhm] or just "mm-hmm"
    const clipMatch = cleaned.match(/^\[([a-z]+)\]$/);
    if (clipMatch && VirtualInterviewer.CLIP_TAGS.includes(clipMatch[1])) {
      return clipMatch[1];
    }
    // Also check for natural text matches
    const clipMap = {
      'mm-hmm': 'mmhm', 'mm-hmm.': 'mmhm', 'mmhm': 'mmhm',
      'okay': 'okay', 'okay.': 'okay',
      'sure': 'sure', 'sure.': 'sure',
      'right': 'right', 'right.': 'right',
      'got it': 'gotit', 'got it.': 'gotit',
      'hmm': 'hmm', 'hmm.': 'hmm', 'hmm...': 'hmm',
      'uh-huh': 'uhhuh', 'uh-huh.': 'uhhuh',
      'alright': 'alright', 'alright.': 'alright',
      'i see': 'isee', 'i see.': 'isee',
      'go on': 'goon', 'go on.': 'goon'
    };
    return clipMap[cleaned] || null;
  }

  // Play a pre-recorded clip (no TTS latency)
  async playClip(clipTag, expression = null) {
    if (!this.audioManager) return false;
    // Check if clips are loaded
    if (typeof window !== 'undefined' && window.AUDIO_CLIPS && window.AUDIO_CLIPS[clipTag]) {
      this.logger.log('CLIP_PLAY', { clip: clipTag });
      // Trigger expression if provided
      if (expression && this.onExpression) {
        this.logger.log('EXPRESSION', { expression });
        this.onExpression(expression);
      }
      // Convert base64 to array buffer and play
      const binaryString = atob(window.AUDIO_CLIPS[clipTag]);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      await this.audioManager.playAudio(bytes.buffer);
      return true;
    }
    return false;
  }

  // Parse expression tags from text and return chunks with their expressions
  parseExpressionsAndChunk(text) {
    // Regex to find expression tags like [nod], [skeptical], etc.
    const tagPattern = new RegExp(`\\[(${VirtualInterviewer.EXPRESSION_TAGS.join('|')})\\]`, 'gi');

    // Split by sentence first
    const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];

    const chunks = [];

    for (const sentence of sentences) {
      const cleaned = sentence.trim();
      if (!cleaned) continue;

      // Find any expression tags in this sentence
      const matches = [...cleaned.matchAll(tagPattern)];
      const expression = matches.length > 0 ? matches[0][1].toLowerCase() : null;

      // Remove all expression tags from the text
      const textWithoutTags = cleaned.replace(tagPattern, '').trim();

      if (textWithoutTags) {
        chunks.push({
          text: textWithoutTags,
          expression: expression
        });
      }
    }

    return chunks;
  }

  // Fetch TTS for a single chunk using Inworld AI
  async fetchTTS(text) {
    if (!this.inworldApiKey) {
      return null;
    }
    try {
      const response = await fetch('https://api.inworld.ai/tts/v1/voice', {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${this.inworldApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          text,
          voiceId: 'Luna',
          modelId: 'inworld-tts-1',
          audioConfig: {
            audioEncoding: 'LINEAR16',
            sampleRateHertz: 24000,
            speakingRate: 1.3
          }
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Inworld API error: ${response.status}`);
      }

      const result = await response.json();

      if (!result.audioContent) {
        return null;
      }

      // Decode base64 audio content to ArrayBuffer
      try {
        const binaryString = atob(result.audioContent);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes.buffer;
      } catch (decodeError) {
        return null;
      }
    } catch (error) {
      return null;
    }
  }

  // Simple hash function for code comparison
  hashCode(str) {
    if (!str) return '';
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return hash.toString(16);
  }

  // Estimate total cost based on metrics (rough estimate, varies by model)
  estimateCost() {
    // LLM cost varies by model - using rough average: $0.50/1M input, $2.00/1M output
    const llmInputCost = (this.metrics.totalInputTokens / 1_000_000) * 0.50;
    const llmOutputCost = (this.metrics.totalOutputTokens / 1_000_000) * 2.00;

    // Groq Whisper: $0.04/hour (estimate from STT requests, ~10s per request)
    const estimatedAudioMinutes = (this.metrics.sttRequests * 10) / 60;
    const groqCost = (estimatedAudioMinutes / 60) * 0.04;

    // Inworld TTS: estimated cost per 1000 chars
    const inworldCost = (this.metrics.ttsCharacters / 1000) * 0.01;

    return llmInputCost + llmOutputCost + groqCost + inworldCost;
  }

  // Get current interview status
  get status() {
    return {
      isActive: this.isActive,
      duration: this.startTime ? Math.round((Date.now() - this.startTime) / 1000) : 0,
      messageCount: this.conversationHistory.length,
      problemTitle: this.problemTitle
    };
  }

  // Get current metrics (for live monitoring)
  getMetrics() {
    return {
      ...this.metrics,
      estimatedCost: this.estimateCost()
    };
  }
}

// Export for use in content script
if (typeof window !== 'undefined') {
  window.VirtualInterviewer = VirtualInterviewer;
}
