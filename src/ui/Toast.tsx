"use client";

/* ═══ Lightweight toast system ═══
   Every "button that needs to do something" in the mockup can call
   `useToast().show("...")` to give the user feedback. The actual business
   logic will be wired in Phase B when Ife connects the backend — toasts
   are a cheap way to turn dead buttons into alive buttons without
   hard-coding modal flows that may change.

   Usage:
     const toast = useToast();
     <button onClick={() => toast.show("Draft saved")}>Save</button>
     toast.show("Failed", "error");  // tones: info | success | error | warn

   Toasts auto-dismiss after 3 seconds. Stack bottom-right. Max 5 visible.

   ── Take-back action (the "— Undo" toast) ──
   A data-changing action that reverses instantly (UNDO_STANDARD's GREEN tier)
   can hang its take-back straight off the toast, so the reverse is one click
   where the operator is already looking instead of a hunt for the header Undo:

     toast.show(`${name} removed`, "info", {
       durationMs: 8000,
       action: { label: "Undo", onClick: () => restore() },
     });

   The same take-back ALSO goes on the undo journal (pushUndo) so ⌘Z / the
   header button reverse it too — the toast is a second door, never the only
   one. Clicking the action runs the closure and dismisses the toast. */

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  type ReactNode,
} from "react";

type ToastTone = "info" | "success" | "error" | "warn";

/* ─── Global emit bus ─────────────────────────────────────────────────────
   Non-React / background code (store DB mirrors, async persistence) often sits
   ABOVE the ToastProvider in the tree, so useToast() can't reach it from there.
   This module-level bus lets such code raise a toast anyway: every mounted
   ToastProvider subscribes its `show`, and emitToast() fans out to all of them.
   Mirrors the subscribe-feed pattern in lib/format/locale.ts. */
type ToastListener = (msg: string, tone: ToastTone) => void;
const toastListeners = new Set<ToastListener>();

/** Raise a toast from anywhere — including code rendered above (or outside) the
    ToastProvider, e.g. a store's fire-and-forget DB write that failed. No-op
    when no ToastProvider is mounted. */
export function emitToast(msg: string, tone: ToastTone = "info"): void {
  toastListeners.forEach((l) => {
    try {
      l(msg, tone);
    } catch {
      /* one bad listener doesn't break the rest */
    }
  });
}

/** A one-click follow-up hung off a toast — today always the take-back of the
    action that raised it ("Undo"). Running it dismisses the toast. */
export type ToastAction = { label: string; onClick: () => void };

export type ToastOptions = {
  /** The take-back / follow-up button rendered beside the message. */
  action?: ToastAction;
  /** How long the toast stays up. Defaults to 3s; an actionable toast wants
      longer (8s) so the operator can actually reach the button. */
  durationMs?: number;
};

type Toast = {
  id: string;
  msg: string;
  tone: ToastTone;
  action?: ToastAction;
};

type ToastCtx = {
  show: (msg: string, tone?: ToastTone, opts?: ToastOptions) => void;
};

const Ctx = createContext<ToastCtx | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const show = useCallback((msg: string, tone: ToastTone = "info", opts?: ToastOptions) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => {
      const next = [...prev, { id, msg, tone, action: opts?.action }];
      /* Cap at 5 visible to prevent spam. */
      return next.length > 5 ? next.slice(-5) : next;
    });
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, opts?.durationMs ?? 3000);
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  /* Bridge the global emit bus to this provider so background code (e.g. the
     leadStore DB mirror, which renders above this provider) can raise toasts.
     `show` is stable, so this subscribes once for the provider's lifetime. */
  useEffect(() => {
    toastListeners.add(show);
    return () => {
      toastListeners.delete(show);
    };
  }, [show]);

  /* Stable context value — `show` is a stable useCallback, so this never
     changes identity. Without the memo the provider hands out a fresh { show }
     on every toast show/auto-dismiss, which would churn every useToast()
     consumer (and defeat memoized list rows whose callbacks depend on it). */
  const value = useMemo(() => ({ show }), [show]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* Toast stack — fixed bottom-right, above everything else */}
      <div
        className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 pointer-events-none"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={
              "text-[12px] px-4 py-2.5 rounded-lg shadow-lg border-l-4 max-w-[340px] pointer-events-auto " +
              (t.tone === "success"
                ? "border-l-emerald-500"
                : t.tone === "error"
                ? "border-l-red-500"
                : t.tone === "warn"
                ? "border-l-amber-500"
                : "border-l-gray-500")
            }
            style={{ animation: "toastIn .2s ease-out", backgroundColor: "#111827", color: "#f9fafb" }}
          >
            <span className="flex items-center gap-2">
              <span className="min-w-0">{t.msg}</span>
              {t.action ? (
                <>
                  {/* Dim em-dash separator, then the take-back — "…removed — Undo". */}
                  <span className="opacity-40 select-none" aria-hidden="true">
                    —
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      dismiss(t.id);
                      try {
                        t.action?.onClick();
                      } catch {
                        /* a failing take-back must not crash the toast host */
                      }
                    }}
                    className="shrink-0 rounded px-1 py-0.5 text-[12px] font-semibold underline underline-offset-2 hover:opacity-80"
                  >
                    {t.action.label}
                  </button>
                </>
              ) : null}
            </span>
          </div>
        ))}
        <style>{`@keyframes toastIn{from{transform:translateY(8px);opacity:0}to{transform:translateY(0);opacity:1}}`}</style>
      </div>
    </Ctx.Provider>
  );
}

/** Access the toast queue from any component rendered under ToastProvider.
    Falls back to a console.log no-op when no provider is mounted, so tests
    and isolated renders don't crash. */
export function useToast(): ToastCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    return {
      show: (msg: string) => {
        if (typeof console !== "undefined") {
          console.log("[toast]", msg);
        }
      },
    };
  }
  return ctx;
}
