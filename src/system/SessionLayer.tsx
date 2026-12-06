"use client";

import { useSession } from "../features/session/store";
import { Boot } from "./Boot";
import { Login } from "./Login";
import { Setup } from "./Setup";
import css from "./SessionLayer.module.css";

// The screen for any phase but the desktop. Later tasks add setup, sign-in, lock and recovery here.
export function SessionLayer() {
  const phase = useSession((s) => s.phase);
  const leaving = useSession((s) => s.leaving);
  if (phase === "desktop") return null;
  return (
    <div className={css.layer} role="region" aria-label="Startup and sign-in" data-phase={phase} data-testid={`session-${phase}`} data-leaving={leaving || undefined}>
      {phase === "boot" ? <Boot /> : phase === "setup" ? <div className={css.zoom}><Setup /></div> : phase === "login" || phase === "lock" ? <div className={css.zoom}><Login mode={phase} /></div> : null}
    </div>
  );
}
