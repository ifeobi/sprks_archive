"use client";

/* GoogleDriveCard — the Google Drive section on Settings → Integrations.
 *
 * Connect a Google Drive folder as an atelier file source. The connection
 * model (chosen 2026-06-23): the atelier SHARES its Drive folder with the
 * SPRKS robot (a Google service account) — like sharing with a teammate, no
 * sign-in / consent / token expiry. This card shows:
 *   - the robot address to share the folder with (from /status; the robot key
 *     lives in env GOOGLE_DRIVE_SA_KEY, never in the browser)
 *   - each connected folder + its index status
 *   - honest setup steps until the robot account exists + a folder is shared
 *
 * Files are indexed into table drive_files and read from SPRKS — the browser
 * never calls Google. Browse/pick in Production + Catalog is a later slice.
 *
 * Connections are global-scope records (entityId stays null per the catalog
 * rule); the owning entity (atelier = SampleJewelryCo) is kept in credentials so
 * the indexer can entity-scope drive_files later.
 */

import { useEffect, useState } from "react";
import {
  createConnection,
  deleteConnection,
  patchConnection,
  persistConnectionNow,
  refreshIntegrations,
  fetchDriveScanning,
  useGlobalIntegrations,
  type IntegrationConnection,
} from "@/data/integrations";
import { useToast } from "@/ui/Toast";
import { confirmDialog, promptDialog } from "@/ui/confirm";
import { useFormat } from "@/lib/format";
import { DRIVE_WRITE_CONNECTION_ID } from "@/lib/fileSource/driveWriteShared";
import {
  DriveWriteSection,
  type DriveWriteStatus,
} from "./DriveWriteSection";

type DriveStatus = {
  configured: boolean;
  robotEmail: string | null;
  error: string | null;
};

type CastingRunSummary = {
  ok: boolean;
  scanned: number;
  filed: number;
  trayed: number;
  skipped: number;
  duplicates: number;
  failed: number;
  moreRemaining: boolean;
  note: string | null;
};

// Plain-English toast for a finished filer run.
function castingRunMessage(s: CastingRunSummary): string {
  if (s.scanned === 0) return s.note ?? "No new casting emails to file.";
  const parts: string[] = [];
  if (s.filed) parts.push(`${s.filed} filed to Drive`);
  if (s.trayed) parts.push(`${s.trayed} left for you to confirm`);
  if (s.duplicates) parts.push(`${s.duplicates} already on Drive (skipped)`);
  if (s.skipped) parts.push(`${s.skipped} skipped (shipping/junk)`);
  if (s.failed) parts.push(`${s.failed} failed`);
  const head = parts.length ? parts.join(" · ") : "nothing to do";
  return s.moreRemaining ? `${head}. More remain — run again.` : head;
}

const STATUS_DOT: Record<string, string> = {
  connected: "bg-emerald-500",
  disconnected: "bg-gray-300",
  error: "bg-red-500",
  needs_repair: "bg-amber-500",
  disabled: "bg-gray-300",
};

// Status-line text colour — red/amber make a failed or partial index legible at
// a glance; everything else stays muted.
const STATUS_TEXT_COLOR: Record<string, string> = {
  error: "text-red-600",
  needs_repair: "text-amber-600",
};

// A shared Drive folder can be pasted as a full URL or a bare id. Pull the
// stable folder id out of any of the usual shapes, else treat the trimmed
// input as a raw id. Returns null when it isn't a usable id. The charset
// matches the driver's own Drive-id guard so a parsed id is never rejected
// downstream by googleDriveDriver.
const DRIVE_FOLDER_ID_RE = /^[A-Za-z0-9_-]+$/;
function parseDriveFolderId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m =
    trimmed.match(/\/folders\/([A-Za-z0-9_-]+)/) ??
    trimmed.match(/[?&]id=([A-Za-z0-9_-]+)/);
  const id = m ? m[1] : trimmed;
  return DRIVE_FOLDER_ID_RE.test(id) ? id : null;
}

