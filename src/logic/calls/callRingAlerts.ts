/* Live inbound-call ring — the sound, the OS notification, and who owns them.
 *
 * A call is the one signal in SPRKS that is INSISTENT: the person on the other
 * end is waiting on the line right now, so it keeps ringing until it is acted
 * on (answered, declined, dismissed, the call ends, or the 120s backstop), the
 * way a phone does. Live-chat, by contrast, chimes once (logic/desk/livechatAlerts).
 *
 * Three deliberate shapes:
 *   • The tone is an EMBEDDED base64 WAV, like the live-chat chime — no asset
 *     fetch, CSP-safe, works offline. It is one ~1s two-tone burst; the 1-on /
 *     2-off cadence is driven by a timer here rather than baked into a 3× longer
 *     clip, which would triple the source weight for two seconds of silence.
 *   • ONE tab is audible. Every tab shows the card (the operator may be looking
 *     at any of them), but sound + notification belong to the ring leader
 *     (ui/chrome/softphone/ringLock). Leader tab closes → a survivor takes over
 *     within a cycle, while the call is still ringing.
 *   • The OS notification is only posted while the tab is HIDDEN — a focused
 *     operator already sees the card — and it is re-evaluated as the tab is
 *     hidden and shown, because a ring lasts long enough for that to change.
 *
 * Framework-free (no React, no supabase) and every environment access is
 * typeof-guarded, so the kernel is unit-testable and SSR-safe. */

import {
  installAttentionPrimer,
  registerAlertMutePredicate,
} from "@/logic/alerts/attentionPrimer";
import { isQuietHoursActiveNow } from "@/logic/alerts/quietHours";
import {
  RING_RENEW_MS,
  releaseRingLeadership,
  renewRingLeadership,
  ringTabId,
  takeRingLeadership,
} from "@/ui/chrome/softphone/ringLock";

/* ── mute preference ────────────────────────────────────────────────────────
   This-browser localStorage, the same shape as the live-chat mute (a change
   dispatches a window event so any open toggle re-reads live; a cross-tab flip
   rides the native `storage` event). The toggle UI is phase 2 — the preference
   is honoured now so a muted browser stays muted the moment it exists. */
const RING_MUTE_KEY = "sprks.call-ring-muted.v1";
const RING_MUTE_EVENT = "sprks:call-ring-mute-change";

export function isCallRingMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(RING_MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setCallRingMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (muted) window.localStorage.setItem(RING_MUTE_KEY, "1");
    else window.localStorage.removeItem(RING_MUTE_KEY);
  } catch {
    /* private mode / quota — keep the UI alive */
  }
  try {
    window.dispatchEvent(new Event(RING_MUTE_EVENT));
  } catch {
    /* ignore */
  }
}

