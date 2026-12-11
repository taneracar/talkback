import { atom } from "nanostores";

/**
 * Reads replies aloud with the browser's speech synthesis (no server, no key).
 * Replies stream in word by word, so the speaker is fed the growing text and
 * speaks each sentence as soon as it is complete, instead of waiting for the
 * whole reply. Short utterances also avoid Chrome cutting off long ones.
 */

/**
 * Finds the complete sentences in `text` after index `from`. A sentence ends
 * at . ! ? or a paragraph break followed by whitespace; with `final` the rest
 * counts as a sentence too. Returns the chunks and the index after the last one.
 */
export function takeSentences(text: string, from: number, final: boolean): { chunks: string[]; next: number } {
  const chunks: string[] = [];
  let start = from;
  const re = /[.!?]+(?=\s)|\n\s*\n/g;
  re.lastIndex = from;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const end = m.index + m[0].length;
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    start = end;
  }
  if (final) {
    const rest = text.slice(start).trim();
    if (rest) chunks.push(rest);
    start = text.length;
  }
  return { chunks, next: start };
}

/** Picks a natural-sounding English voice when the browser offers one. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang = "en-US"): SpeechSynthesisVoice | undefined {
  const english = voices.filter((v) => v.lang.replace("_", "-").startsWith(lang.slice(0, 2)));
  const preferred = [/Google US English/, /Samantha/, /Ava/, /Natural/, /Aria/, /Jenny/];
  for (const p of preferred) {
    const hit = english.find((v) => p.test(v.name));
    if (hit) return hit;
  }
  return english.find((v) => v.lang.replace("_", "-") === lang) ?? english[0];
}

export interface Synth {
  speak(u: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
}

export function createSpeaker(deps: {
  synth?: Synth;
  makeUtterance?: (text: string) => SpeechSynthesisUtterance;
  onLevel?: (level: number) => void;
} = {}) {
  const synth = deps.synth ?? (typeof speechSynthesis !== "undefined" ? speechSynthesis : undefined);
  const makeUtterance = deps.makeUtterance ?? ((text: string) => new SpeechSynthesisUtterance(text));
  const $speaking = atom(false);
  let current: string | null = null;
  let spoken = 0;
  let pending = 0;
  let pulse: ReturnType<typeof setInterval> | undefined;

  // Gives the orb a speech-like wobble while a reply is read out.
  const setSpeaking = (on: boolean) => {
    if ($speaking.get() === on) return;
    $speaking.set(on);
    clearInterval(pulse);
    if (on && deps.onLevel) {
      let t = 0;
      pulse = setInterval(() => deps.onLevel!(0.25 + 0.3 * Math.abs(Math.sin((t += 1) * 0.6))), 60);
    } else deps.onLevel?.(0);
  };

  function say(text: string) {
    if (!synth) return;
    const u = makeUtterance(text);
    const voice = pickVoice(synth.getVoices());
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? "en-US";
    u.rate = 1.05;
    pending += 1;
    setSpeaking(true);
    const done = () => {
      pending = Math.max(0, pending - 1);
      if (pending === 0) setSpeaking(false);
    };
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
  }

  return {
    $speaking,
    supported: !!synth,
    /** Feed the reply `id` with its text so far; speaks any newly completed sentences. */
    feed(id: string, text: string, final: boolean) {
      if (id !== current) {
        if (current !== null || pending > 0) this.cancel();
        current = id;
        spoken = 0;
      }
      const { chunks, next } = takeSentences(text, spoken, final);
      spoken = next;
      chunks.forEach(say);
    },
    /** Stop talking now (Stop, Esc, a new request, or the user starting to talk). */
    cancel() {
      current = null;
      spoken = 0;
      pending = 0;
      synth?.cancel();
      setSpeaking(false);
    },
  };
}

export type Speaker = ReturnType<typeof createSpeaker>;
