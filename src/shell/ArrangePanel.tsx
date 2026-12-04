"use client";

import { useEffect, useId, useRef } from "react";
import { useShell } from "../store/shell";
import { SPACES } from "./fixtures";
import css from "./ArrangePanel.module.css";

// Source: Desktop.dc.html presetDefs (~2976). Thumbnail paths and wording are the source's.
const PRESETS = [
  { id: "build", name: "Build", desc: "Editor leads, docs and tests stacked", d1: "M0 0H82V88H0Z", d2: "M86 0H138V50H86ZM86 54H138V88H86Z" },
  { id: "review", name: "Review", desc: "Browser leads, code and notes beside", d1: "M0 0H88V88H0Z", d2: "M92 0H138V56H92ZM92 60H138V88H92Z" },
  { id: "focus", name: "Focus", desc: "Only the active window, centered", d1: "M22 2H116V86H22Z", d2: "M0 78H10V88H0ZM12 78H18V88H12Z" },
] as const;

// Where focus returns on close. Module-level so a double-mounted effect (StrictMode) cannot overwrite it with the panel itself.
let origin: Element | null = null;
let pending = 0;
const spineButton = () => document.querySelector<HTMLElement>('nav[aria-label=Spine] button[aria-label="Arrange windows"]');

function restoreFocus() {
  const a = document.activeElement;
  if (a && a !== document.body) return; // a click or an action already put focus somewhere real
  const ok = origin instanceof HTMLElement && origin.isConnected && !origin.closest("[inert]") && origin !== document.body;
  (ok ? (origin as HTMLElement) : spineButton())?.focus({ preventScroll: true });
  origin = null;
}

export function ArrangePanel() {
  const open = useShell((s) => s.panel === "arrange");
  return open ? <PanelBody /> : null;
}

function PanelBody() {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const noteId = useId();
  const wins = useShell((s) => s.sets[s.current]);
  const current = useShell((s) => s.current);
  const saved = useShell((s) => s.saved);
  const undo = useShell((s) => s.undo);
  const st = useShell.getState;

  useEffect(() => {
    cancelAnimationFrame(pending);
    const a = document.activeElement;
    if (a && !ref.current?.contains(a)) origin = a;
    ref.current?.querySelector<HTMLElement>("button[data-first]")?.focus({ preventScroll: true });
    return () => {
      pending = requestAnimationFrame(restoreFocus);
    };
  }, []);

  const visible = wins.filter((w) => !w.min).sort((a, b) => b.z - a.z);
  const linked = !!visible[0]?.group;
  const canLink = linked || visible.length >= 2;
  const canLoad = !!saved && saved.space === current;
  const canUndo = undo?.space === current;
  // Not-available buttons stay focusable: aria-disabled plus a guard, so focus never falls to the page.
  const guard = (ok: boolean, run: () => void) => () => {
    if (ok) run();
  };

  return (
    <div className={css.shadow}>
      <div ref={ref} role="dialog" aria-modal="false" aria-labelledby={titleId} aria-describedby={noteId} className={css.panel}>
        <div className={css.head}>
          <h2 id={titleId} className={css.title}>Arrange this space</h2>
          <button type="button" className={`${css.btn} ${css.done}`} onClick={() => st().setPanel(null)}>Done · Esc</button>
        </div>
        <div className={css.presets}>
          {PRESETS.map((p, i) => (
            <button key={p.id} type="button" className={css.preset} data-first={i === 0 || undefined} onClick={() => st().applyPreset(p.id)}>
              <svg width="138" height="88" viewBox="0 0 138 88" aria-hidden="true">
                <path d={p.d1} fill="var(--mint)" />
                <path d={p.d2} fill="var(--mu)" opacity=".5" />
              </svg>
              <span className={css.name}>{p.name}</span>
              <span className={css.desc}>{p.desc}</span>
            </button>
          ))}
        </div>
        <div className={css.row}>
          <button type="button" className={css.btn} aria-disabled={!canLink} onClick={guard(canLink, () => st().linkFront())}>
            {linked ? "Unlink windows" : "Link two front windows"}
          </button>
          <button type="button" className={`${css.btn} ${css.primary}`} onClick={() => st().saveLayout()}>Save layout</button>
          <button type="button" className={css.btn} aria-disabled={!canLoad} onClick={guard(canLoad, () => st().loadLayout())}>
            {canLoad ? "Restore saved layout" : "No saved layout yet"}
          </button>
          <button type="button" className={css.btn} aria-disabled={!canUndo} onClick={guard(canUndo, () => st().undoLayout())}>
            {canUndo ? "Undo last arrangement" : "Nothing to undo"}
          </button>
        </div>
        {!canLink && <p className={css.note}>Linking needs two open windows in {SPACES[current].name}.</p>}
        <p id={noteId} className={css.note}>
          Simulated: layouts are kept in this session only and nothing is saved to disk. Drag a title tab to move. Drag it to the left, right or top edge to snap. Drag an edge or the stepped corner to resize. Double-click a tab to maximize.
        </p>
      </div>
    </div>
  );
}
