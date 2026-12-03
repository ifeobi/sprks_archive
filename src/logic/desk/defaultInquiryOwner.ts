/* Default inquiry ownership — Ife's rule, 2026-07-14.
   Every inquiry is BORN owned so "My inquiries" and accountability views
   are never empty by accident: Ben owns everything by default, except
   where the shape makes another owner obvious —
     gd            → Laurent (Paris shop)
     aa + Service  → Dima    (atelier bench work)
     br + Service  → Asma    (BR workshop / polish queue)
   Values are OPERATOR IDS (u-*) — the "My inquiries" tile filters on
   d.owner === currentUserId, so display names ("Dima") never match.
   The worker twin lives in sprks-worker/src/ai/defaultInquiryOwner.ts —
   keep the two in lockstep. Backfill of the pre-rule book ran 2026-07-14
   (564 rows: u-ben 407 / u-dima 71 / u-laurent 67 / u-asma 19). */
export function defaultInquiryOwner(entity?: string | null, kind?: string | null): string {
  const e = (entity ?? "").toLowerCase();
  const service = (kind ?? "").toLowerCase() === "service";
  if (e === "gd") return "u-laurent";
  if (e === "aa" && service) return "u-dima";
  if (e === "br" && service) return "u-asma";
  return "u-ben";
}
