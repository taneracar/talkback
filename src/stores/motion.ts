import { atom, computed, onMount } from "nanostores";

export type MotionPref = "system" | "reduce" | "full";

export const $motionPref = atom<MotionPref>(
  (typeof localStorage !== "undefined" && (localStorage.getItem("motion") as MotionPref | null)) || "system",
);
$motionPref.listen((v) => {
  if (typeof localStorage !== "undefined") localStorage.setItem("motion", v);
});

const QUERY = "(prefers-reduced-motion: reduce)";
export const $systemReducedMotion = atom(
  typeof matchMedia !== "undefined" ? matchMedia(QUERY).matches : false,
);
onMount($systemReducedMotion, () => {
  if (typeof matchMedia === "undefined") return;
  const mq = matchMedia(QUERY);
  const update = () => $systemReducedMotion.set(mq.matches);
  update();
  mq.addEventListener("change", update);
  return () => mq.removeEventListener("change", update);
});

export const $reducedMotion = computed([$motionPref, $systemReducedMotion], (pref, system) =>
  pref === "system" ? system : pref === "reduce",
);
