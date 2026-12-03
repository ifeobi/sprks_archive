/* Personas — operator dossier data.
 *
 * The CANONICAL SOURCE of these dossiers is the markdown files at
 * src/docs/personas/<id>.md. This file mirrors them as typed data for
 * the v1 renderer at Settings → People + Flows.
 *
 * Until markdown plumbing is wired (raw-loader or a sync script), keep
 * the .md files and this file aligned by hand. The .md files are for
 * humans + Claude; this file is for the renderer.
 *
 * See src/docs/briefs/personas.md for the system spec.
 */

export type FlowStep = {
  /** Persona id who performs this step. Must match a persona in the array below. */
  actor: string;
  /** Verb phrase, snake_case. Rendered humanized in the swimlane. */
  action: string;
  /** Optional human label for the step, e.g. "from Diamond Office". */
  context?: string;
};

/** Lifecycle of a flow — from manual reality to fully automated.
 *  Each flow sits at exactly one stage at a time. The Routines feature
 *  (when it ships) advances flows along this ladder. For now everything
 *  starts at "manual" and gets promoted by hand or by AI suggestion.
 *
 *  - manual:       operator does it by hand. SPRKS doesn't watch.
 *  - watched:      AI is observing, counting reps. No suggestions yet.
 *  - suggested:    AI has a Routine ready to propose to the owner.
 *  - drafting:     L2 — AI pre-fills, operator clicks send.
 *  - confirm-each: L3 — AI proposes, operator approves each time.
 *  - automated:    L4 — AI runs it, notifies after with undo window.
 */
export type FlowStatus =
  | "manual"
  | "watched"
  | "suggested"
  | "drafting"
  | "confirm-each"
  | "automated";

export type Flow = {
  id: string;
  name: string;
  /** Free-text frequency, e.g. "Daily", "3-5x weekly", "Monthly". */
  frequency: string;
  steps: FlowStep[];
  /** Lifecycle stage. Defaults to "manual" if omitted. */
  status?: FlowStatus;
};

export type Persona = {
  /** Short slug used as actor id in flows (e.g. "ben", "asma"). */
  id: string;
  displayName: string;
  /** Ties to usersData in src/data/users.ts for color + avatar. */
  userId: string;
  status: "active" | "on-leave" | "departed";
  oneLineWho: string;
  /** Entity codes — primary first, others after. */
  entityScope: string[];
  primaryEntity: string;
  channels: string[];
  devices: string[];
  languages: string[];
  /** 1 = needs every button labeled, 5 = uses keyboard shortcuts. */
  technicalComfort: 1 | 2 | 3 | 4 | 5;
  timePressure: string;
  /** The CLAUDE.md physical-reality test for this person. */
  physicalRealityTest: string;
  flows: Flow[];
  /** Flow ids likely to become Routines candidates. */
  routinesCandidates: string[];
  /** Words this persona uses → SPRKS terms. */
  vocabulary: { term: string; meaning: string }[];
  /** Hard constraints — never do these. */
  neverDoToWorkflow: string[];
  openQuestions: string[];
  /** ISO date string (YYYY-MM-DD). */
  lastUpdated: string;
  /** Dossier completeness — drives the "stub / draft" pill on the
      People tab card so we can see at a glance which personas still
      need a proper drafting session. Defaults to "complete" when omitted. */
  dossierStatus?: "stub" | "draft" | "complete";
};

