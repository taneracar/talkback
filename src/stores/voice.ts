import { atom } from "nanostores";

/** Live microphone level, 0..1. Kept out of React state: it changes ~60 times a second. */
export const $voiceLevel = atom(0);
