import type { ActionUi } from "../chat/chatMachine";

function Check({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" className={className}>
      <circle cx="8" cy="8" r="8" fill="currentColor" />
      <path d="M4.8 8.3l2.1 2.1 4.3-4.6" fill="none" stroke="var(--color-panel)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" className="spin text-accent">
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function Cross() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" className="text-danger">
      <circle cx="8" cy="8" r="8" fill="currentColor" />
      <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" stroke="var(--color-panel)" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

const ICON = (
  <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3.5" y="5" width="17" height="15" rx="3" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </svg>
);

export function ActionCard({ action }: { action: ActionUi }) {
  const labelId = `action-${action.id}-label`;
  const steps = action.steps ?? [];
  const running = action.status === "running";
  const chip =
    action.status === "done"
      ? { text: "Done", cls: "bg-ok/12 text-ok" }
      : action.status === "failed"
        ? { text: action.label, cls: "bg-danger/12 text-danger" }
        : { text: `${action.percent}%`, cls: "bg-accent/12 text-accent" };

  return (
    <div
      className="my-4 overflow-hidden rounded-2xl border border-line bg-panel shadow-[0_1px_2px_rgb(0_0_0/0.04),0_10px_28px_-14px_rgb(0_0_0/0.22)]"
      data-testid="action-card"
      data-status={action.status}
    >
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={action.percent}
        aria-valuetext={`${action.label}, ${action.percent}%`}
        className="h-1 bg-line/60"
      >
        <div
          className={`bar h-full ${action.status === "failed" ? "bg-danger" : action.status === "done" ? "bg-ok" : "bg-accent"}`}
          style={{ width: `${action.percent}%` }}
        />
      </div>

      <div className="px-4 pt-3.5 pb-4">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-accent/10 text-accent">{ICON}</span>
          <p id={labelId} className="flex-1 text-[15px] font-medium text-ink">
            {action.title}
          </p>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium tabular-nums ${chip.cls}`}>{chip.text}</span>
        </div>

        {steps.length > 0 && (
          <ol className="mt-3 ml-[17px] flex flex-col gap-2.5 border-l border-line pl-5" aria-label="Steps">
            {steps.map((step, i) => {
              const current = running && i === steps.length - 1;
              const failed = action.status === "failed" && i === steps.length - 1;
              return (
                <li key={step} className="step-in relative flex items-center text-sm">
                  <span className="absolute -left-[29px] grid size-4 place-items-center rounded-full bg-panel">
                    {failed ? <Cross /> : current ? <Spinner /> : <Check className="text-ok" />}
                  </span>
                  <span className={current ? "text-ink" : "text-muted"}>{step}</span>
                  <span className="sr-only">{failed ? ", stopped" : current ? ", in progress" : ", done"}</span>
                </li>
              );
            })}
          </ol>
        )}

        {action.summary && (
          <p className="step-in mt-3 flex items-center gap-2 rounded-xl bg-ok/10 px-3 py-2 text-sm text-ink">
            <Check className="shrink-0 text-ok" />
            {action.summary}
          </p>
        )}
        {action.status === "failed" && !action.summary && (
          <p className="mt-3 text-sm text-muted">This step didn't finish. Nothing after it was done.</p>
        )}
      </div>
    </div>
  );
}
