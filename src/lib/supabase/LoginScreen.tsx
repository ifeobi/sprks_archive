"use client";

/* Login screen — shows when Supabase is configured but no user is
   signed in. Uses inline CSS variables (var(--bg) / var(--text)) so it
   renders correctly in BOTH light AND dark mode without depending on
   Tailwind dark: variants (SPRKS does dark mode via var-flip per
   CLAUDE.md). */

import { useRef, useState } from "react";
import { supabase, supabaseConfigured } from "@/lib/supabase/client";
import { looksLikeEmail } from "@/lib/auth/username";

const cardStyle: React.CSSProperties = {
  background: "var(--card, #fff)",
  border: "1px solid var(--row-b2, #e5e7eb)",
  borderRadius: 8,
  padding: 24,
  width: "100%",
  maxWidth: 360,
  boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
};

/* 16px font-size on inputs is deliberate: any smaller and iOS Safari
   auto-zooms the whole page in when the field is focused. */
const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "11px 12px",
  marginTop: 4,
  marginBottom: 12,
  fontSize: 16,
  background: "var(--card, #fff)",
  color: "var(--text, #111827)",
  border: "1px solid var(--row-b2, #d1d5db)",
  borderRadius: 6,
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  color: "var(--text-soft, #6b7280)",
  display: "block",
};

const primaryButtonStyle: React.CSSProperties = {
  width: "100%",
  minHeight: 44,
  padding: "12px 12px",
  fontSize: 15,
  fontWeight: 600,
  color: "#fff",
  background: "#111827",
  border: "none",
  borderRadius: 6,
  cursor: "pointer",
};

const linkButtonStyle: React.CSSProperties = {
  width: "100%",
  marginTop: 8,
  padding: "10px 0",
  fontSize: 13,
  color: "var(--text-soft, #6b7280)",
  background: "transparent",
  border: "none",
  cursor: "pointer",
};

/* Keep genuine sign-in errors visible (email not confirmed, rate limit,
   network) — this is an invite-only internal tool, so a real message
   helps the operator. We only soften the one common case: a wrong
   login/password. Branch on the stable error CODE first, fall back to
   the message text for older Supabase clients that don't set code. */
function friendlyAuthError(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const message = (e as Error)?.message ?? "Something went wrong. Please try again.";
  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) {
    return WRONG_LOGIN;
  }
  return message;
}

/* One sentence for every failed sign-in, whichever path produced it. The
   username route answers identically for "no such username" and "wrong
   password" on purpose (nobody may probe who exists), so the email path must
   not be more specific either — a different wording per path would leak by
   comparison exactly what the server refuses to say. */
const WRONG_LOGIN = "That login or password doesn't match.";

const EyeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const EyeOffIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

