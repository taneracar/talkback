import { assign, fromCallback, setup, type ActorRefFrom } from "xstate";
import type { ChatResponse } from "../gen/talkback/v1/assistant_pb";
import type { VoiceStarter } from "../voice/simulatedVoice";

export const MAX_RECONNECTS = 3;

export interface ActionUi {
  id: string;
  title: string;
  label: string;
  percent: number;
  status: "running" | "done" | "failed";
  summary?: string;
  /** Step labels in the order they arrived, for the step list. */
  steps?: string[];
}

/** A reply is an ordered list of parts, so text written after an action shows up after it. */
export type Part = { kind: "text"; text: string } | { kind: "action"; action: ActionUi };

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  parts: Part[];
  /** How an assistant reply ended. Missing for history and finished replies. */
  ending?: "stopped" | "failed";
}

export interface Draft {
  requestId: string;
  userText: string;
  parts: Part[];
  lastSeq: number;
  /** How the request was made. Replies to spoken requests are read aloud. */
  via: "text" | "voice";
}

export const textOf = (parts: Part[]) =>
  parts
    .filter((p): p is Extract<Part, { kind: "text" }> => p.kind === "text")
    .map((p) => p.text.trim())
    .join("\n\n");

/**
 * What to read aloud: the text, plus each finished action's summary, so a
 * listener hears what was done. Stops at a running action, so the text before
 * it never shifts while the reply streams.
 */
export function speakableOf(parts: Part[]): string {
  const out: string[] = [];
  for (const p of parts) {
    if (p.kind === "text") out.push(p.text.trim());
    else if (p.action.status === "running") break;
    else if (p.action.summary) out.push(p.action.summary.trim());
  }
  return out.filter(Boolean).join("\n\n");
}

export const actionsOf = (parts: Part[]) =>
  parts.filter((p): p is Extract<Part, { kind: "action" }> => p.kind === "action").map((p) => p.action);

export interface ChatContext {
  conversationId: string;
  messages: UiMessage[];
  draft: Draft | null;
  /** Reconnect attempts for the current reply. */
  attempt: number;
  error: string | null;
  transcript: string;
  /** Why the last voice session ended early (mic blocked, nothing heard). */
  voiceError: string | null;
}

export type StreamEvent =
  | { type: "STREAM.EVENT"; event: ChatResponse }
  | { type: "STREAM.ERROR"; retryable: boolean; message: string };

export type ChatEvent =
  | { type: "SEED"; messages: UiMessage[] }
  | { type: "SUBMIT"; text: string }
  | { type: "VOICE.START" }
  | { type: "VOICE.PARTIAL"; text: string }
  | { type: "VOICE.STOP" }
  | { type: "VOICE.DONE" }
  | { type: "VOICE.ERROR"; message: string }
  | { type: "VOICE.CANCEL" }
  | { type: "STOP" }
  | { type: "RETRY" }
  | { type: "DISMISS" }
  | { type: "ONLINE" }
  | StreamEvent;

export interface StreamInput {
  conversationId: string;
  requestId: string;
  text: string;
  resumeAfterSeq: number;
}

/** Applies one streamed event to the draft. Events at or below lastSeq are replays and are ignored. */
export function applyEvent(draft: Draft, res: ChatResponse): Draft {
  if (res.seq <= draft.lastSeq) return draft;
  const e = res.event;
  let parts = draft.parts;
  const patchAction = (id: string, patch: Partial<ActionUi>) =>
    parts.map((p) => (p.kind === "action" && p.action.id === id ? { ...p, action: { ...p.action, ...patch } } : p));
  switch (e.case) {
    case "textDelta": {
      const last = parts.at(-1);
      parts =
        last?.kind === "text"
          ? [...parts.slice(0, -1), { kind: "text", text: last.text + e.value.text }]
          : [...parts, { kind: "text", text: e.value.text.trimStart() }];
      break;
    }
    case "actionStarted":
      parts = [
        ...parts,
        {
          kind: "action",
          action: { id: e.value.actionId, title: e.value.title, label: "Starting", percent: 0, status: "running" },
        },
      ];
      break;
    case "actionProgress":
      parts = parts.map((p) =>
        p.kind === "action" && p.action.id === e.value.actionId
          ? {
              ...p,
              action: {
                ...p.action,
                label: e.value.label,
                percent: e.value.percent,
                steps: p.action.steps?.at(-1) === e.value.label ? p.action.steps : [...(p.action.steps ?? []), e.value.label],
              },
            }
          : p,
      );
      break;
    case "actionFinished":
      parts = patchAction(e.value.actionId, {
        status: e.value.ok ? "done" : "failed",
        percent: 100,
        label: e.value.ok ? "Done" : "Failed",
        summary: e.value.summary,
      });
      break;
  }
  return { ...draft, parts, lastSeq: res.seq };
}

