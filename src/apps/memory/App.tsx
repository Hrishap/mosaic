"use client";

// Source: design/source/AppMemory.dc.html. This window renders and dispatches; the rules live in features/memory.
import { useEffect, useRef } from "react";
import { summary, type Banner } from "../../features/memory/engine";
import { useMemory, type Ui } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import { CutCorner } from "../../ui/CutCorner";
import { useHeldFocus } from "../../ui/useHeldFocus";
import { Activity } from "./Activity";
import { Context } from "./Context";
import { nav } from "./go";
import css from "./Memory.module.css";
import { Overview } from "./Overview";
import { Privacy } from "./Privacy";
import { Search } from "./Search";
import { Sources } from "./Sources";

const NAV: [Ui["section"], string, string][] = [
  ["overview", "Overview", "M0 0H10V18H0ZM12 0H18V8H12ZM12 10H18V18H12Z"],
  ["sources", "Indexed sources", "M0 2H7L9 4H18V16H0Z"],
  ["search", "Search memory", "M0 0H12V12H0ZM3 3V9H9V3ZM10 13L13 10L18 15L15 18Z"],
  ["context", "Collections and context", "M0 0H7V7H0ZM11 11H18V18H11ZM6 8L8 6L12 10L10 12Z"],
  ["activity", "Indexing activity", "M0 10H4V18H0ZM7 4H11V18H7ZM14 0H18V18H14Z"],
  ["privacy", "Exclusions and privacy", "M9 0L18 4V10L9 18L0 10V4Z"],
];

function fix(act: Banner["act"]) {
  const s = useMemory.getState();
  if (act === "rebuild") s.rebuild();
  else if (act === "fix") s.fix();
  else if (act === "resumeAll") s.resumeAll();
  else if (act === "add") nav("sources", { adding: true });
  else nav("activity");
}

export default function MemoryApp() {
  const s = useMemory();
  const sum = summary(s);
  const { section } = s.ui;
  const counts: Partial<Record<Ui["section"], string | number>> = {
    sources: sum.sources.length,
    context: s.colls.length,
    activity: sum.scanning.length ? `${sum.percent}%` : "",
    privacy: s.excl.length + 8, // and the eight default rules
  };

  const scroller = useRef<HTMLDivElement>(null);
  const onFocus = useHeldFocus(scroller);
  useEffect(() => {
    scroller.current!.scrollTop = 0;
  }, [section]);

  return (
    <div className={css.root} onFocus={onFocus}>
      <div className={css.side}>
        <div className={css.brand}>
          <h2>Memory</h2>
          <div className={css.mono}>local · simulated index</div>
        </div>
        <nav aria-label="Memory sections">
          {NAV.map(([id, name, glyph]) => (
            <button key={id} type="button" className={css.nav} aria-current={section === id ? "page" : undefined} onClick={() => nav(id)}>
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d={glyph} /></svg>
              <span className={css.grow}>{name}</span>
              <span className={css.mono}>{counts[id]}</span>
            </button>
          ))}
        </nav>
        <div className={css.sideFoot}>
          <div className={css.health} data-health={sum.health}>
            <span aria-hidden="true" />
            <span role="status">Index: {sum.health}</span>
          </div>
          <CutCorner size="m" className={css.pledge}>
            <strong>MOSAIC remembers what you allow it to remember.</strong>
            <p>It never secretly monitors everything you do.</p>
          </CutCorner>
        </div>
      </div>
      <div className={css.main}>
        {sum.banner && (
          <div role="alert" className={css.banner} data-tone={sum.banner.tone}>
            <div className={css.grow}>
              <strong>{sum.banner.title}</strong>
              <div className={css.soft}>{sum.banner.body}</div>
            </div>
            <Button size={32} onClick={() => fix(sum.banner!.act)}>{sum.banner.label}</Button>
          </div>
        )}
        <div ref={scroller} className={css.scroll} tabIndex={-1}>
          {section === "overview" ? <Overview />
            : section === "sources" ? <Sources />
            : section === "activity" ? <Activity />
            : section === "privacy" ? <Privacy />
            : section === "search" ? <Search />
            : <Context />}
        </div>
      </div>
    </div>
  );
}
