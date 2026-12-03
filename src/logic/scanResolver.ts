/* ═══ scanResolver — ONE answer to "what did we just scan?" ═══

   Identity = the sticker (QR today, RFID chip on the same sticker later).
   Every printed SPRKS QR encodes a deep-link URL (`?section=<route>&id=<id>`),
   so a PHONE camera scan opens the app at the right record with no in-app
   scanner at all. This module covers the other entry points — a USB/keyboard-
   wedge scanner typing into the Floor kiosk, a pasted link, a raw id — and
   resolves ANY of those payloads to a typed target: bag / stone / gem /
   equipment / raw tag EPC.

   Pure + dependency-free so every surface (kiosk field, Spotlight, future
   camera sheet) resolves scans identically. Id shapes are the real ones:
     BAG-<run digits>-<n>       workshop bag (data/workshop-bags nextBagId)
     DS##-/PS##-XXXX            natural single stones (data/stones has both)
     GG…/GR…                    gem stones
     BR##-#### / OJ##-####      equipment asset (data/equipment — exactly 4
                                digits; BR/OJ DOCUMENT numbers run shorter
                                (BR25-293) and must NOT resolve as equipment)
     16–32 hex chars            raw RFID tag EPC (quarantine/bind material)
*/

export type ScanTarget =
  | { kind: "bag"; id: string; section: "oj-prd" }
  | { kind: "stone"; id: string; section: "br-d-s" }
  | { kind: "gem"; id: string; section: "br-g-s" }
  | { kind: "equipment"; id: string; section: "br-equip" | "oj-equip" }
  /** A raw tag EPC — not a record link; belongs to the bind/quarantine flow. */
  | { kind: "tag"; id: string }
  /** A SPRKS deep-link whose id shape we don't classify — still navigable. */
  | { kind: "section"; section: string; id: string | null };

/** Classify a bare identifier (no URL wrapper). Exported for reuse/tests. */
export function classifyScannedId(rawId: string): ScanTarget | null {
  const id = rawId.trim();
  if (!id) return null;
  if (/^BAG-/i.test(id)) return { kind: "bag", id: id.toUpperCase(), section: "oj-prd" };
  if (/^(DS|PS)\d{2}-/i.test(id)) return { kind: "stone", id: id.toUpperCase(), section: "br-d-s" };
  if (/^(GG|GR)\d/i.test(id)) return { kind: "gem", id: id.toUpperCase(), section: "br-g-s" };
  if (/^(BR|OJ)\d{2}-\d{4}$/i.test(id)) {
    const up = id.toUpperCase();
    return {
      kind: "equipment",
      id: up,
      section: up.startsWith("BR") ? "br-equip" : "oj-equip",
    };
  }
  /* Raw EPC: hex block (Impinj/NXP EPCs run 16–32 nibbles). Checked LAST —
     every structured id above contains a dash, so there's no overlap. */
  if (/^[0-9A-F]{16,32}$/i.test(id)) return { kind: "tag", id: id.toUpperCase() };
  return null;
}

/** Resolve any scan payload — full deep-link URL, `section=…&id=…` fragment,
    or bare id — to a typed target. Returns null for text that is neither. */
export function resolveScan(raw: string): ScanTarget | null {
  const text = raw.trim();
  if (!text) return null;

  /* URL payload (the QR content). Accept any host — a sticker printed against
     dev must still resolve when scanned into a prod session and vice versa;
     the section+id params carry the identity, not the host. */
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    const section = url.searchParams.get("section");
    const id = url.searchParams.get("id");
    if (id) {
      const byId = classifyScannedId(id);
      if (byId && byId.kind !== "tag") return byId;
    }
    if (section) return { kind: "section", section, id };
    return null;
  }

  return classifyScannedId(text);
}
