import { afterEach, describe, expect, it, vi } from "vitest";
import { createSpeaker, pickVoice, takeSentences, type Synth } from "./speaker";

describe("takeSentences", () => {
  it("returns only complete sentences while streaming, and the rest when final", () => {
    const text = "On it. I'll take care of that and show";
    expect(takeSentences(text, 0, false)).toEqual({ chunks: ["On it."], next: 6 });
    expect(takeSentences(text, 6, false)).toEqual({ chunks: [], next: 6 });
    expect(takeSentences(text, 6, true)).toEqual({ chunks: ["I'll take care of that and show"], next: text.length });
  });

  it("waits for the space after a period, so 3.5 or a half-streamed word is not split", () => {
    expect(takeSentences("It costs 3.5 dollars", 0, false).chunks).toEqual([]);
    expect(takeSentences("Done.", 0, false).chunks).toEqual([]);
    expect(takeSentences("Done. Next", 0, false).chunks).toEqual(["Done."]);
  });

  it("treats a paragraph break as a boundary", () => {
    expect(takeSentences("Done: added for 9:00 AM\n\nAnything", 0, false).chunks).toEqual(["Done: added for 9:00 AM"]);
  });
});

describe("pickVoice", () => {
  const v = (name: string, lang: string) => ({ name, lang }) as SpeechSynthesisVoice;
  it("prefers a natural English voice, else any English one", () => {
    expect(pickVoice([v("Thomas", "fr-FR"), v("Fred", "en-US"), v("Samantha", "en-US")])?.name).toBe("Samantha");
    expect(pickVoice([v("Thomas", "fr-FR"), v("Daniel", "en-GB")])?.name).toBe("Daniel");
    expect(pickVoice([v("Thomas", "fr-FR")])).toBeUndefined();
  });
});

describe("speaker", () => {
  afterEach(() => vi.useRealTimers());

  function fakeSynth() {
    const queue: SpeechSynthesisUtterance[] = [];
    const synth: Synth & { said: string[]; cancels: number } = {
      said: [],
      cancels: 0,
      speak: (u) => {
        queue.push(u);
        synth.said.push(u.text);
      },
      cancel: () => {
        synth.cancels += 1;
        queue.length = 0;
      },
      getVoices: () => [],
    };
    const finishNext = () => queue.shift()?.onend?.({} as SpeechSynthesisEvent);
    return { synth, finishNext };
  }
  const makeUtterance = (text: string) => ({ text }) as SpeechSynthesisUtterance;

  it("speaks each sentence once as the reply grows, and is speaking until the last one ends", () => {
    const { synth, finishNext } = fakeSynth();
    const s = createSpeaker({ synth, makeUtterance });
    s.feed("r1", "On it.", false);
    s.feed("r1", "On it. I'll do", false);
    s.feed("r1", "On it. I'll do that. Then", false);
    s.feed("r1", "On it. I'll do that. Then done", true);
    expect(synth.said).toEqual(["On it.", "I'll do that.", "Then done"]);
    expect(s.$speaking.get()).toBe(true);
    finishNext();
    finishNext();
    expect(s.$speaking.get()).toBe(true);
    finishNext();
    expect(s.$speaking.get()).toBe(false);
  });

  it("a new reply cancels the old one; cancel stops at once", () => {
    const { synth } = fakeSynth();
    const s = createSpeaker({ synth, makeUtterance });
    s.feed("r1", "First reply. More", false);
    s.feed("r2", "Second. ", false);
    expect(synth.said).toEqual(["First reply.", "Second."]);
    expect(synth.cancels).toBe(1);
    s.cancel();
    expect(s.$speaking.get()).toBe(false);
    expect(synth.cancels).toBe(2);
  });

  it("pulses the level while speaking and resets it after", () => {
    vi.useFakeTimers();
    const { synth, finishNext } = fakeSynth();
    const onLevel = vi.fn();
    const s = createSpeaker({ synth, makeUtterance, onLevel });
    s.feed("r1", "Hi there.", true);
    vi.advanceTimersByTime(200);
    expect(onLevel.mock.calls.some(([l]) => l > 0)).toBe(true);
    finishNext();
    expect(onLevel).toHaveBeenLastCalledWith(0);
  });
});
