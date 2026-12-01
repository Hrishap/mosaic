"use client";

import { useShell } from "../store/shell";
import css from "./Toast.module.css";

// One toast at a time, as in the source (a new one replaces the old). The store closes it after 7 s on its scheduler.
export function Toast() {
  const toast = useShell((s) => s.toast);
  if (!toast) return null;
  return (
    <div className={css.host}>
      <div role="status" className={css.toast} data-tone={toast.tone}>
        <span className={css.bar} aria-hidden="true" />
        <div className={css.text}>
          <div className={css.title}>{toast.title}</div>
          <div className={css.body}>{toast.body}</div>
        </div>
        <button type="button" className={css.close} onClick={() => useShell.getState().closeToast()}>Dismiss</button>
      </div>
    </div>
  );
}
