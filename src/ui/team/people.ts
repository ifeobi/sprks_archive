/* Display resolvers for Team — operator id → {name, initials, color} and
   AI agent → glyph. Person identity comes from the real users store; AI
   identity from the team agent roster. */

import { getUser, getAllActiveUsers, type User } from "@/data/users";
import { getTeamAiAgent, type TeamChannelMember } from "@/data/teamChannels";

export type PersonDisplay = { id: string; name: string; initials: string; color: string };

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/* Stable fallback color when a user has no avatarColor. */
const FALLBACK_COLORS = ["#0a84ff", "#c2255c", "#e8590c", "#0891b2", "#7048e8", "#2f9e44", "#e67700"];
function fallbackColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return FALLBACK_COLORS[h % FALLBACK_COLORS.length];
}

export function personDisplay(operatorId: string | null | undefined): PersonDisplay {
  const id = operatorId ?? "";
  const u: User | undefined = id ? getUser(id) : undefined;
  const name = u?.name ?? (id ? id.replace(/^u-/, "").replace(/\b\w/g, (c) => c.toUpperCase()) : "Unknown");
  return {
    id,
    name,
    initials: initialsOf(name),
    color: u?.avatarColor || fallbackColor(id || name),
  };
}

/** Active operators for member pickers. */
export function activePeople(): PersonDisplay[] {
  return getAllActiveUsers().map((u) => ({
    id: u.id,
    name: u.name,
    initials: initialsOf(u.name),
    color: u.avatarColor || fallbackColor(u.id),
  }));
}

export type MemberDisplay =
  | { kind: "person"; memberId: string; operatorId: string; name: string; initials: string; color: string; role: string }
  | { kind: "ai"; memberId: string; agentId: string; name: string; glyph: string; role: string };

/** Resolve a channel member row into what the rail/header renders. */
export function memberDisplay(m: TeamChannelMember): MemberDisplay | null {
  if (m.memberKind === "ai") {
    const a = getTeamAiAgent(m.agentId);
    if (!a) return null;
    return { kind: "ai", memberId: m.id, agentId: a.id, name: a.name, glyph: a.glyph, role: a.role };
  }
  const p = personDisplay(m.operatorId);
  return { kind: "person", memberId: m.id, operatorId: p.id, name: p.name, initials: p.initials, color: p.color, role: m.role };
}
