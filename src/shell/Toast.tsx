"use client";

import { useShell } from "../store/shell";
import css from "./Toast.module.css";

// The pressed button leaves with its toast; without a layer to catch it, focus goes to the Spine instead of body.
function run(action: { run(): void }) {
  action.run();
  requestAnimationFrame(() => {
    if (document.activeElement === document.body && !useShell.getState().layer) document.querySelector<HTMLElement>("[data-launcher]")?.focus({ preventScroll: true });
  });
}

// One toast at a time, as in the source (a new one replaces the old). The store closes it after 7 s on its scheduler.
export function Toast() {
  const toast = useShell((s) => s.toast);
  // The live region stays mounted: screen readers miss text that arrives together with a new region.
  return (
    <div className={css.host}>
      <div role="status" data-toast="">
        {toast && (
          <div className={css.toast} data-tone={toast.tone}>
            <span className={css.bar} aria-hidden="true" />
            <div className={css.text}>
              <div className={css.title}>{toast.title}</div>
              <div className={css.body}>{toast.body}</div>
              {toast.action && (
                <button type="button" className={css.action} onClick={() => run(toast.action!)}>{toast.action.label}</button>
              )}
            </div>
            <button type="button" className={css.close} onClick={() => useShell.getState().closeToast()}>Dismiss</button>
          </div>
        )}
      </div>
    </div>
  );
}
