"use client";

/* DriveWriteSection — the "Auto-file casting emails → Drive" block of the
 * Google Drive integration card. Presentational: the parent (GoogleDriveCard)
 * owns the status fetch + the connect/disconnect/run handlers and passes them
 * in. Splitting it out keeps the read-folder card focused AND lets the build be
 * verified state-by-state in an auth-free preview (the app is sign-walled). */

export type DriveWriteStatus = {
  oauthConfigured: boolean;
  connected: boolean;
  accountEmail: string | null;
  expiry: string | null;
  error: string | null;
};

export function DriveWriteSection({
  status,
  running,
  onConnect,
  onDisconnect,
  onRun,
}: {
  status: DriveWriteStatus | null;
  running: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onRun: () => void;
}) {
  return (
    <div className="mt-4 pt-3 border-t border-gray-200">
      <div className="text-[12px] font-semibold text-gray-900 mb-0.5">
        Auto-file casting emails → Drive
      </div>
      <div className="text-[11px] text-gray-600 leading-relaxed mb-2">
        Names each incoming casting@ attachment and files it into the right
        person folder in your Atelier Drive. Uncertain ones wait in{" "}
        <strong>Needs filing</strong> for a one-click confirm. Uploads sign in as
        you, so the files stay yours.
      </div>

      {status == null ? (
        <div className="text-[11px] text-gray-400">Checking…</div>
      ) : !status.oauthConfigured ? (
        <div className="text-[11px] text-amber-700 leading-relaxed rounded border border-amber-200 bg-amber-50/60 px-3 py-2">
          The Google upload app isn&apos;t set up yet. Once it&apos;s registered,
          a &ldquo;Connect Google Drive (write)&rdquo; button appears here.
          {status.error ? (
            <span className="text-gray-500"> ({status.error})</span>
          ) : null}
        </div>
      ) : !status.connected ? (
        <div className="flex items-center justify-between gap-2 rounded border border-gray-200 bg-gray-50/60 px-3 py-2">
          <div className="text-[11px] text-gray-600">
            Not connected for uploads yet.
          </div>
          <button
            type="button"
            onClick={onConnect}
            className="shrink-0 px-2.5 py-1 text-[11px] font-medium text-white bg-gray-900 rounded-md hover:bg-gray-800 transition-colors"
          >
            Connect Google Drive (write)
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2 rounded border border-gray-200 bg-gray-50/60 px-3 py-2 text-[11px]">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-gray-700">
              Connected
              {status.accountEmail ? (
                <>
                  {" "}
                  as{" "}
                  <code className="font-mono text-gray-800">
                    {status.accountEmail}
                  </code>
                </>
              ) : null}
            </span>
            <button
              type="button"
              onClick={onConnect}
              className="shrink-0 px-2 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100"
            >
              Reconnect
            </button>
            <button
              type="button"
              onClick={onDisconnect}
              className="shrink-0 px-2 py-0.5 text-[10px] font-medium border border-gray-200 rounded bg-white hover:bg-gray-100"
            >
              Disconnect
            </button>
          </div>
          <button
            type="button"
            onClick={onRun}
            disabled={running}
            className="w-full px-3 py-1.5 text-[11px] font-medium text-white bg-gray-900 rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {running ? "Filing…" : "Run casting filer now"}
          </button>
        </div>
      )}
    </div>
  );
}
