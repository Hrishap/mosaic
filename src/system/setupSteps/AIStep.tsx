"use client";

import { AI_MODES, PROVIDERS } from "../../features/session/fixtures";
import { useSession } from "../../features/session/store";
import { usePreferences } from "../../store/preferences";
import css from "../Setup.module.css";

export function AIStep() {
  const ai = usePreferences((s) => s.ai);
  const { provider, aiSkipped } = useSession();
  const st = useSession.getState;
  const list = ai === "local" ? PROVIDERS.local : PROVIDERS.cloud;
  return (
    <>
      <div role="radiogroup" aria-label="How AI works" className={css.stack} style={{ gap: 2 }}>
        {AI_MODES.map((m) => {
          const on = ai === m.id && !aiSkipped;
          return (
            <button key={m.id} type="button" role="radio" aria-checked={on} className={css.card} onClick={() => { st().skipAI(false); usePreferences.getState().set({ ai: m.id }); st().setProvider(null); }}>
              <span className={css.box} aria-hidden="true">{on ? "✓" : ""}</span>
              <span className={css.cardText}><b>{m.name}</b><span>{m.desc}</span><span>{m.leaves}</span></span>
            </button>
          );
        })}
      </div>
      {ai !== "off" && !aiSkipped && (
        <div className={css.group} style={{ marginTop: 24 }}>
          <div>{ai === "local" ? "Preferred local runtime" : "Preferred cloud provider"}</div>
          <div role="group" aria-label="Preferred provider" className={css.providers}>
            {list.map(([id, name, by, state]) => {
              const on = provider === id;
              return (
                <button key={id} type="button" className={css.prov} aria-pressed={on} onClick={() => st().setProvider(on ? null : id)}>
                  <b>{name}</b><span>{by}</span><span>{on ? `Preferred · ${state.toLowerCase()}` : state}</span>
                </button>
              );
            })}
          </div>
          <div className={css.hint}>Nothing is installed or signed in during setup. Connect providers and coding agents later in Agent Hub.</div>
        </div>
      )}
      <div className={css.hint} style={{ marginTop: 16 }}>Folders for future indexing are chosen on the next step, whichever option you pick.</div>
    </>
  );
}
