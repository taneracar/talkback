import type { Presence } from "../chat/chatMachine";

// Kept apart from Orb.tsx so the page can use the colours without loading Three.js.
/** Per-state look: wobble amount, speed, and two colors (b is also the glow). */
export const LOOK: Record<Presence, { amp: number; speed: number; a: string; b: string }> = {
  idle: { amp: 0.07, speed: 0.4, a: "#e4ddff", b: "#7b6cf6" },
  listening: { amp: 0.13, speed: 1.3, a: "#c6f4ff", b: "#1fa5c9" },
  thinking: { amp: 0.1, speed: 2.2, a: "#f0d6ff", b: "#9a4fe0" },
  responding: { amp: 0.14, speed: 1.0, a: "#ffe6c7", b: "#f08a4b" },
  reconnecting: { amp: 0.05, speed: 3.0, a: "#fff1c2", b: "#d9a21b" },
  offline: { amp: 0.02, speed: 0.2, a: "#ececf0", b: "#8a8a96" },
  failed: { amp: 0.04, speed: 0.4, a: "#ffd6dc", b: "#d42a4a" },
};
