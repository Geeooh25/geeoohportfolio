let GoogleGenAIClass = null;
try {
  GoogleGenAIClass = require('@google/genai').GoogleGenAI;
} catch (_) {
  GoogleGenAIClass = null;
}

const ALLOWED_LANGUAGES = {
  auto: 'Auto-detect',
  en: 'English',
  pcm: 'Nigerian Pidgin',
  yo: 'Yoruba',
  ha: 'Hausa',
  ig: 'Igbo',
  fr: 'French',
  es: 'Spanish'
};

function createGenAIClient(timeoutMs = 15000) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !GoogleGenAIClass) return null;
  try {
    return new GoogleGenAIClass({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: timeoutMs
      }
    });
  } catch (_) {
    return new GoogleGenAIClass({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: timeoutMs
      }
    });
  }
}

async function callGeminiGenerateContentRest({ model, contents, generationConfig = null, timeoutMs = 18000 }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = { contents };
    if (generationConfig && Object.keys(generationConfig).length) {
      body.generationConfig = generationConfig;
    }
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `Gemini HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeGeminiError(err, fallbackStatus = 500) {
  const rawMsg = String(err?.message || 'Gemini service request failed');
  let status = err?.status || err?.statusCode || fallbackStatus;
  if (status === 429 || /RESOURCE_EXHAUSTED|Quota exceeded|rate-limit/i.test(rawMsg)) {
    status = 429;
    if (/limit:\s*0|free_tier/i.test(rawMsg)) {
      const cleanErr = new Error(
        'This Gemini voice model has zero Free Tier quota on your current API key. Check your GEMINI_API_KEY billing or quota settings.'
      );
      cleanErr.status = 429;
      return cleanErr;
    }
    const cleanErr = new Error('AI media rate limit reached. Please wait a moment and try again.');
    cleanErr.status = 429;
    return cleanErr;
  }
  const out = err instanceof Error ? err : new Error(rawMsg);
  if (!out.status) out.status = status;
  return out;
}

async function callGeminiMedia({ model, contents, config = {}, timeoutMs = 18000 }) {
  const ai = createGenAIClient(timeoutMs);
  if (ai) {
    try {
      return await ai.models.generateContent({ model, contents, config });
    } catch (sdkErr) {
      // Fallback to direct v1beta REST call if SDK version differs or rejects newer config fields
      try {
        return await callGeminiGenerateContentRest({
          model,
          contents,
          generationConfig: config,
          timeoutMs
        });
      } catch (restErr) {
        throw normalizeGeminiError(restErr || sdkErr);
      }
    }
  }
  try {
    return await callGeminiGenerateContentRest({
      model,
      contents,
      generationConfig: config,
      timeoutMs
    });
  } catch (err) {
    throw normalizeGeminiError(err);
  }
}

function extractTextFromResponse(response) {
  if (!response) return '';
  if (typeof response.text === 'string') return response.text;
  const parts = response?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('').trim();
}

function cleanTextForSpeech(markdownText) {
  return String(markdownText || '')
    .replace(/```[\s\S]*?```/g, ' [code block omitted for spoken clarity] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*>+]+\s+/gm, ' ')
    .replace(/[*_~`]+/g, '')
    .replace(/\bgeeooh\.dev\b/gi, 'Jee-oh dot dev')
    .replace(/\bgeeooh25\b/gi, 'Jee-oh 25')
    .replace(/\bgeeooh(['’]s)?\b/gi, (_m, poss) => `Jee-oh${poss || ''}`)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1400);
}

function getLanguageInstruction(preferredLanguage) {
  const code = String(preferredLanguage || 'auto').toLowerCase();
  if (code === 'auto' || !ALLOWED_LANGUAGES[code]) {
    return (
      'MULTILINGUAL POLICY: Automatically detect the visitor’s language (including English, Nigerian Pidgin, Yoruba, Hausa, Igbo, French, Spanish, etc.). ' +
      'Respond naturally directly in that same language without translating to English first. Preserve full conversation context across language switches. ' +
      'Never claim native fluency if unsure, and ask briefly if a phrase is ambiguous.'
    );
  }
  const label = ALLOWED_LANGUAGES[code];
  return (
    `MULTILINGUAL POLICY: The visitor explicitly selected "${label}" (${code}). ` +
    `Write your response naturally in ${label} while preserving full technical clarity and existing conversation context. ` +
    `Keep standard technical product/stack names accurate. Do not switch out of ${label} unless the visitor asks you to.`
  );
}

async function transcribeWithGroqWhisper({ buffer, mimeType, preferredLanguage }) {
  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey) return null;

  const safeMime = String(mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  const ext = safeMime.includes('mp4') || safeMime.includes('m4a')
    ? 'm4a'
    : safeMime.includes('ogg')
      ? 'ogg'
      : safeMime.includes('wav')
        ? 'wav'
        : safeMime.includes('mp3') || safeMime.includes('mpeg')
          ? 'mp3'
          : 'webm';

  for (const model of ['whisper-large-v3-turbo', 'whisper-large-v3']) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    try {
      const form = new FormData();
      form.append('file', new Blob([buffer], { type: safeMime }), `speech.${ext}`);
      form.append('model', model);
      if (preferredLanguage === 'en' || preferredLanguage === 'fr' || preferredLanguage === 'es' || preferredLanguage === 'yo' || preferredLanguage === 'ha') {
        form.append('language', preferredLanguage);
      }
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${groqKey}` },
        body: form,
        signal: controller.signal
      });
      if (!res.ok) continue;
      const data = await res.json().catch(() => ({}));
      if (typeof data?.text === 'string') {
        return data.text.trim();
      }
    } catch (_) {
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Speech-to-Text via gemini-3.5-transcribe (with REST & Groq Whisper fallback)
 */
async function transcribeAudio({ buffer, mimeType = 'audio/webm', preferredLanguage = 'auto' }) {
  if (!buffer || !buffer.length) {
    throw new Error('Empty audio recording.');
  }

  const safeMime = String(mimeType || 'audio/webm').split(';')[0].trim();
  const langHint = ALLOWED_LANGUAGES[preferredLanguage] && preferredLanguage !== 'auto'
    ? ` Expected language hint: ${ALLOWED_LANGUAGES[preferredLanguage]}.`
    : ' Auto-detect the spoken language (could be English, Nigerian Pidgin, Yoruba, Hausa, Igbo, or international languages).';

  const prompt =
    `Transcribe the user's spoken audio accurately in its original spoken language.${langHint} ` +
    'Return ONLY the clean verbatim transcript text with natural punctuation. Do not translate unless the speaker spoke in mixed words. ' +
    'If no intelligible speech is heard, return an empty string.';

  const contents = [
    {
      role: 'user',
      parts: [
        { text: prompt },
        { inlineData: { mimeType: safeMime, data: buffer.toString('base64') } }
      ]
    }
  ];

  let transcript = null;
  let lastError = null;

  if (process.env.GEMINI_API_KEY) {
    for (const model of ['gemini-3.5-transcribe', 'gemini-3.1-flash-lite']) {
      try {
        const response = await callGeminiMedia({ model, contents, timeoutMs: 16000 });
        transcript = extractTextFromResponse(response);
        break;
      } catch (err) {
        lastError = err;
      }
    }
  }

  if (transcript === null && process.env.GROQ_API_KEY) {
    transcript = await transcribeWithGroqWhisper({ buffer, mimeType: safeMime, preferredLanguage });
  }

  if (transcript === null) {
    throw new Error(
      lastError?.message ||
      'Speech transcription requires GEMINI_API_KEY or GROQ_API_KEY to be configured on the server.'
    );
  }

  const lowConfidenceLang = ['pcm', 'yo', 'ha', 'ig'].includes(preferredLanguage);
  return {
    transcript,
    notice: lowConfidenceLang
      ? 'Please review the transcribed text before sending — local language accents and expressions may need minor edits.'
      : null
  };
}

/**
 * Text-to-Speech via gemini-3.8-flash-lite-tts (unary WAV output via SDK or direct v1beta REST)
 */
async function synthesizeSpeech({ text, language = 'auto' }) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Voice synthesis requires GEMINI_API_KEY on the server.');
  }
  const spokenText = cleanTextForSpeech(text);
  if (!spokenText) {
    throw new Error('Nothing to speak.');
  }

  const contents = [
    {
      role: 'user',
      parts: [{ text: spokenText }]
    }
  ];

  let response;
  try {
    response = await callGeminiMedia({
      model: 'gemini-3.8-flash-lite-tts',
      contents,
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: 'Kore'
            }
          }
        }
      },
      timeoutMs: 18000
    });
  } catch (err) {
    const msg = String(err?.message || '');
    if (/speechConfig|speech_config|Unknown name/i.test(msg)) {
      response = await callGeminiMedia({
        model: 'gemini-3.8-flash-lite-tts',
        contents,
        config: { responseModalities: ['AUDIO'] },
        timeoutMs: 18000
      });
    } else {
      throw err;
    }
  }

  const part = response?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) {
    throw new Error('TTS service returned no audio data.');
  }

  const isLocalLang = ['pcm', 'yo', 'ha', 'ig'].includes(String(language || '').toLowerCase());
  return {
    audioBase64: part.inlineData.data,
    mimeType: part.inlineData.mimeType || 'audio/wav',
    notice: isLocalLang
      ? 'Spoken pronunciation in Nigerian Pidgin, Yoruba, Hausa, or Igbo uses general voice synthesis and may vary in accent; you can read the full text above.'
      : null
  };
}

module.exports = {
  ALLOWED_LANGUAGES,
  getLanguageInstruction,
  cleanTextForSpeech,
  transcribeAudio,
  synthesizeSpeech
};
