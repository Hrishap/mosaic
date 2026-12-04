"use client";

import { useEffect, useRef } from "react";
import { useShell } from "../store/shell";
import css from "./Toast.module.css";

// The pressed button or focused toast leaves; without a layer to catch it, focus goes to the Spine instead of body.
export function runKeepingFocus(action: { run(): void }) {
  action.run();
  requestAnimationFrame(() => {
    if (document.activeElement === document.body && !useShell.getState().layer) document.querySelector<HTMLElement>("[data-launcher]")?.focus({ preventScroll: true });
  });
}

// One toast at a time, as in the source (a new one replaces the old). The store closes it after 7 s on its scheduler,
// except while focus is inside a toast with an action. Rendered before the Spine so Shift+Tab from there reaches it.
export function Toast() {
  const toast = useShell((s) => s.toast);
  const host = useRef<HTMLDivElement>(null);
  // A new toast can arrive under a focus that never left, so no focus event would hold it.
  useEffect(() => {
    if (host.current?.contains(document.activeElement)) useShell.getState().holdToast();
  }, [toast]);
  // Unmounting fires no blur: without this a held toast would never time out.
  useEffect(() => () => useShell.getState().releaseToast(), []);
  // The live region stays mounted: screen readers miss text that arrives together with a new region.
  return (
    <div
      ref={host}
      className={css.host}
      onFocus={() => useShell.getState().holdToast()}
      onBlur={(e) => {
        // When the browser window loses focus the button is still the active element: focus has not left the toast.
        if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.contains(document.activeElement)) useShell.getState().releaseToast();
      }}
    >
      <div role="status" data-toast="">
        {toast && (
          <div className={css.toast} data-tone={toast.tone}>
            <span className={css.bar} aria-hidden="true" />
            <div className={css.text}>
              <div className={css.title}>{toast.title}</div>
              <div className={css.body}>{toast.body}</div>
              {toast.action && (
                <button type="button" className={css.action} onClick={() => runKeepingFocus(toast.action!)}>{toast.action.label}</button>
              )}
            </div>
            <button type="button" className={css.close} onClick={() => runKeepingFocus({ run: useShell.getState().closeToast })}>Dismiss</button>
          </div>
        )}
      </div>
    </div>
  );
}
