import { Code, ConnectError } from "@connectrpc/connect";
import { fromCallback } from "xstate";
import type { AssistantClient } from "../api/client";
import type { StreamEvent, StreamInput } from "./chatMachine";

/** Codes worth retrying: the request may succeed if sent again. */
const RETRYABLE = new Set([Code.Unavailable, Code.DeadlineExceeded, Code.ResourceExhausted, Code.Aborted, Code.Unknown]);

const FRIENDLY: Partial<Record<Code, string>> = {
  [Code.PermissionDenied]: "The assistant can't answer on this account right now.",
  [Code.InvalidArgument]: "That message couldn't be sent.",
  [Code.NotFound]: "This conversation no longer exists.",
};

export function describeError(err: unknown): { retryable: boolean; message: string } {
  const ce = ConnectError.from(err);
  return {
    retryable: RETRYABLE.has(ce.code),
    message: FRIENDLY[ce.code] ?? "The connection dropped before the reply finished.",
  };
}

/** Streams one reply. Each new invocation resumes after input.resumeAfterSeq. */
export function createChatStream(client: AssistantClient) {
  return fromCallback<StreamEvent, StreamInput>(({ sendBack, input }) => {
    const ac = new AbortController();
    (async () => {
      let done = false;
      try {
        for await (const res of client.chat(
          {
            conversationId: input.conversationId,
            requestId: input.requestId,
            text: input.text,
            resumeAfterSeq: input.resumeAfterSeq,
          },
          { signal: ac.signal },
        )) {
          if (res.event.case === "replyDone") done = true;
          sendBack({ type: "STREAM.EVENT", event: res });
        }
        if (!done && !ac.signal.aborted)
          sendBack({ type: "STREAM.ERROR", retryable: true, message: "The reply ended early." });
      } catch (err) {
        if (ac.signal.aborted) return;
        sendBack({ type: "STREAM.ERROR", ...describeError(err) });
      }
    })();
    return () => ac.abort();
  });
}
