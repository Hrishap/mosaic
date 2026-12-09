"use client";

import { useModes } from "../features/modes/store";
import { useNotify } from "../features/notify/store";
import { useQuick } from "../features/quick/store";
import { useShell } from "../store/shell";
import { Button } from "../ui/Button";
import css from "./ModeCard.module.css";

/**
 * Offered, never applied: it takes no focus, waits while a layer, a panel or Focus is up,
 * and goes away by itself after 20 s (the store's timer). Source: Desktop.dc.html "Mode suggestion".
 */
export function ModeCard() {
  const card = useModes((s) => s.card);
  const on = useModes((s) => s.suggest.on);
  const active = useModes((s) => s.active);
  const mode = useModes((s) => s.list.find((x) => x.id === s.card?.mode));
  const shellBusy = useShell((s) => !!s.layer || !!s.panel);
  const offered = useNotify((s) => !!s.offer);
  const focus = useQuick((s) => s.focus);
  const busy = shellBusy || offered || focus;
  const m = useModes.getState;
  if (!card || !mode || !on || busy || active === card.mode) return null;
  return (
    <div role="status" aria-label="Mode suggestion" className={css.card}>
      <div className={css.title}>{card.title} Switch to {mode.name} Mode? <span className={css.sim}>Simulated</span></div>
      <p className={css.why}>Why: {card.why} Switch changes settings only; Preview lets you choose windows too.</p>
      <div className={css.row}>
        <Button size={32} variant="primary" onClick={() => m().hintPreview()}>Preview</Button>
        <Button size={32} onClick={() => m().hintSwitch()}>Switch</Button>
        <Button size={32} onClick={() => m().hintDismiss()}>Not now</Button>
        <span className={css.grow} />
        <button type="button" className={css.never} onClick={() => m().hintNever()}>Never for this</button>
      </div>
    </div>
  );
}

/** What a mode is doing now: previews hidden or presenting, and a switch that is running or was interrupted. */
export function ModeStatus() {
  const m = useModes.getState;
  const run = useModes((s) => s.run);
  const hid = useModes((s) => s.hid);
  const presenting = useModes((s) => s.presenting);
  const name = useModes((s) => s.list.find((x) => x.id === s.active)?.name);
  const layer = useShell((s) => s.layer);
  const showRun = !!run && run.state !== "done" && layer !== "modereview";
  const privacy = hid || !!presenting;
  return (
    <>
      {showRun && (
        <button type="button" className={css.run} onClick={() => useShell.getState().setLayer("modereview")}>
          {run.state === "interrupted" ? "Mode switch interrupted" : "Switching mode"} · {run.at} of {run.items.length} · View
        </button>
      )}
      {privacy && (
        <div role="status" aria-label="Meeting privacy" className={css.privacy}>
          <strong className={css.nowrap}>{name ? `${name} mode` : "Privacy"}{hid ? " · notification previews hidden" : ""}</strong>
          <span className={css.sub}>{presenting ? `${presenting.layout} layout active${presenting.hidden.length ? ` · minimised: ${presenting.hidden.join(", ")}` : ""}` : "Banners show app names only"}</span>
          <button type="button" className={css.dark} onClick={() => { m().select(m().active ?? m().list[0].id); useShell.getState().open("modes"); }}>Review mode</button>
          {hid && <button type="button" className={css.light} onClick={() => m().present(false)}>Show previews</button>}
        </div>
      )}
    </>
  );
}
