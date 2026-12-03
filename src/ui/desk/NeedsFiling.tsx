"use client";

/* ═══ NeedsFiling — the "Needs filing" tray (Desk) ════════════════════════
   Brief: src/docs/briefs/file-organizing-system.md (Stage 2)

   Lists every inbound attachment (WhatsApp / email today; website uploads via
   Stage 3) that hasn't been filed yet, newest first — each with a thumbnail,
   which conversation + raw sender handle it came from, and a one-click
   "File this" action. Filing promotes the file from "conversation + raw
   handle" to a real contact + piece/inquiry link (FilingDrawer); a new sender
   becomes a lead at that moment.

   Data: useLiveInboundFiles() projects real messages.attachments when Supabase
   is configured; otherwise the tray falls back to FILING_SEED. The filing
   decision is the only state this surface persists (src/data/filing.ts). */

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  useFiling,
  inboundFileToAttachment,
  filedWhereLabel,
  type TrayItem,
  type FilingDraft,
  type InboundFileItem,
} from "@/data/filing";
import { useFilingSuggestions } from "@/ui/desk/filing/useFilingSuggestions";
import { FilingDrawer } from "@/ui/desk/filing/FilingDrawer";
import { FileThumb } from "@/ui/desk/filing/FileThumb";
import type { Confidence } from "@/data/filing-suggest";
import { useSignedAttachments } from "@/ui/desk/conversation/useSignedAttachments";
import { formatBytes } from "@/ui/desk/conversation/AttachmentCard";
import { ChannelIcon } from "@/ui/Icons";
import { EmptyState, EntityFilter } from "@/ui/Shared";
import { entityFilterOptions } from "@/ui/tokens";
import { useToast } from "@/ui/Toast";
import { useHeaderSlot, HeaderTitle, HeaderDivider, HeaderSearch } from "@/ui/chrome/HeaderToolbar";

type View = "needs" | "filed" | "dismissed" | "filtered";

type Props = {
  active: string;
  onNavigate?: (id: string, filter?: string) => void;
  createIntent?: number;
  /* The tray is rendered inside InboxArea, which owns the single inbound-file
     read and passes it down — so the tray never fetches its own copy. */
  base?: InboundFileItem[];
  loading?: boolean;
  error?: string | null;
  /* Rendered as the Inbox's tray pane (opened from the nav-bar filing tile).
     Since the Conversations/Needs-filing tab row was dissolved (2026-07-04)
     nothing outside labels the pane anymore — the title always renders, and
     `onBack` adds the "← Inbox" chip back to the conversation list. */
  onBack?: () => void;
};

/* Relative "time ago" — short + human, tabular for the list. */
function timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(t).toLocaleDateString();
}

/* Confidence → dot colour for the AI-suggestion chip. */
const CONF_DOT: Record<Confidence, string> = {
  high: "bg-emerald-500",
  medium: "bg-amber-500",
  low: "bg-gray-300",
};

