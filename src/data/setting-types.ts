export type SettingTechnique =
  | "prong"
  | "bezel"
  | "pave"
  | "channel"
  | "tension"
  | "invisible";

export type SettingSizeBand = "melee" | "small" | "mid" | "large" | "statement";
export type SettingRiskClass = "low" | "medium" | "high";

/** Pure carat-to-band resolver shared with server-side atelier pricing. */
export function settingSizeBand(carat: number | null | undefined): SettingSizeBand {
  if (carat == null || !Number.isFinite(carat) || carat <= 0.1) return "melee";
  if (carat <= 0.49) return "small";
  if (carat <= 0.99) return "mid";
  if (carat <= 2.99) return "large";
  return "statement";
}
