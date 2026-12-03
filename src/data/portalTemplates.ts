/* ═══ Portal link templates ═══════════════════════════════════════════
   Brief: src/docs/briefs/contacts-engine-and-portal.md §4.7

   The WhatsApp-ready message that's copied to clipboard when a team
   member clicks "Send update link" on a contact card. Editable in
   Settings → Desk → Contacts → "Portal link templates" with per-entity
   overrides (BR / OJ / GD / AA / AJ / HD).

   Variables auto-substituted at send time:
   - {firstName}  — contact's first name
   - {senderName} — first name of the logged-in team member
   - {entityName} — friendly entity label (SampleTradingCo / SampleJewelryCo / …)
   - {link}       — the generated dev.sprks.net/u/<token> URL

   Persistence: localStorage override pattern — mirrors users.ts /
   personas.ts / contactTaxonomy.ts. Defaults survive reload; edits
   survive reload.
*/

import { useEffect, useState } from "react";

export type PortalTemplate = {
  /** Entity scope. "default" = baseline template used when no override
   *  exists for the contact's primary entity. */
  scope: "default" | "br" | "oj" | "gd" | "aa" | "aj" | "hd" | "au" | "rg" | "ad" | "vh";
  /** The message body. Substitution happens at send time. */
  body: string;
};

/* ─── Seed: default template ─────────────────────────────────────── */

export const SEED_DEFAULT_TEMPLATE = `Hi {firstName}, this is {senderName} from {entityName}.

Quick request — can you confirm your supplier profile so we can send you better deals? Takes 3 minutes:

{link}

Thanks!`;

/* ─── Per-entity defaults (start identical; Ben edits in Settings) ── */

export const SEED_PORTAL_TEMPLATES: PortalTemplate[] = [
  { scope: "default", body: SEED_DEFAULT_TEMPLATE },
];

/* ─── Persistence ─────────────────────────────────────────────────── */

const STORE_KEY = "sprks.portal-templates.v1";
const EVENT = "sprks-portal-templates-changed";

type Store = {
  /** Map of scope → template body. Missing scopes fall back to default. */
  byScope?: Partial<Record<PortalTemplate["scope"], string>>;
};

function readStore(): Store {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(next: Store): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* swallow */
  }
}

/* ─── Non-hook readers ───────────────────────────────────────────── */

/** Get the template body for a scope, falling back to default. */
export function getPortalTemplate(
  scope: PortalTemplate["scope"] = "default",
): string {
  const store = readStore();
  const override = store.byScope?.[scope];
  if (override !== undefined) return override;
  if (scope !== "default") {
    const defaultOverride = store.byScope?.default;
    if (defaultOverride !== undefined) return defaultOverride;
  }
  return SEED_DEFAULT_TEMPLATE;
}

/** Returns all current scope/body pairs (override or seed). */
export function getAllPortalTemplates(): PortalTemplate[] {
  const store = readStore();
  const out: PortalTemplate[] = [
    { scope: "default", body: getPortalTemplate("default") },
  ];
  const scopes: PortalTemplate["scope"][] = ["br", "oj", "gd", "aa", "aj", "hd", "au", "rg", "ad", "vh"];
  for (const s of scopes) {
    const v = store.byScope?.[s];
    if (v !== undefined) out.push({ scope: s, body: v });
  }
  return out;
}

/* ─── Hook reader ─────────────────────────────────────────────────── */

export function usePortalTemplate(
  scope: PortalTemplate["scope"] = "default",
): string {
  const [body, setBody] = useState<string>(() => getPortalTemplate(scope));
  useEffect(() => {
    const handler = () => setBody(getPortalTemplate(scope));
    window.addEventListener(EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(EVENT, handler);
      window.removeEventListener("storage", handler);
    };
  }, [scope]);
  return body;
}

/* ─── Mutators ────────────────────────────────────────────────────── */

export function setPortalTemplate(
  scope: PortalTemplate["scope"],
  body: string,
): void {
  const store = readStore();
  const byScope = { ...(store.byScope ?? {}) };
  byScope[scope] = body;
  writeStore({ ...store, byScope });
}

export function clearPortalTemplate(scope: PortalTemplate["scope"]): void {
  const store = readStore();
  const byScope = { ...(store.byScope ?? {}) };
  delete byScope[scope];
  writeStore({ ...store, byScope });
}

export function resetPortalTemplatesToSeed(): void {
  writeStore({});
}

/* ─── Substitution helper ─────────────────────────────────────────── */

/** Substitute all {variable} placeholders in a template body.
 *  Unknown variables are left as-is so they're visible to the operator
 *  pasting the message (rather than silently disappearing). */
export function substituteTemplate(
  body: string,
  vars: {
    firstName?: string;
    senderName?: string;
    entityName?: string;
    link?: string;
  },
): string {
  return body
    .replace(/\{firstName\}/g, vars.firstName ?? "")
    .replace(/\{senderName\}/g, vars.senderName ?? "")
    .replace(/\{entityName\}/g, vars.entityName ?? "")
    .replace(/\{link\}/g, vars.link ?? "");
}