export function GoogleDriveCard() {
  const toast = useToast();
  const fmt = useFormat();
  const allConnections = useGlobalIntegrations();
  // The OAuth write identity is a separate row (same catalog) — keep it out of
  // the read-folder list; it has its own section below.
  const connections = allConnections.filter(
    (c) => c.catalogId === "google-drive" && c.id !== DRIVE_WRITE_CONNECTION_ID,
  );

  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [writeStatus, setWriteStatus] = useState<DriveWriteStatus | null>(null);
  const [running, setRunning] = useState(false);

  const refreshWriteStatus = () =>
    fetch("/api/integrations/google-drive/write-status")
      .then((r) => r.json())
      .then((j: DriveWriteStatus) => setWriteStatus(j))
      .catch(() =>
        setWriteStatus({
          oauthConfigured: false,
          connected: false,
          accountEmail: null,
          expiry: null,
          error: "status check failed",
        }),
      );
  // Folders whose "start scan" request is in flight (the brief gap between the
  // click and the server reporting the scan as running). Drives "Starting…".
  const [indexingIds, setIndexingIds] = useState<Set<string>>(new Set());
  // Connection ids that hold a FRESH lock in the server-only drive_index_locks
  // table — the authoritative "is scanning" set (can't be forged by the browser,
  // only read). Refreshed on mount, after a click, and by the poll below.
  const [scanningIds, setScanningIds] = useState<Set<string>>(new Set());
  const refreshScanning = () => fetchDriveScanning().then(setScanningIds);
  useEffect(() => {
    void refreshScanning();
  }, []);

  function isScanning(c: IntegrationConnection): boolean {
    return scanningIds.has(c.id);
  }

  useEffect(() => {
    let alive = true;
    fetch("/api/integrations/google-drive/status")
      .then((r) => r.json())
      .then((j: DriveStatus) => {
        if (alive) setStatus(j);
      })
      .catch(() => {
        if (alive) setStatus({ configured: false, robotEmail: null, error: "status check failed" });
      })
      .finally(() => {
        if (alive) setStatusLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Write-identity status (the OAuth "connect as you" upload path).
  useEffect(() => {
    void refreshWriteStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After the OAuth round-trip the callback redirects back with ?driveWrite=…
  // — toast the outcome once, refresh status, and tidy the URL.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const flag = params.get("driveWrite");
    if (!flag) return;
    const MESSAGES: Record<string, string> = {
      connected: "Google Drive connected for uploads.",
      denied: "Google Drive connection cancelled.",
      not_configured: "The Google Drive write app isn't set up yet.",
      no_folder: "Connect (share) your Atelier folder first, then connect write.",
      no_refresh_token: "Google didn't return a lasting token — try connecting again.",
      auth_required: "Please sign in, then connect Google Drive.",
      forbidden: "You don't have access to this folder's company.",
      bad_state: "The connection link expired — please try again.",
      exchange_failed: "Couldn't complete the Google sign-in — try again.",
      save_failed: "Couldn't save the connection — try again.",
      error: "Something went wrong connecting Google Drive.",
    };
    toast.show(MESSAGES[flag] ?? "Google Drive connection updated.");
    void refreshWriteStatus();
    params.delete("driveWrite");
    const qs = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While any folder is scanning, poll for the new state every few seconds so
  // "Scanning…" flips to the real file count when the background scan finishes —
  // even if the realtime socket dropped. Stops itself once nothing is scanning.
  const anyScanning = scanningIds.size > 0;
  useEffect(() => {
    if (!anyScanning) return;
    const t = setInterval(() => {
      void refreshScanning();
      void refreshIntegrations();
    }, 4000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyScanning]);

  // Start a BACKGROUND scan for one folder. The request returns immediately
  // (the scan runs server-side for up to a couple of minutes); the card then
  // shows "Scanning…" and the poll above brings in the final count.
  async function indexNow(c: IntegrationConnection) {
    setIndexingIds((s) => new Set(s).add(c.id));
    try {
      const res = await fetch("/api/integrations/google-drive/index", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: c.id }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        started?: boolean;
        alreadyRunning?: boolean;
        error?: string;
      };
      if (j.started) {
        toast.show("Scanning started — a big folder can take a couple of minutes.");
      } else if (j.alreadyRunning) {
        toast.show("This folder is already being scanned.");
      } else {
        toast.show(j.error ?? "Couldn't start the scan.");
      }
    } catch {
      toast.show("Couldn't reach the indexer.");
    } finally {
      // Pull the new state now (shows "Scanning…") rather than waiting on the
      // realtime socket; the poll then tracks it to completion.
      void refreshScanning();
      void refreshIntegrations();
      setIndexingIds((s) => {
        const next = new Set(s);
        next.delete(c.id);
        return next;
      });
    }
  }

  // Begin the OAuth "connect as you" flow — a full-page redirect to Google's
  // consent, then back to this screen (the connect route stashes where we are).
  function connectWrite() {
    if (typeof window === "undefined") return;
    const ret = encodeURIComponent(
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    );
    window.location.href = `/api/integrations/google-drive/connect?return=${ret}`;
  }

  function disconnectWrite() {
    confirmDialog({
      title: "Disconnect Google Drive uploads?",
      body:
        "SPRKS will stop being able to file casting emails into your Drive. " +
        "Files already filed are unaffected. The read connection stays.",
      confirmLabel: "Disconnect",
      onConfirm: async () => {
        try {
          const res = await fetch("/api/integrations/google-drive/write-disconnect", {
            method: "POST",
          });
          if (res.ok) toast.show("Google Drive uploads disconnected.");
          else toast.show("Couldn't disconnect — try again.");
        } catch {
          toast.show("Couldn't reach the server.");
        } finally {
          void refreshWriteStatus();
        }
      },
    });
  }

  // Run the casting@ → Drive auto-filer over the next batch and report the
  // outcome plainly (filed / left-to-confirm / skipped / failed).
  async function runFiler() {
    setRunning(true);
    try {
      const res = await fetch("/api/integrations/google-drive/casting-file", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const j = (await res.json().catch(() => ({}))) as CastingRunSummary & {
        error?: string;
      };
      if (!res.ok || j.error) {
        toast.show(j.error ?? "The filer run failed.");
      } else {
        toast.show(castingRunMessage(j));
      }
    } catch {
      toast.show("Couldn't reach the filer.");
    } finally {
      setRunning(false);
    }
  }

  // The plain-English status line for one connected folder. Honest about every
  // state: a real count when connected, the indexer's note when something went
  // wrong, and what's still needed before it can index at all.
  function statusText(c: IntegrationConnection): string {
    if (isScanning(c)) {
      return c.fileCount != null
        ? `Scanning… (last: ${fmt.number(c.fileCount)} files)`
        : "Scanning…";
    }
    if (c.status === "connected") {
      return c.fileCount != null
        ? `${fmt.number(c.fileCount)} file${c.fileCount === 1 ? "" : "s"} indexed`
        : "connected";
    }
    if (c.status === "error") {
      return c.notes ?? "couldn't index — check the folder is shared with the robot";
    }
    if (c.status === "needs_repair") {
      return c.notes ?? "indexed with warnings";
    }
    return robotEmail
      ? "waiting — share the folder with the robot, then Index now"
      : "waiting — set up the robot account";
  }

  function addFolder() {
    promptDialog({
      title: "Connect a Google Drive folder",
      body:
        "Paste the link to the shared Drive folder (or just its folder ID). In " +
        "Google Drive, open the folder and copy the URL from the address bar.",
      placeholder: "https://drive.google.com/drive/folders/…",
      confirmLabel: "Add folder",
      onSubmit: (raw) => {
        void saveFolder(raw);
      },
    });
  }

  async function saveFolder(raw: string) {
    const rootFolderId = parseDriveFolderId(raw);
    if (!rootFolderId) {
      toast.show("That doesn't look like a Google Drive folder link or ID.");
      return;
    }
    try {
      const conn = createConnection({
        catalogId: "google-drive",
        entityId: null, // global-scope catalog entry — owning entity goes in credentials
        label: "Antwerp Ateliers · 3D-files",
        // Skip the empty-credentials remote write — the patch + confirmed save
        // below do the single write WITH ownerEntity + the root id. Without
        // this, the fire-and-forget create can land after them and overwrite.
        _skipRemote: true,
      });
      // Persist the owning entity (atelier = SampleJewelryCo) and the Drive root
      // folder id. Both are SCAFFOLDING for the not-yet-built indexer: a future
      // service-role indexer will read rootFolderId as conn.rootId to list the
      // folder (googleDriveDriver.list needs it) and stamp the owning entity
      // onto drive_files rows so reads stay entity-scoped. Nothing indexes yet.
      // _skipRemote: update the local cache only — persistConnectionNow below
      // is the single AWAITED writer, so the toast matches the real outcome (no
      // racing second write that could save a folder we then report as failed).
      patchConnection(
        conn.id,
        { credentials: { ownerEntity: "oj", rootFolderId } },
        { _skipRemote: true },
      );
      // Confirmed, AWAITED save — don't claim "added" until the folder + its
      // root id have actually persisted. persistConnectionNow may have
      // committed on a timeout, so we never roll back; we only withhold a
      // false success toast.
      await persistConnectionNow(conn.id);
      toast.show("Google Drive folder added — now share it with the robot address.");
    } catch (err) {
      toast.show(`Couldn't save the folder — ${(err as Error).message}`);
    }
  }

  function removeFolder(c: IntegrationConnection) {
    confirmDialog({
      title: "Remove this Google Drive folder?",
      body: `"${c.label}" will stop being a file source. Files already picked onto pieces are unaffected.`,
      confirmLabel: "Remove",
      onConfirm: () => {
        deleteConnection(c.id);
        toast.show("Google Drive folder removed.");
      },
    });
  }

  const robotEmail = status?.robotEmail ?? null;

  return (
    <div className="border border-gray-200 rounded-lg p-4 bg-white">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-gray-900">Google Drive</div>
          <div className="text-[11px] text-gray-600 leading-relaxed mt-0.5">
            Connect a Drive folder as an atelier file source — browse + pick its
            3D files, renders and CAD inside Production and the Catalog. Files
            are indexed and read from SPRKS; the browser never calls Google.
          </div>
        </div>
        <button
          type="button"
          onClick={addFolder}
          className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-md hover:bg-gray-100 transition-colors"
        >
          + Add folder
        </button>
      </div>

      {/* Robot address — the thing you share the folder with */}
      <div className="mb-3 rounded border border-gray-200 bg-gray-50/60 px-3 py-2.5">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 mb-1">
          Share your Atelier folder with
        </div>
        {statusLoading ? (
          <div className="text-[11px] text-gray-400">Checking…</div>
        ) : robotEmail ? (
          <div className="flex items-center gap-2">
            <code className="text-[11px] text-gray-800 font-mono truncate">{robotEmail}</code>
            <button
              type="button"
              onClick={async () => {
                if (!navigator.clipboard) {
                  toast.show("Couldn't copy — copy the address manually.");
                  return;
                }
                try {
                  await navigator.clipboard.writeText(robotEmail);
                  toast.show("Robot address copied.");
                } catch {
                  toast.show("Couldn't copy — copy the address manually.");
                }
              }}
              className="shrink-0 px-1.5 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100"
            >
              Copy
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-amber-700 leading-relaxed">
            Robot account not set up yet. Once it's created, its address appears
            here — then share your Atelier folder with it (in Google Drive →
            Share), exactly like sharing with a teammate. {status?.error ? (
              <span className="text-gray-500">({status.error})</span>
            ) : null}
          </div>
        )}
      </div>

      {/* Connected folders */}
      {connections.length === 0 ? (
        <div className="text-[11px] text-gray-600 border border-dashed border-gray-300 rounded px-3 py-3 leading-relaxed">
          No Google Drive folder connected yet. Click <strong>+ Add folder</strong>,
          then share that folder with the robot address above. SPRKS indexes it
          and the files show up to pick in Production and the Catalog.
        </div>
      ) : (
        <div className="space-y-1.5">
          {connections.map((c) => {
            const starting = indexingIds.has(c.id);
            const scanning = isScanning(c);
            const busy = starting || scanning;
            return (
              <div
                key={c.id}
                className="flex items-center gap-2 py-1.5 px-2 bg-gray-50/60 rounded text-[11px]"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    scanning ? "bg-accent animate-pulse" : STATUS_DOT[c.status] ?? "bg-gray-300"
                  }`}
                  title={scanning ? "scanning" : c.status}
                />
                <span className="font-medium text-gray-800 truncate shrink-0 max-w-[40%]">
                  {c.label}
                </span>
                <span
                  className={`min-w-0 flex-1 truncate ${
                    scanning ? "text-gray-500" : STATUS_TEXT_COLOR[c.status] ?? "text-gray-500"
                  }`}
                  title={statusText(c)}
                >
                  {statusText(c)}
                </span>
                <button
                  type="button"
                  onClick={() => indexNow(c)}
                  disabled={busy}
                  className="shrink-0 px-2 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {scanning ? "Scanning…" : starting ? "Starting…" : "Index now"}
                </button>
                <button
                  type="button"
                  onClick={() => removeFolder(c)}
                  className="shrink-0 px-2 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100"
                >
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Auto-file casting emails → Drive (OAuth "connect as you" write path) */}
      <DriveWriteSection
        status={writeStatus}
        running={running}
        onConnect={connectWrite}
        onDisconnect={disconnectWrite}
        onRun={runFiler}
      />
    </div>
  );
}