export function NeedsFiling({ onNavigate, base, loading = false, error = null, onBack }: Props) {
  const toast = useToast();
  /* Every screen fills the 48px top-nav band (Ben's 2026-04-23 top-nav audit).
     The tray portals its title / view tabs / entity filter / search UP into the
     Header's left slot — no second toolbar row below the band. */
  const headerSlot = useHeaderSlot();
  const { needsFiling, filteredOut, filed, dismissed, fileItem, unfileItem, dismissItem, restoreItem, keepItem } =
    useFiling(base);

  const [view, setView] = useState<View>("needs");
  const [entity, setEntity] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const source =
    view === "needs" ? needsFiling
    : view === "filed" ? filed
    : view === "filtered" ? filteredOut
    : dismissed;

  /* Entity + search narrowing. */
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return source.filter((it) => {
      if (entity !== "all" && it.entity !== entity) return false;
      if (!q) return true;
      const hay = `${it.file.filename} ${it.senderName ?? ""} ${it.senderHandle ?? ""} ${
        it.filing?.contactName ?? ""
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [source, entity, query]);

  /* Sign every displayed file's bytes once, keyed by item id, so a row thumb
     and the drawer preview both light up from the private bucket. */
  const attById = useMemo(() => {
    const m = new Map<string, ReturnType<typeof inboundFileToAttachment>>();
    for (const it of rows) m.set(it.id, inboundFileToAttachment(it));
    return m;
  }, [rows]);
  const signed = useSignedAttachments(useMemo(() => Array.from(attById.values()), [attById]));
  const signedById = useMemo(() => {
    const m = new Map<string, (typeof signed)[number]>();
    for (const a of signed) m.set(a.id, a);
    return m;
  }, [signed]);

  /* AI suggestions (Stage 4) for the visible rows — pre-fills the filing drawer;
     never auto-files. */
  const suggestions = useFilingSuggestions(rows);

  const openItem = rows.find((r) => r.id === openId) ?? null;

  const doFile = async (item: TrayItem, draft: FilingDraft) => {
    const where = filedWhereLabel(draft);
    setOpenId(null); // optimistic close — the list updates instantly
    try {
      await fileItem(item.id, draft);
      toast.show(`Filed to ${where || "client"}`);
    } catch {
      toast.show("Couldn't file — please try again");
    }
  };

  const Tab = ({ id, label, count }: { id: View; label: string; count: number }) => (
    <button
      type="button"
      onClick={() => setView(id)}
      className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors ${
        view === id ? "bg-gray-900 text-white" : "text-gray-500 hover:bg-gray-100"
      }`}
    >
      {label}
      <span className={`ml-1.5 tabular-nums ${view === id ? "text-white/70" : "text-gray-400"}`}>
        {count}
      </span>
    </button>
  );

  /* Portaled into the top-nav band as ONE row (Ben's 2026-04-23 top-nav rule:
     every screen fills the band, no second toolbar row below it):
       desktop → [← Inbox] Needs filing | tabs | entity filter | search
       phone   → tabs | entity filter | search  (the back chip + title are
                 hidden — the generic Header back returns to the inbox and the
                 active "Needs filing" tab labels the screen, exactly like
                 InboxV2, whose band also drops its title on a phone).
     The controls stay in a horizontally-scrollable group so a narrow viewport
     scrolls them instead of crowding the right-side action cluster. */
  const headerLeftContent = (
    <>
      <div className="hidden md:flex items-center gap-2 shrink-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="px-2 py-1 text-[11px] border border-gray-200 rounded text-gray-600 hover:bg-gray-50 font-medium"
            title="Back to the conversation inbox"
          >
            ← Inbox
          </button>
        )}
        <HeaderTitle>Needs filing</HeaderTitle>
        <HeaderDivider />
      </div>
      <div
        className="flex items-center gap-2 min-w-0 flex-1 overflow-x-auto"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      >
        <Tab id="needs" label="Needs filing" count={needsFiling.length} />
        <Tab id="filed" label="Filed" count={filed.length} />
        {/* Always rendered — a permanent, discoverable home for auto-hidden
            files, so a mis-filtered real photo is never silently lost. */}
        <Tab id="filtered" label="Filtered out" count={filteredOut.length} />
        {dismissed.length > 0 && <Tab id="dismissed" label="Dismissed" count={dismissed.length} />}
        <HeaderDivider />
        <EntityFilter
          options={entityFilterOptions("inbox")}
          value={entity}
          onChange={(id) => setEntity(id)}
        />
        <HeaderSearch
          value={query}
          onChange={setQuery}
          placeholder="Search file, sender, client…"
          width={200}
        />
      </div>
    </>
  );

  return (
    <div className="relative flex flex-1 min-h-0 flex-col bg-gray-50">
      {headerSlot && createPortal(headerLeftContent, headerSlot)}

      {/* List */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {error && (
          <div className="m-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
            Couldn&apos;t load live inbound files — showing what&apos;s available. {error}
          </div>
        )}

        {/* Heads-up on the active queue when files were auto-hidden — so a
            mis-filtered real photo gets noticed even by a user who'd never
            think to open the "Filtered out" tab. One click reviews them. */}
        {view === "needs" && filteredOut.length > 0 && (
          <button
            type="button"
            onClick={() => setView("filtered")}
            className="w-full flex items-center gap-2 px-4 py-2 text-[11px] text-gray-500 bg-gray-50/70 border-b border-gray-100 hover:bg-gray-50"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-gray-300 shrink-0" />
            <span className="truncate">
              <span className="tabular-nums font-medium text-gray-600">{filteredOut.length}</span>{" "}
              auto-filtered as stickers · voice notes · logistics
            </span>
            <span className="ml-auto shrink-0 text-gray-400">Review →</span>
          </button>
        )}

        {rows.length === 0 ? (
          <div className="p-10">
            {view === "needs" ? (
              <EmptyState
                title={loading ? "Loading inbound files…" : "All caught up"}
                message={
                  loading
                    ? undefined
                    : "No files waiting to be filed. New WhatsApp & email attachments land here."
                }
              />
            ) : view === "filed" ? (
              <EmptyState title="Nothing filed yet" message="Files you file appear here — with an undo." />
            ) : view === "filtered" ? (
              <EmptyState title="Nothing filtered out" message="Stickers, voice notes & logistics auto-hide here — recover any with one click." />
            ) : (
              <EmptyState title="Nothing dismissed" />
            )}
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {rows.map((it) => {
              const att = signedById.get(it.id) ?? attById.get(it.id)!;
              return (
                <div
                  key={it.id}
                  className="group flex items-center gap-3 px-4 py-2.5 hover:bg-white cursor-pointer"
                  onClick={() => setOpenId(it.id)}
                >
                  <FileThumb att={att} />

                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-medium text-gray-800 truncate">
                      {it.filed && it.filing?.displayName ? it.filing.displayName : it.file.filename}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] text-gray-500 min-w-0">
                      <ChannelIcon channel={it.source.channel} mode="badge" />
                      <span className="truncate">{it.senderName ?? it.senderHandle ?? "Unknown sender"}</span>
                      <span className="text-gray-300">·</span>
                      <span className="tabular-nums shrink-0">{formatBytes(it.file.sizeBytes)}</span>
                      <span className="text-gray-300">·</span>
                      <span className="shrink-0">{timeAgo(it.receivedAt)}</span>
                    </div>
                    {/* AI suggestion chip (Stage 4) — a one-glance "file to …"
                        hint; the drawer pre-fills with it, the human confirms. */}
                    {view === "needs" &&
                      (() => {
                        const sg = suggestions.get(it.id);
                        if (!sg?.contact) return null;
                        const extra = sg.piece?.value.name ?? sg.inquiry?.value.title;
                        return (
                          <div className="mt-1 inline-flex items-center gap-1.5 text-[10px] text-gray-600 bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5 max-w-full">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${CONF_DOT[sg.contact.confidence]}`} />
                            <span className="text-gray-400 shrink-0">Suggest</span>
                            <span className="truncate font-medium text-gray-700">
                              {sg.contact.value.name}
                              {extra ? ` · ${extra}` : ""}
                            </span>
                          </div>
                        );
                      })()}
                    {view === "filed" && it.filing && (
                      <div className="mt-1 inline-flex items-center gap-1.5 text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 max-w-full truncate">
                        Filed to {filedWhereLabel(it.filing)}
                      </div>
                    )}
                    {view === "filtered" && it.hideReason && (
                      <div className="mt-1 inline-flex items-center gap-1.5 text-[10px] text-gray-500 bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5 max-w-full truncate">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-gray-300" />
                        Auto-filtered · {it.hideReason}
                      </div>
                    )}
                  </div>

                  {/* Row actions */}
                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {view === "needs" && (
                      <>
                        <button
                          type="button"
                          onClick={() => setOpenId(it.id)}
                          className="h-7 px-3 text-[11px] font-medium rounded-md bg-gray-900 text-white hover:bg-black"
                        >
                          File this
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await dismissItem(it.id);
                              toast.show("Dismissed from tray");
                            } catch {
                              toast.show("Couldn't dismiss — please try again");
                            }
                          }}
                          className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-500 hover:bg-gray-50"
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                    {view === "filed" && (
                      <>
                        {onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate("contacts")}
                            className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-50"
                          >
                            Open contact
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await unfileItem(it.id);
                              toast.show("Filing undone");
                            } catch {
                              toast.show("Couldn't undo — please try again");
                            }
                          }}
                          className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-500 hover:bg-gray-50"
                        >
                          Unfile
                        </button>
                      </>
                    )}
                    {view === "filtered" && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await keepItem(it.id);
                            toast.show("Moved to the tray");
                          } catch {
                            toast.show("Couldn't move it — please try again");
                          }
                        }}
                        className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-50"
                      >
                        Move to tray
                      </button>
                    )}
                    {view === "dismissed" && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await restoreItem(it.id);
                            toast.show("Back in the tray");
                          } catch {
                            toast.show("Couldn't restore — please try again");
                          }
                        }}
                        className="h-7 px-2.5 text-[11px] font-medium rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-50"
                      >
                        Restore
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Filing drawer — also reachable from "Filtered out" so a mis-hidden file
          can be previewed and filed directly. */}
      {openItem && (view === "needs" || view === "filtered") && (
        <FilingDrawer
          key={openItem.id}
          item={openItem}
          att={signedById.get(openItem.id) ?? attById.get(openItem.id)!}
          suggestion={suggestions.get(openItem.id)}
          onClose={() => setOpenId(null)}
          onFile={(draft) => doFile(openItem, draft)}
        />
      )}
    </div>
  );
}
