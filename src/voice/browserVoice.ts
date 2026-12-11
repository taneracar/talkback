import type { VoiceStarter } from "./simulatedVoice";

/**
 * Real voice input in the browser: the microphone level comes from
 * getUserMedia + an AnalyserNode, and the words from the Web Speech API
 * (SpeechRecognition). Chrome and Edge send the audio to their speech service;
 * Safari transcribes on device. Firefox has no SpeechRecognition, so the app
 * falls back to the scripted session there.
 *
 * End of turn: once something has been heard, a pause of `endOfTurnMs`
 * with no new words ends the turn and the transcript is sent, so the user
 * does not have to press Send.
 */

/** The slice of the Web Speech API this file uses (not in every TS DOM lib). */
export interface RecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
export interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
export type RecognitionCtor = new () => Recognition;

export function findRecognition(g: object = globalThis): RecognitionCtor | undefined {
  const w = g as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const canUseMicrophone = () =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!findRecognition();

/** Joins every result so far (final and interim) into one transcript. */
export function joinResults(results: ArrayLike<RecognitionResult>): string {
  let out = "";
  for (let i = 0; i < results.length; i++) out += results[i][0].transcript;
  return out.replace(/\s+/g, " ").trim();
}

export function describeRecognitionError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access was blocked. Allow it in the browser's site settings, then try again.";
    case "audio-capture":
      return "No microphone was found. Plug one in and try again.";
    case "network":
      return "The browser's speech service couldn't be reached. Check the connection and try again.";
    case "no-speech":
      return "I didn't catch anything. Try again.";
    case "language-not-supported":
      return "Speech recognition isn't available for this language in this browser.";
    default:
      return `Voice input stopped (${code}).`;
  }
}

export function describeMicError(err: unknown): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return describeRecognitionError("not-allowed");
  if (name === "NotFoundError" || name === "OverconstrainedError") return describeRecognitionError("audio-capture");
  if (name === "NotReadableError") return "The microphone is in use by another app.";
  return "The microphone could not be started.";
}

/** RMS of a time-domain block (bytes centred on 128) mapped to 0..1: -60 dBFS → 0, -12 dBFS → 1. */
export function levelFromBytes(bytes: Uint8Array): number {
  if (!bytes.length) return 0;
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    const v = (bytes[i] - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / bytes.length);
  if (rms < 1e-4) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db + 60) / 48));
}

export interface BrowserVoiceDeps {
  Recognition?: RecognitionCtor;
  getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
  /** Builds the level meter for a stream; returns a reader and a cleanup. */
  meter?: (stream: MediaStream) => { read: () => number; close: () => void };
  endOfTurnMs?: number;
  lang?: string;
}

function analyserMeter(stream: MediaStream) {
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);
  return {
    read: () => {
      analyser.getByteTimeDomainData(buf);
      return levelFromBytes(buf);
    },
    close: () => {
      source.disconnect();
      void ctx.close();
    },
  };
}

export function createBrowserVoice(deps: BrowserVoiceDeps = {}): VoiceStarter {
  return ({ onPartial, onLevel, onDone, onError }) => {
    const Recognition = deps.Recognition ?? findRecognition();
    const getUserMedia = deps.getUserMedia ?? ((c) => navigator.mediaDevices.getUserMedia(c));
    const meter = deps.meter ?? analyserMeter;
    const endOfTurnMs = deps.endOfTurnMs ?? 1300;

    let closed = false;
    let ended = false;
    let transcript = "";
    let turnTimer: ReturnType<typeof setTimeout> | undefined;
    let levelTimer: ReturnType<typeof setInterval> | undefined;
    let stream: MediaStream | undefined;
    let levels: ReturnType<typeof meter> | undefined;
    let rec: Recognition | undefined;

    const cleanup = () => {
      clearTimeout(turnTimer);
      clearInterval(levelTimer);
      if (rec) {
        rec.onresult = rec.onerror = rec.onend = null;
        rec.abort();
      }
      levels?.close();
      stream?.getTracks().forEach((t) => t.stop());
      onLevel(0);
    };
    // Report once, then stop everything; the machine closes the session after.
    const finish = (report: () => void) => {
      if (ended || closed) return;
      ended = true;
      cleanup();
      report();
    };

    if (!Recognition) {
      queueMicrotask(() => finish(() => onError("This browser has no speech recognition. Try Chrome, Edge or Safari, or switch Voice to the scripted demo.")));
      return { close: () => void (closed = true) };
    }

    // Ask for the mic first: its errors are clearer than the recognizer's, and it drives the level meter.
    getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(
      (s) => {
        if (closed || ended) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        levels = meter(s);
        levelTimer = setInterval(() => onLevel(levels!.read()), 50);

        rec = new Recognition();
        rec.lang = deps.lang ?? "en-US";
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (e) => {
          transcript = joinResults(e.results);
          onPartial(transcript);
          clearTimeout(turnTimer);
          if (transcript) turnTimer = setTimeout(() => finish(onDone), endOfTurnMs);
        };
        rec.onerror = (e) => {
          // "aborted" is our own abort(); "no-speech" with words already heard is just the end of the turn.
          if (e.error === "aborted") return;
          if (e.error === "no-speech" && transcript) return finish(onDone);
          finish(() => onError(describeRecognitionError(e.error)));
        };
        // The service ends the session on its own after a long silence.
        rec.onend = () => finish(transcript ? onDone : () => onError(describeRecognitionError("no-speech")));
        try {
          rec.start();
        } catch {
          finish(() => onError("Voice input could not start. Try again."));
        }
      },
      (err) => finish(() => onError(describeMicError(err))),
    );

    return {
      close() {
        if (closed) return;
        closed = true;
        if (!ended) cleanup();
      },
    };
  };
}

export const startBrowserVoice = createBrowserVoice();
