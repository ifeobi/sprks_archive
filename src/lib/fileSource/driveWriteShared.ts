/* Shared constants for the Google Drive OAuth "connect-as-you" WRITE identity.
 *
 * Plain string constants only — NO server-only imports — so both the client
 * Settings card and the server routes/helpers can import them. The write
 * connection is a SEPARATE integration_connections row from the read robot
 * (`conn-gdrive-atelier-oj`): same catalog so the card loads it, distinguished
 * by `data.driveRole === "write"` and this fixed id. */

export const DRIVE_WRITE_CONNECTION_ID = "conn-gdrive-atelier-oj-write";
export const DRIVE_READ_CONNECTION_ID = "conn-gdrive-atelier-oj";
export const DRIVE_WRITE_ROLE = "write";

/** The name of the OAuth cookie holding the CSRF `state` the connect route
 *  issued; the callback double-submit-checks the query `state` against it. */
export const DRIVE_OAUTH_STATE_COOKIE = "gdrive_oauth_state";

/** Cookie holding where to send the operator back after consent (the SPA screen
 *  they started from). */
export const DRIVE_OAUTH_RETURN_COOKIE = "gdrive_oauth_return";

/** Fallback return target (the Settings section) when none was captured. */
export const DRIVE_OAUTH_DEFAULT_RETURN = "/?section=operations";

/** Keep only a SAFE same-origin path+query+hash from a caller-supplied return
 *  value — never an absolute off-origin URL (open-redirect guard). Pure. */
export function safeReturnPath(raw: string | null, origin: string): string {
  if (!raw) return DRIVE_OAUTH_DEFAULT_RETURN;
  try {
    const u = new URL(raw, origin);
    if (u.origin !== origin) return DRIVE_OAUTH_DEFAULT_RETURN;
    const path = `${u.pathname}${u.search}${u.hash}`;
    return path.startsWith("/") ? path : DRIVE_OAUTH_DEFAULT_RETURN;
  } catch {
    return DRIVE_OAUTH_DEFAULT_RETURN;
  }
}

/** Append a `driveWrite=<status>` flag to a return path, respecting existing
 *  query string. The Settings card reads this flag on mount to toast + refresh. */
export function withDriveWriteFlag(returnPath: string, status: string): string {
  const sep = returnPath.includes("?") ? "&" : "?";
  return `${returnPath}${sep}driveWrite=${encodeURIComponent(status)}`;
}

// The browser-facing origin helper (`oauthOrigin` → `requestOrigin`) moved to a
// neutral util so the team-invite email redirect can share it. See
// `@/lib/net/requestOrigin`.