export function LoginScreen() {
  const configured = supabaseConfigured();
  /* Invite-only: SPRKS is an internal tool. There is no public sign-up — an
     admin provisions accounts in Operations → Team and the person sets their
     own password from the emailed invite link. So this screen only signs in
     (+ forgot-password). */
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  /* Read the fields from the DOM, not from React state, at the moment they're
     used. Password managers fill a controlled input by assigning `.value`
     directly; several never dispatch the event React listens for, so state
     stays "" while the box visibly shows an address. That is what put "Enter
     your email above first" under a filled-in field (Jun, 2026-08-05) and, for
     the same reason, would have submitted an empty login. The ref is the truth;
     state only drives rendering. */
  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const readIdentifier = () => (identifierRef.current?.value ?? identifier).trim();
  const readPassword = () => passwordRef.current?.value ?? password;

  if (!configured) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "var(--bg, #f9fafb)",
          padding: 24,
        }}
      >
        <div
          style={{
            ...cardStyle,
            maxWidth: 420,
            border: "1px solid #f59e0b",
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 600, color: "#b45309", marginBottom: 8 }}>
            Supabase not configured
          </div>
          <p style={{ fontSize: 12, color: "var(--text, #374151)", margin: 0 }}>
            SPRKS needs <code style={{ background: "rgba(0,0,0,0.06)", padding: "1px 4px", borderRadius: 3 }}>.env.local</code>{" "}
            with your Supabase keys before it can run. Restart the dev server after adding them.
          </p>
        </div>
      </div>
    );
  }

  /* Either an email or a username is accepted. An email goes straight to
     GoTrue from the browser exactly as it always has — the path the whole team
     uses daily gains no new moving part. A username can't be a credential
     GoTrue understands, so it goes to /api/auth/signin, which resolves it to
     the account under the service key (the login map is unreadable from here,
     by design) and hands back the session for setSession. */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const login = readIdentifier();
    const pass = readPassword();
    /* Adopt what was actually in the boxes. Without this, the next render
       (an error, or the busy state) would repaint the controlled inputs from
       empty state and wipe a filled-in login in front of the person. */
    setIdentifier(login);
    setPassword(pass);
    if (!login || !pass) {
      setErr(WRONG_LOGIN);
      return;
    }
    setBusy(true);
    try {
      if (looksLikeEmail(login)) {
        const { error } = await supabase().auth.signInWithPassword({
          email: login.toLowerCase(),
          password: pass,
        });
        if (error) throw error;
      } else {
        const res = await fetch("/api/auth/signin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ identifier: login, password: pass }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          error?: string;
          session?: { access_token: string; refresh_token: string };
        };
        if (!json.ok || !json.session) {
          setErr(
            json.error === "too_many_attempts"
              ? "Too many attempts — wait a few minutes and try again."
              : json.error === "not_configured"
                ? "Sign-in isn't available right now."
                : WRONG_LOGIN,
          );
          return;
        }
        const { error } = await supabase().auth.setSession({
          access_token: json.session.access_token,
          refresh_token: json.session.refresh_token,
        });
        if (error) throw error;
      }
    } catch (e) {
      setErr(friendlyAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  /* Forgot password — sends a recovery email whose link lands on /set-password
     (built for exactly this). Goes through the server for BOTH an email and a
     username: it's the only side that can resolve a username, and routing both
     keeps one throttle in front of every reset. We always show the same neutral
     confirmation, so the screen never reveals whether a login exists. */
  const handleForgot = async () => {
    setErr(null);
    const login = readIdentifier();
    setIdentifier(login);
    if (!login) {
      setErr("Enter your email or username above first, then tap Forgot password.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: login }),
      });
      if (res.status === 429) {
        setErr("Too many attempts — wait a few minutes and try again.");
        return;
      }
      setResetSent(true);
    } catch {
      /* Don't leak existence — show the same confirmation regardless. */
      setResetSent(true);
    } finally {
      setBusy(false);
    }
  };

  /* Caps Lock is a silent cause of "my password is right but it won't let
     me in" — surface it right by the field. getModifierState reads the
     live key state off any keyboard event. */
  const trackCaps = (e: React.KeyboardEvent) => setCapsOn(e.getModifierState("CapsLock"));

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg, #f9fafb)",
        padding: 24,
        color: "var(--text, #111827)",
      }}
    >
      <form onSubmit={handleSubmit} style={cardStyle}>
        <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text, #111827)", marginBottom: 4 }}>
          SPRKS
        </div>
        <div style={{ fontSize: 12, color: "var(--text-soft, #6b7280)", marginBottom: 20 }}>
          Sign in
        </div>

        <label style={labelStyle} htmlFor="login-email">Email or username</label>
        {/* type="text", NOT type="email": the browser's own validation refuses
            to submit a plain username in an email field, which would block
            every username sign-in before a single line of ours ran.
            autoComplete="username" is unchanged so saved logins still fill. */}
        <input
          id="login-email"
          ref={identifierRef}
          type="text"
          inputMode="email"
          autoFocus
          required
          autoComplete="username"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          style={inputStyle}
        />

        <label style={labelStyle} htmlFor="login-password">Password</label>
        <div style={{ position: "relative", marginBottom: capsOn ? 6 : 12 }}>
          <input
            id="login-password"
            ref={passwordRef}
            type={showPassword ? "text" : "password"}
            required
            minLength={8}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyUp={trackCaps}
            onKeyDown={trackCaps}
            onBlur={() => setCapsOn(false)}
            style={{ ...inputStyle, marginBottom: 0, paddingRight: 44 }}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            title={showPassword ? "Hide password" : "Show password"}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              height: "100%",
              width: 44,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "transparent",
              border: "none",
              color: "var(--text-soft, #6b7280)",
              cursor: "pointer",
            }}
          >
            {showPassword ? <EyeOffIcon /> : <EyeIcon />}
          </button>
        </div>

        {capsOn && (
          <div style={{ fontSize: 12, color: "#b45309", marginBottom: 12 }}>
            Caps Lock is on
          </div>
        )}

        {err && (
          <div
            style={{
              fontSize: 12,
              color: "#b91c1c",
              background: "rgba(239, 68, 68, 0.08)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              borderRadius: 4,
              padding: "6px 8px",
              marginBottom: 12,
            }}
          >
            {err}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          style={{ ...primaryButtonStyle, opacity: busy ? 0.7 : 1, cursor: busy ? "default" : "pointer" }}
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>

        {resetSent && (
          <div
            style={{
              fontSize: 12,
              color: "var(--text-soft, #6b7280)",
              marginTop: 10,
              lineHeight: 1.5,
              textAlign: "center",
            }}
          >
            If that account exists, a reset link is on its way to the email on
            file. Check your inbox.
          </div>
        )}

        {!resetSent && (
          <button
            type="button"
            onClick={handleForgot}
            disabled={busy}
            style={linkButtonStyle}
          >
            Forgot password?
          </button>
        )}
      </form>
    </div>
  );
}
