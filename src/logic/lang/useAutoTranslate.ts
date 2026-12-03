"use client";

/* ═══ useAutoTranslate — render-time translation state for one text ═══

   The display rule (multilingual-inbox INV-4) lives in the CALLER:
   "translate only when the text's language is outside the viewer's
   set". This hook owns the async mechanics — fire once per (source,
   target), surface loading → done/failed, never throw. On failure the
   caller keeps showing the original (FORB-2 fail direction). */

import { useEffect, useState } from "react";
import type { Lang } from "@/lib/lang/userLanguages";
import {
  translateMessage,
  translateText,
  type TranslateResult,
} from "./translateClient";

export type AutoTranslateState = {
  status: "idle" | "loading" | "done" | "failed";
  /** The translated text when status === "done". */
  text?: string;
  /** Detected source language (when the API reported one). */
  sourceLang?: string | null;
  /** Message-mode: the language turned out to be in the viewer's set —
      `text` is the original; render it UNLABELED. */
  skipped?: boolean;
};

const IDLE: AutoTranslateState = { status: "idle" };

/** Message-mode: translate a stored message's body/abbreviation via the
    server-side per-row cache. `enabled=false` → stays idle (zero calls). */
export function useAutoTranslateMessage(opts: {
  enabled: boolean;
  messageUuid: string | null | undefined;
  kind: "body" | "abbrev";
  targetLang: Lang;
  sourceLangHint?: string | null;
  /** Viewer's set — server skips translating (but stamps detection) when
      the source turns out to be one of these. */
  skipIfLangIn?: readonly string[];
}): AutoTranslateState {
  const { enabled, messageUuid, kind, targetLang, sourceLangHint } = opts;
  /* array identity churns per render — key on the joined value */
  const skipKey = (opts.skipIfLangIn ?? []).join(",");
  const [state, setState] = useState<AutoTranslateState>(IDLE);

  useEffect(() => {
    if (!enabled || !messageUuid) {
      setState(IDLE);
      return;
    }
    let alive = true;
    setState({ status: "loading" });
    translateMessage({
      messageId: messageUuid,
      kind,
      targetLang,
      sourceLangHint,
      skipIfLangIn: skipKey ? skipKey.split(",") : undefined,
    })
      .then((r: TranslateResult) => {
        if (!alive) return;
        if (r.ok) {
          setState({
            status: "done",
            text: r.text,
            sourceLang: r.sourceLang,
            skipped: r.skipped,
          });
        } else {
          setState({ status: "failed", sourceLang: r.sourceLang ?? null });
        }
      })
      .catch(() => {
        if (alive) setState({ status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [enabled, messageUuid, kind, targetLang, sourceLangHint, skipKey]);

  return state;
}

/** Text-mode: translate a loose text (AI panel content). LRU-cached in
    localStorage by the client so reopened panels render instantly. */
export function useAutoTranslateText(opts: {
  enabled: boolean;
  text: string | null | undefined;
  targetLang: Lang;
}): AutoTranslateState {
  const { enabled, text, targetLang } = opts;
  const [state, setState] = useState<AutoTranslateState>(IDLE);

  useEffect(() => {
    const t = (text ?? "").trim();
    if (!enabled || t === "") {
      setState(IDLE);
      return;
    }
    let alive = true;
    setState({ status: "loading" });
    translateText({ text: t, targetLang })
      .then((r: TranslateResult) => {
        if (!alive) return;
        if (r.ok) {
          setState({ status: "done", text: r.text, sourceLang: r.sourceLang });
        } else {
          setState({ status: "failed", sourceLang: r.sourceLang ?? null });
        }
      })
      .catch(() => {
        if (alive) setState({ status: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [enabled, text, targetLang]);

  return state;
}
