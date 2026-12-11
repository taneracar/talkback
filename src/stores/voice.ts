import { atom } from "nanostores";
import { canUseMicrophone } from "../voice/browserVoice";

/** Live microphone level, 0..1. Kept out of React state: it changes ~60 times a second. */
export const $voiceLevel = atom(0);

/** Where voice input comes from: the real microphone, or the scripted demo session. */
export type VoiceMode = "microphone" | "scripted";

const stored = (key: string) => (typeof localStorage !== "undefined" ? localStorage.getItem(key) : null);

export const $voiceMode = atom<VoiceMode>(
  (stored("voice") as VoiceMode | null) ?? (canUseMicrophone() ? "microphone" : "scripted"),
);
$voiceMode.listen((v) => {
  if (typeof localStorage !== "undefined") localStorage.setItem("voice", v);
});

/** Read replies to spoken requests aloud. */
export const $speakReplies = atom(stored("speak") !== "off");
$speakReplies.listen((v) => {
  if (typeof localStorage !== "undefined") localStorage.setItem("speak", v ? "on" : "off");
});
