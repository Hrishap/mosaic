"use client";

import { useEffect, useRef, useState } from "react";
import { useSession } from "../features/session/store";
import { usePreferences } from "../store/preferences";
import { appScheduler } from "../store/shell";
import { Button } from "../ui/Button";
import css from "./Boot.module.css";

const STAGES = ["Checking this computer", "Mounting your files", "Starting desktop services", "Loading workspaces", "Preparing sign-in", "Ready"];

export function Boot() {
  const hold = useSession((s) => s.hold);
  const quick = usePreferences((s) => s.motion === "off");
  const [n, setN] = useState(hold ? 3 : 0);
  const skip = useRef<HTMLButtonElement>(null);
  useEffect(() => skip.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (hold) return;
    const ms = quick ? 220 : 620;
    let id = 0;
    const tick = (i: number) => {
      id = appScheduler.after(ms, () => {
        setN(i + 1);
        if (i + 1 < 5) tick(i + 1);
        else id = appScheduler.after(ms, () => useSession.getState().bootDone());
      });
    };
    tick(0);
    return () => appScheduler.cancel(id);
  }, [hold, quick]);
  return (
    <div className={css.boot}>
      <svg className={css.logo} data-still={quick || undefined} width="152" height="152" viewBox="0 0 32 32" aria-hidden="true">
        <path d="M0 0H19V13H0Z" fill="var(--mint)" />
        <path d="M22 0H32V22H22Z" fill="var(--tx)" />
        <path d="M0 16H10V32H0Z" fill="var(--tx)" />
        <path d="M13 16H19V25H32V32H13Z" fill="var(--mu)" />
        <path d="M13 13H19L13 19Z" fill="var(--amb)" />
      </svg>
      <div className={css.name}>MOSAIC</div>
      <div className={css.bar} role="progressbar" aria-label="Starting MOSAIC" aria-valuemin={0} aria-valuemax={5} aria-valuenow={n}>
        {[0, 1, 2, 3, 4].map((i) => <span key={i} className={css.seg} data-on={i < n || undefined} />)}
      </div>
      <div className={css.stage} role="status">{STAGES[n]}</div>
      <div className={css.foot}>
        <Button size={32} onClick={() => useSession.getState().toPhase("recovery", { reason: "startup" })}>Startup options</Button>
        <span className={css.note}>Prototype startup · simulated</span>
        <Button ref={skip} size={32} onClick={() => useSession.getState().bootDone()}>Skip animation</Button>
      </div>
    </div>
  );
}
