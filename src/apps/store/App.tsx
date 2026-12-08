"use client";

// Source: design/source/AppStore.dc.html. This window renders and dispatches; the rules live in features/software.
import { useEffect, useRef } from "react";
import { hasUpdate } from "../../features/software/engine";
import { SOFT_IDS } from "../../features/software/fixtures";
import { useSoftware, type Tab } from "../../features/software/store";
import { Button } from "../../ui/Button";
import { Detail } from "./Detail";
import { CategoryPage, Home, Results } from "./Discover";
import { Library } from "./Library";
import { Permissions } from "./Permissions";
import { Sheet } from "./Sheet";
import { Sources } from "./Sources";
import css from "./Store.module.css";
import { Updates } from "./Updates";

const TABS: [Tab, string][] = [["discover", "Discover"], ["installed", "Installed"], ["updates", "Updates"], ["permissions", "Permissions"], ["sources", "Sources"]];

export default function StoreApp() {
  const s = useSoftware();
  const { tab, app, cat, q, sheet } = s.view;
  const searching = !!q.trim();
  const counts: Partial<Record<Tab, number>> = {
    installed: SOFT_IDS.filter((id) => s.apps[id]).length,
    updates: SOFT_IDS.filter((id) => hasUpdate(s, id)).length,
  };

  // A new page starts at the top, and takes the focus if the button that led there went away.
  const scroller = useRef<HTMLDivElement>(null);
  const page = app ?? (searching ? "results" : `${tab}:${cat ?? ""}`);
  const shown = useRef(page);
  useEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    scroller.current!.scrollTop = 0;
    const a = document.activeElement;
    if (!a || a === document.body) scroller.current!.focus({ preventScroll: true });
  }, [page]);

  // A button that goes away or turns disabled under the keys (cancel, close, a finished update) must not drop focus.
  const held = useRef<Element | null>(null);
  useEffect(() => {
    const el = held.current;
    if (!el || (el.isConnected && !el.matches(":disabled"))) return;
    const a = document.activeElement;
    if (a && a !== document.body && a !== el) return;
    // Focusing raises the window, and a job can end by itself: only the window in front may take it back.
    if (!scroller.current!.closest('[data-active="true"]')) return;
    held.current = null;
    scroller.current!.focus({ preventScroll: true });
  });

  return (
    <div className={css.root} onFocus={(e) => { held.current = e.target; }}>
      <div className={css.frame} inert={!!sheet}>
        <div className={css.head}>
          <nav aria-label="Software Center sections" className={css.tabs}>
            {TABS.map(([id, name]) => (
              <button key={id} type="button" className={css.tab} aria-current={tab === id && !searching ? "true" : undefined} onClick={() => s.show({ tab: id, app: null, q: "", cat: null, sheet: null })}>
                {name}
                {!!counts[id] && <span className={css.count} data-caution={id === "updates" || undefined}>{counts[id]}</span>}
              </button>
            ))}
          </nav>
          <div className={css.search}>
            <input aria-label="Search applications" value={q} placeholder="Search name, task, developer, feature" onChange={(e) => s.show({ q: e.target.value, app: null, sheet: null })} />
            {q && <Button size={32} aria-label="Clear search" onClick={() => s.show({ q: "", status: "any", fcat: null })}>Clear</Button>}
          </div>
        </div>
        <div ref={scroller} data-view="" className={css.scroll} tabIndex={-1}>
          {app ? <Detail key={app} id={app} />
            : searching ? <Results />
            : tab === "discover" ? (cat ? <CategoryPage name={cat} /> : <Home />)
            : tab === "installed" ? <Library />
            : tab === "updates" ? <Updates />
            : tab === "permissions" ? <Permissions />
            : <Sources />}
        </div>
        <div className={css.foot}>
          <span aria-hidden="true" />
          Demo: sample catalog. Nothing is downloaded, installed or removed on your real computer.
        </div>
      </div>
      {sheet && <Sheet key={"id" in sheet ? `${sheet.kind}:${sheet.id}` : sheet.kind} sheet={sheet} />}
    </div>
  );
}
