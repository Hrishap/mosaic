"use client";

import { useShell } from "../store/shell";
import css from "./Toast.module.css";

// Minimal: shows the store's toast (the store closes it after 7 s). Dismiss, stacking and history land with menus and toasts.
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
      </div>
    </div>
  );
}
