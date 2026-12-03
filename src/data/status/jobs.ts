/* ═══ Jobs status → tone ═══════════════════════════════════════════════
   Per src/docs/STATUS_SEMANTICS.md §Desk → Jobs.

   Wrapper around the existing `jobStatusTone` helper in src/data/jobs.ts
   for discoverability from the unified status/ directory. */

import type { JobStatus } from "@/data/jobs";
import type { StatusTone } from "@/ui/tokens";

export { jobStatusTone } from "@/data/jobs";
export type { JobStatus };

export const JOB_TONE_HINT: Partial<Record<StatusTone, string>> = {
  emerald: "Active — work in progress",
  amber: "In-flight — awaiting external input",
  red: "Lost",
  gray: "Complete or internal",
};
