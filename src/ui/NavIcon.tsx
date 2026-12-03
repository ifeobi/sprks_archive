"use client";

import { useEffect, useState } from "react";
import { icons } from "@/ui/Icons";
import { AltSvg } from "@/ui/AltSvg";
import {
  ICON_OVERRIDE_EVENT,
  findAltById,
  readOverrides,
  type IconAlt,
} from "@/data/icon-alternatives";

/* NavIcon — sidebar/nav icon wrapper that respects the localStorage override
   set on the Settings → Systems → Icons tab. Falls back to the bespoke SVG
   in src/ui/Icons.tsx when no override is present, so behavior is identical
   to the previous `icons[key]` lookup if the user has never opened the
   Icons tab.

   Live update: subscribes to the `sprks-icons-changed` window event AND
   the cross-tab `storage` event so the sidebar refreshes immediately when
   a pick is made on the Icons tab (no reload needed). */
export function NavIcon({ iconKey }: { iconKey: string }) {
  const [override, setOverride] = useState<IconAlt | null>(null);

  useEffect(() => {
    const update = () => {
      const overrides = readOverrides();
      const altId = overrides[iconKey];
      if (!altId) {
        setOverride(null);
        return;
      }
      setOverride(findAltById(iconKey, altId) ?? null);
    };
    update();
    const listener = () => update();
    window.addEventListener(ICON_OVERRIDE_EVENT, listener);
    window.addEventListener("storage", listener);
    return () => {
      window.removeEventListener(ICON_OVERRIDE_EVENT, listener);
      window.removeEventListener("storage", listener);
    };
  }, [iconKey]);

  if (override) return <AltSvg alt={override} />;
  return <>{icons[iconKey] ?? null}</>;
}
