"use client";

// Source: design/source/AppHub.dc.html. This window renders and dispatches; the rules live in features/agents.
import { useEffect, useRef } from "react";
import { useAgents, type Page } from "../../features/agents/store";
import { useHeldFocus } from "../../ui/useHeldFocus";
import { Add } from "./Add";
import { Detail } from "./Detail";
import { Home } from "./Home";
import css from "./Hub.module.css";
import { Launch } from "./Launch";
import { Prefs } from "./Prefs";
import { Rooms } from "./Rooms";
import { Sessions } from "./Sessions";
import { isOpen } from "../../features/agents/sessions";

const NAV: [Page, string][] = [["home", "Overview"], ["sessions", "Sessions"], ["add", "Add agent"], ["prefs", "Preferences"], ["rooms", "Agent Rooms"]];

export default function HubApp() {
  const page = useAgents((s) => s.page);
  const detail = useAgents((s) => s.detail);
  // The badge counts the requests waiting for the person, or else the open sessions.
  const waiting = useAgents((s) => s.sessions.filter((q) => q.phase === "waiting").length);
  const open = useAgents((s) => s.sessions.filter(isOpen).length);

  // A new page starts at the top, and takes the focus if the button that led there went away.
  const scroller = useRef<HTMLDivElement>(null);
  const view = page === "detail" ? `detail:${detail}` : page;
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    scroller.current!.scrollTop = 0;
    const a = document.activeElement;
    if (!a || a === document.body) scroller.current!.focus({ preventScroll: true });
  }, [view]);
  const onFocus = useHeldFocus(scroller);

  return (
    <div className={css.root} onFocus={onFocus}>
      <div className={css.rail}>
        <nav aria-label="Agent Hub sections" className={css.nav}>
          {[...NAV, ...(page === "launch" ? [["launch", "New session"] as const] : [])].map(([id, name]) => (
            <button key={name} type="button" className={css.navBtn} aria-current={id === page || (id === "home" && page === "detail") ? "page" : undefined} onClick={() => useAgents.getState().show(id)}>
              <span className={css.navName}>{name}</span>
              {id === "sessions" && (waiting || open) > 0 && <span className={css.badge} data-wait={waiting ? "" : undefined}>
                {waiting > 0 && <span aria-hidden="true">!</span>}{waiting || open}<span className={css.sr}>{waiting ? " waiting for approval" : " open"}</span>
              </span>}
            </button>
          ))}
        </nav>
        <p className={css.foot}>Providers own their agents, models and sign-in. MOSAIC manages the desktop and what each session may touch.<br /><br /><strong>Prototype:</strong> every connection and session is simulated.</p>
      </div>
      <div ref={scroller} className={css.scroll} tabIndex={-1} data-hub-scroll="">
        {page === "home" ? <Home /> : page === "add" ? <Add /> : page === "detail" ? <Detail key={detail} /> : page === "prefs" ? <Prefs /> : page === "launch" ? <Launch /> : page === "sessions" ? <Sessions /> : <Rooms />}
      </div>
    </div>
  );
}
