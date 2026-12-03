"use client";

/* ═══ useSpeechRecognition — browser-native voice transcription ═══

   Thin React wrapper around the Web Speech API (`webkitSpeechRecognition` on
   Chrome/Edge/Safari, `SpeechRecognition` on Firefox where supported).
   No external libraries, no API keys, no network — runs entirely in-browser.

   Returns:
     - isSupported: false on browsers without the API (Firefox without flag)
     - isListening:  true while a recognition session is active
     - transcript:   accumulated final results (committed words)
     - interim:      latest interim hypothesis (currently-spoken words)
     - error:        last error message, if any
     - start():      begin a session
     - stop():       end the session manually
     - reset():      clear transcript + interim, ready for a new session

   The consumer typically renders `transcript + interim` so the user sees
   both committed and live-hypothesised text at once. */

import { useCallback, useEffect, useRef, useState } from "react";

/* Web Speech API isn't in lib.dom.d.ts on every TS config, so we type
   loosely with `any` rather than chasing platform-specific declarations.
   The shape we actually care about is small enough to be safe in practice. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type SRConstructor = new () => any;

function getSRConstructor(): SRConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as
    | SRConstructor
    | null;
}

export type SpeechState = {
  isSupported: boolean;
  isListening: boolean;
  transcript: string;
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
  reset: () => void;
};

export function useSpeechRecognition(lang: string = "en-US"): SpeechState {
  const [isSupported, setIsSupported] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [transcript, setTranscript] = useState<string>("");
  const [interim, setInterim] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  /* Hold the recognition instance across renders. Recreate when lang changes. */
  const recognitionRef = useRef<any>(null);

  /* Construct (or re-construct) the recognition object whenever lang changes
     or on first mount. Tear down the previous one cleanly. */
  useEffect(() => {
    const SR = getSRConstructor();
    if (!SR) {
      setIsSupported(false);
      return;
    }
    setIsSupported(true);

    const recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang;

    recognition.onresult = (event: any) => {
      let finalChunk = "";
      let interimChunk = "";
      /* event.results is a SpeechRecognitionResultList; iterate from
         resultIndex to capture only new results since the last fire. */
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) {
          finalChunk += text;
        } else {
          interimChunk += text;
        }
      }
      if (finalChunk) {
        setTranscript((prev) => {
          /* Append with sensible whitespace — avoid double spaces but
             preserve paragraph breaks the user might add manually. */
          if (!prev) return finalChunk.trimStart();
          if (prev.endsWith(" ") || finalChunk.startsWith(" ")) {
            return prev + finalChunk;
          }
          return prev + " " + finalChunk;
        });
      }
      setInterim(interimChunk);
    };

    recognition.onerror = (event: any) => {
      const err = event?.error ?? "unknown";
      /* `no-speech` and `aborted` are normal lifecycle events — don't surface
         them as errors that scare the user. Anything else gets shown. */
      if (err === "no-speech" || err === "aborted") {
        return;
      }
      setError(String(err));
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterim("");
    };

    recognitionRef.current = recognition;

    return () => {
      try {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.stop();
      } catch {
        /* recognition may already be stopped — ignore */
      }
      recognitionRef.current = null;
    };
  }, [lang]);

  const start = useCallback(() => {
    const r = recognitionRef.current;
    if (!r) return;
    setError(null);
    try {
      r.start();
      setIsListening(true);
    } catch (e) {
      /* Calling start() while already started throws InvalidStateError —
         treat as "already listening" rather than a real failure. */
      const msg = e instanceof Error ? e.message : String(e);
      if (!/already started/i.test(msg)) {
        setError(msg);
        setIsListening(false);
      }
    }
  }, []);

  const stop = useCallback(() => {
    const r = recognitionRef.current;
    if (!r) return;
    try {
      r.stop();
    } catch {
      /* ignore */
    }
    setIsListening(false);
  }, []);

  const reset = useCallback(() => {
    setTranscript("");
    setInterim("");
    setError(null);
  }, []);

  return {
    isSupported,
    isListening,
    transcript,
    interim,
    error,
    start,
    stop,
    reset,
  };
}
