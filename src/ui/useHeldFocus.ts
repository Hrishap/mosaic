import { useEffect, useRef, type FocusEvent, type RefObject } from "react";

/** A button that goes away or turns disabled under the keys (cancel, close, a finished update) must not drop focus.
 *  Returns the onFocus handler for the window body; focus falls back to `home`. */
export function useHeldFocus(home: RefObject<HTMLElement | null>) {
  const held = useRef<Element | null>(null);
  useEffect(() => {
    const el = held.current;
    if (!el || (el.isConnected && !el.matches(":disabled"))) return;
    const a = document.activeElement;
    if (a && a !== document.body && a !== el) return;
    // Focusing raises the window, and a job can end by itself: only the window in front may take it back.
    if (!home.current!.closest('[data-active="true"]')) return;
    held.current = null;
    home.current!.focus({ preventScroll: true });
  });
  return (e: FocusEvent) => { held.current = e.target; };
}
