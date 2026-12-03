"use client";

/* ═══ In-app dialogs — styled replacements for native confirm/prompt/alert ═══

   Native window.confirm / prompt / alert render unstyled OS chrome: they
   look like a system (or Claude) pop-up, block the main thread, and ignore
   the SPRKS look. These render on-brand modals instead.

   API mirrors the native calls as closely as possible so call sites stay a
   near drop-in — but because a React modal is asynchronous, the result is
   delivered via callback rather than a return value:

     confirmDialog({ title, body?, tone?, onConfirm })          // yes / no
     promptDialog({ title, defaultValue?, onSubmit })           // text input
     alertDialog({ title, body? })                              // single OK

   A single <DialogHost/> mounted near the app root (under ToastProvider in
   Chrome) does the rendering. If the host isn't mounted yet (SSR, an early
   call), the functions fall back to the native dialog so nothing silently
   no-ops. */

import { useEffect, useState, type ReactNode } from "react";

type Tone = "amber" | "red" | "emerald";

type ConfirmReq = {
  kind: "confirm";
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: Tone;
  /** Widen the modal for content-rich bodies (e.g. the Combine-threads
      preview that renders real chat bubbles). Default = the 420px column. */
  size?: "default" | "wide";
  onConfirm: () => void;
  onCancel?: () => void;
};

type PromptReq = {
  kind: "prompt";
  title: string;
  body?: ReactNode;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: Tone;
  onSubmit: (value: string) => void;
  onCancel?: () => void;
};

type AlertReq = {
  kind: "alert";
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  tone?: Tone;
  onClose?: () => void;
};

type Req = ConfirmReq | PromptReq | AlertReq;

let _push: ((r: Req) => void) | null = null;

/** Styled yes/no. Runs `onConfirm` only when the user confirms. */
export function confirmDialog(opts: Omit<ConfirmReq, "kind">): void {
  if (_push) { _push({ kind: "confirm", ...opts }); return; }
  if (typeof window !== "undefined" && window.confirm(opts.title)) opts.onConfirm();
}

/** Styled text input. Runs `onSubmit(value)` with the entered string. */
export function promptDialog(opts: Omit<PromptReq, "kind">): void {
  if (_push) { _push({ kind: "prompt", ...opts }); return; }
  if (typeof window !== "undefined") {
    const v = window.prompt(opts.title, opts.defaultValue ?? "");
    if (v != null) opts.onSubmit(v);
  }
}

/** Styled acknowledgement (single OK). */
export function alertDialog(opts: Omit<AlertReq, "kind">): void {
  if (_push) { _push({ kind: "alert", ...opts }); return; }
  if (typeof window !== "undefined") { window.alert(opts.title); opts.onClose?.(); }
}

export function DialogHost() {
  const [req, setReq] = useState<Req | null>(null);
  const [value, setValue] = useState("");

  /* Register this host as the singleton target for the module-level
     calls. Only one host is live per route, so last-mount wins. */
  useEffect(() => {
    _push = (r) => {
      setReq(r);
      setValue(r.kind === "prompt" ? (r.defaultValue ?? "") : "");
    };
    return () => { _push = null; };
  }, []);

  /* Escape cancels. Enter is handled by autofocus (button) or the input's
     own keydown, so it isn't duplicated here. */
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setReq(null);
      if (req.kind === "alert") req.onClose?.();
      else req.onCancel?.();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [req]);

  if (!req) return null;

  const cancel = () => {
    setReq(null);
    if (req.kind === "alert") req.onClose?.();
    else req.onCancel?.();
  };

  const accept = () => {
    const r = req;
    setReq(null);
    if (r.kind === "confirm") r.onConfirm();
    else if (r.kind === "prompt") r.onSubmit(value);
    else r.onClose?.();
  };

  const tone: Tone = req.tone ?? "amber";
  const confirmCls =
    tone === "red"
      ? "bg-red-600 hover:bg-red-700"
      : tone === "emerald"
        ? "bg-emerald-600 hover:bg-emerald-700"
        : "bg-amber-600 hover:bg-amber-700";
  const acceptLabel =
    req.kind === "alert"
      ? (req.confirmLabel ?? "OK")
      : (req.confirmLabel ?? (req.kind === "confirm" ? "Confirm" : "OK"));

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-6"
      onClick={cancel}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={
          (req.kind === "confirm" && req.size === "wide"
            ? "w-[620px]"
            : "w-[420px]") +
          " max-w-full bg-white border border-gray-200 rounded-lg shadow-xl p-5"
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-[13px] font-semibold text-gray-900 mb-2">{req.title}</div>
        {req.body != null && (
          <div className="text-[12px] text-gray-700 leading-relaxed mb-4 whitespace-pre-line">
            {req.body}
          </div>
        )}
        {req.kind === "prompt" && (
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") accept(); }}
            placeholder={req.placeholder}
            className="w-full mb-4 px-2.5 py-1.5 text-[12px] border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-gray-400"
          />
        )}
        <div className="flex items-center justify-end gap-2">
          {req.kind !== "alert" && (
            <button
              type="button"
              onClick={cancel}
              className="px-3 py-1.5 text-[11px] text-gray-600 hover:bg-gray-100 rounded"
            >
              {req.cancelLabel ?? "Cancel"}
            </button>
          )}
          <button
            type="button"
            autoFocus={req.kind !== "prompt"}
            onClick={accept}
            className={`px-3 py-1.5 text-[11px] font-medium text-white rounded ${confirmCls}`}
          >
            {acceptLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
