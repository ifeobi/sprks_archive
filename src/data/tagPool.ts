"use client";

/* RFID blank-tag pool — RFID restructure 2026-05-18 §5b.
 *
 * The gap this closes: there was no pool of unbound tag EPCs, so
 * "print a label" had nothing to write to — real intake couldn't
 * happen even with hardware. A blank tag is a pre-encoded EPC that
 * isn't bound to a stone yet. When Asma prints a label the system
 * allocates the next free EPC; when the tag is physically stuck on a
 * stone it gets bound to that stone's id.
 *
 * States:
 *   free      — encoded, on the shelf, available to allocate
 *   allocated — handed out for a print job, not yet on a stone
 *   bound     — physically on a stone (boundId set)
 *
 * Persistence mirrors the canonical localStorage-override pattern
 * (src/data/users.ts): a seed list + a localStorage overlay so
 * allocations survive reload. Swappable for Supabase later.
 */

import { useEffect, useState } from "react";

export type TagPoolState = "free" | "allocated" | "bound";

export type BlankTag = {
  epc: string; // 24-hex EPC, pre-encoded on the tag
  state: TagPoolState;
  boundId: string | null; // stone id once stuck on a stone
  allocatedAt: string | null;
  boundAt: string | null;
};

const STORE_KEY = "sprks.rfid.tagPool.v1";

/* Seed — a small shelf of encoded blank tags. EPCs are deterministic
   demo values (clearly a fixture until real encoded stock is loaded). */
const SEED: BlankTag[] = Array.from({ length: 24 }, (_, i) => ({
  epc: `E280F3${(0xA000 + i).toString(16).toUpperCase().padStart(6, "0")}1100`,
  state: "free" as TagPoolState,
  boundId: null,
  allocatedAt: null,
  boundAt: null,
}));

function read(): BlankTag[] {
  if (typeof window === "undefined") return SEED;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return SEED;
    const parsed = JSON.parse(raw) as BlankTag[];
    if (!Array.isArray(parsed) || parsed.length === 0) return SEED;
    return parsed;
  } catch {
    return SEED;
  }
}

function write(next: BlankTag[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event("sprks-tagpool-changed"));
  } catch {
    /* private mode / quota — keep the UI alive */
  }
}

export function getTagPool(): BlankTag[] {
  return read();
}

export function tagPoolCounts(pool: BlankTag[] = read()): {
  free: number;
  allocated: number;
  bound: number;
  total: number;
} {
  let free = 0,
    allocated = 0,
    bound = 0;
  for (const t of pool) {
    if (t.state === "free") free++;
    else if (t.state === "allocated") allocated++;
    else bound++;
  }
  return { free, allocated, bound, total: pool.length };
}

/** Allocate the next free EPC for a print job. Returns the tag or
    null if the pool is exhausted (caller must surface "out of blank
    tags — encode more" rather than fabricate one). */
export function allocateBlankTag(): BlankTag | null {
  const pool = read();
  const idx = pool.findIndex((t) => t.state === "free");
  if (idx === -1) return null;
  const now = new Date().toISOString();
  const updated: BlankTag = {
    ...pool[idx],
    state: "allocated",
    allocatedAt: now,
  };
  const next = [...pool];
  next[idx] = updated;
  write(next);
  return updated;
}

/** Bind an allocated tag to a stone once it is physically applied. */
export function bindTag(epc: string, boundId: string): boolean {
  const pool = read();
  const idx = pool.findIndex((t) => t.epc === epc);
  if (idx === -1) return false;
  const now = new Date().toISOString();
  const next = [...pool];
  next[idx] = { ...pool[idx], state: "bound", boundId, boundAt: now };
  write(next);
  return true;
}

/** Return a tag to the shelf (print cancelled / mis-encode). */
export function releaseTag(epc: string): boolean {
  const pool = read();
  const idx = pool.findIndex((t) => t.epc === epc);
  if (idx === -1) return false;
  const next = [...pool];
  next[idx] = {
    ...pool[idx],
    state: "free",
    boundId: null,
    allocatedAt: null,
    boundAt: null,
  };
  write(next);
  return true;
}

export function useTagPool(): BlankTag[] {
  const [pool, setPool] = useState<BlankTag[]>(SEED);
  useEffect(() => {
    setPool(read());
    const onChange = () => setPool(read());
    window.addEventListener("sprks-tagpool-changed", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("sprks-tagpool-changed", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return pool;
}
