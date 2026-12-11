import { useStore } from "@nanostores/react";
import { useQueryClient } from "@tanstack/react-query";
import { useActorRef, useSelector } from "@xstate/react";
import {
  Suspense,
  lazy,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { assistantClient } from "../api/client";
import { conversationsQuery } from "../api/queries";
import { LOOK } from "../components/look";
import { MessageList } from "../components/MessageList";
import { $reducedMotion } from "../stores/motion";
import { $speakReplies, $voiceLevel, $voiceMode } from "../stores/voice";
import { startBrowserVoice } from "../voice/browserVoice";
import { startSimulatedVoice } from "../voice/simulatedVoice";
import { createSpeaker } from "../voice/speaker";
import { MAX_RECONNECTS, createChatMachine, presenceOf, speakableOf, type Presence, type UiMessage } from "./chatMachine";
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

const SUGGESTIONS = [
  { text: "Remind me to call the dentist tomorrow", icon: "M12 8v4l2.5 2.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" },
  { text: "Book dinner for two on Friday", icon: "M7 3v8a2 2 0 0 0 2 2v8M7 3v4M10 3v4M17 21V3c-2 1-3 3.5-3 7h3" },
  { text: "Plan a slow Saturday near the beach", icon: "M3 18c3 0 3-2 6-2s3 2 6 2 3-2 6-2M12 3v3M5.6 5.6l2.1 2.1M18.4 5.6l-2.1 2.1M7 13a5 5 0 0 1 10 0" },
  { text: "What should I cook tonight?", icon: "M4 11h16a8 8 0 0 1-16 0ZM8 4c0 1.5 1 1.5 1 3M12 3c0 1.5 1 1.5 1 3M16 4c0 1.5 1 1.5 1 3" },
];

function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function OrbSlot({ presence, size, glow }: { presence: Presence; size: number; glow?: boolean }) {
  return (
    <Suspense fallback={<div aria-hidden="true" className="shrink-0 rounded-full bg-line" style={{ width: size, height: size }} />}>
      <Orb presence={presence} size={size} glow={glow} />
    </Suspense>
  );
}

function Welcome({ presence, onPick, disabled }: { presence: Presence; onPick: (text: string) => void; disabled: boolean }) {
  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center-safe pt-4 pb-10 text-center">
      <div className="rise">
        <OrbSlot presence={presence} size={typeof matchMedia !== "undefined" && matchMedia("(max-width: 639px)").matches ? 120 : 156} />
      </div>
      <h1 className="rise mt-8 text-3xl font-semibold tracking-tight text-ink sm:text-4xl" style={{ animationDelay: "60ms" }}>
        {greeting()}
      </h1>
      <p className="rise mt-2 text-lg text-muted" style={{ animationDelay: "120ms" }}>
        What can I take off your plate?
      </p>
      <ul className="mt-9 grid w-full gap-2.5 sm:auto-rows-fr sm:grid-cols-2" aria-label="Suggestions">
        {SUGGESTIONS.map((s, i) => (
          <li key={s.text} className="rise flex" style={{ animationDelay: `${180 + i * 60}ms` }}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(s.text)}
              className="group flex min-h-14 w-full items-center gap-3 rounded-2xl border border-line bg-panel/70 px-4 py-3.5 text-left text-sm text-ink transition hover:-translate-y-0.5 hover:border-accent/40 hover:bg-panel hover:shadow-[0_10px_30px_-18px_rgb(0_0_0/0.35)] disabled:opacity-50"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-accent">
                <path d={s.icon} />
              </svg>
              <span className="flex-1">{s.text}</span>
              <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" className="shrink-0 text-muted opacity-0 transition group-hover:opacity-100" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M3 8h10M9 4l4 4-4 4" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Live microphone level as bars. Reads the store in an animation frame, not React state. */
function Waveform() {
  const reduced = useStore($reducedMotion);
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    if (reduced) return;
    let raf = 0;
    const smooth = new Array(28).fill(0);
    const frame = (t: number) => {
      const level = $voiceLevel.get();
      bars.current.forEach((el, i) => {
        if (!el) return;
        const shape = 0.35 + 0.65 * Math.abs(Math.sin(i * 0.55 + t / 260));
        smooth[i] += (Math.max(0.08, level * shape) - smooth[i]) * 0.25;
        el.style.transform = `scaleY(${smooth[i].toFixed(3)})`;
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);
  return (
    <div aria-hidden="true" className="flex h-12 items-center gap-[3px]">
      {Array.from({ length: 28 }, (_, i) => (
        <span
          key={i}
          ref={(el) => {
            bars.current[i] = el;
          }}
          className="h-full w-[3px] origin-center rounded-full"
          style={{ background: "var(--glow)", transform: "scaleY(0.12)" }}
        />
      ))}
    </div>
  );
}

function VoiceDialog({
  transcript,
  live,
  onSend,
  onCancel,
}: {
  transcript: string;
  /** Real microphone: the turn ends on its own after a pause. */
  live: boolean;
  onSend: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const sendBtn = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    sendBtn.current?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="voice"
      aria-label="Voice input"
      data-testid="voice-panel"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      style={{ ["--glow" as string]: LOOK.listening.b } as CSSProperties}
    >
      <div className="flex h-full flex-col items-center justify-center gap-8 px-6 text-center">
        <OrbSlot presence="listening" size={220} />
        <p className="text-sm font-medium tracking-wide text-muted uppercase">Listening</p>
        <p className="min-h-[2.6em] max-w-xl text-2xl leading-snug font-medium text-balance text-ink sm:text-3xl" data-testid="transcript">
          {transcript || <span className="text-muted">Go ahead, I'm listening…</span>}
        </p>
        <Waveform />
        {live && <p className="-mt-4 text-sm text-muted">Pause when you're done and I'll send it.</p>}
        <div className="flex items-center gap-3">
          <button type="button" className="btn-ghost h-12 px-5" onClick={onCancel}>
            Cancel
          </button>
          <button ref={sendBtn} type="button" className="btn-primary h-12 px-6" onClick={onSend}>
            Send
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function ChatView({ conversationId, initial }: { conversationId: string; initial: UiMessage[] }) {
  const queryClient = useQueryClient();
  const machine = useMemo(
    () =>
      createChatMachine({
        chatStream: createChatStream(assistantClient),
        // Chosen per session, so switching Voice in settings applies to the next one.
        startVoice: (cb) => ($voiceMode.get() === "microphone" ? startBrowserVoice : startSimulatedVoice)(cb),
        onLevel: (l) => $voiceLevel.set(l),
      }),
    [],
  );
  const speaker = useMemo(() => createSpeaker({ onLevel: (l) => $voiceLevel.set(l) }), []);
  const speaking = useStore(speaker.$speaking);
  const voiceMode = useStore($voiceMode);
  const actor = useActorRef(machine, { input: { conversationId } });
  const stateValue = useSelector(actor, (s) => s.value as string);
  const messages = useSelector(actor, (s) => s.context.messages);
  const draft = useSelector(actor, (s) => s.context.draft);
  const attempt = useSelector(actor, (s) => s.context.attempt);
  const error = useSelector(actor, (s) => s.context.error);
  const transcript = useSelector(actor, (s) => s.context.transcript);
  const voiceError = useSelector(actor, (s) => s.context.voiceError);
  const machinePresence = presenceOf(stateValue, { draft });
  // After the stream ends the reply may still be read aloud: the orb keeps "responding" until it stops.
  const presence: Presence = machinePresence === "idle" && speaking ? "responding" : machinePresence;
  const busy = stateValue !== "idle" && stateValue !== "listening";
  const listening = stateValue === "listening";
  const isEmpty = messages.length === 0 && !draft;

  const [text, setText] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const retryBtn = useRef<HTMLButtonElement>(null);
  const [announcement, setAnnouncement] = useState("");

  // Read replies to spoken requests aloud, sentence by sentence as they stream.
  const lastDraft = useRef<typeof draft>(null);
  useEffect(() => {
    const was = lastDraft.current;
    lastDraft.current = draft;
    if (draft) {
      if (draft.via === "voice" && $speakReplies.get()) speaker.feed(draft.requestId, speakableOf(draft.parts), false);
      else if (was?.requestId !== draft.requestId) speaker.cancel();
      return;
    }
    if (!was || was.via !== "voice") return;
    const done = messages.find((m) => m.id === was.requestId);
    if (done && !done.ending && $speakReplies.get()) speaker.feed(was.requestId, speakableOf(done.parts), true);
    else speaker.cancel();
  }, [draft, messages, speaker]);
  useEffect(() => () => speaker.cancel(), [speaker]);
  useEffect(() => $speakReplies.listen((on) => !on && speaker.cancel()), [speaker]);

  const talk = () => {
    speaker.cancel();
    actor.send({ type: "VOICE.START" });
  };

  useEffect(() => {
    actor.send({ type: "SEED", messages: initial });
    // Seed once per mounted conversation.
  }, [actor]);

  useEffect(() => {
    const online = () => actor.send({ type: "ONLINE" });
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [actor]);

  // Grow the message box with its content, up to its max height.
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text, listening]);

  // Announce state changes, never individual tokens.
  const prev = useRef<Presence>(presence);
  useEffect(() => {
    const was = prev.current;
    prev.current = presence;
    if (was === presence) return;
    if (was === "listening") textarea.current?.focus();
    if (presence === "idle") {
      setAnnouncement(was === "listening" ? "Stopped listening" : "Reply finished");
      void queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey });
      // The machine owns the live messages; this keeps the cached copy fresh for the next visit.
      void queryClient.invalidateQueries({ queryKey: ["conversation", conversationId] });
      textarea.current?.focus();
    } else if (presence === "reconnecting") {
      setAnnouncement(`Connection lost. Reconnecting, attempt ${attempt} of ${MAX_RECONNECTS}`);
    } else if (presence === "failed") {
      setAnnouncement("");
      retryBtn.current?.focus();
    } else if (presence !== "responding" || was !== "thinking") {
      setAnnouncement(STATUS[presence]);
    }
  }, [presence, attempt, queryClient, conversationId]);

  const send = (value: string) => {
    if (!value.trim()) return;
    actor.send({ type: "SUBMIT", text: value });
    setText("");
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) {
      actor.send({ type: "STOP" });
      return;
    }
    if (speaking && !text.trim()) {
      speaker.cancel();
      return;
    }
    send(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!busy) submit();
    } else if (e.key === "Escape" && busy) {
      e.preventDefault();
      actor.send({ type: "STOP" });
    } else if (e.key === "Escape" && speaking) {
      e.preventDefault();
      speaker.cancel();
    }
  };

  const statusText =
    presence === "reconnecting"
      ? `${STATUS.reconnecting} (${attempt} of ${MAX_RECONNECTS})`
      : machinePresence === "idle" && speaking
        ? "Speaking"
        : STATUS[presence];
  const stoppable = busy || (speaking && !text.trim());
  const pillTone =
    presence === "failed"
      ? "border-danger/40 text-danger"
      : presence === "reconnecting" || presence === "offline"
        ? "border-line text-ink"
        : "border-line text-muted";

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden" style={{ ["--glow" as string]: LOOK[presence].b } as CSSProperties}>
      <div aria-hidden="true" className="ambient" />

      <header className="relative z-10 flex h-16 items-center justify-between gap-4 px-4 sm:px-8">
        <div className="flex min-w-0 items-center gap-3">
          {!isEmpty && !listening ? <OrbSlot presence={presence} size={30} glow={false} /> : <span className="size-[30px]" />}
          <span className="truncate text-[15px] font-semibold tracking-tight text-ink md:sr-only">Talkback</span>
        </div>
        <p
          className={`glass inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] font-medium ${pillTone}`}
          data-testid="presence"
          data-presence={presence}
        >
          <span
            aria-hidden="true"
            className={`size-2 rounded-full ${presence === "idle" ? "" : "pulse-dot"}`}
            style={{ background: "var(--glow)", boxShadow: "0 0 8px var(--glow)" }}
          />
          {statusText}
        </p>
      </header>

      <div role="status" aria-live="polite" className="sr-only" data-testid="announcer">
        {announcement}
      </div>

      <MessageList
        messages={messages}
        draft={draft}
        empty={<Welcome presence={presence} disabled={busy} onPick={send} />}
      />

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-paper via-paper/90 to-transparent px-4 pt-10 pb-4 sm:px-8">
        <div className="pointer-events-auto mx-auto max-w-2xl">
          {presence === "failed" && (
            <div role="alert" className="glass rise mb-3 rounded-2xl border-danger/40 px-4 py-3.5">
              <div className="flex items-start gap-3">
                <svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" className="mt-0.5 shrink-0 text-danger">
                  <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.15" />
                  <path d="M10 5.5v5.5M10 14v.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                <div className="flex-1">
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
              </div>
            </div>
          )}

          {voiceError && !listening && (
            <div role="alert" className="glass rise mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-4 py-3 text-sm" data-testid="voice-error">
              <p className="flex-1 text-ink">{voiceError}</p>
              <div className="flex gap-2">
                {voiceMode === "microphone" && /blocked|no speech|found|reached/i.test(voiceError) && (
                  <button type="button" className="btn-ghost" onClick={() => { $voiceMode.set("scripted"); talk(); }}>
                    Use the scripted demo
                  </button>
                )}
                <button type="button" className="btn-ghost" onClick={() => actor.send({ type: "DISMISS" })}>
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {listening ? (
            <>
              <div className="h-[58px]" />
              <VoiceDialog
                transcript={transcript}
                live={voiceMode === "microphone"}
                onSend={() => actor.send({ type: "VOICE.STOP" })}
                onCancel={() => actor.send({ type: "VOICE.CANCEL" })}
              />
            </>
          ) : (
            <form
              onSubmit={submit}
              className="glass flex items-end gap-1.5 rounded-[28px] p-2 pl-5 shadow-[0_12px_40px_-18px_rgb(0_0_0/0.35)] transition focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/35"
            >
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
                placeholder="Ask Talkback anything"
                aria-describedby="composer-hint"
                className="max-h-40 min-h-10 flex-1 resize-none bg-transparent py-2 text-[15.5px] leading-6 text-ink placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                className="btn-icon"
                aria-label="Talk"
                disabled={busy}
                onClick={talk}
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="9" y="3" width="6" height="12" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              </button>
              <button
                type="submit"
                aria-label={busy ? "Stop" : stoppable ? "Stop speaking" : "Send"}
                data-testid="send"
                disabled={!stoppable && !text.trim()}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition hover:opacity-90 active:scale-[0.94] disabled:opacity-30"
              >
                {stoppable ? (
                  <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
                    <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
                  </svg>
                ) : (
                  <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
                  </svg>
                )}
              </button>
            </form>
          )}
          <p id="composer-hint" className="mt-2 hidden text-center text-xs text-muted sm:block">
            Enter to send · Shift+Enter for a new line · Esc to stop a reply
          </p>
        </div>
      </div>
    </div>
  );
}
