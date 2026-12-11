import { useStore } from "@nanostores/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { assistantClient } from "../api/client";
import { conversationsQuery } from "../api/queries";
import { $faults, setFault } from "../stores/faults";
import { $motionPref, type MotionPref } from "../stores/motion";
import { $speakReplies, $voiceMode, type VoiceMode } from "../stores/voice";
import { canUseMicrophone } from "../voice/browserVoice";

function ago(ms: bigint, now = Date.now()) {
  const min = Math.max(0, Math.round((now - Number(ms)) / 60_000));
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
}

export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { data, isPending, isError, refetch } = useQuery(conversationsQuery);
  const faults = useStore($faults);
  const motion = useStore($motionPref);
  const voiceMode = useStore($voiceMode);
  const speak = useStore($speakReplies);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const newChat = useMutation({
    mutationFn: () => assistantClient.createConversation({}),
    onSuccess: async ({ conversation }) => {
      await queryClient.invalidateQueries({ queryKey: conversationsQuery.queryKey });
      onNavigate?.();
      if (conversation) await navigate({ to: "/c/$conversationId", params: { conversationId: conversation.id } });
      document.getElementById("composer")?.focus();
    },
  });

  return (
    <>
      <div className="flex items-center gap-2.5 px-5 pt-5 pb-4">
        <span
          aria-hidden="true"
          className="size-6 rounded-full"
          style={{ background: "radial-gradient(circle at 35% 30%, #e4ddff, #7b6cf6 70%)", boxShadow: "0 0 14px #7b6cf680" }}
        />
        <span className="text-[15px] font-semibold tracking-tight text-ink">Talkback</span>
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={() => newChat.mutate()}
          disabled={newChat.isPending}
          className="flex w-full items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2.5 text-sm font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition hover:border-accent/40 active:scale-[0.98] disabled:opacity-60"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M8 3v10M3 8h10" />
          </svg>
          New chat
        </button>
      </div>

      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-3 pt-5 pb-3">
        <h2 className="px-2 pb-2 text-xs font-medium text-muted">Recent</h2>
        {isPending && <p className="px-2 text-sm text-muted">Loading…</p>}
        {isError && (
          <p className="px-2 text-sm text-muted">
            Couldn't load.{" "}
            <button type="button" className="underline" onClick={() => refetch()}>
              Try again
            </button>
          </p>
        )}
        <ul className="flex flex-col gap-0.5">
          {data?.map((c) => (
            <li key={c.id}>
              <Link
                to="/c/$conversationId"
                params={{ conversationId: c.id }}
                onClick={onNavigate}
                className="group flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-ink transition hover:bg-ink/5 aria-[current=page]:bg-ink/[0.07] aria-[current=page]:font-medium"
              >
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span aria-hidden="true" className="shrink-0 text-xs text-muted tabular-nums">
                  {ago(c.updatedAtMs)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="m-3 overflow-hidden rounded-2xl border border-line bg-panel/60 text-sm">
        <label className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="flex items-center gap-2.5 text-ink">
            <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className="text-muted">
              <path d="M2 10c2-4 4-4 6 0s4 4 6 0 3-3 4-2" />
            </svg>
            Motion
          </span>
          <span className="relative">
            <select
              value={motion}
              onChange={(e) => $motionPref.set(e.target.value as MotionPref)}
              className="appearance-none rounded-lg border border-line bg-raised py-1.5 pr-7 pl-2.5 text-[13px] text-ink transition hover:border-accent/40"
            >
              <option value="system">Follow system</option>
              <option value="reduce">Reduce</option>
              <option value="full">Full</option>
            </select>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </span>
        </label>

        <label className="flex items-center justify-between gap-3 border-t border-line px-3.5 py-2.5">
          <span className="flex items-center gap-2.5 text-ink">
            <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className="text-muted">
              <rect x="7.5" y="2.5" width="5" height="10" rx="2.5" />
              <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" />
            </svg>
            Voice
          </span>
          <span className="relative">
            <select
              value={voiceMode}
              onChange={(e) => $voiceMode.set(e.target.value as VoiceMode)}
              className="appearance-none rounded-lg border border-line bg-raised py-1.5 pr-7 pl-2.5 text-[13px] text-ink transition hover:border-accent/40"
            >
              <option value="microphone" disabled={!canUseMicrophone()}>
                Microphone
              </option>
              <option value="scripted">Scripted demo</option>
            </select>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </span>
        </label>
        <label className="flex items-center justify-between gap-3 border-t border-line px-3.5 py-2.5">
          <span className="flex items-center gap-2.5 text-ink">
            <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="text-muted">
              <path d="M3 8v4h3l4 3.5v-11L6 8H3ZM13.5 7.5a3.5 3.5 0 0 1 0 5M15.5 5.5a6.5 6.5 0 0 1 0 9" />
            </svg>
            Read replies aloud
          </span>
          <input
            type="checkbox"
            checked={speak}
            onChange={(e) => $speakReplies.set(e.target.checked)}
            className="size-4 cursor-pointer accent-[var(--color-accent)]"
          />
        </label>

        <details className="group border-t border-line">
          <summary className="flex list-none items-center justify-between gap-2 px-3.5 py-3 text-ink transition hover:bg-ink/5 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2.5">
              <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className="text-muted">
                <path d="M11 2 4 11.5h5L8 18l7-9.5h-5L11 2Z" />
              </svg>
              Fault lab
              {(faults.drops > 0 || faults.fatal) && (
                <span className="rounded-full bg-accent/15 px-1.5 py-px text-[11px] font-medium text-accent">on</span>
              )}
            </span>
            <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="text-muted transition group-open:rotate-180">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </summary>
          <div className="flex flex-col gap-2.5 px-3.5 pb-3.5">
            <p className="text-xs leading-relaxed text-muted">Break the fake backend to see how the UI recovers.</p>
            <label className="flex items-center justify-between gap-2 text-[13px] text-ink">
              <span>Drops per reply</span>
              <input
                type="number"
                min={0}
                max={5}
                value={faults.drops}
                onChange={(e) => setFault("drops", Number(e.target.value))}
                className="w-16 rounded-lg border border-line bg-raised px-2 py-1 text-right tabular-nums text-ink"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-[13px] text-ink">
              <span>Event delay (ms)</span>
              <input
                type="number"
                min={0}
                max={1000}
                step={10}
                value={faults.eventDelayMs}
                onChange={(e) => setFault("eventDelayMs", Number(e.target.value))}
                className="w-16 rounded-lg border border-line bg-raised px-2 py-1 text-right tabular-nums text-ink"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-ink">
              <input
                type="checkbox"
                checked={faults.fatal}
                onChange={(e) => setFault("fatal", e.target.checked)}
                className="size-4 cursor-pointer accent-[var(--color-accent)]"
              />
              <span>Fail with a non-retryable error</span>
            </label>
          </div>
        </details>
      </div>
    </>
  );
}

export function Sidebar() {
  return (
    <aside className="hidden min-h-0 flex-col border-r border-line bg-raised/70 md:flex">
      <SidebarContent />
    </aside>
  );
}

/** Small screens: the same panel in a modal dialog (focus trap and Esc come from <dialog>). */
export function MobileMenu() {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => ref.current?.close();
  return (
    <div className="flex items-center border-b border-line px-4 py-2 md:hidden">
      <button type="button" className="btn-ghost h-9" aria-haspopup="dialog" onClick={() => ref.current?.showModal()}>
        Menu
      </button>
      <dialog
        ref={ref}
        aria-label="Menu"
        className="m-0 h-dvh max-h-none w-[85vw] max-w-xs flex-col bg-raised text-ink backdrop:bg-black/40 open:flex"
        onClick={(e) => e.target === ref.current && close()}
      >
        <div className="flex justify-end p-2">
          <button type="button" className="btn-ghost h-9" onClick={close}>
            Close
          </button>
        </div>
        <SidebarContent onNavigate={close} />
      </dialog>
    </div>
  );
}
