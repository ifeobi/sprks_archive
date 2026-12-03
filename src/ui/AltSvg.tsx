import type { IconAlt } from "@/data/icon-alternatives";

/* AltSvg — renders one alternative icon from the data file.
   Used by the Settings → Systems → Icons tab (chooser tiles) and
   src/ui/NavIcon.tsx (live override). The shared wrapper guarantees
   identical stroke/fill/viewBox treatment for line and filled silhouettes. */
export function AltSvg({ alt }: { alt: IconAlt }) {
  const size = alt.size ?? 16;
  const filled = !!alt.filled;
  return (
    <svg
      width={size}
      height={size}
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={filled ? 1 : 1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      viewBox={`0 0 ${size} ${size}`}
      dangerouslySetInnerHTML={{ __html: alt.inner }}
    />
  );
}
