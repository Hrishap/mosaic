"use client";

import { useState, type KeyboardEvent } from "react";
import { index, searchNote, searchReadable } from "../features/memory/engine";
import { useMemory } from "../features/memory/store";
import { EMPTY_HEADING, KINDS, search, strength, type Kind, type Result } from "../features/search/engine";
import { openResult } from "../features/search/openResult";
import { SPACES } from "../shell/fixtures";
import { focusWindow } from "../shell/Spine";
import { useFiles } from "../store/files";
import { useProject } from "../store/project";
import { useShell } from "../store/shell";
import { Button } from "../ui/Button";
import { Layer } from "./Layer";
import css from "./Search.module.css";

// Source: design/source/LayerSearch.dc.html, laid out in the 880 px panel of docs/03.
const COLOR: Record<Kind, string> = { Code: "--mint", Documents: "--coral", Notes: "--app-notes", Screenshots: "--app-web", Apps: "--app-term", Spaces: "--mint" };
const color = (r: Result) => (r.id === "space-study" ? SPACES.study.color : COLOR[r.kind]);
const SQUARES = [[0, 14], [14, 14], [0, 0], [14, 0]];

// Filled squares against outlined ones: the strength reads without colour, and has a name.
function Strength({ score, label }: { score: number; label: string }) {
  return (
    <svg className={css.strength} width="26" height="26" viewBox="0 0 26 26" role="img" aria-label={label}>
      {SQUARES.map(([x, y], i) => (i < score ? <rect key={i} x={x} y={y} width="12" height="12" fill="currentColor" /> : <rect key={i} x={x + 1} y={y + 1} width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" opacity=".5" />))}
    </svg>
  );
}

// A drawing of the sample screenshot, not a form.
function Screenshot() {
  return (
    <svg className={css.shot} viewBox="0 0 608 390" role="img" aria-label="Screenshot of a sign-in screen design">
      <g data-theme="dark">
        <path d="M54 36H254V354H54Z" fill="var(--spine)" />
        <path d="M82 74H112V94H82ZM116 74H126V108H116ZM82 98H112V108H82Z" fill="var(--mint)" />
      </g>
      <g data-theme="light" fill="var(--tx)" fontSize="12">
        <path d="M254 36H554V354H254Z" fill="var(--win)" />
        <text x="292" y="112" fontSize="26" fontWeight="700">Sign in to DevPulse</text>
        <path d="M292 142H514V176H292ZM292 192H514V226H292Z" fill="var(--win3)" />
        <text x="304" y="164">Work email</text>
        <text x="304" y="214">Password</text>
        <path d="M292 246H514V284H292Z" fill="var(--mint)" />
        <text x="403" y="270" textAnchor="middle" fontSize="14" fontWeight="600" fill="var(--on-mint)">Continue</text>
      </g>
    </svg>
  );
}

// shortcut: Memory keeps sample paths for files the AI moves, so exclusions are matched by id, not path; upgrade when Memory reads the Files tree.
const MEM_ID: Record<string, string> = { f2: "design", f4: "login3", f5: "apinotes", f9: "auth", pulse: "pulse", "pulse-test": "ptest", standup: "standup" };

export function Search() {
  const fs = useFiles((s) => s.fs);
  const fixed = useProject((s) => s.fixed);
  const ran = useProject((s) => s.ran);
  const current = useShell((s) => s.current);
  const snaps = useShell((s) => s.snaps);
  const sets = useShell((s) => s.sets);
  const mem = useMemory();
  const note = searchNote(mem);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("All");
  const [picked, setPicked] = useState<string | null>(null);
  const st = useShell.getState;

  const found = search(query, fs, current, { fixed, ran, snaps, sets, readable: (path, id) => searchReadable(mem, path) && (!MEM_ID[id] || index(mem).some((f) => f.id === MEM_ID[id])) });
  const of = (k: (typeof KINDS)[number]) => found.filter((r) => k === "All" || r.kind === k);
  const shown = of(kind);
  const sel = shown.find((r) => r.id === picked) ?? shown[0];
  const hasQuery = query.trim() !== "";
  const close = () => st().setLayer(null);

  // The results are one Tab stop, so Tab goes from the chosen result straight to its preview.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("button"));
    const at = rows.indexOf(e.target as HTMLElement);
    const to = ({ ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
  };

  return (
    <Layer label="Universal search" variant="panel" onClose={close}>
      <div className={css.head}>
        <svg width="32" height="32" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3H16V16H3ZM6 6V13H13V6ZM15 17L17 15L22 20L20 22Z" fill="var(--mintx)" fillRule="evenodd" /></svg>
        <input
          className={css.field}
          type="text"
          aria-label="Search files, apps, notes, screenshots and workspaces"
          placeholder="Find anything: try login, pulse, thesis"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPicked(null);
          }}
        />
        <Button size={32} onClick={close}>Close · Esc</Button>
      </div>
      <div role="group" aria-label="Kinds" className={css.kinds}>
        {KINDS.map((k) => (
          <button key={k} type="button" className={css.kind} aria-pressed={k === kind} onClick={() => (setKind(k), setPicked(null))}>
            {k} <span className={css.count}>{of(k).length}</span>
          </button>
        ))}
      </div>
      <div className={css.body}>
        <div className={css.list}>
          {note && <p role="alert" className={css.note}>{note}</p>}
          <p role="status" className={css.heading}>{hasQuery ? `${shown.length} result${shown.length === 1 ? "" : "s"}` : EMPTY_HEADING}</p>
          <div role="group" aria-label="Results" onKeyDown={onKeyDown}>
            {shown.map((r) => (
              <button
                key={r.id}
                type="button"
                className={css.row}
                aria-pressed={r === sel}
                tabIndex={r === sel ? 0 : -1}
                onFocus={() => setPicked(r.id)}
                onClick={() => setPicked(r.id)}
                onDoubleClick={() => openResult(r.target)}
              >
                <svg width="26" height="31" viewBox="0 0 48 56" aria-hidden="true" className={css.mark}><path d="M0 0H34L48 14V56H0Z" fill={`var(${color(r)})`} /></svg>
                <span className={css.what}>
                  <span className={css.name}>{r.name}</span>{" "}
                  <span className={css.path}>{r.path}</span>
                </span>
                <Strength score={r.score} label={strength(r.score, hasQuery)} />
              </button>
            ))}
          </div>
          {!sel && (
            <div className={css.empty}>
              <p className={css.emptyTitle}>Nothing found</p>
              <p>Try fewer words or another kind. Folders you have not granted are not searched.</p>
            </div>
          )}
        </div>
        {sel && (
          <section aria-label="Preview" className={css.preview}>
            <div role="group" aria-label="Preview details" tabIndex={0} className={css.details}>
              {sel.preview.type === "image" ? (
                <Screenshot />
              ) : (
                <div className={sel.preview.type === "code" ? css.code : css.paper} data-theme={sel.preview.type === "code" ? "dark" : "light"}>{sel.preview.body}</div>
              )}
              <h2 className={css.title}>{sel.name}</h2>
              <dl className={css.facts}>
                <dt>Source</dt><dd className={css.source}>{sel.path}</dd>
                <dt>Match</dt><dd>{strength(sel.score, hasQuery)}</dd>
                <dt>Why</dt><dd>{sel.why}</dd>
                <dt>Context</dt><dd>{sel.context}</dd>
              </dl>
            </div>
            <div className={css.actions}>
              <Button variant="primary" onClick={() => openResult(sel.target)}>Open</Button>
              {sel.nodeId && <Button onClick={() => openResult({ reveal: sel.nodeId! })}>Show in Files</Button>}
            </div>
          </section>
        )}
      </div>
      <div className={css.foot}>
        <p>Simulated: searches sample data only. Nothing leaves this computer.</p>
        <Button size={32} onClick={() => { mem.show({ section: "search", mode: "find", q: query, sel: null }); focusWindow("memory"); }}>Search in Memory with filters</Button>
      </div>
    </Layer>
  );
}