export const personas: Persona[] = [
  {
    id: "ben",
    displayName: "Ben Auerbach",
    userId: "u-ben",
    status: "active",
    oneLineWho:
      "SPRKS owner; diamond + jewel trader; works across BR/OJ/AA/AJ/HD/GD; in Desk every day, negotiates both sides of every deal.",
    entityScope: ["br", "oj", "gd", "aa", "aj", "hd", "au", "rg", "ad", "vh"],
    primaryEntity: "br",
    channels: [
      "WhatsApp (primary)",
      "Email (4 inboxes)",
      "Phone",
      "In-person",
    ],
    devices: [
      "Desktop (macOS, Chrome)",
      "iPhone (mobile-heavy on the road)",
      "iPad (occasional)",
    ],
    languages: ["English", "German", "French (functional)"],
    technicalComfort: 5,
    timePressure:
      "Constant context-switching; needs answers in seconds; multitasks across deals while travelling.",
    physicalRealityTest:
      "Will it work on his phone, in poor connection, between meetings, while he's also reading WhatsApp?",
    flows: [
      {
        id: "rapnet-stone-pitch",
        name: "Pitching a Rapnet stone to a client",
        frequency: "Daily",
        status: "watched",
        steps: [
          {
            actor: "ben",
            action: "search_rapnet",
            context: "find stone matching client demand",
          },
          {
            actor: "ben",
            action: "message_supplier",
            context: "WhatsApp ask for confirmation + photos",
          },
          {
            actor: "ben",
            action: "forward_to_client",
            context: "WhatsApp / email with markup",
          },
          {
            actor: "ben",
            action: "negotiate",
            context: "both sides simultaneously",
          },
          {
            actor: "asma",
            action: "create_invoice",
            context: "once price agreed",
          },
        ],
      },
      {
        id: "memo-out",
        name: "Sending a stone on memo to a client",
        frequency: "2-3x weekly",
        steps: [
          { actor: "ben", action: "agree_memo_terms", context: "WhatsApp" },
          { actor: "asma", action: "draft_memo_doc" },
          { actor: "asma", action: "ship_to_client" },
        ],
      },
    ],
    routinesCandidates: ["rapnet-stone-pitch"],
    vocabulary: [
      {
        term: "memo",
        meaning: "stone consigned to a client for inspection, returnable",
      },
      { term: "RAP", meaning: "Rapaport price list reference" },
      {
        term: "AGS",
        meaning:
          "American Gem Society — also colloquially used for top-cut diamonds",
      },
    ],
    neverDoToWorkflow: [
      "Never block him from sending a quick reply because of a missing field — speed is the deal.",
      "Never assume he's at his desk; mobile is the primary device most of the day.",
    ],
    openQuestions: [
      "How does the AI v5 chat hand off back to him when a deal needs his judgment?",
      "Does Ben want a 'standing matters' view across all his open negotiations?",
    ],
    lastUpdated: "2026-05-01",
    dossierStatus: "draft",
  },
  /* Cleaned 2026-05-17 — only the owner dossier remains. Re-add real
     teammate dossiers via Operations → People once a real user exists. */
];

export function getPersonaById(id: string): Persona | undefined {
  return personas.find((p) => p.id === id);
}

/* ─── Persona mutations ───────────────────────────────────────────────
   Live mode (Supabase configured + signed in): personas are the canonical
   rows in `public.personas`. The hook hydrates a module-level Map keyed
   by legacy_id; mutations update the Map locally and fire-and-forget the
   Supabase upsert / delete. Realtime updates re-hydrate the Map.

   Legacy mode (Supabase missing): the original localStorage diff-vs-seed
   store remains, with seed personas / created personas / soft-delete
   semantics intact. Edits stay per-device. */

import { useEffect, useState } from "react";
import { addAuditEntry } from "@/data/audit-log";
import { getCurrentActorInfo } from "@/data/users";
import { upsertRow, deleteByKey } from "@/lib/supabase/operationsRepo";

type PersonaOverride = Partial<Omit<Persona, "id">>;
type PersonaStore = {
  overrides: Record<string, PersonaOverride>;
  created: Persona[];
  deleted: string[];
};

const PERSONA_STORE_KEY = "sprks-persona-overrides";
const PERSONA_EVENT = "sprks-personas-changed";
const EMPTY_PERSONA_STORE: PersonaStore = {
  overrides: {},
  created: [],
  deleted: [],
};

/* When useOperations hydrates from Supabase, livePersonaCache becomes
   a Map keyed by legacy_id. Reads + writes route through Supabase from
   that point on; the legacy localStorage store stays untouched as a
   sign-out fallback. */
let livePersonaCache: Map<string, Persona> | null = null;

function dispatchPersonaChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PERSONA_EVENT));
}

