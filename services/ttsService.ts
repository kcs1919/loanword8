import { GoogleGenAI, Modality } from "@google/genai";

// Audio context singleton
let audioContext: AudioContext | null = null;

// Initialize or get the AudioContext
// IMPORTANT: This should be called directly inside a click event handler first.
export const getAudioContext = (): AudioContext => {
  if (!audioContext) {
    // Create context without arguments to use system default sample rate (best for mobile)
    audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  return audioContext;
};

// "Unlock" function to be called on the first user interaction (e.g., Start button)
// This plays a silent sound to force the browser to accept audio from this context later.
export const unlockAudioContext = async () => {
  const ctx = getAudioContext();
  
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  // Create a tiny empty buffer
  const buffer = ctx.createBuffer(1, 1, 22050);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start(0);
  
  return ctx;
};

// Helper to decode base64
function decode(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

// Helper to decode raw audio data
async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = 24000,
  numChannels: number = 1,
): Promise<AudioBuffer> {
  // Use byteOffset/byteLength for safety when creating the view
  const dataInt16 = new Int16Array(data.buffer, data.byteOffset, data.byteLength / 2);
  const frameCount = dataInt16.length / numChannels;
  
  // Create a buffer at the SOURCE sample rate (24000Hz for Gemini).
  // The context (running at system rate, e.g., 44.1kHz or 48kHz) will automatically handle resampling.
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      // Convert PCM 16-bit integers (-32768 to 32767) to Float32 (-1.0 to 1.0)
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

export const playThaiPronunciation = async (text: string): Promise<void> => {
  try {
    const apiKey = process.env.API_KEY;
    if (!apiKey) {
      fallbackTTS(text);
      return;
    }

    const ctx = getAudioContext();
    
    // Ensure context is running. 
    // On mobile, this usually needs to be done on a click, but if we unlocked it earlier, it should stay running.
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const ai = new GoogleGenAI({ apiKey });
    
    // Using Gemini 2.5 Flash TTS model
    const apiCall = ai.models.generateContent({
      model: "gemini-2.5-flash-preview-tts",
      contents: [{ parts: [{ text: text }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' }, 
          },
        },
      },
    });

    // Timeout to prevent hanging
    const timeout = new Promise<never>((_, reject) => 
      setTimeout(() => reject(new Error("API timeout")), 8000)
    );

    const response = await Promise.race([apiCall, timeout]);
    const base64Audio = (response as any).candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (!base64Audio) {
      throw new Error("No audio data returned from Gemini.");
    }

    const audioBytes = decode(base64Audio);
    const audioBuffer = await decodeAudioData(audioBytes, ctx);
    
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);
    source.start(0);

  } catch (error) {
    console.error("Gemini TTS failed, falling back to browser TTS:", error);
    fallbackTTS(text);
  }
};

const fallbackTTS = (text: string) => {
  if (!('speechSynthesis' in window)) return;
  
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'th-TH'; 
  utterance.rate = 0.9;
  window.speechSynthesis.speak(utterance);
};