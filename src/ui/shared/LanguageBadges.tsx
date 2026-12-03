"use client";

/* ═══ LanguageBadges — "DE native · EN fluent · NL getting by" ═══

   The read-only roster view of a teammate's language tiers (brief
   language-tiers-onboarding decision 9), fed by the team-readable
   server rows. People page rows + the person drawer both render this;
   people who haven't chosen yet show "Languages not set yet" — an
   honest gap, never a guessed default. */

import type { UserLanguagesV2 } from "@/lib/lang/userLanguages";

function tierPart(codes: string[], label: string): string | null {
  if (codes.length === 0) return null;
  return `${codes.map((c) => c.toUpperCase()).join("+")} ${label}`;
}

export function languageBadgeText(prefs: UserLanguagesV2 | undefined): string | null {
  if (!prefs) return null;
  const parts = [
    tierPart(prefs.mothers, "native"),
    tierPart(prefs.fluent, "fluent"),
    tierPart(prefs.gettingBy, "getting by"),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function LanguageBadges({
  prefs,
  className = "",
}: {
  prefs: UserLanguagesV2 | undefined;
  className?: string;
}) {
  const text = languageBadgeText(prefs);
  if (!text) {
    return (
      <span className={`text-[10px] text-gray-300 ${className}`}>
        Languages not set yet
      </span>
    );
  }
  return (
    <span
      className={`text-[10px] text-gray-500 ${className}`}
      title="Languages — chosen by the person themselves (native · fluent · getting by)"
    >
      {text}
    </span>
  );
}
