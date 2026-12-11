/**
 * Voice input, behind a small interface. Two implementations: the browser's
 * microphone and speech recognition (browserVoice.ts), and this scripted
 * session (fixed transcript + synthetic level) that runs anywhere, including
 * CI. A LiveKit adapter would implement the same interface from the local
 * participant's audio track and the agent's transcription events.
 */
export interface VoiceCallbacks {
  onPartial: (text: string) => void;
  onLevel: (level: number) => void;
  /** The user finished their turn (end of speech detected); submit the transcript. */
  onDone: () => void;
  /** The session could not continue: mic blocked, no speech service, and so on. */
  onError: (message: string) => void;
}

export interface VoiceSession {
  close(): void;
}

export type VoiceStarter = (cb: VoiceCallbacks) => VoiceSession;

const PHRASE = "Remind me to call the dentist tomorrow morning";

export const startSimulatedVoice: VoiceStarter = ({ onPartial, onLevel }) => {
  const words = PHRASE.split(" ");
  let shown = 0;
  let t = 0;
  const wordTimer = setInterval(() => {
    if (shown < words.length) {
      shown += 1;
      onPartial(words.slice(0, shown).join(" "));
    }
  }, 320);
  const levelTimer = setInterval(() => {
    t += 1;
    const speaking = shown < words.length;
    const base = speaking ? 0.45 + 0.35 * Math.abs(Math.sin(t * 0.7)) : 0.05;
    onLevel(Math.min(1, base + Math.random() * 0.15));
  }, 50);
  return {
    close() {
      clearInterval(wordTimer);
      clearInterval(levelTimer);
      onLevel(0);
    },
  };
};
