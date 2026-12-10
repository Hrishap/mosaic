"use client";

import { useEffect, type RefObject } from "react";

// Where focus returns when a panel closes. Module-level so a double-mounted effect (StrictMode) cannot lose it.
let origin: Element | null = null;
let pending = 0;

/** Focus moves into the panel when it opens and back to whatever held it (or `fallback`, or `last` when that is gone or inert) when it closes. */
export function usePanelFocus(ref: RefObject<HTMLElement | null>, fallback: string, last?: string) {
  useEffect(() => {
    cancelAnimationFrame(pending);
    const a = document.activeElement;
    if (a && !ref.current?.contains(a) && a !== document.body) origin = a;
    ref.current?.focus({ preventScroll: true });
    return () => {
      pending = requestAnimationFrame(() => {
        const now = document.activeElement;
        if (now && now !== document.body) return; // a click or an action already put focus somewhere real
        const ok = origin instanceof HTMLElement && origin.isConnected && !origin.closest("[inert]");
        let next = ok ? (origin as HTMLElement) : document.querySelector<HTMLElement>(fallback);
        if (last && (!next || next.closest("[inert]"))) next = document.querySelector<HTMLElement>(last);
        next?.focus({ preventScroll: true });
        origin = null;
      });
    };
  }, [ref, fallback, last]);
}
