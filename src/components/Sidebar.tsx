import { useStore } from "@nanostores/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { assistantClient } from "../api/client";
import { conversationsQuery } from "../api/queries";
import { $faults, setFault } from "../stores/faults";
import { $motionPref, type MotionPref } from "../stores/motion";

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

      <div className="m-3 flex flex-col gap-3 rounded-2xl border border-line bg-panel/60 p-3.5 text-sm">
        <label className="flex items-center justify-between gap-2">
          <span className="text-muted">Motion</span>
          <select
            value={motion}
            onChange={(e) => $motionPref.set(e.target.value as MotionPref)}
            className="rounded-lg border border-line bg-panel px-2 py-1 text-ink"
          >
            <option value="system">Follow system</option>
            <option value="reduce">Reduce</option>
            <option value="full">Full</option>
          </select>
        </label>

        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between text-muted">
            Fault lab
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="transition group-open:rotate-180">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </summary>
          <p className="mt-2 text-xs text-muted">Break the fake backend to see how the UI recovers.</p>
          <div className="mt-3 flex flex-col gap-2.5">
            <label className="flex items-center justify-between gap-2">
              <span>Drops per reply</span>
              <input
                type="number"
                min={0}
                max={5}
                value={faults.drops}
                onChange={(e) => setFault("drops", Number(e.target.value))}
                className="w-16 rounded-lg border border-line bg-panel px-2 py-1 text-ink"
              />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Event delay (ms)</span>
              <input
                type="number"
                min={0}
                max={1000}
                step={10}
                value={faults.eventDelayMs}
                onChange={(e) => setFault("eventDelayMs", Number(e.target.value))}
                className="w-16 rounded-lg border border-line bg-panel px-2 py-1 text-ink"
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={faults.fatal}
                onChange={(e) => setFault("fatal", e.target.checked)}
                className="accent-[var(--color-accent)]"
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
