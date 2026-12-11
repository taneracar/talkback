import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserVoice,
  describeMicError,
  joinResults,
  levelFromBytes,
  type Recognition,
  type RecognitionResult,
} from "./browserVoice";

const result = (transcript: string, isFinal = false): RecognitionResult => Object.assign([{ transcript }], { isFinal }) as never;

class FakeRecognition implements Recognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: Recognition["onresult"] = null;
  onerror: Recognition["onerror"] = null;
  onend: Recognition["onend"] = null;
  started = false;
  aborted = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  abort() {
    this.aborted = true;
  }
  hear(...texts: string[]) {
    this.onresult?.({ results: texts.map((t, i) => result(t, i < texts.length - 1)) });
  }
}

function setup(opts: { micError?: unknown } = {}) {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const meterClose = vi.fn();
  const start = createBrowserVoice({
    Recognition: FakeRecognition,
    getUserMedia: () => (opts.micError ? Promise.reject(opts.micError) : Promise.resolve(stream)),
    meter: () => ({ read: () => 0.5, close: meterClose }),
    endOfTurnMs: 1000,
  });
  const cb = { onPartial: vi.fn(), onLevel: vi.fn(), onDone: vi.fn(), onError: vi.fn() };
  const session = start(cb);
  return { cb, session, track, meterClose, rec: () => FakeRecognition.last! };
}

describe("browser voice", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecognition.last = null;
  });
  afterEach(() => vi.useRealTimers());

  it("streams the transcript, and a pause after speech ends the turn", async () => {
    const { cb, rec, track, meterClose } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(rec().started).toBe(true);
    expect(rec()).toMatchObject({ continuous: true, interimResults: true, lang: "en-US" });
    rec().hear("remind me");
    rec().hear("Remind me to ", "call mom");
    expect(cb.onPartial).toHaveBeenLastCalledWith("Remind me to call mom");
    await vi.advanceTimersByTimeAsync(900);
    rec().hear("Remind me to ", "call mom tonight");
    await vi.advanceTimersByTimeAsync(900);
    expect(cb.onDone).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(cb.onDone).toHaveBeenCalledOnce();
    expect(rec().aborted).toBe(true);
    expect(track.stop).toHaveBeenCalled();
    expect(meterClose).toHaveBeenCalled();
  });

  it("reports the mic level while listening, and 0 when it stops", async () => {
    const { cb, session } = setup();
    await vi.advanceTimersByTimeAsync(120);
    expect(cb.onLevel).toHaveBeenCalledWith(0.5);
    session.close();
    expect(cb.onLevel).toHaveBeenLastCalledWith(0);
  });

  it("a blocked microphone is an error with a clear message, and recognition never starts", async () => {
    const { cb } = setup({ micError: new DOMException("no", "NotAllowedError") });
    await vi.advanceTimersByTimeAsync(0);
    expect(cb.onError).toHaveBeenCalledWith(expect.stringContaining("Microphone access was blocked"));
    expect(FakeRecognition.last).toBeNull();
  });

  it("silence: no-speech with nothing heard is an error; with words heard it ends the turn", async () => {
    const a = setup();
    await vi.advanceTimersByTimeAsync(0);
    a.rec().onerror?.({ error: "no-speech" });
    expect(a.cb.onError).toHaveBeenCalledWith("I didn't catch anything. Try again.");

    const b = setup();
    await vi.advanceTimersByTimeAsync(0);
    b.rec().hear("hello");
    b.rec().onerror?.({ error: "no-speech" });
    expect(b.cb.onDone).toHaveBeenCalledOnce();
    expect(b.cb.onError).not.toHaveBeenCalled();
  });

  it("reports at most once, and nothing after close", async () => {
    const { cb, session, rec } = setup();
    await vi.advanceTimersByTimeAsync(0);
    rec().hear("hi");
    session.close();
    rec().onend?.();
    await vi.advanceTimersByTimeAsync(2000);
    expect(cb.onDone).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
  });

  it("closing before the mic opens releases it once it does", async () => {
    const { session, track } = setup();
    session.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(track.stop).toHaveBeenCalled();
    expect(FakeRecognition.last).toBeNull();
  });
});

describe("helpers", () => {
  it("joinResults joins final and interim text", () => {
    expect(joinResults([result("Book a ", true), result(" table  for two")])).toBe("Book a table for two");
  });
  it("levelFromBytes maps silence to 0 and a loud signal to 1", () => {
    expect(levelFromBytes(new Uint8Array(64).fill(128))).toBe(0);
    expect(levelFromBytes(new Uint8Array(64).map((_, i) => (i % 2 ? 255 : 1)))).toBe(1);
  });
  it("describeMicError names the common cases", () => {
    expect(describeMicError(new DOMException("x", "NotFoundError"))).toMatch(/No microphone/);
    expect(describeMicError(new DOMException("x", "NotReadableError"))).toMatch(/in use/);
  });
});
