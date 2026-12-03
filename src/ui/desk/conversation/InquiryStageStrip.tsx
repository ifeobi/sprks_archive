"use client";

/* ═══ InquiryStageStrip — read-only mini-stepper ═══
   Per brief: src/docs/briefs/inbox-v3-copilot.md §2 decision 7 + §3.3.

   Renders the six-stage deal lifecycle as a compact horizontal stepper
   in the Inbox conversation header. The Deals screen owns the real
   interactive version (in Deals.tsx Timeline tab); this component is a
   READ-ONLY mirror so the seller sees "where is this deal right now"
   without leaving the Inbox.

   - Past stages = dim green filled dots with connector lines.
   - Current stage = ink dot + bold label.
   - Future stages = gray hollow dots.
   - Whole strip is one button that navigates to Deals when clicked —
     per brief §2 decision 7, individual dots are not hit-targets, the
     whole strip deep-links to the full timeline. */

type Stage = "new" | "quoted" | "confirmed" | "production" | "ready" | "ship";

const STAGE_ORDER: Stage[] = [
  "new",
  "quoted",
  "confirmed",
  "production",
  "ready",
  "ship",
];

const STAGE_LABELS: Record<Stage, string> = {
  new: "New",
  quoted: "Quoted",
  confirmed: "Confirmed",
  production: "Production",
  ready: "Ready",
  ship: "Ship",
};

type InquiryStageStripProps = {
  /** Current stage of the deal — required. */
  stage: Stage | string;
  /** Short deal id (D-2041) rendered as a muted prefix. */
  dealId: string;
  /** Days in current stage, e.g. "4d in confirmed". Optional because
      the deal summary lookup may not carry stage timestamps. */
  daysInStage?: number;
  /** Click — deep-link into Deals timeline for this deal. */
  onClick?: () => void;
};

export function InquiryStageStrip({
  stage,
  dealId,
  daysInStage,
  onClick,
}: InquiryStageStripProps) {
  /* Guard against stage strings that aren't in the official 6-stage
     lifecycle (future deal types or legacy data). Fall back to the
     first stage so we always render something. */
  const currentIdx = STAGE_ORDER.includes(stage as Stage)
    ? STAGE_ORDER.indexOf(stage as Stage)
    : 0;
  const stageLabel = STAGE_LABELS[stage as Stage] ?? stage;

  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2 px-3 py-1.5 rounded-md border border-gray-200 hover:bg-gray-50 text-left transition-colors"
      title={`Open ${dealId} timeline in Tickets`}
    >
      <span className="text-[9px] font-mono text-gray-400 shrink-0 tabular-nums">
        {dealId}
      </span>
      <div className="flex items-center gap-0 flex-1 min-w-0">
        {STAGE_ORDER.map((s, i) => {
          const isPast = i < currentIdx;
          const isCurrent = i === currentIdx;
          const isLast = i === STAGE_ORDER.length - 1;
          return (
            <div key={s} className="flex items-center flex-1 min-w-0">
              <div className="flex flex-col items-center shrink-0">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isPast
                      ? "bg-emerald-400"
                      : isCurrent
                      ? "bg-gray-900 ring-2 ring-gray-300"
                      : "bg-gray-200"
                  }`}
                />
              </div>
              {!isLast && (
                <div
                  className={`h-px flex-1 mx-1 ${
                    isPast ? "bg-emerald-300" : "bg-gray-200"
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>
      <span className="text-[10px] font-semibold text-gray-900 shrink-0 capitalize">
        {stageLabel}
      </span>
      {typeof daysInStage === "number" && daysInStage >= 0 && (
        <span className="text-[9px] text-gray-400 shrink-0 tabular-nums">
          {daysInStage}d
        </span>
      )}
    </button>
  );
}
