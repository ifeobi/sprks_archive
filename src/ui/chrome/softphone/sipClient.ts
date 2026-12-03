"use client";
/**
 * Thin SIP.js wrapper — browser-only (Phase B of per-user live-call routing).
 *
 * Isolates ALL SIP.js coupling so SoftphoneProvider stays a plain reducer-driven
 * component. sip.js is DYNAMICALLY imported inside createSipClient so it never runs
 * during SSR (mirrors the project's browser-only-lib pattern). Built on SIP.js's
 * `Web.SimpleUser`, the documented browser-softphone helper — it owns the WSS
 * transport, REGISTER, getUserMedia, the remote <audio> binding, and mute.
 *
 * Reached only when the token route returns `ready`. The auth password is mode-neutral
 * here (`authPassword`): the provider sources it from the ephemeral short-lived token
 * (mode:"ephemeral") OR — only under the env-gated, inbound-only static mode — from the
 * stored SIP password (mode:"static"). This wrapper doesn't know or care which; it just
 * hands `authPassword` to SIP.js for digest auth. The security decision (whether a static
 * password may reach the browser at all) is confined to the server token route + minter.
 */

import type { Web } from "sip.js";

/** Caller identity read off an inbound SIP INVITE, used to correlate the browser
 *  call to the Phase-A screen-pop and to open a ring card when none exists. */
export type IncomingSipInfo = {
  /** SIP Call-ID (or the DIDWW call id phone.systems forwards) — the screen-pop correlation key. */
  callId: string;
  /** Caller's number from the INVITE From header. */
  fromNumber: string;
  /** Dialed extension from the INVITE To / Request-URI, when present. */
  ext?: string;
};

export type SipClientCallbacks = {
  onRegistered: () => void;
  onUnregistered: () => void;
  onServerDisconnect: (error?: string) => void;
  /** A SIP INVITE is ringing the browser extension. The caller identity is read off
   *  the INVITE (From / Call-ID) so the call can be matched to the Phase-A screen-pop
   *  — and so a card can be shown even if the worker's voice:ring didn't fire. */
  onIncoming: (info: IncomingSipInfo) => void;
  onCallAnswered: () => void;
  onCallEnded: (reason?: string) => void;
  /** OUTGOING call answered — media established on a call the browser PLACED
   *  (SimpleUser.call). Separate from onCallAnswered so the provider drives the
   *  outgoing state machine, not the inbound one (the SimpleUser delegate fires
   *  the same onCallAnswered for both directions — the wrapper disambiguates). */
  onOutgoingAnswered?: () => void;
  /** OUTGOING call ended/hung up (either party). */
  onOutgoingEnded?: (reason?: string) => void;
};

/** Best-effort read of caller identity + Call-ID off SimpleUser's current inbound
 *  session. SIP.js doesn't expose these on SimpleUser, so read the Invitation's
 *  request message defensively — any internal shape change just degrades to empty
 *  strings (the screen-pop still works; only the auto-correlation is lost). */
function readIncomingInfo(su: Web.SimpleUser): IncomingSipInfo {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const s: any = (su as any).session;
  const req = s?.incomingInviteRequest?.message ?? s?.request;
  const fromUser = s?.remoteIdentity?.uri?.user ?? req?.from?.uri?.user ?? "";
  const toUser = req?.to?.uri?.user ?? req?.ruri?.user ?? "";
  const callId = req?.callId ?? s?.id ?? "";
  return {
    callId: String(callId || ""),
    fromNumber: String(fromUser || ""),
    ext: toUser ? String(toUser) : undefined,
  };
}

export type SipClientConfig = {
  wssUrl: string;
  sipUri: string;
  authorizationUser: string;
  /** Digest-auth password from the token route. Mode-neutral: an ephemeral short-lived
   *  token, OR (env-gated static mode only) the stored SIP password. */
  authPassword: string;
  remoteAudio: HTMLAudioElement;
};

