"use client";

/* ═══ VoiceRecorder — mic button + recording state ═══
   SPRKS AI v5 · brief §5. Non-streaming: user presses mic → speaks →
   presses stop → audio blob is submitted + transcribed. Phase A only
   does the UI + stubs the transcription. Phase F wires real Whisper.

   Two interaction modes supported (auto-selected):
   - Click-to-toggle (default): click starts, click again stops
   - Hold-to-talk: press-and-hold mic, release to stop (if pressed >400ms)

   Max 60s per recording. Warning shown at 50s. */

import { useCallback, useEffect, useRef, useState } from "react";

type VoiceRecorderProps = {
  /** Called with the recorded audio blob when the user stops/submits.
   *  Phase A: receives a fake blob (empty). Phase F: real MediaRecorder blob. */
  onSubmit: (blob: Blob, durationSec: number) => void;
  /** Disable when Spotlight is in a state that can't receive audio. */
  disabled?: boolean;
};

const MAX_SECONDS = 60;
const WARN_SECONDS = 50;

export function VoiceRecorder({ onSubmit, disabled }: VoiceRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [permissionDenied, setPermissionDenied] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const pressTimerRef = useRef<number | null>(null);
  const isHoldModeRef = useRef(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* Cleanup on unmount — stop any in-flight recording. */
  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      if (tickRef.current) clearInterval(tickRef.current);
      if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
    };
  }, []);

  const stopRecording = useCallback(() => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      mr.stop();
    }
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  const startRecording = useCallback(async () => {
    if (disabled) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      mr.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const durationSec = Math.round((Date.now() - startedAtRef.current) / 1000);
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        setElapsed(0);
        if (durationSec >= 1) onSubmit(blob, durationSec);
      };
      mr.start();
      mediaRecorderRef.current = mr;
      startedAtRef.current = Date.now();
      setRecording(true);
      setElapsed(0);

      tickRef.current = setInterval(() => {
        const e = Math.round((Date.now() - startedAtRef.current) / 1000);
        setElapsed(e);
        if (e >= MAX_SECONDS) stopRecording();
      }, 250);
    } catch {
      setPermissionDenied(true);
      setRecording(false);
    }
  }, [disabled, onSubmit, stopRecording]);

  /* Click-to-toggle */
  const handleClick = useCallback(() => {
    if (isHoldModeRef.current) return; // ignore click after hold-release
    if (recording) {
      stopRecording();
    } else {
      void startRecording();
    }
  }, [recording, stopRecording, startRecording]);

  /* Hold-to-talk — activates after 400ms hold */
  const handleMouseDown = useCallback(() => {
    if (disabled) return;
    pressTimerRef.current = window.setTimeout(() => {
      isHoldModeRef.current = true;
      void startRecording();
    }, 400);
  }, [disabled, startRecording]);

  const handleMouseUp = useCallback(() => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    if (isHoldModeRef.current && recording) {
      stopRecording();
      /* Delay resetting hold mode so the subsequent click event doesn't
         treat this as a toggle-start. */
      setTimeout(() => { isHoldModeRef.current = false; }, 150);
    }
  }, [recording, stopRecording]);

  if (permissionDenied) {
    return (
      <button
        disabled
        className="text-[10px] text-red-500 px-2 py-1 rounded"
        title="Microphone permission denied — allow in browser settings"
      >
        🎤 denied
      </button>
    );
  }

  return (
    <button
      onClick={handleClick}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      disabled={disabled}
      aria-pressed={recording}
      aria-label={recording ? "Stop recording" : "Start voice input"}
      title={recording ? "Click to stop + submit · or hold to talk" : "Click to record · hold for push-to-talk"}
      className={
        "relative w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors " +
        (recording
          ? "bg-red-500 text-white animate-pulse"
          : "text-gray-400 hover:text-gray-700 hover:bg-gray-50")
      }
    >
      <MicIcon />
      {recording && (
        <span
          className={
            "absolute -top-7 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded text-[9px] font-mono tabular-nums whitespace-nowrap " +
            (elapsed >= WARN_SECONDS
              ? "bg-red-500 text-white"
              : "bg-gray-900 text-white")
          }
        >
          {formatTime(elapsed)}
          {elapsed >= WARN_SECONDS && ` · ${MAX_SECONDS - elapsed}s left`}
        </span>
      )}
    </button>
  );
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m.toString().padStart(1, "0")}:${s.toString().padStart(2, "0")}`;
}

function MicIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="1.5" width="4" height="7" rx="2" />
      <path d="M3 7v.5a4 4 0 008 0V7" />
      <line x1="7" y1="11.5" x2="7" y2="13" />
    </svg>
  );
}