function draftToMessage(d: Draft, id: string, ending?: UiMessage["ending"]): UiMessage {
  const parts = d.parts.map((p): Part =>
    p.kind === "action" && ending && p.action.status === "running"
      ? { kind: "action", action: { ...p.action, status: "failed", label: "Interrupted" } }
      : p.kind === "text"
        ? { kind: "text", text: p.text.trim() }
        : p,
  );
  return { id, role: "assistant", parts, ending };
}

let counter = 0;
const newRequestId = () => `req-${Date.now().toString(36)}-${(counter++).toString(36)}`;

export type ChatStreamActor = ReturnType<typeof fromCallback<StreamEvent, StreamInput>>;

export function createChatMachine(deps: {
  chatStream: ChatStreamActor;
  startVoice: VoiceStarter;
  onLevel: (level: number) => void;
  backoffMs?: (attempt: number) => number;
  isOnline?: () => boolean;
}) {
  const backoffMs = deps.backoffMs ?? ((attempt: number) => 400 * 2 ** (attempt - 1));
  const isOnline = deps.isOnline ?? (() => (typeof navigator === "undefined" ? true : navigator.onLine));

  return setup({
    types: {
      context: {} as ChatContext,
      events: {} as ChatEvent,
      input: {} as { conversationId: string },
    },
    actors: {
      chatStream: deps.chatStream,
      voice: fromCallback<ChatEvent>(({ sendBack }) => {
        const session = deps.startVoice({
          onPartial: (text) => sendBack({ type: "VOICE.PARTIAL", text }),
          onLevel: deps.onLevel,
          onDone: () => sendBack({ type: "VOICE.DONE" }),
          onError: (message) => sendBack({ type: "VOICE.ERROR", message }),
        });
        return () => session.close();
      }),
    },
    delays: {
      backoff: ({ context }) => backoffMs(context.attempt),
    },
    guards: {
      hasText: ({ event }) => event.type === "SUBMIT" && event.text.trim().length > 0,
      hasTranscript: ({ context }) => context.transcript.trim().length > 0,
      canReconnect: ({ context, event }) =>
        event.type === "STREAM.ERROR" && event.retryable && context.attempt < MAX_RECONNECTS,
      isReplyDone: ({ event }) => event.type === "STREAM.EVENT" && event.event.event.case === "replyDone",
      online: () => isOnline(),
    },
    actions: {
      startDraft: assign(({ context, event }) => {
        const text = event.type === "SUBMIT" ? event.text.trim() : context.transcript.trim();
        return {
          messages: [...context.messages, { id: `local-${newRequestId()}`, role: "user" as const, parts: [{ kind: "text" as const, text }] }],
          draft: {
            requestId: newRequestId(),
            userText: text,
            parts: [],
            lastSeq: 0,
            via: event.type === "SUBMIT" ? ("text" as const) : ("voice" as const),
          },
          attempt: 0,
          error: null,
          transcript: "",
        };
      }),
      applyStreamEvent: assign({
        draft: ({ context, event }) =>
          event.type === "STREAM.EVENT" && context.draft ? applyEvent(context.draft, event.event) : context.draft,
        attempt: ({ context, event }) =>
          // Any new progress means the connection is healthy again.
          event.type === "STREAM.EVENT" && context.draft && event.event.seq > context.draft.lastSeq ? 0 : context.attempt,
      }),
      finishReply: assign(({ context }) => {
        const d = context.draft!;
        // Keep the request id as the UI id so the live bubble is reused, not remounted.
        return { messages: [...context.messages, draftToMessage(d, d.requestId)], draft: null, error: null, attempt: 0 };
      }),
      endReply: assign(({ context }, params: { ending: "stopped" | "failed" }) => {
        const d = context.draft;
        if (!d) return {};
        return {
          messages: [...context.messages, draftToMessage(d, d.requestId, params.ending)],
          draft: null,
          error: null,
          attempt: 0,
        };
      }),
      countAttempt: assign({ attempt: ({ context }) => context.attempt + 1 }),
      setError: assign({
        error: ({ event }) => (event.type === "STREAM.ERROR" ? event.message : "Something went wrong"),
      }),
      resetAttempts: assign({ attempt: 0, error: null }),
    },
  }).createMachine({
    id: "chat",
    context: ({ input }) => ({
      conversationId: input.conversationId,
      messages: [],
      draft: null,
      attempt: 0,
      error: null,
      transcript: "",
      voiceError: null,
    }),
    initial: "idle",
    states: {
      idle: {
        on: {
          SEED: { actions: assign({ messages: ({ event }) => event.messages }) },
          SUBMIT: { guard: "hasText", target: "streaming", actions: "startDraft" },
          "VOICE.START": { target: "listening", actions: assign({ transcript: "", voiceError: null }) },
          DISMISS: { actions: assign({ voiceError: null }) },
        },
      },
      listening: {
        invoke: { src: "voice" },
        on: {
          "VOICE.PARTIAL": { actions: assign({ transcript: ({ event }) => event.text }) },
          "VOICE.STOP": [
            { guard: "hasTranscript", target: "streaming", actions: "startDraft" },
            { target: "idle" },
          ],
          // The voice session decided the user finished their turn.
          "VOICE.DONE": [
            { guard: "hasTranscript", target: "streaming", actions: "startDraft" },
            { target: "idle", actions: assign({ voiceError: "I didn't catch anything. Try again." }) },
          ],
          "VOICE.ERROR": {
            target: "idle",
            actions: assign({ transcript: "", voiceError: ({ event }) => event.message }),
          },
          "VOICE.CANCEL": { target: "idle", actions: assign({ transcript: "" }) },
        },
      },
      streaming: {
        invoke: {
          src: "chatStream",
          input: ({ context }) => ({
            conversationId: context.conversationId,
            requestId: context.draft!.requestId,
            text: context.draft!.userText,
            resumeAfterSeq: context.draft!.lastSeq,
          }),
        },
        on: {
          "STREAM.EVENT": [
            { guard: "isReplyDone", target: "idle", actions: ["applyStreamEvent", "finishReply"] },
            { actions: "applyStreamEvent" },
          ],
          "STREAM.ERROR": [
            { guard: "canReconnect", target: "reconnecting", actions: "countAttempt" },
            { target: "failed", actions: "setError" },
          ],
          STOP: { target: "idle", actions: { type: "endReply", params: { ending: "stopped" } } },
        },
      },
      reconnecting: {
        after: {
          backoff: [{ guard: "online", target: "streaming" }, { target: "offline" }],
        },
        on: {
          STOP: { target: "idle", actions: { type: "endReply", params: { ending: "stopped" } } },
        },
      },
      offline: {
        on: {
          ONLINE: { target: "streaming" },
          STOP: { target: "idle", actions: { type: "endReply", params: { ending: "stopped" } } },
        },
      },
      failed: {
        on: {
          RETRY: { target: "streaming", actions: "resetAttempts" },
          DISMISS: { target: "idle", actions: { type: "endReply", params: { ending: "failed" } } },
          STOP: { target: "idle", actions: { type: "endReply", params: { ending: "failed" } } },
        },
      },
    },
  });
}

export type ChatMachine = ReturnType<typeof createChatMachine>;
export type ChatActorRef = ActorRefFrom<ChatMachine>;

/** What the UI shows, derived from machine state + context. */
export type Presence = "idle" | "listening" | "thinking" | "responding" | "reconnecting" | "offline" | "failed";

export function presenceOf(state: string, ctx: Pick<ChatContext, "draft">): Presence {
  switch (state) {
    case "listening":
      return "listening";
    case "streaming":
      return ctx.draft && ctx.draft.parts.length ? "responding" : "thinking";
    case "reconnecting":
      return "reconnecting";
    case "offline":
      return "offline";
    case "failed":
      return "failed";
    default:
      return "idle";
  }
}