export type SipClientHandle = {
  answer: () => Promise<void>;
  decline: () => Promise<void>;
  hangup: () => Promise<void>;
  /** Place an OUTGOING call (Lane B — SimpleUser.call). Resolves once the INVITE
   *  is sent (dialing started); the answer arrives via onOutgoingAnswered and the
   *  end via onOutgoingEnded. Rejects if the call can't be started (transport /
   *  SIP failure) — the provider treats that as a dial FAILURE (no fabricated
   *  "answered"). The destination is a full SIP URI (sip:+E164@domain). */
  call: (destinationSipUri: string) => Promise<void>;
  setMute: (muted: boolean) => void;
  isMuted: () => boolean;
  dispose: () => Promise<void>;
};

export async function createSipClient(
  cfg: SipClientConfig,
  cb: SipClientCallbacks,
): Promise<SipClientHandle> {
  const { Web } = await import("sip.js");

  // Which direction the CURRENT session is — set the instant a call starts
  // (call() → outgoing; onCallReceived → incoming) and cleared when it ends. The
  // SimpleUser delegate fires the SAME onCallAnswered / onCallHangup for both
  // directions, so this flag is how the wrapper routes each to the right
  // callback set. Single-session by construction (SimpleUser holds one call),
  // so a plain boolean is enough.
  let outgoingActive = false;

  const simpleUser: Web.SimpleUser = new Web.SimpleUser(cfg.wssUrl, {
    aor: cfg.sipUri,
    media: {
      constraints: { audio: true, video: false },
      remote: { audio: cfg.remoteAudio },
    },
    userAgentOptions: {
      authorizationUsername: cfg.authorizationUser,
      authorizationPassword: cfg.authPassword,
    },
    // Self-hosted Realtime / WSS can drop silently — let SimpleUser auto-reconnect.
    reconnectionAttempts: 3,
    reconnectionDelay: 4,
    delegate: {
      onRegistered: () => cb.onRegistered(),
      onUnregistered: () => cb.onUnregistered(),
      onServerDisconnect: (error) => cb.onServerDisconnect(error?.message),
      onCallReceived: () => {
        outgoingActive = false; // an inbound INVITE owns the session now
        cb.onIncoming(readIncomingInfo(simpleUser));
      },
      onCallAnswered: () => {
        if (outgoingActive) cb.onOutgoingAnswered?.();
        else cb.onCallAnswered();
      },
      onCallHangup: () => {
        if (outgoingActive) {
          outgoingActive = false;
          cb.onOutgoingEnded?.();
        } else {
          cb.onCallEnded();
        }
      },
    },
  });

  try {
    await simpleUser.connect();
    await simpleUser.register();
  } catch (err) {
    // Don't hand back a half-dead client — dispose + rethrow so the provider stores
    // no handle and a later retry can build a fresh one (a transient WSS/auth failure
    // must not wedge the softphone "failed" until reload).
    try {
      await simpleUser.disconnect();
    } catch {
      /* best-effort */
    }
    throw err instanceof Error ? err : new Error(String(err));
  }

  return {
    answer: () => simpleUser.answer(),
    decline: () => simpleUser.decline(),
    hangup: () => simpleUser.hangup(),
    call: async (destinationSipUri: string) => {
      // Mark the session outgoing BEFORE awaiting call() so a very fast answer
      // (onCallAnswered firing while call() is still pending) routes to the
      // outgoing callback, not the inbound one. If call() rejects, clear the
      // flag so a later inbound INVITE isn't misrouted as outgoing.
      outgoingActive = true;
      try {
        await simpleUser.call(destinationSipUri);
      } catch (err) {
        outgoingActive = false;
        throw err instanceof Error ? err : new Error(String(err));
      }
    },
    setMute: (muted) => {
      if (muted) simpleUser.mute();
      else simpleUser.unmute();
    },
    isMuted: () => simpleUser.isMuted(),
    dispose: async () => {
      try {
        await simpleUser.unregister();
      } catch {
        /* best-effort */
      }
      try {
        await simpleUser.disconnect();
      } catch {
        /* best-effort */
      }
    },
  };
}
