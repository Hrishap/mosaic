"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CATEGORIES, LAYOUT_UNDO_NOTE, shown, type Category, type Entry } from "../../features/history/engine";
import { useHistory } from "../../features/history/store";
import { undoEntry } from "../../store/undo";
import { Button } from "../../ui/Button";
import css from "./App.module.css";

const FILTERS = ["All", ...CATEGORIES] as const;
// A reversible sample entry has no undo data, so its recorded `why` would promise an effect that never happens.
const SAMPLE_WHY = "Simulated sample entry: undo only marks it undone. Nothing else changes.";

// State is the badge word and the node shape; colour only reinforces it.
const stateOf = (e: Entry) => (e.undone ? "Undone" : e.can ? "Reversible" : "Final");
const toneOf = (e: Entry) => stateOf(e).toLowerCase();

export default function HistoryApp() {
  const uid = useId();
  const history = useHistory();
  const [filter, setFilter] = useState<Category | "All">("All");
  const [sel, setSel] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const selRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const next = useRef<"undo" | "row" | null>(null); // where focus goes after the confirm box leaves

  const rows = shown(history, filter);
  const cur = rows.find((e) => e.id === sel) ?? rows[0];
  const can = !!cur && cur.can && !cur.undone;
  const confirming = can && confirm === cur.id;
  const open = history.entries.filter((e) => e.can && !e.undone).length;

  useEffect(() => {
    if (!next.current) return;
    (next.current === "undo" ? undoRef : selRef).current?.focus();
    next.current = null;
  });

  const choose = (f: Category | "All", id: string | null) => {
    setFilter(f);
    setSel(id);
    setConfirm(null);
    setError(null);
  };
  const ask = (id: string) => {
    setSel(id);
    setConfirm(id);
    setError(null);
  };
  const keep = () => {
    next.current = "undo";
    setConfirm(null);
  };
  const doUndo = (id: string) => {
    const r = undoEntry(id);
    next.current = r.ok ? "row" : "undo";
    setConfirm(null);
    setError(r.ok ? null : { id, text: r.error });
  };
  // Bound on capture: the Stage's native keydown listener runs before any bubbling React handler.
  const onConfirmKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault(); // the desktop's Esc must not also close the toast or a panel
    keep();
  };

  return (
    <div className={css.root}>
      <div className={css.left}>
        <header className={css.head}>
          <h2 className={css.today}>Today</h2>
          <p className={css.summary}>{history.entries.length} actions · {open} can be undone</p>
          <p className={css.sim}>Simulated: sample actions and your own simulated changes, kept for this session only</p>
          <div role="group" aria-label="Filter by category" className={css.filters}>
            {FILTERS.map((f) => (
              <button key={f} type="button" className={css.filter} aria-pressed={filter === f} onClick={() => choose(f, null)}>{f}</button>
            ))}
          </div>
        </header>
        <div role="group" aria-label="Actions" className={css.list}>
          {rows.map((e) => (
            <button key={e.id} ref={e === cur ? selRef : undefined} type="button" className={css.row} data-state={toneOf(e)} aria-pressed={e === cur} onClick={() => choose(filter, e.id)}>
              <span className={css.time}>{e.time}</span>
              <span className={css.rail} aria-hidden="true"><span className={css.node} /></span>
              <span className={css.text}>
                <span className={css.name}>{e.title}</span>
                <span className={css.detail}>{e.cat} · {e.detail}</span>
              </span>
              <span className={css.badge}>{stateOf(e)}</span>
            </button>
          ))}
          {rows.length === 0 && <p className={css.empty}>No actions in this category today.</p>}
        </div>
      </div>
      <div className={css.side}>
        {cur && (
          <>
            <div>
              <p className={css.id}>{cur.id} · {cur.time}</p>
              <h3 className={css.title}>{cur.title}</h3>
            </div>
            <div className={css.change}>
              <div className={css.before}>
                <p className={css.label}>Before</p>
                <p className={css.value}>{cur.before}</p>
              </div>
              <div className={css.after} data-undone={cur.undone && !!cur.data}>
                <p className={css.label}>{!cur.undone ? "After" : cur.data ? "After (reversed: now as before)" : "After (marked undone; sample, nothing changed)"}</p>
                <p className={css.value}>{cur.after}</p>
              </div>
            </div>
            <div className={css.verdict} data-state={toneOf(cur)}>
              <strong>{cur.undone ? "Undone" : cur.can ? "This can be undone" : "This cannot be undone"}</strong>
              <p>{!cur.undone ? (cur.can && !cur.data ? SAMPLE_WHY : cur.why) : cur.data ? "The earlier state was restored." : "Simulated sample entry: it is marked as undone. Nothing else changed."}</p>
            </div>
            {can && error?.id === cur.id && <p role="alert" className={css.error}><span aria-hidden="true">! </span>{error.text}</p>}
            {can && !confirming && <button ref={undoRef} type="button" className={css.undo} onClick={() => ask(cur.id)}>Undo this action</button>}
            {confirming && (
              <div role="alertdialog" aria-label="Confirm undo" aria-describedby={`${uid}confirm`} className={css.confirm} onKeyDownCapture={onConfirmKey}>
                <strong>Undo now?</strong>
                <p id={`${uid}confirm`}>{!cur.data ? "Simulated sample entry: confirming only marks it undone. Nothing else changes." : cur.data.kind === "fix" ? "Line 18 of pulse.test.ts expects /v1 again." : `This returns to: ${cur.before}${cur.data.kind === "layout" ? `. ${LAYOUT_UNDO_NOTE}` : ""}`}</p>
                <div className={css.actions}>
                  <Button size={32} variant="amber" onClick={() => doUndo(cur.id)}>Confirm undo</Button>
                  <Button size={32} autoFocus onClick={keep}>Keep as is</Button>
                </div>
              </div>
            )}
          </>
        )}
        <p className={css.foot}>History covers actions MOSAIC performs or tracks. Changes made inside other apps are not listed.</p>
      </div>
    </div>
  );
}
