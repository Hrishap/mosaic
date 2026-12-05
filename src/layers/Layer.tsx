"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import css from "./Layer.module.css";

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), select, textarea, a[href], [tabindex="0"]';

// A layer right of the Spine: one at a time, focus in on open and back to the origin on close.
// `panel` puts the content in the cut-corner panel over the blurred desktop; `ai` is the AI state it shows.
export type AIGlow = "idle" | "reading" | "waiting" | "running" | "done";

export function Layer({ label, variant = "full", ai, onClose, children }: { label: string; variant?: "full" | "panel"; ai?: AIGlow; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Read during render: by effect time the desktop is already inert and may have dropped focus.
  const [origin] = useState(() => (typeof document === "undefined" ? null : document.activeElement));

  useEffect(() => {
    const el = ref.current!;
    (el.querySelector<HTMLElement>("input") ?? el.querySelector<HTMLElement>(FOCUSABLE))?.focus({ preventScroll: true });
    return () => {
      // A frame later, so whatever closed the layer (an opened app, a Spine button) keeps the focus it took.
      requestAnimationFrame(() => {
        const a = document.activeElement;
        if (a && a !== document.body) return;
        const ok = origin instanceof HTMLElement && origin !== document.body && origin.isConnected && !origin.closest("[inert]");
        (ok ? origin : document.querySelector<HTMLElement>("[data-launcher]"))?.focus({ preventScroll: true });
      });
    };
  }, [origin]);

  // A focused element that disappears (a dismissed toast) drops focus to body, outside every other key handler.
  useEffect(() => {
    const onLost = (e: globalThis.KeyboardEvent) => {
      if (e.target !== document.body || e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab") {
        e.preventDefault();
        const all = ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE);
        all[e.shiftKey ? all.length - 1 : 0]?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onLost);
    return () => window.removeEventListener("keydown", onLost);
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (e.defaultPrevented) return; // the desktop keys already closed the top thing
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE));
      const edge = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement !== edge && document.activeElement !== e.currentTarget) return;
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0])?.focus({ preventScroll: true });
    }
  };

  return (
    <div ref={ref} className={css.layer} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={onKeyDown}>
      {/* Pointer only: the keyboard closes with Esc. */}
      <button type="button" className={css.veil} tabIndex={-1} aria-label={`Close ${label}`} onClick={onClose} />
      {variant === "panel" ? (
        <div className={css.box}>
          {/* Its own element behind the panel, so only opacity animates and the panel's shadow filter leaves it alone. */}
          {(ai === "reading" || ai === "waiting") && <div aria-hidden="true" className={css.aura} data-aura={ai} />}
          <div className={css.panel} data-testid="panel" data-ai={ai}>
            <div className={css.cut}>{children}</div>
          </div>
        </div>
      ) : (
        children
      )}
    </div>
  );
}
