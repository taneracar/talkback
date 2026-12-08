import { atom } from "nanostores";
import { defaultFaults, type Faults } from "../server/fakeAssistant";

export const $faults = atom<Faults>({ ...defaultFaults });

export function setFault<K extends keyof Faults>(key: K, value: Faults[K]) {
  $faults.set({ ...$faults.get(), [key]: value });
}
