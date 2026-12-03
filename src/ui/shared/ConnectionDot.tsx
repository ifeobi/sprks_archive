/* The one status dot for a connection's health.
 *
 * System status and Integrations each carried their own dot rendering the same
 * five statuses from the same store, with subtly different colour maps (audit
 * 2026-07-19, finding 7). Two components disagreeing about what "disconnected"
 * looks like is exactly how a status story stops being trustworthy.
 *
 * Colours follow the SPRKS status scale: emerald = healthy, amber = wants
 * attention, red = broken, gray = deliberately off / unknown.
 */

export type ConnectionDotStatus =
  | "connected"
  | "disconnected"
  | "error"
  | "needs_repair"
  | "disabled";

const TONE: Record<ConnectionDotStatus, string> = {
  connected: "bg-emerald-500",
  disconnected: "bg-gray-300",
  error: "bg-red-500",
  needs_repair: "bg-amber-500",
  disabled: "bg-gray-300",
};

export function ConnectionDot({
  status,
  title,
}: {
  status: ConnectionDotStatus;
  title?: string;
}) {
  return (
    <span
      className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${TONE[status]}`}
      title={title ?? status}
    />
  );
}
