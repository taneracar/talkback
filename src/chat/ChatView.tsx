import { useQueryClient } from "@tanstack/react-query";
import { useActorRef, useSelector } from "@xstate/react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { assistantClient } from "../api/client";
import { conversationsQuery } from "../api/queries";
import { MessageList } from "../components/MessageList";
import { $voiceLevel } from "../stores/voice";
import { startSimulatedVoice } from "../voice/simulatedVoice";
import { MAX_RECONNECTS, createChatMachine, presenceOf, type Presence, type UiMessage } from "./chatMachine";
import { createChatStream } from "./chatStream";

// Three.js is most of the bundle; load it after the conversation is on screen.
const Orb = lazy(() => import("../components/Orb").then((m) => ({ default: m.Orb })));

const STATUS: Record<Presence, string> = {
  idle: "Ready",
  listening: "Listening",
  thinking: "Thinking",
  responding: "Responding",
  reconnecting: "Connection lost. Reconnecting",
  offline: "You're offline. Waiting for the network",
  failed: "Reply interrupted",
};

export function ChatView({ conversationId, initial }: { conversationId: string; initial: UiMessage[] }) {
  const queryClient = useQueryClient();
  const machine = useMemo(
    () =>
      createChatMachine({
        chatStream: createChatStream(assistantClient),
        startVoice: startSimulatedVoice,
        onLevel: (l) => $voiceLevel.set(l),
      }),
    [],
  );
  const actor = useActorRef(machine, { input: { conversationId } });
  const stateValue = useSelector(actor, (s) => s.value as string);
  const messages = useSelector(actor, (s) => s.context.messages);
  const draft = useSelector(actor, (s) => s.context.draft);
  const attempt = useSelector(actor, (s) => s.context.attempt);
  const error = useSelector(actor, (s) => s.context.error);
  const transcript = useSelector(actor, (s) => s.context.transcript);
  const presence = presenceOf(stateValue, { draft });
  const busy = stateValue !== "idle" && stateValue !== "listening";

  const [text, setText] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const retryBtn = useRef<HTMLButtonElement>(null);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    actor.send({ type: "SEED", messages: initial });
    // Seed once per mounted conversation.
  }, [actor]);

  useEffect(() => {
    const online = () => actor.send({ type: "ONLINE" });
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [actor]);

  // Announce state changes, never individual tokens.
  const prev = useRef<Presence>(presence);
  useEffect(() => {
    const was = prev.current;
    prev.current = presence;
    if (was === presence) return;
    if (presence === "idle") {
      setAnnouncement(was === "listening" ? "Stopped listening" : "Reply finished");
      void queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey });
      textarea.current?.focus();
    } else if (presence === "reconnecting") {
      setAnnouncement(`Connection lost. Reconnecting, attempt ${attempt} of ${MAX_RECONNECTS}`);
    } else if (presence === "failed") {
      setAnnouncement("");
      retryBtn.current?.focus();
    } else if (presence !== "responding" || was !== "thinking") {
      setAnnouncement(STATUS[presence]);
    }
  }, [presence, attempt, queryClient]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) {
      actor.send({ type: "STOP" });
      return;
    }
    if (!text.trim()) return;
    actor.send({ type: "SUBMIT", text });
    setText("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy) submit();
    } else if (e.key === "Escape" && busy) {
      e.preventDefault();
      actor.send({ type: "STOP" });
    }
  };

  const statusText =
    presence === "reconnecting" ? `${STATUS.reconnecting} (${attempt} of ${MAX_RECONNECTS})` : STATUS[presence];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-4 border-b border-line px-4 py-4 sm:px-8">
        <Suspense fallback={<div aria-hidden="true" className="size-[72px] shrink-0 rounded-full bg-line" />}>
          <Orb presence={presence} size={72} />
        </Suspense>
        <div>
          <p className="text-sm text-muted">Talkback</p>
          <p className="text-lg font-medium text-ink" data-testid="presence" data-presence={presence}>
            {statusText}
          </p>
        </div>
      </header>

      <div role="status" aria-live="polite" className="sr-only" data-testid="announcer">
        {announcement}
      </div>

      <MessageList messages={messages} draft={draft} />

      {presence === "failed" && (
        <div role="alert" className="mx-4 mb-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 sm:mx-8">
          <p className="font-medium text-ink">{error}</p>
          <p className="text-sm text-muted">What arrived so far is kept. Retry picks up where it stopped.</p>
          <div className="mt-3 flex gap-2">
            <button ref={retryBtn} type="button" className="btn-primary" onClick={() => actor.send({ type: "RETRY" })}>
              Retry
            </button>
            <button type="button" className="btn-ghost" onClick={() => actor.send({ type: "DISMISS" })}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {stateValue === "listening" ? (
        <div className="border-t border-line px-4 py-4 sm:px-8" data-testid="voice-panel">
          <p className="mb-3 min-h-[1.5em] text-lg text-ink" data-testid="transcript">
            {transcript || <span className="text-muted">Listening…</span>}
          </p>
          <div className="flex gap-2">
            <button type="button" className="btn-primary" onClick={() => actor.send({ type: "VOICE.STOP" })}>
              Send
            </button>
            <button type="button" className="btn-ghost" onClick={() => actor.send({ type: "VOICE.CANCEL" })}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="border-t border-line px-4 py-4 sm:px-8">
          <div className="mx-auto flex max-w-2xl items-end gap-2">
            <label htmlFor="composer" className="sr-only">
              Message
            </label>
            <textarea
              id="composer"
              ref={textarea}
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Message Talkback"
              aria-describedby="composer-hint"
              className="max-h-40 min-h-11 flex-1 resize-none rounded-xl border border-line bg-panel px-4 py-2.5 text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent"
            />
            <button
              type="button"
              className="btn-icon"
              aria-label="Talk"
              disabled={busy}
              onClick={() => actor.send({ type: "VOICE.START" })}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="9" y="3" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
            <button type="submit" className="btn-primary min-w-20" data-testid="send">
              {busy ? "Stop" : "Send"}
            </button>
          </div>
          <p id="composer-hint" className="mx-auto mt-2 max-w-2xl text-xs text-muted">
            Enter to send, Shift+Enter for a new line, Esc to stop a reply.
          </p>
        </form>
      )}
    </div>
  );
}