/** Subscribe to ring-mute changes (this tab + cross-tab). Returns unsubscribe. */
export function subscribeCallRingMute(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === RING_MUTE_KEY) onChange();
  };
  window.addEventListener(RING_MUTE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(RING_MUTE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/* The shared primer skips the permission prompt only when EVERY signal is
   muted, so registering here keeps a muted chime from costing the operator
   their call notifications (and vice versa). */
registerAlertMutePredicate(isCallRingMuted);

/* ── the tone ──────────────────────────────────────────────────────────────
   One ~1s two-tone ring burst (440 Hz + 480 Hz — the classic ring pair),
   mono 4 kHz 16-bit PCM WAV, base64. 4 kHz is deliberate: both partials are
   far below Nyquist there, it sounds identical to an 8 kHz render, and it
   halves the bytes this constant costs the bundle. A 20ms attack + 50ms
   release keeps the loop from clicking. */
const RING_WAV_BASE64 = "UklGRmQfAABXQVZFZm10IBAAAAABAAEAoA8AAEAfAAACABAAZGF0YUAfAAAAAOYAsQJcA1gB8/yM+EL37PqQAncKAw5jCoIABfUM7ufvc/rNCJ0T7RR9C677du1B6ADve/7iDtgXzhRpB5f25+oQ6hD0YQMQEPkT3g2xAR/20vCN8677IQSICJgHYgN8/27+AACiAY4AMPwW95P1v/q6BTER2RXSDlv9YOn93XLjufkrF4os1izzFLXuEM2xwsPXUwQAMzJLET5RD8nUSqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AADqR7prllnYGjfPo5wanDzNyha2U+llP0UjA0DBQaCBr+DlHSeVUrZTwytL8IS/2bCayVP7GSwfRGU5wxO350HL0crq47oHsSMwKzIdeAM97GHiSuj294EHKg81DcEFJf9w/QAAkALbAD/6y/LW8H/4Cgi2F58dwxOI/M7i0NRP3Eb4FhwvNb80SRg97JvG4bvn060EZjYnT3xAtQ891Eqsa63j2CAaf1C/X8A+3fzBuheaSqw26cQy5mNdY8kwKOVqpkaUFrgAAOpHumuWWdgaN8+jnBqcPM3KFrZT6WU/RSMDQMFBoIGv4OUdJ5VStlPDK0vwhL/ZsJrJU/sZLB9EZTnDE7fnQcvRyurjugexIzArMh14Az3sYeJK6Pb3gQcqDzUNwQUl/3D9AACQAtsAP/rL8tbwf/gKCLYXnx3DE4j8zuLQ1E/cRvgWHC81vzRJGD3sm8bhu+fTrQRmNidPfEC1Dz3USqxrrePYIBp/UL9fwD7d/MG6F5pKrDbpxDLmY11jyTAo5WqmRpQWuAAA6ke6a5ZZ2Bo3z6OcGpw8zcoWtlPpZT9FIwNAwUGgga/g5R0nlVK2U8MrS/CEv9mwmslT+xksH0RlOcMTt+dBy9HK6uO6B7EjMCsyHXgDPexh4kro9veBByoPNQ3BBSX/cP0AAJAC2wA/+svy1vB/+AoIthefHcMTiPzO4tDUT9xG+BYcLzW/NEkYPeybxuG759OtBGY2J098QLUPPdRKrGut49ggGn9Qv1/APt38wboXmkqsNunEMuZjXWPJMCjlaqZGlBa4AACOR6ZqPlhOGm/Qnp+Zn0TPxBWGT05gF0HvAqXFcKfxtRjomCO9SldLKicF8u7GWLpn0O77JSaWOhMxzBB667HTmNOx6GAGRR0zI6YXywIx8HPoRe2w+dsFwQsrCmcEWf8R/gAA6QGiAMX7XPYB9Zn6wAXWEOIU1Q2X/dvra+K758n60RJeI9Ai6A8o8/vaZ9T/4/ICACITMagnlQmG5cbN3c7t6EkPsC4ON8QjOv452XHH9tGU82obcjWqNJ0ZC/Ld0Q/Jr9sAAJkjyTRzK+MM1OhM0YzRpuhfCqslWi14Hl0BBeVP1zHeKPUJEHIhfCFJEeD5LOfs4ZrrRf4YEIYYYBTrBp/3Ee4v7rv2gwJsC5sNDQkPARL6Q/cg+bX9GgIsBJEDhgHH/1n/AAChADUApv72/Jf8Wf66AfsEEwb0A1P/dPoD+JP5pv7GBMYIcQjEAwn9rfd39gz6nADNBoAJage6AWj7ofco+Hv8OQJxBi4HZATM/9j7ZfrR+/n+CAJ/A/sCOAF3/6j+7P6k/w==";

/** How long one burst lasts. */
export const RING_BURST_MS = 1_000;
/** Burst + silence — the ring cadence (~1s on, ~2s off). */
export const RING_CYCLE_MS = 3_000;
/** Ceiling on the tone's loudness. Insistent, not startling. */
export const RING_VOLUME = 0.4;

let ringAudio: HTMLAudioElement | null = null;
let ringTimer: ReturnType<typeof setInterval> | null = null;

function playBurst(): void {
  /* Quiet hours silence the TONE and nothing else — the card still pops, the
     tab title still badges, the live band still shows, the notification still
     posts. Read at fire time, so a window flipped a minute ago is honoured
     without a subscription anywhere. */
  if (typeof window === "undefined" || isCallRingMuted() || isQuietHoursActiveNow()) return;
  try {
    if (!ringAudio) {
      ringAudio = new Audio(`data:audio/wav;base64,${RING_WAV_BASE64}`);
      ringAudio.volume = RING_VOLUME;
    }
    ringAudio.currentTime = 0;
    const p = ringAudio.play();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    /* audio unavailable — the card + title carry the signal */
  }
}

/** Start the ring cadence. Idempotent: a second call while ringing is a no-op,
 *  so a re-render can never stack two loops (FORB-1). */
export function startCallRingLoop(): void {
  if (typeof window === "undefined" || ringTimer) return;
  playBurst();
  ringTimer = setInterval(playBurst, RING_CYCLE_MS);
}

/** Stop the ring cadence and silence the current burst. Safe to call when not
 *  ringing. */
export function stopCallRingLoop(): void {
  if (ringTimer) {
    clearInterval(ringTimer);
    ringTimer = null;
  }
  if (ringAudio) {
    try {
      ringAudio.pause();
      ringAudio.currentTime = 0;
    } catch {
      /* element already torn down */
    }
  }
}

/** Is the loop running? (Test seam + honest state for callers.) */
export function isCallRingLooping(): boolean {
  return ringTimer !== null;
}

/* ── the OS notification ───────────────────────────────────────────────────
   Mirrors notifyLivechatArrival: granted permission + hidden tab only, click
   focuses the window. Two differences, both deliberate: the tag is
   `sprks-call` so a ring never collapses into a chat notification, and it is
   NOT silent — a call is the one signal allowed to make the OS speak up. */
type CallNotifyArgs = { title: string; body: string; onFocus?: () => void };

function postCallNotification(args: CallNotifyArgs): Notification | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return null;
  if (!document.hidden) return null;
  try {
    const n = new Notification(args.title, {
      body: args.body,
      tag: "sprks-call",
      silent: false,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        /* ignore */
      }
      args.onFocus?.();
      n.close();
    };
    return n;
  } catch {
    /* Notification construction can throw on some platforms — non-fatal */
    return null;
  }
}

/** Keep a call notification in step with tab visibility for as long as the call
 *  rings: posted while hidden, closed the moment the operator looks at the tab,
 *  re-posted if they look away again. Returns a cleanup that closes it and
 *  detaches the listener. */
export function armCallNotification(args: CallNotifyArgs): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let current: Notification | null = postCallNotification(args);
  const onVisibility = () => {
    if (document.hidden) {
      if (!current) current = postCallNotification(args);
      return;
    }
    if (current) {
      try {
        current.close();
      } catch {
        /* already gone */
      }
      current = null;
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    if (current) {
      try {
        current.close();
      } catch {
        /* already gone */
      }
      current = null;
    }
  };
}

/* ── the whole signal ──────────────────────────────────────────────────────*/

/** Start every AUDIBLE ring signal for one call and return the cleanup that
 *  ends it. The visual (the card, the tab title) is NOT here — every tab shows
 *  those; this is the part exactly one tab may own.
 *
 *  Leadership is re-attempted on every cycle, not just at the start: that is
 *  what lets a second tab pick the ring up mid-call when the leader's tab is
 *  closed. The cleanup releases leadership so the next call arbitrates fresh. */
export function startInboundRingSignals(args: {
  caller: string;
  lineLabel?: string;
  onFocus?: () => void;
}): () => void {
  if (typeof window === "undefined") return () => {};
  const myTab = ringTabId();
  let stopped = false;
  let leading = false;
  let closeNotification: (() => void) | null = null;

  const title = args.lineLabel ? `Incoming call · ${args.lineLabel}` : "Incoming call";
  const body = args.caller ? `${args.caller} is calling` : "A call is ringing";

  const tick = () => {
    if (stopped) return;
    if (leading) {
      renewRingLeadership(myTab);
      return;
    }
    void takeRingLeadership(myTab).then((won) => {
      if (stopped) {
        if (won) releaseRingLeadership(myTab);
        return;
      }
      if (!won || leading) return;
      leading = true;
      startCallRingLoop();
      closeNotification = armCallNotification({ title, body, onFocus: args.onFocus });
    });
  };

  tick();
  const iv = setInterval(tick, RING_RENEW_MS);

  return () => {
    stopped = true;
    clearInterval(iv);
    closeNotification?.();
    closeNotification = null;
    if (leading) {
      leading = false;
      stopCallRingLoop();
      releaseRingLeadership(myTab);
    }
  };
}

/** Arm the shared first-gesture primer on behalf of the call signal. Thin
 *  re-export so a caller wiring up the ring doesn't have to know the primer is
 *  shared with live-chat — it is, and there is only ever one. */
export function installCallRingPrimer(): () => void {
  return installAttentionPrimer();
}
