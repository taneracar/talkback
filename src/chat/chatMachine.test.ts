import { create } from "@bufbuild/protobuf";
import { createClient, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import { createActor, waitFor } from "xstate";
import { AssistantService, ChatResponseSchema, TextDeltaSchema } from "../gen/talkback/v1/assistant_pb";
import { createFakeAssistant, defaultFaults, replyText, scriptReply, type Faults } from "../server/fakeAssistant";
import type { VoiceStarter } from "../voice/simulatedVoice";
import { MAX_RECONNECTS, actionsOf, applyEvent, createChatMachine, presenceOf, speakableOf, textOf, type Draft } from "./chatMachine";
import { createChatStream } from "./chatStream";

function setup(faults: Partial<Faults> = {}, opts: { online?: () => boolean; voice?: VoiceStarter } = {}) {
  const f: Faults = { ...defaultFaults, eventDelayMs: 0, ...faults };
  const fake = createFakeAssistant(() => f);
  const client = createClient(AssistantService, createRouterTransport(fake.routes));
  const chat = vi.spyOn(client, "chat");
  const machine = createChatMachine({
    chatStream: createChatStream(client),
    startVoice: opts.voice ?? (() => ({ close() {} })),
    onLevel: () => {},
    backoffMs: () => 0,
    isOnline: opts.online,
  });
  const actor = createActor(machine, { input: { conversationId: "errands" } }).start();
  return { actor, faults: f, client, chat };
}

const lastAssistant = (actor: ReturnType<typeof setup>["actor"]) => actor.getSnapshot().context.messages.at(-1)!;

describe("chat machine", () => {
  it("streams a reply with text and action parts in order", async () => {
    const { actor } = setup();
    actor.send({ type: "SUBMIT", text: "Remind me to call mom" });
    expect(actor.getSnapshot().value).toBe("streaming");
    expect(presenceOf("streaming", actor.getSnapshot().context)).toBe("thinking");

    await waitFor(actor, (s) => s.matches("idle"));
    const [user, reply] = actor.getSnapshot().context.messages;
    expect(user.role).toBe("user");
    expect(reply.parts.map((p) => p.kind)).toEqual(["text", "action", "text"]);
    expect(actionsOf(reply.parts)[0]).toMatchObject({ status: "done", percent: 100 });
    expect(textOf(reply.parts)).toBe(replyText(scriptReply("Remind me to call mom", "x")));
    expect(reply.ending).toBeUndefined();
  });

  it("ignores empty input", () => {
    const { actor } = setup();
    actor.send({ type: "SUBMIT", text: "   " });
    expect(actor.getSnapshot().value).toBe("idle");
    expect(actor.getSnapshot().context.messages).toHaveLength(0);
  });

  it("reconnects after drops and resumes without duplicating text", async () => {
    const { actor, chat } = setup({ drops: 2, dropAfterEvents: 4 });
    const seen: string[] = [];
    actor.subscribe((s) => seen.push(s.value as string));
    actor.send({ type: "SUBMIT", text: "hello there" });
    await waitFor(actor, (s) => s.matches("idle"));

    expect(seen.filter((v, i) => v === "reconnecting" && seen[i - 1] !== v)).toHaveLength(2);
    expect(chat.mock.calls.map((c) => c[0].resumeAfterSeq)).toEqual([0, 4, 8]);
    // Same request id on every attempt, so the server resumes the same reply.
    expect(new Set(chat.mock.calls.map((c) => c[0].requestId)).size).toBe(1);
    expect(textOf(lastAssistant(actor).parts)).toBe(replyText(scriptReply("hello there", "x")));
  });

  it("resets the reconnect budget once the stream makes progress", async () => {
    // Each attempt delivers 2 new events before dropping; 6 drops would exceed 3 retries without the reset.
    const { actor } = setup({ drops: 6, dropAfterEvents: 2 });
    actor.send({ type: "SUBMIT", text: "a fairly long message so the reply has many words in it" });
    await waitFor(actor, (s) => s.matches("idle") || s.matches("failed"));
    expect(actor.getSnapshot().value).toBe("idle");
  });

  it("gives up after the retry budget when no progress is made, and Retry resumes", async () => {
    const { actor, chat } = setup({ drops: MAX_RECONNECTS + 1, dropAfterEvents: 0 });
    actor.send({ type: "SUBMIT", text: "hi" });
    const failed = await waitFor(actor, (s) => s.matches("failed"));
    expect(failed.context.error).toMatch(/connection dropped/i);
    expect(chat).toHaveBeenCalledTimes(MAX_RECONNECTS + 1);

    actor.send({ type: "RETRY" });
    await waitFor(actor, (s) => s.matches("idle"));
    expect(textOf(lastAssistant(actor).parts)).toBe(replyText(scriptReply("hi", "x")));
  });

  it("does not retry a non-retryable error; Dismiss keeps the turn marked as failed", async () => {
    const { actor, chat } = setup({ fatal: true });
    actor.send({ type: "SUBMIT", text: "hi" });
    const failed = await waitFor(actor, (s) => s.matches("failed"));
    expect(chat).toHaveBeenCalledTimes(1);
    expect(failed.context.error).toBe("The assistant can't answer on this account right now.");

    actor.send({ type: "DISMISS" });
    expect(actor.getSnapshot().value).toBe("idle");
    expect(lastAssistant(actor).ending).toBe("failed");
  });

  it("Stop ends the reply, keeps partial text, and ignores late events", async () => {
    const { actor } = setup({ eventDelayMs: 5 });
    actor.send({ type: "SUBMIT", text: "Remind me to stretch" });
    await waitFor(actor, (s) => (s.context.draft?.parts.length ?? 0) > 0);
    actor.send({ type: "STOP" });
    const msg = lastAssistant(actor);
    expect(msg.ending).toBe("stopped");
    const before = textOf(msg.parts);
    await new Promise((r) => setTimeout(r, 60));
    expect(textOf(lastAssistant(actor).parts)).toBe(before);
    expect(actor.getSnapshot().context.messages).toHaveLength(2);
  });

  it("marks a running action as interrupted when stopped", async () => {
    const { actor } = setup({ eventDelayMs: 5 });
    actor.send({ type: "SUBMIT", text: "book a table" });
    await waitFor(actor, (s) => actionsOf(s.context.draft?.parts ?? []).length > 0);
    actor.send({ type: "STOP" });
    expect(actionsOf(lastAssistant(actor).parts)[0]).toMatchObject({ status: "failed", label: "Interrupted" });
  });

  it("waits for the network when offline, then resumes on ONLINE", async () => {
    let online = false;
    const { actor } = setup({ drops: 1, dropAfterEvents: 2 }, { online: () => online });
    actor.send({ type: "SUBMIT", text: "hi" });
    await waitFor(actor, (s) => s.matches("offline"));
    online = true;
    actor.send({ type: "ONLINE" });
    await waitFor(actor, (s) => s.matches("idle"));
    expect(lastAssistant(actor).ending).toBeUndefined();
  });

  it("voice: partial transcripts, then Send submits the transcript", async () => {
    const closed = vi.fn();
    let emit: (t: string) => void = () => {};
    const { actor } = setup({}, { voice: ({ onPartial }) => ((emit = onPartial), { close: closed }) });
    actor.send({ type: "VOICE.START" });
    expect(actor.getSnapshot().value).toBe("listening");
    emit("call the");
    emit("call the dentist");
    expect(actor.getSnapshot().context.transcript).toBe("call the dentist");
    actor.send({ type: "VOICE.STOP" });
    expect(closed).toHaveBeenCalled();
    expect(actor.getSnapshot().context.messages.at(-1)).toMatchObject({
      role: "user",
      parts: [{ kind: "text", text: "call the dentist" }],
    });
    await waitFor(actor, (s) => s.matches("idle"));
  });

  it("voice: the session ending the turn submits the transcript as a voice request", async () => {
    let cb!: Parameters<VoiceStarter>[0];
    const { actor } = setup({}, { voice: (c) => ((cb = c), { close() {} }) });
    actor.send({ type: "SUBMIT", text: "typed" });
    expect(actor.getSnapshot().context.draft?.via).toBe("text");
    await waitFor(actor, (s) => s.matches("idle"));
    actor.send({ type: "VOICE.START" });
    cb.onPartial("call the dentist");
    cb.onDone();
    expect(actor.getSnapshot().value).toBe("streaming");
    expect(actor.getSnapshot().context.draft).toMatchObject({ userText: "call the dentist", via: "voice" });
    await waitFor(actor, (s) => s.matches("idle"));
  });

  it("voice: an error or an empty turn returns to idle with a message that Dismiss or Talk clears", () => {
    let cb!: Parameters<VoiceStarter>[0];
    const { actor } = setup({}, { voice: (c) => ((cb = c), { close() {} }) });
    actor.send({ type: "VOICE.START" });
    cb.onError("Microphone access was blocked.");
    expect(actor.getSnapshot().value).toBe("idle");
    expect(actor.getSnapshot().context.voiceError).toBe("Microphone access was blocked.");
    actor.send({ type: "DISMISS" });
    expect(actor.getSnapshot().context.voiceError).toBeNull();
    actor.send({ type: "VOICE.START" });
    cb.onDone();
    expect(actor.getSnapshot().context.voiceError).toMatch(/didn't catch/);
    actor.send({ type: "VOICE.START" });
    expect(actor.getSnapshot().context.voiceError).toBeNull();
    expect(actor.getSnapshot().context.messages).toHaveLength(0);
  });

  it("voice: stopping with nothing heard, or cancelling, sends nothing", () => {
    const { actor } = setup();
    actor.send({ type: "VOICE.START" });
    actor.send({ type: "VOICE.STOP" });
    expect(actor.getSnapshot().value).toBe("idle");
    actor.send({ type: "VOICE.START" });
    actor.send({ type: "VOICE.PARTIAL", text: "never mind" });
    actor.send({ type: "VOICE.CANCEL" });
    expect(actor.getSnapshot().value).toBe("idle");
    expect(actor.getSnapshot().context.messages).toHaveLength(0);
  });
});

describe("speakableOf", () => {
  it("reads text and finished action summaries, and stops at a running action", () => {
    const action = (status: "running" | "done", summary?: string) => ({
      kind: "action" as const,
      action: { id: "a", title: "t", label: "l", percent: 50, status, summary },
    });
    expect(speakableOf([{ kind: "text", text: "On it. " }, action("running"), { kind: "text", text: "Later" }])).toBe("On it.");
    expect(speakableOf([{ kind: "text", text: "On it." }, action("done", "Done: added."), { kind: "text", text: "More?" }])).toBe(
      "On it.\n\nDone: added.\n\nMore?",
    );
  });
});

describe("applyEvent", () => {
  const delta = (seq: number, text: string) =>
    create(ChatResponseSchema, { seq, event: { case: "textDelta", value: create(TextDeltaSchema, { text }) } });
  const empty: Draft = { requestId: "r", userText: "u", parts: [], lastSeq: 0, via: "text" };

  it("ignores events at or below lastSeq (replays after a resume)", () => {
    let d = applyEvent(empty, delta(1, "Hello "));
    d = applyEvent(d, delta(2, "world"));
    d = applyEvent(d, delta(2, "world"));
    d = applyEvent(d, delta(1, "Hello "));
    expect(textOf(d.parts)).toBe("Hello world");
    expect(d.lastSeq).toBe(2);
  });
});
