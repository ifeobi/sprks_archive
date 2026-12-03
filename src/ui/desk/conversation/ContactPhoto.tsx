"use client";

/* ═══ ContactPhoto — the contact card's face, with a confirm-gated search ═══

   Shows the contact's real photo (an operator-confirmed upload, else their
   WhatsApp profile photo — served by /api/avatar?type=person) and falls back to
   initials. The camera button searches the web (Gravatar + AI) for candidate
   photos; NOTHING is applied until the operator clicks "Use" on one, because a
   wrong face on a client is worse than initials. Confirming stores the photo and
   it becomes the avatar everywhere (inbox row included, on the next refresh). */

import { useCallback, useState } from "react";
import { normalizeWaKey } from "@/logic/desk/rowAvatar";

interface Candidate {
  url: string;
  source: string;
  label: string;
}

/* One key rule, shared with the inbox row and the worker — including the
   15-digit E.164 ceiling, so an @lid alias id can never pull a stranger's
   face onto the card. */
const waDigits = normalizeWaKey;

export function ContactPhoto({
  contactUuid,
  name,
  company,
  email,
  whatsapp,
  initials,
}: {
  contactUuid: string | null;
  name: string;
  company: string | null;
  email: string | null;
  whatsapp: unknown;
  initials: string;
}) {
  const waKey = waDigits(whatsapp);
  const personSrc =
    contactUuid || waKey
      ? `/api/avatar?type=person${contactUuid ? `&contact=${encodeURIComponent(contactUuid)}` : ""}${
          waKey ? `&wa=${encodeURIComponent(waKey)}` : ""
        }`
      : null;

  const [failed, setFailed] = useState(false);
  const [override, setOverride] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "searching" | "done">("idle");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);

  const shown = override ?? (!failed && personSrc ? personSrc : null);

  const runSearch = useCallback(async () => {
    setStatus("searching");
    setCandidates([]);
    try {
      const res = await fetch("/api/avatar/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contactUuid, name, company, email }),
      });
      const data = (await res.json()) as { candidates?: Candidate[] };
      setCandidates(data.candidates ?? []);
    } catch {
      setCandidates([]);
    }
    setStatus("done");
  }, [contactUuid, name, company, email]);

  const confirm = useCallback(
    async (url: string) => {
      if (!contactUuid) return;
      setConfirming(url);
      try {
        const res = await fetch("/api/avatar/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ contactUuid, url }),
        });
        const data = (await res.json()) as { ok?: boolean; url?: string };
        if (data.ok && data.url) {
          setOverride(data.url);
          setFailed(false);
          setOpen(false);
        }
      } catch {
        /* leave the panel open so the operator can retry */
      }
      setConfirming(null);
    },
    [contactUuid],
  );

  return (
    <div className="relative shrink-0">
      <div className="w-12 h-12 rounded-full overflow-hidden flex items-center justify-center bg-gray-200 text-gray-600 text-[14px] font-bold">
        {shown ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={shown}
            alt=""
            className="w-full h-full object-cover"
            onError={() => {
              setFailed(true);
              setOverride(null);
            }}
          />
        ) : (
          initials
        )}
      </div>

      {/* Camera — search for a photo. Discoverable but calm (bottom-right pip). */}
      <button
        type="button"
        title="Find a photo"
        aria-label="Find a photo for this contact"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && candidates.length === 0 && status === "idle") void runSearch();
        }}
        className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-white border border-gray-200 flex items-center justify-center text-gray-400 hover:text-gray-700 shadow-sm"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
      </button>

      {open && (
        <div className="absolute z-50 top-14 left-0 w-72 bg-white border border-gray-200 rounded-lg shadow-xl p-3">
          <div className="text-[11px] font-semibold text-gray-600 mb-2">Suggested photos</div>
          {status === "searching" && <div className="text-[11px] text-gray-400">Searching the web…</div>}
          {status === "done" && candidates.length === 0 && (
            <div className="text-[11px] text-gray-400">
              No confident match found. WhatsApp photos appear automatically; you can also upload one on the contact record.
            </div>
          )}
          {candidates.length > 0 && (
            <div className="flex gap-2 flex-wrap">
              {candidates.map((c) => (
                <div key={c.url} className="flex flex-col items-center gap-1 w-16">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={c.url}
                    alt={c.label}
                    className="w-14 h-14 rounded-md object-cover border border-gray-200 bg-gray-50"
                    onError={(e) => {
                      const p = e.currentTarget.parentElement as HTMLElement | null;
                      if (p) p.style.display = "none";
                    }}
                  />
                  <button
                    type="button"
                    disabled={confirming === c.url}
                    onClick={() => void confirm(c.url)}
                    className="text-[10px] w-full px-1.5 py-0.5 rounded border border-gray-200 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {confirming === c.url ? "…" : "Use this"}
                  </button>
                  <span className="text-[9px] text-gray-400">{c.label}</span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-2 flex justify-between">
            <button
              type="button"
              onClick={() => void runSearch()}
              className="text-[10px] text-gray-500 hover:text-gray-700"
            >
              Search again
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[10px] text-gray-500 hover:text-gray-700"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
