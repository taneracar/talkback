import type { ActionUi } from "../chat/chatMachine";

export function ActionCard({ action }: { action: ActionUi }) {
  const labelId = `action-${action.id}-label`;
  return (
    <div
      className="my-3 rounded-xl border border-line bg-panel px-4 py-3"
      data-testid="action-card"
      data-status={action.status}
    >
      <div className="flex items-baseline justify-between gap-4">
        <p id={labelId} className="text-sm font-medium text-ink">
          {action.title}
        </p>
        <p className="text-xs tabular-nums text-muted">
          {action.status === "running" ? `${action.percent}%` : action.status === "done" ? "Done" : action.label}
        </p>
      </div>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={action.percent}
        aria-valuetext={`${action.label}, ${action.percent}%`}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"
      >
        <div
          className={`bar h-full rounded-full ${action.status === "failed" ? "bg-danger" : "bg-accent"}`}
          style={{ width: `${action.percent}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-muted">{action.summary ?? action.label}</p>
    </div>
  );
}
