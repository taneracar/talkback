import { Code, ConnectError, createClient, createRouterTransport } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";
import { AssistantService } from "../gen/talkback/v1/assistant_pb";
import { createFakeAssistant, defaultFaults, replyText, scriptReply, tokenize } from "./fakeAssistant";

function client(faults = { ...defaultFaults, eventDelayMs: 0 }) {
  return createClient(AssistantService, createRouterTransport(createFakeAssistant(() => faults).routes));
}

async function collect(it: AsyncIterable<{ seq: number }>) {
  const out: number[] = [];
  for await (const e of it) out.push(e.seq);
  return out;
}

describe("fake assistant", () => {
  it("numbers events 1..n and ends with replyDone", () => {
    const events = scriptReply("hello", "m1");
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events.at(-1)!.event.case).toBe("replyDone");
  });

  it("keeps spacing when tokenizing", () => {
    expect(tokenize("a b  c").join("")).toBe("a b  c");
  });

  it("splits text runs around an action into paragraphs", () => {
    expect(replyText(scriptReply("remind me", "m1"))).toBe(
      "On it. I'll take care of that and show you each step while it runs.\n\nAnything else you want me to handle?",
    );
  });

  it("resumes the same reply for the same request id and stores it once", async () => {
    const c = client();
    const first = await collect(c.chat({ conversationId: "errands", requestId: "r1", text: "hi" }));
    const resumed = await collect(c.chat({ conversationId: "errands", requestId: "r1", text: "ignored", resumeAfterSeq: 3 }));
    expect(resumed).toEqual(first.slice(3));
    const convo = await c.getConversation({ conversationId: "errands" });
    expect(convo.messages.map((m) => m.text)).toEqual(["hi", replyText(scriptReply("hi", "x"))]);
    expect(convo.conversation!.title).toBe("hi");
  });

  it("drops with Unavailable on the configured attempts only", async () => {
    const c = client({ ...defaultFaults, eventDelayMs: 0, drops: 1, dropAfterEvents: 2 });
    const seen: number[] = [];
    const err = await (async () => {
      try {
        for await (const e of c.chat({ conversationId: "errands", requestId: "r1", text: "hi" })) seen.push(e.seq);
      } catch (e) {
        return ConnectError.from(e);
      }
    })();
    expect(seen).toEqual([1, 2]);
    expect(err?.code).toBe(Code.Unavailable);
    const rest = await collect(c.chat({ conversationId: "errands", requestId: "r1", text: "hi", resumeAfterSeq: 2 }));
    expect(rest[0]).toBe(3);
  });

  it("rejects bad requests with typed codes", async () => {
    const c = client();
    await expect(collect(c.chat({ conversationId: "nope", requestId: "r", text: "hi" }))).rejects.toMatchObject({
      code: Code.NotFound,
    });
    await expect(collect(c.chat({ conversationId: "errands", requestId: "", text: "hi" }))).rejects.toMatchObject({
      code: Code.InvalidArgument,
    });
    await expect(collect(c.chat({ conversationId: "errands", requestId: "r", text: "  " }))).rejects.toMatchObject({
      code: Code.InvalidArgument,
    });
  });
});
