"use client";

import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";

/* ErrorBoundary — catches React render errors in any subtree and renders
   a small honest message instead of crashing the whole page.

   Use sparingly to isolate risky / new components so a bug in one
   doesn't blank the entire app. Console.error keeps the actual stack
   visible for debugging.

   Locked 2026-05-25: added after CopilotRail's appointments hydrate
   crash blanked the entire root page — wrap the rail so the app stays
   usable even if a derived calculation throws.

   Two additions 2026-07-28, after the Inbox repeatedly died on a minified
   React #185 ("Maximum update depth exceeded" — an endless re-render loop):

   • SELF-HEAL. That class of fault is a RACE — it depends on the order data,
     measurements and realtime events land in, so the same screen normally
     mounts clean on a second try. Staying dead until the operator reloads the
     whole app is the wrong default for a transient fault: the boundary now
     remounts its subtree once (budget set by `autoRetry`) after a short beat,
     and only shows the message when the retry ALSO fails. The budget lives on
     the instance and never resets itself, so a genuinely deterministic crash
     can never turn into a remount loop — it shows the message, exactly as
     before, plus a manual Try again.

   • RECORD. The crash detail (label, message, component stack, url, time) is
     written to a small localStorage ring. Next's production bundle keeps
     component names, so the recorded stack names the real component chain —
     a minified "#185" on screen identifies nothing, the recorded stack does.
     Purely additive: nothing reads it at runtime. */

interface Props {
  children: ReactNode;
  label?: string;
  /** silent remounts to spend before showing the message (default 1, 0 = off). */
  autoRetry?: number;
}

interface State {
  hasError: boolean;
  error: Error | null;
  /** remount counter — changing it throws away the failed subtree. */
  attempt: number;
  retrying: boolean;
}

export const CRASH_LOG_KEY = "sprks.crashes.v1";
const CRASH_LOG_MAX = 20;
const RETRY_DELAY_MS = 400;

/** Append one crash to the localStorage ring. Never throws: a boundary that
 *  failed while recording a failure would take the whole app down with it. */
function recordCrash(
  label: string | undefined,
  error: Error,
  componentStack: string | undefined,
): void {
  try {
    if (typeof window === "undefined") return;
    const entry = {
      at: new Date().toISOString(),
      label: label ?? "Component",
      message: String(error?.message ?? error).slice(0, 500),
      /* The component chain React hands back is the only part of a minified
         error that identifies the culprit — keep the most of it. */
      componentStack: (componentStack ?? "").slice(0, 4000),
      stack: String(error?.stack ?? "").slice(0, 2000),
      url: window.location.href,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
    };
    const raw = window.localStorage.getItem(CRASH_LOG_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    list.push(entry);
    window.localStorage.setItem(
      CRASH_LOG_KEY,
      JSON.stringify(list.slice(-CRASH_LOG_MAX)),
    );
  } catch {
    /* storage full / disabled / unserialisable — recording is best-effort. */
  }
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, error: null, attempt: 0, retrying: false };
  /* Retries already spent by THIS boundary instance. Deliberately an instance
     field and not state: it has to survive the remount a retry performs, or
     the budget would reset every time and a deterministic crash would remount
     for ever. */
  private retriesUsed = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error(
      `[ErrorBoundary${this.props.label ? ` ${this.props.label}` : ""}]`,
      error,
      errorInfo,
    );
    recordCrash(this.props.label, error, errorInfo?.componentStack ?? undefined);

    const budget = this.props.autoRetry ?? 1;
    if (this.retriesUsed < budget) {
      this.retriesUsed += 1;
      this.setState({ retrying: true });
      /* A beat before remounting: the loop that threw is a race with data and
         measurements settling, and remounting in the same tick would race it
         again on the same inputs. */
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.setState((s) => ({
          hasError: false,
          error: null,
          retrying: false,
          attempt: s.attempt + 1,
        }));
      }, RETRY_DELAY_MS);
    }
  }

  componentWillUnmount(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  private manualRetry = (): void => {
    this.setState((s) => ({
      hasError: false,
      error: null,
      retrying: false,
      attempt: s.attempt + 1,
    }));
  };

  render() {
    if (this.state.hasError) {
      /* Mid-retry: say what is happening rather than flashing a failure
         message for a subtree that is about to come back. */
      if (this.state.retrying) {
        return (
          <div className="p-3 text-[11px] text-gray-500 m-2">
            {this.props.label || "Component"} hit a snag — reloading it…
          </div>
        );
      }
      return (
        <div className="p-3 text-[11px] text-gray-500 border border-gray-200 rounded m-2">
          <div className="font-medium text-gray-700 mb-1">
            {this.props.label || "Component"} failed to render
          </div>
          <div className="text-gray-500">
            {this.state.error?.message || "Unknown error"}
          </div>
          <div className="text-gray-400 mt-1 text-[10px]">
            (this section is hidden; the rest of the app continues working)
          </div>
          <button
            type="button"
            onClick={this.manualRetry}
            className="mt-2 px-2 py-1 border border-gray-200 rounded text-[11px] text-gray-700 hover:bg-gray-50"
          >
            Try again
          </button>
        </div>
      );
    }
    /* `attempt` keyed on a Fragment: a retry discards the failed subtree
       entirely, so the remount starts from fresh component state instead of
       resuming whatever state fed the loop. */
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}
