"use client";

import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { PERMS, type Perm } from "../../features/safe/script";
import { OPEN_NAME, useSafe } from "../../features/safe/store";
import { useFiles } from "../../store/files";
import { Button } from "../../ui/Button";
import { pathOf } from "../files/filesEngine";
import css from "./App.module.css";

const WARN: Record<"net" | "files", [string, string]> = {
  net: ["Allow network access?", "The script could send out anything it can read inside this space."],
  files: ["Allow read access to Downloads?", "The script could read your downloaded files. With network on, it could also send them."],
};
const CORNERS = ["M0 0H26V7H7V26H0Z", "M0 0H26V26H19V7H0Z", "M0 0H7V19H26V26H0Z", "M19 0H26V26H0V19H19Z"];

export default function SafeApp() {
  const uid = useId();
  const s = useSafe();
  const fs = useFiles((q) => q.fs);
  const root = useRef<HTMLDivElement>(null);
  const asked = useRef<Perm | null>(null);
  const seen = useRef<string | null>(null);
  const ready = s.phase === "ready";
  const stopped = s.phase === "done" && s.stopped;
  const heading = s.phase === "gone" ? "Nothing left inside" : stopped ? "Run stopped" : s.phase === "done" ? "Run finished" : "Run it apart";
  const open = PERMS.filter((p) => s.open[p.id]).map((p) => OPEN_NAME[p.id]);
  const script = fs.nodes.f1;

  // Focus never falls to <body> when the action row changes: the row's first button, or the box that just opened.
  const sig = `${s.phase}|${s.confirm}|${s.ask}`;
  useEffect(() => {
    if (s.ask) asked.current = s.ask;
    const first = seen.current === null;
    const same = seen.current === sig;
    seen.current = sig;
    if (first || same) return; // mounting must not steal focus from whoever opened the window
    const el = root.current;
    const a = document.activeElement;
    const mine = !a || a === document.body || !!el?.closest("[data-app]")?.contains(a); // the window's own tab buttons count too
    if (!mine) return;
    const target = s.ask ? "[data-first=ask]" : s.confirm ? "[data-first=confirm]" : s.phase !== "ready" || !asked.current ? "[data-first=row]" : `[data-perm=${asked.current}]`;
    el?.querySelector<HTMLElement>(target)?.focus();
    if (!s.ask && s.phase === "ready") asked.current = null;
  }, [sig, s.ask, s.confirm, s.phase]);

  // A held Enter must not carry on into whichever button takes focus next.
  const noRepeat = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  };
  // Capture: the Stage's native Esc listener runs before any bubbling React handler. Esc closes only the box.
  const onEsc = (close: () => void) => (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    close();
  };

  const out =
    s.phase === "gone"
      ? [{ t: "Environment discarded. Its files no longer exist.", tone: "idle" }]
      : ready
        ? [{ t: "Nothing has run yet.", tone: "idle" }, { t: "Review the boundary on the left, then run.", tone: "idle" }]
        : s.lines.slice(0, s.shown);

  return (
    <div ref={root} className={css.root} onKeyDownCapture={noRepeat}>
      <div className={css.left}>
        <h2 className={css.heading}>{heading}</h2>
        <p className={css.lede}>A temporary environment for things you do not trust yet. It is separate from your session and removed when you discard it.</p>
        <h3 className={css.boundary}>Boundary</h3>
        {PERMS.map((p) => (
          <div key={p.id} className={css.perm}>
            <div className={css.permText}>
              <div>{p.name}</div>
              <div className={css.desc}>{p.desc}</div>
            </div>
            <button type="button" role="switch" aria-checked={s.open[p.id]} aria-label={p.name} data-perm={p.id} className={css.sw} disabled={!ready} onClick={() => s.flip(p.id)}>
              {s.open[p.id] ? "Allowed" : "Blocked"}
            </button>
          </div>
        ))}
        {s.ask && ready && (
          <div role="alertdialog" aria-label="Confirm wider access" aria-describedby={`${uid}ask`} className={css.warn} onKeyDownCapture={onEsc(s.deny)}>
            <strong>{WARN[s.ask][0]}</strong>
            <p id={`${uid}ask`}>{WARN[s.ask][1]}</p>
            <div className={css.actions}>
              <Button size={32} variant="amber" onClick={s.allow}>Allow for this run</Button>
              <Button size={32} data-first="ask" autoFocus onClick={s.deny}>Keep blocked</Button>
            </div>
          </div>
        )}
        <p className={css.note}>This prototype assumes a container. A container shares the system kernel and is a weaker boundary than a virtual machine. Do not rely on it for known malware.</p>
      </div>
      <div className={css.right}>
        <div className={css.card}>
          <svg width="40" height="48" viewBox="0 0 48 56" aria-hidden="true" className={css.fileMark}>
            <path d="M0 0H34L48 14V56H0Z" fill="var(--amb)" />
            <path d="M10 26L22 35L10 44V38L14 35L10 32ZM24 40H38V45H24Z" fill="var(--hit)" />
          </svg>
          <div className={css.cardText}>
            <div className={css.fileName}>{script.name}</div>
            <div className={css.filePath}>{pathOf(fs, script.id)} · {script.size} · unsigned · copied in, original untouched</div>
            <div className={css.sim}>Simulated: no script runs and nothing is really isolated or sent.</div>
          </div>
        </div>
        <div className={css.stage}>
          {CORNERS.map((d, i) => (
            <svg key={i} width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" className={css.corner} data-at={i}><path d={d} fill="var(--amb)" /></svg>
          ))}
          <div className={css.out} data-theme="dark" role="log" aria-label="Script output" tabIndex={0}>
            {out.map((l, i) => (
              <div key={i} className={css.line} data-tone={l.tone}>{l.t}</div>
            ))}
          </div>
        </div>
        {s.error && <p role="alert" className={css.error}><span aria-hidden="true">! </span>{s.error}</p>}
        {ready && (
          <div className={css.row}>
            <Button size={46} variant="amber" data-first="row" onClick={s.run}>Run inside Safe Space</Button>
            <span className={css.muted}>{open.length ? `Open: ${open.join(", ")}` : "Everything is blocked"}</span>
            <span className={css.muted}>A run cannot be taken back. Discard removes what it made.</span>
          </div>
        )}
        {s.phase === "running" && (
          <div className={css.row}>
            <Button size={46} data-first="row" onClick={s.stop}>Stop</Button>
            <span role="status" className={css.running}>Running in isolation…</span>
          </div>
        )}
        {s.phase === "done" && !s.confirm && (
          <div className={css.row}>
            <Button size={46} data-first="row" onClick={s.keep}>Keep environment</Button>
            <Button size={46} variant="amber" onClick={s.askDiscard}>Discard…</Button>
            <span role="status" className={css.muted}>{s.kept ? "Kept until you discard it" : "Choose what happens to this environment"}</span>
          </div>
        )}
        {s.phase === "done" && s.confirm && (
          <div role="alertdialog" aria-label="Confirm discard" aria-describedby={`${uid}discard`} className={css.confirm} onKeyDownCapture={onEsc(s.cancelDiscard)}>
            <div id={`${uid}discard`} className={css.confirmText}>
              <strong>Discard this environment?</strong>
              <br />
              Everything created inside is permanently deleted. Your own files are not affected.
            </div>
            <Button size={32} variant="danger" onClick={s.discard}>Discard</Button>
            <Button size={32} data-first="confirm" autoFocus onClick={s.cancelDiscard}>Cancel</Button>
          </div>
        )}
        {s.phase === "gone" && (
          <div className={css.row}>
            <Button size={46} data-first="row" onClick={s.reset}>New Safe Space</Button>
            <span className={css.muted}>Recorded in Action History.</span>
          </div>
        )}
      </div>
    </div>
  );
}
