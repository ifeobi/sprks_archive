"use client";

import { useEffect, useState, type ReactNode } from "react";

/* ═══ MobileNavDrawer — off-canvas nav (< md only) ═══
   Slides the full Sidebar over the content on a phone, behind a dim
   scrim. Opened by the header hamburger and the bottom bar's "More"
   tab; closed by tapping the scrim, navigating, or Esc. Hidden at md+
   where the Sidebar is a permanent column. The children passed in ARE
   a normal <Sidebar> (expanded) — so the phone drawer shows the exact
   same nav tree, badges, and footer as the desktop rail; no second
   nav to keep in sync. */

type Props = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
};

export function MobileNavDrawer({ open, onClose, children }: Props) {
  /* Esc closes the drawer; lock body scroll while it's open so the
     page behind doesn't scroll under the overlay. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  /* Mounted only while open (plus a 220ms tail for the slide-out). The old
     always-mounted version rendered a full second <Sidebar> — badges, nav
     tree, footer — on EVERY shell render, on desktop too, where it is only
     hidden by CSS (2026-07-07 perf audit). `shown` flips one frame after
     mount so the slide-in transition still animates from off-screen. */
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(raf);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 220);
    return () => clearTimeout(t);
  }, [open]);
  if (!mounted) return null;

  return (
    <div
      className={"md:hidden fixed inset-0 z-[70] " + (shown ? "" : "pointer-events-none")}
      aria-hidden={!open}
    >
      {/* Scrim */}
      <div
        className={
          "absolute inset-0 bg-black/40 transition-opacity duration-200 " +
          (shown ? "opacity-100" : "opacity-0")
        }
        onClick={onClose}
      />
      {/* Panel — holds the real <Sidebar>. Slides in from the left. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        className={
          "absolute top-0 left-0 bottom-0 flex shadow-2xl transition-transform duration-200 ease-out " +
          (shown ? "translate-x-0" : "-translate-x-full")
        }
      >
        {children}
      </div>
    </div>
  );
}