export function hydratePersonas(
  rows: Array<{ legacy_id?: string; data?: unknown }>,
): void {
  const map = new Map<string, Persona>();
  for (const row of rows) {
    if (!row || typeof row.legacy_id !== "string") continue;
    const d = (row.data as Persona | undefined) ?? null;
    if (!d) continue;
    /* `data` is an untyped jsonb blob but every array below is REQUIRED on
       Persona, and the Operations tabs read them raw (flows.forEach,
       steps.length, [...channels] in the edit drawer). A persona saved
       before a field existed would blank the section — normalize on read. */
    const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    map.set(row.legacy_id, {
      ...d,
      id: row.legacy_id,
      entityScope: arr<string>(d.entityScope),
      channels: arr<string>(d.channels),
      devices: arr<string>(d.devices),
      languages: arr<string>(d.languages),
      routinesCandidates: arr<string>(d.routinesCandidates),
      neverDoToWorkflow: arr<string>(d.neverDoToWorkflow),
      openQuestions: arr<string>(d.openQuestions),
      flows: arr<Flow>(d.flows).map((f) => ({ ...f, steps: arr<FlowStep>(f?.steps) })),
    });
  }
  livePersonaCache = map;
  dispatchPersonaChange();
}

export function resetPersonasCache(): void {
  livePersonaCache = null;
  dispatchPersonaChange();
}

function readPersonaStore(): PersonaStore {
  if (typeof window === "undefined") return EMPTY_PERSONA_STORE;
  try {
    const raw = window.localStorage.getItem(PERSONA_STORE_KEY);
    if (!raw) return EMPTY_PERSONA_STORE;
    const parsed = JSON.parse(raw);
    return {
      overrides: parsed.overrides ?? {},
      created: Array.isArray(parsed.created) ? parsed.created : [],
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
    };
  } catch {
    return EMPTY_PERSONA_STORE;
  }
}

function writePersonaStore(next: PersonaStore) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PERSONA_STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(PERSONA_EVENT));
  } catch {
    /* swallow quota / private mode failures */
  }
}

function applyPersonaOverrides(p: Persona): Persona {
  const o = readPersonaStore().overrides[p.id];
  if (!o) return p;
  return { ...p, ...o };
}

function personaToRowPayload(p: Persona): Record<string, unknown> {
  return {
    legacy_id: p.id,
    role: null,
    label: p.displayName ?? p.id,
    data: p,
    sort_order: 0,
  };
}

/** All personas — Supabase-backed when live, else seed + created with
 *  overrides applied, soft-deleted filtered out. */
export function getAllPersonas(): Persona[] {
  if (livePersonaCache) {
    return Array.from(livePersonaCache.values());
  }
  const s = readPersonaStore();
  const seeds = personas
    .filter((p) => !s.deleted.includes(p.id))
    .map(applyPersonaOverrides);
  const created = s.created.filter((p) => !s.deleted.includes(p.id));
  return [...seeds, ...created];
}

function personaTarget(id: string): string {
  const all = getAllPersonas();
  const p = all.find((x) => x.id === id);
  return p ? `${p.displayName} (${id})` : id;
}

/** Patch a persona. Live mode: merge into cache + upsert full row.
 *  Legacy: seed personas write diff override, created personas
 *  replaced in place. */
