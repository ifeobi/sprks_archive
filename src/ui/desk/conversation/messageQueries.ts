import type { Message } from "@/data/conversations";

/**
 * The most recent message that came FROM the client and is visible to the
 * client (inbound + client-visible). This is the precise invariant the inbox
 * conversation logic depends on for language heuristics, draft targeting and
 * deal attachment.
 *
 * A team-internal inbound-shaped row (`direction: "in"`, `visibility: "team"`)
 * must NOT count — it isn't something the client actually said, and letting it
 * through is what silently drifted the inline copies of this lookup apart.
 *
 * Expects `messages` in ascending chronological order (as the conversation
 * panel holds them) and returns the last match, or `undefined` if none.
 */
export function latestClientVisibleInbound(
  messages: Message[],
): Message | undefined {
  return [...messages]
    .reverse()
    .find((m) => m.direction === "in" && m.visibility === "client");
}

/**
 * The most recent CLIENT-VISIBLE message regardless of direction — the last
 * thing on the client-facing transcript, inbound or outbound.
 *
 * Deliberately distinct from {@link latestClientVisibleInbound}, which also
 * requires the message to have come from the client. Keep the two apart:
 * conflating "latest visible" with "latest visible inbound" is exactly the
 * ambiguity this module exists to remove.
 */
export function latestClientVisible(messages: Message[]): Message | undefined {
  return [...messages].reverse().find((m) => m.visibility === "client");
}
