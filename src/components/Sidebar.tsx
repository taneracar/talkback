import { useStore } from "@nanostores/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef } from "react";
import { conversationsQuery } from "../api/queries";
import { $faults, setFault } from "../stores/faults";
import { $motionPref, type MotionPref } from "../stores/motion";

export function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { data, isPending, isError, refetch } = useQuery(conversationsQuery);
  const faults = useStore($faults);
  const motion = useStore($motionPref);

  return (
    <>
      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto p-3">
        <h2 className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">Conversations</h2>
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
                className="block truncate rounded-lg px-2 py-2 text-sm text-ink hover:bg-line/60 aria-[current=page]:bg-line"
              >
                {c.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex flex-col gap-4 border-t border-line p-4 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-muted">Motion</span>
          <select
            value={motion}
            onChange={(e) => $motionPref.set(e.target.value as MotionPref)}
            className="rounded-md border border-line bg-paper px-2 py-1.5 text-ink"
          >
            <option value="system">Follow system</option>
            <option value="reduce">Reduce</option>
            <option value="full">Full</option>
          </select>
        </label>

        <details>
          <summary className="cursor-pointer text-muted">Fault lab</summary>
          <p className="mt-2 text-xs text-muted">Break the fake backend to see how the UI recovers.</p>
          <div className="mt-3 flex flex-col gap-3">
            <label className="flex items-center justify-between gap-2">
              <span>Drops per reply</span>
              <input
                type="number"
                min={0}
                max={5}
                value={faults.drops}
                onChange={(e) => setFault("drops", Number(e.target.value))}
                className="w-16 rounded-md border border-line bg-paper px-2 py-1 text-ink"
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
                className="w-16 rounded-md border border-line bg-paper px-2 py-1 text-ink"
              />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={faults.fatal} onChange={(e) => setFault("fatal", e.target.checked)} />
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
    <aside className="hidden min-h-0 flex-col border-r border-line bg-panel/60 md:flex">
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
        className="m-0 h-dvh max-h-none w-[85vw] max-w-xs flex-col bg-panel text-ink backdrop:bg-black/40 open:flex"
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