export function patchPersona(id: string, patch: PersonaOverride) {
  const target = personaTarget(id);
  const isFlowsOnly =
    Object.keys(patch).length === 1 && Object.keys(patch)[0] === "flows";

  if (livePersonaCache) {
    const existing = livePersonaCache.get(id);
    if (!existing) return;
    const merged: Persona = { ...existing, ...patch, id };
    livePersonaCache.set(id, merged);
    dispatchPersonaChange();
    void upsertRow("personas", personaToRowPayload(merged), "legacy_id").catch((err) => {
      console.error("[personas] upsert failed", err);
    });
    addAuditEntry({
      action: isFlowsOnly ? "Edited persona flows" : "Edited persona",
      target,
      category: isFlowsOnly ? "flows" : "personas",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readPersonaStore();
  const createdIdx = s.created.findIndex((p) => p.id === id);
  if (createdIdx >= 0) {
    s.created[createdIdx] = { ...s.created[createdIdx], ...patch } as Persona;
    writePersonaStore(s);
    addAuditEntry({
      action: isFlowsOnly ? "Edited persona flows" : "Edited persona",
      target,
      category: isFlowsOnly ? "flows" : "personas",
      ...getCurrentActorInfo(),
    });
    return;
  }
  if (Object.keys(patch).length === 0) {
    delete s.overrides[id];
  } else {
    s.overrides[id] = { ...(s.overrides[id] ?? {}), ...patch };
  }
  writePersonaStore(s);
  addAuditEntry({
    action: isFlowsOnly ? "Edited persona flows" : "Edited persona",
    target,
    category: isFlowsOnly ? "flows" : "personas",
    ...getCurrentActorInfo(),
  });
}

/** Append a brand-new persona. */
export function createPersona(p: Persona) {
  if (livePersonaCache) {
    if (livePersonaCache.has(p.id)) {
      throw new Error(`Persona id already exists: ${p.id}`);
    }
    livePersonaCache.set(p.id, p);
    dispatchPersonaChange();
    void upsertRow("personas", personaToRowPayload(p), "legacy_id").catch((err) => {
      console.error("[personas] create failed", err);
    });
    addAuditEntry({
      action: "Added persona",
      target: `${p.displayName} (${p.id})`,
      category: "personas",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readPersonaStore();
  const exists =
    personas.some((x) => x.id === p.id) || s.created.some((x) => x.id === p.id);
  if (exists) throw new Error(`Persona id already exists: ${p.id}`);
  s.created.push(p);
  s.deleted = s.deleted.filter((id) => id !== p.id);
  writePersonaStore(s);
  addAuditEntry({
    action: "Added persona",
    target: `${p.displayName} (${p.id})`,
    category: "personas",
    ...getCurrentActorInfo(),
  });
}

/** Remove a persona. Live mode: hard delete from Supabase. Legacy:
 *  soft-delete seeds, hard-delete created. */
export function deletePersona(id: string) {
  const target = personaTarget(id);

  if (livePersonaCache) {
    if (!livePersonaCache.has(id)) return;
    livePersonaCache.delete(id);
    dispatchPersonaChange();
    void deleteByKey("personas", "legacy_id", id).catch((err) => {
      console.error("[personas] delete failed", err);
    });
    addAuditEntry({
      action: "Removed persona",
      target,
      category: "personas",
      ...getCurrentActorInfo(),
    });
    return;
  }

  const s = readPersonaStore();
  const createdIdx = s.created.findIndex((p) => p.id === id);
  if (createdIdx >= 0) {
    s.created.splice(createdIdx, 1);
    delete s.overrides[id];
  } else {
    if (!s.deleted.includes(id)) s.deleted.push(id);
    delete s.overrides[id];
  }
  writePersonaStore(s);
  addAuditEntry({
    action: "Removed persona",
    target,
    category: "personas",
    ...getCurrentActorInfo(),
  });
}

/** Reactive personas list — re-renders on any mutation. */
export function useAllPersonas(): Persona[] {
  const [list, setList] = useState<Persona[]>(personas);
  useEffect(() => {
    const sync = () => setList(getAllPersonas());
    sync();
    window.addEventListener(PERSONA_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PERSONA_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return list;
}

/** Helper for the EditPersonDrawer: a brand-new empty persona shell.
 *  Caller fills in id + displayName + userId before createPersona(). */
export function emptyPersona(): Persona {
  return {
    id: "",
    displayName: "",
    userId: "",
    status: "active",
    oneLineWho: "",
    entityScope: ["br"],
    primaryEntity: "br",
    channels: [],
    devices: [],
    languages: [],
    technicalComfort: 3,
    timePressure: "",
    physicalRealityTest: "",
    flows: [],
    routinesCandidates: [],
    vocabulary: [],
    neverDoToWorkflow: [],
    openQuestions: [],
    lastUpdated: new Date().toISOString().slice(0, 10),
    dossierStatus: "stub",
  };
}
