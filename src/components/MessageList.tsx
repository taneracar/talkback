import { useStore } from "@nanostores/react";
import gsap from "gsap";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Draft, UiMessage } from "../chat/chatMachine";
import { $reducedMotion } from "../stores/motion";
import { ActionCard } from "./ActionCard";

/** Streaming text, one span per word: each new span mounts once, so only new words animate in. */
function LiveText({ text }: { text: string }) {
  const words = text.match(/\S+\s*/g) ?? [];
  return (
    <>
      {words.map((w, i) => (
        <span key={i} className="word">
          {w}
        </span>
      ))}
    </>
  );
}

function Bubble({ message, live }: { message: UiMessage; live?: boolean }) {
  const reduced = useStore($reducedMotion);
  const ref = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (reduced || !ref.current) return;
    const tween = gsap.from(ref.current, { autoAlpha: 0, y: 12, duration: 0.45, ease: "power3.out" });
    return () => {
      tween.revert();
    };
    // Animate on mount only.
  }, []);

  const isUser = message.role === "user";
  if (isUser) {
    return (
      <li ref={ref} className="flex justify-end" data-testid="msg-user">
        <div className="max-w-[80%] rounded-3xl rounded-br-lg bg-ink/[0.07] px-4 py-2.5 leading-relaxed text-ink">
          <span className="sr-only">You: </span>
          <p className="whitespace-pre-wrap">{message.parts.map((p) => (p.kind === "text" ? p.text : "")).join("")}</p>
        </div>
      </li>
    );
  }

  return (
    <li ref={ref} className="flex gap-3" data-testid="msg-assistant" aria-busy={live || undefined}>
      <span
        aria-hidden="true"
        className="mt-1 size-6 shrink-0 rounded-full"
        style={{ background: "radial-gradient(circle at 35% 30%, #e4ddff, #7b6cf6 70%)" }}
      />
      <div className="min-w-0 flex-1 text-[15.5px] leading-7 text-ink">
        <span className="sr-only">Assistant: </span>
        {message.parts.length === 0 && live ? (
          <p className="shimmer font-medium">Thinking</p>
        ) : (
          message.parts.map((part, i) =>
            part.kind === "text" ? (
              <p key={i} className="whitespace-pre-wrap [&+p]:mt-3">
                {live ? <LiveText text={part.text} /> : part.text}
                {live && i === message.parts.length - 1 && <span className="caret" aria-hidden="true" />}
              </p>
            ) : (
              <ActionCard key={part.action.id} action={part.action} />
            ),
          )
        )}
        {message.ending && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-0.5 text-xs text-muted" data-testid="msg-ending">
            {message.ending === "stopped" ? "You stopped this reply." : "This reply didn't finish."}
          </p>
        )}
      </div>
    </li>
  );
}

export function MessageList({ messages, draft, empty }: { messages: UiMessage[]; draft: Draft | null; empty?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const reduced = useStore($reducedMotion);

  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // Follow new content only when the reader is already at the bottom.
  const isEmpty = messages.length === 0 && !draft;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current && !isEmpty) el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [messages.length, draft?.parts, reduced, isEmpty]);
  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      role="region"
      className="relative min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-36 sm:px-8"
      tabIndex={0}
      aria-label="Conversation"
    >
      {isEmpty ? (
        empty
      ) : (
        <ol className="mx-auto flex max-w-2xl flex-col gap-7">
          {[
            ...messages.map((m) => <Bubble key={m.id} message={m} />),
            // Same key as the finished message, so the bubble stays mounted when the reply completes.
            draft && (
              <Bubble
                key={draft.requestId}
                live
                message={{ id: draft.requestId, role: "assistant", parts: draft.parts }}
              />
            ),
          ]}
        </ol>
      )}
    </div>
  );
}
