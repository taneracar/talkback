import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, type ConnectRouter, type HandlerContext } from "@connectrpc/connect";
import {
  AssistantService,
  ActionFinishedSchema,
  ActionProgressSchema,
  ActionStartedSchema,
  ChatResponseSchema,
  ConversationSchema,
  ReplyDoneSchema,
  TextDeltaSchema,
  Message_Role,
  MessageSchema,
  type ChatResponse,
  type Conversation,
  type Message,
} from "../gen/talkback/v1/assistant_pb";

/**
 * In-browser stand-in for the assistant backend. It implements the real
 * generated service interface, so the client talks to it through a normal
 * Connect transport (createRouterTransport). Faults are injected per request
 * to exercise the client's reconnect and error paths.
 */
export interface Faults {
  /** Drop the stream this many times per reply before letting it finish. */
  drops: number;
  /** Events sent before each drop. */
  dropAfterEvents: number;
  /** Fail every Chat call with a non-retryable error. */
  fatal: boolean;
  /** Delay between streamed events, in ms. */
  eventDelayMs: number;
}

export const defaultFaults: Faults = { drops: 0, dropAfterEvents: 6, fatal: false, eventDelayMs: 35 };

interface Reply {
  messageId: string;
  conversationId: string;
  userText: string;
  events: ChatResponse[];
  attempts: number;
  committed: boolean;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/** Splits text into word-sized deltas, keeping the spaces. */
export function tokenize(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

const ACTION_WORDS = /\b(remind|book|schedule|send|order|plan)\b/i;

/** What each kind of request looks like while it runs. */
const PLAYBOOK: Record<string, { title: string; steps: Array<[string, number]>; summary: string }> = {
  remind: {
    title: "Setting a reminder",
    steps: [["Checking your calendar", 25], ["Finding a free slot", 60], ["Saving the reminder", 90]],
    summary: "Done: added for tomorrow at 9:00 AM.",
  },
  book: {
    title: "Making a booking",
    steps: [["Checking your calendar", 25], ["Looking for open tables", 60], ["Confirming the booking", 90]],
    summary: "Done: booked for Friday at 7:30 PM.",
  },
  schedule: {
    title: "Scheduling it",
    steps: [["Checking your calendar", 25], ["Finding a free slot", 60], ["Adding it to your calendar", 90]],
    summary: "Done: on your calendar for Tuesday at 10:00 AM.",
  },
  send: {
    title: "Sending it",
    steps: [["Finding the contact", 30], ["Writing the message", 65], ["Sending", 90]],
    summary: "Done: sent just now.",
  },
  order: {
    title: "Placing an order",
    steps: [["Checking past orders", 30], ["Building the cart", 65], ["Placing the order", 90]],
    summary: "Done: arriving tomorrow.",
  },
  plan: {
    title: "Putting a plan together",
    steps: [["Checking the weather", 25], ["Finding things nearby", 60], ["Laying out the day", 90]],
    summary: "Done: a three-stop plan is in your notes.",
  },
};

/** Deterministic reply script for a user message. */
export function scriptReply(userText: string, messageId: string): ChatResponse[] {
  const events: ChatResponse[] = [];
  const push = (event: ChatResponse["event"]) =>
    events.push(create(ChatResponseSchema, { seq: events.length + 1, event }));

  const verb = userText.match(ACTION_WORDS)?.[1]?.toLowerCase();
  const play = verb ? PLAYBOOK[verb] : undefined;
  const intro = play
    ? "On it. I'll take care of that and show you each step while it runs."
    : `You said: "${userText.trim()}". Here's a short answer, streamed word by word so you can start reading before I'm done.`;
  for (const t of tokenize(intro)) push({ case: "textDelta", value: create(TextDeltaSchema, { text: t }) });

  if (play) {
    const actionId = `${messageId}-a1`;
    push({ case: "actionStarted", value: create(ActionStartedSchema, { actionId, title: play.title }) });
    for (const [label, percent] of play.steps)
      push({ case: "actionProgress", value: create(ActionProgressSchema, { actionId, label, percent }) });
    push({
      case: "actionFinished",
      value: create(ActionFinishedSchema, { actionId, ok: true, summary: play.summary }),
    });
    for (const t of tokenize("Anything else you want me to handle?"))
      push({ case: "textDelta", value: create(TextDeltaSchema, { text: t }) });
  }
  push({ case: "replyDone", value: create(ReplyDoneSchema, { messageId }) });
  return events;
}

/** Final reply text as stored in history: text runs split by actions become paragraphs. */
export function replyText(events: ChatResponse[]): string {
  const runs: string[] = [""];
  for (const e of events) {
    if (e.event.case === "textDelta") runs[runs.length - 1] += e.event.value.text;
    else if (runs.at(-1)!.trim()) runs.push("");
  }
  return runs
    .map((r) => r.trim())
    .filter(Boolean)
    .join("\n\n");
}

export interface FakeAssistant {
  routes: (router: ConnectRouter) => void;
}

export function createFakeAssistant(getFaults: () => Faults, now: () => number = Date.now): FakeAssistant {
  let nextId = 1;
  const id = (p: string) => `${p}${nextId++}`;
  const conversations = new Map<string, { conversation: Conversation; messages: Message[] }>();
  const replies = new Map<string, Reply>();

  const seed = (cid: string, title: string, minutesAgo: number, lines: Array<[Message_Role, string]>) =>
    conversations.set(cid, {
      conversation: create(ConversationSchema, { id: cid, title, updatedAtMs: BigInt(now() - minutesAgo * 60_000) }),
      messages: lines.map(([role, text]) => create(MessageSchema, { id: id("m"), role, text })),
    });
  seed("weekend", "Weekend plans", 12, [
    [Message_Role.USER, "What should I do this weekend?"],
    [Message_Role.ASSISTANT, "You mentioned wanting a slow Saturday. How about a beach walk in the morning and the farmers market after?"],
  ]);
  seed("errands", "Errands", 90, []);

  const getConversation = (cid: string) => {
    const c = conversations.get(cid);
    if (!c) throw new ConnectError(`conversation ${cid} not found`, Code.NotFound);
    return c;
  };

  return {
    routes(router) {
      router.service(AssistantService, {
        listConversations() {
          const list = [...conversations.values()]
            .map((c) => c.conversation)
            .sort((a, b) => Number(b.updatedAtMs - a.updatedAtMs));
          return { conversations: list };
        },
        createConversation() {
          const cid = id("c");
          const conversation = create(ConversationSchema, { id: cid, title: "New chat", updatedAtMs: BigInt(now()) });
          conversations.set(cid, { conversation, messages: [] });
          return { conversation };
        },
        getConversation(req) {
          const c = getConversation(req.conversationId);
          return { conversation: c.conversation, messages: c.messages };
        },
        async *chat(req, ctx: HandlerContext) {
          const faults = getFaults();
          const convo = getConversation(req.conversationId);
          if (faults.fatal) throw new ConnectError("the assistant is unavailable for this account", Code.PermissionDenied);
          if (!req.requestId) throw new ConnectError("request_id is required", Code.InvalidArgument);

          let reply = replies.get(req.requestId);
          if (!reply) {
            if (!req.text.trim()) throw new ConnectError("text is empty", Code.InvalidArgument);
            const messageId = id("m");
            reply = {
              messageId,
              conversationId: req.conversationId,
              userText: req.text,
              events: scriptReply(req.text, messageId),
              attempts: 0,
              committed: false,
            };
            replies.set(req.requestId, reply);
          }
          reply.attempts += 1;
          const dropThisTime = reply.attempts <= faults.drops;

          let sent = 0;
          for (const event of reply.events) {
            if (event.seq <= req.resumeAfterSeq) continue;
            if (dropThisTime && sent >= faults.dropAfterEvents)
              throw new ConnectError("stream dropped", Code.Unavailable);
            await sleep(faults.eventDelayMs, ctx.signal);
            if (event.event.case === "replyDone" && !reply.committed) {
              reply.committed = true;
              convo.messages.push(
                create(MessageSchema, { id: id("m"), role: Message_Role.USER, text: reply.userText }),
                create(MessageSchema, { id: reply.messageId, role: Message_Role.ASSISTANT, text: replyText(reply.events) }),
              );
              convo.conversation.updatedAtMs = BigInt(now());
              if (convo.messages.length === 2) convo.conversation.title = reply.userText.slice(0, 40);
            }
            sent += 1;
            yield event;
          }
        },
      });
    },
  };
}
