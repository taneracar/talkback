import { useStore } from "@nanostores/react";
import gsap from "gsap";
import { useLayoutEffect, useRef } from "react";
import type { Draft, UiMessage } from "../chat/chatMachine";
import { $reducedMotion } from "../stores/motion";
import { ActionCard } from "./ActionCard";

function Bubble({ message, live }: { message: UiMessage; live?: boolean }) {
  const reduced = useStore($reducedMotion);
  const ref = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (reduced || !ref.current) return;
    const tween = gsap.from(ref.current, { autoAlpha: 0, y: 8, duration: 0.35, ease: "power2.out" });
    return () => {
      tween.revert();
    };
    // Animate on mount only.
  }, []);

  const isUser = message.role === "user";
  return (
    <li
      ref={ref}
      className={`flex ${isUser ? "justify-end" : "justify-start"}`}
      data-testid={isUser ? "msg-user" : "msg-assistant"}
      aria-busy={live || undefined}
    >
      <div
        className={`max-w-[85%] rounded-2xl px-4 py-3 leading-relaxed ${
          isUser ? "bg-ink text-paper rounded-br-md" : "bg-panel text-ink rounded-bl-md border border-line"
        }`}
      >
        <span className="sr-only">{isUser ? "You: " : "Assistant: "}</span>
        {message.parts.length === 0 && live ? (
          <p className="text-muted">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="sr-only">Thinking</span>
          </p>
        ) : (
          message.parts.map((part, i) =>
            part.kind === "text" ? (
              <p key={i} className="whitespace-pre-wrap [&+p]:mt-3 [&+div]:mt-3">
                {part.text}
                {live && i === message.parts.length - 1 && <span className="caret" aria-hidden="true" />}
              </p>
            ) : (
              <ActionCard key={part.action.id} action={part.action} />
            ),
          )
        )}
        {message.ending && (
          <p className="mt-2 text-xs text-muted" data-testid="msg-ending">
            {message.ending === "stopped" ? "You stopped this reply." : "This reply didn't finish."}
          </p>
        )}
      </div>
    </li>
  );
}

export function MessageList({ messages, draft }: { messages: UiMessage[]; draft: Draft | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const reduced = useStore($reducedMotion);

  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // Follow new content only when the reader is already at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [messages.length, draft?.parts, reduced]);

  return (
    <div ref={scroller} onScroll={onScroll} role="region" className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8" tabIndex={0} aria-label="Conversation">
      {messages.length === 0 && !draft ? (
        <p className="mx-auto mt-16 max-w-sm text-center text-muted">
          Ask something, or press the mic and talk. Try "Remind me to call the dentist tomorrow".
        </p>
      ) : (
        <ol className="mx-auto flex max-w-2xl flex-col gap-4">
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
