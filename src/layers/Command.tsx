"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { TaskId } from "../features/ai/plans";
import { useAgents } from "../features/agents/store";
import { chipsOf, rows, useAI } from "../features/ai/store";
import { details, summary } from "../features/ai/summary";
import { useProject } from "../store/project";
import { useHistory } from "../features/history/store";
import { aiBlind, APPS } from "../shell/apps";
import { SPACES } from "../shell/fixtures";
import { focusWindow } from "../shell/Spine";
import { usePreferences } from "../store/preferences";
import { useShell } from "../store/shell";
import { useRooms } from "../features/rooms/store";
import { Button } from "../ui/Button";
import { Layer } from "./Layer";
import css from "./Command.module.css";

// Source: design/source/LayerCommand.dc.html, laid out in the 880 px panel of docs/03.
const SUGGESTIONS: { title: string; desc: string; tag: string; d: string; task?: TaskId; layer?: "search" }[] = [
  { title: "Prepare my DevPulse workspace", desc: "Open the failing test, apply the Build layout, run tests", tag: "Asks before changes", d: "M3 3H14V21H3ZM16 3H21V11H16ZM16 13H21V21H16Z", task: "prepare" },
  { title: "Start an Agent Room for DevPulse", desc: "Give separate tasks to coding agents, each in its own worktree", tag: "Third-party agents", d: "M3 4H21V9H3ZM9 11H21V15H9ZM3 17H15V21H3Z" },
  { title: "Organize my Downloads folder", desc: "Preview four moves before any file is touched", tag: "Asks before changes", d: "M3 5H10L13 8H21V20H3Z", task: "organize" },
  { title: "Find the login screen screenshot", desc: "Search names and text inside images", tag: "Read only", d: "M3 3H16V16H3ZM15 17L17 15L22 20L20 22Z", layer: "search" },
];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function Command() {
  const s = useAI();
  const history = useHistory();
  const fixed = useProject((x) => x.fixed);
  const current = useShell((x) => x.current);
  const wins = useShell((x) => x.sets[x.current]);
  const mode = usePreferences((x) => x.ai);
  useAgents(() => aiBlind("code")); // the chips change when Code starts or stops showing a session file
  const [typed, setTyped] = useState<string | null>(null); // null: show the plan's own request
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const planAt = useRef<HTMLElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const st = useShell.getState;
  const ai = useAI.getState;
  // Closing goes through the shell store, where the AI store watches it and calls interrupt().
  const close = () => st().setLayer(null);

  const plan = s.plan;
  const list = rows(s, history);
  const included = list.filter((r) => r.included);
  const done = list.filter((r) => s.results[r.id]).length;
  const ranAny = done > 0;
  const off = mode === "off";
  const asking = s.asking;
  const reading = s.phase === "reading" || s.phase === "running";
  // The field and Send wait while reading, running, asking, or when the AI is off.
  const busy = reading || off || asking !== null;
  const running = s.phase === "running";
  const awaiting = s.phase === "planned" || (s.phase === "stopped" && !ranAny);
  // A question asked over a finished run must not make it look unfinished while it is being read.
  const finished = !running && ranAny && included.every((r) => s.results[r.id]);
  const ended = s.phase === "done" ? "done" : s.phase === "stopped" && ranAny ? "stopped" : null;
  const result =
    plan && ended
      ? summary(plan.task, ended, list.map((r) => ({ ...r, recorded: history.entries.find((e) => e.id === s.results[r.id]?.entry)?.detail })))
      : null;
  const row = !plan ? null : running ? "running" : awaiting ? "planned" : ended;
  const chips = chipsOf(wins, s.off, s.sent);
  // Only a clean finish glows: a failed step or a refused undo is an error, and neither that nor stopped has a glow.
  const glow = asking || s.phase === "planned" ? "waiting" : s.phase === "stopped" || (s.phase === "done" && (s.refused.length > 0 || list.some((r) => r.state === "Failed"))) ? "idle" : s.phase;
  const changes = included.filter((r) => r.kind === "change");
  const reads = list.filter((r) => r.kind === "read");
  const moving = plan?.task === "organize";

  const note = !plan ? ""
    : running ? `Step ${included.findIndex((r) => r.id === s.current) + 1} of ${included.length}`
    : finished ? `Finished at 14:20${result?.undone ? " · undone" : ""}`
    : ranAny ? "Stopped part way"
    : s.phase === "stopped" ? "Stopped. Nothing was changed."
    : plan.note;

  // A button that vanished or was disabled must not leave focus on body: the new action row takes it, else the field.
  useEffect(() => {
    const a = document.activeElement;
    if (a && a !== document.body && !a.matches(":disabled")) return;
    (foot.current?.querySelector<HTMLElement>("button:not([disabled])") || field.current)?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (asking) body.current?.querySelector<HTMLElement>("[data-refuse]")?.focus({ preventScroll: true });
  }, [asking]);
  // The newest answer, then a new plan, scrolls into view.
  const last = s.thread[s.thread.length - 1];
  useEffect(() => {
    const el = body.current?.querySelector<HTMLElement>("[data-last]");
    if (el) body.current!.scrollTop = el.offsetTop - 8;
  }, [last]);
  useEffect(() => {
    if (planAt.current) body.current!.scrollTop = planAt.current.offsetTop - 8;
  }, [plan]);

  const query = typed ?? (reading || asking ? "" : (plan?.query ?? ""));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !query.trim()) return;
    setTyped("");
    ai().submit(query);
  };
  // A held Enter must not carry on into whichever button takes focus next (Approve, then Stop, then Undo).
  const noRepeat = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  };
  const choose = (task: TaskId) => {
    if (busy) return;
    setTyped("");
    ai().choose(task);
  };
  const openSettings = () => {
    st().openSettings("ai"); // also closes the layer
    focusWindow("settings");
  };
  const cancel = () => {
    setTyped("");
    ai().cancel();
  };

  const step = (r: (typeof list)[number]) => {
    const n = list.indexOf(r) + 1;
    const label = r.included ? "Included" : "Skipped";
    return (
      <li key={r.id} className={css.step} data-kind={r.kind} data-state={r.state}>
        <span className={css.num}>{n}</span>
        <div className={css.what}>
          <p className={css.stepTitle}>{r.title}</p>
          <p className={css.detail}>{r.detail}</p>
          {r.error && <p className={css.error}>{r.error}</p>}
        </div>
        {awaiting && (s.edit || r.kind === "change") && (
          <button type="button" className={css.toggle} aria-pressed={r.included} aria-label={`${label} step ${n}`} onClick={() => ai().toggleStep(r.id)}>
            {label}
          </button>
        )}
        <span className={css.state}>{r.state}</span>
      </li>
    );
  };

  return (
    <Layer label="Ask MOSAIC" variant="panel" ai={glow} onClose={close}>
      <div className={css.root} onKeyDownCapture={noRepeat}>
        <div className={css.top}>
          <form className={css.head} onSubmit={submit}>
            <input
              ref={field}
              className={css.field}
              type="text"
              aria-label="Tell MOSAIC what to do"
              placeholder="Ask a question or describe a change"
              autoComplete="off"
              spellCheck={false}
              // Read only with aria-disabled: a disabled field would drop the focus it holds.
              readOnly={busy}
              aria-disabled={busy}
              value={query}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setTyped(e.target.value)}
            />
            <Button type="submit" variant="primary" disabled={off} aria-disabled={busy}>Send · Enter</Button>
            <Button size={32} onClick={close}>Close · Esc</Button>
          </form>
          <div role="group" aria-label="What MOSAIC can see" className={css.chips}>
            <span className={css.sees}>MOSAIC sees</span>
            {chips.map((c, i) => (
              <button key={c.app} type="button" className={css.chip} aria-pressed={c.on} title={c.sub} onClick={() => ai().toggleChip(c.app)}>
                <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden="true">
                  <path d="M0 0H23L32 9V32H0Z" style={{ fill: `var(${APPS[c.app].color})` }} />
                  <path d={APPS[c.app].glyph} fill="var(--on-mint)" />
                </svg>
                <span className={css.chipName}>{c.name}</span> <span className={css.chipState}>{c.on ? "Included" : "Hidden"}</span>
                {s.phase === "reading" && c.on && (
                  <span className={css.scan} data-scan aria-hidden="true"><span style={{ animationDelay: `${i * 0.3}s` }} /></span>
                )}
              </button>
            ))}
            {!chips.length && <span className={css.muted}>No windows are open in {SPACES[current].name}</span>}
          </div>
          <div className={css.model} data-mode={mode}>
            <p>
              <span className={css.dot} aria-hidden="true" />
              <strong>{off ? "AI is disabled" : mode === "cloud" ? "Cloud model, ask first" : "Local model"}</strong>{" "}
              <span className={css.muted}>{off ? "Turn it on in Settings" : mode === "cloud" ? "Shows you the data before sending" : "Nothing leaves this computer"}</span>
            </p>
            {off ? <Button size={32} onClick={openSettings}>Open Settings</Button> : <p className={css.muted}>Simulated: scripted answers, no model is running.</p>}
          </div>
        </div>

        <div ref={body} className={css.body} role="group" aria-label="Plan and conversation" tabIndex={0}>
          <div role="log" aria-label="Conversation with MOSAIC" aria-live="polite" className={css.thread}>
            {s.thread.map((m, i) =>
              m.you ? (
                <p key={i} className={css.you} data-last={m === last || undefined}>{m.text}</p>
              ) : (
                <div key={i} className={css.ai} data-warn={m.warn || undefined} data-last={m === last || undefined}>
                  <p className={css.said}>{m.text}</p>
                  {m.from.length > 0 && <p className={css.from}>From {m.from.join(" · ")}</p>}
                  {m.offer && <Button size={32} aria-disabled={busy} onClick={() => choose(m.offer!)}>Make a plan to fix it</Button>}
                </div>
              ),
            )}
          </div>
          {asking && (
            <div role="group" aria-label="Send this request?" className={css.ask}>
              <h2 className={css.askTitle}>Send this request?</h2>
              <dl className={css.askData}>
                <dt>To</dt>
                <dd>A cloud model provider. Simulated: none is connected.</dd>
                <dt>Data</dt>
                <dd>
                  <span className={css.askReq}>{asking.text}</span>
                  {chips.filter((c) => c.on).map((c) => <span key={c.app} className={css.askWin}>{c.name}: {c.sub}</span>)}
                  <span className={css.askNote}>Once sent, it cannot be recalled.</span>
                </dd>
              </dl>
              <div className={css.actions}>
                <Button size={46} variant="amber" onClick={() => ai().allowSend()}>Send once</Button>
                <Button data-refuse size={46} onClick={() => ai().refuseSend()}>Do not send</Button>
              </div>
            </div>
          )}
          {s.phase === "reading" && <p role="status" className={css.muted}>Reading what is included</p>}

          {!plan && s.phase === "idle" && (
            <>
              {(off || s.message || !s.thread.length) && <p role="status" className={css.muted}>{off ? "AI is disabled. Search and apps still work." : s.message || "Say it in your own words, or start from what is happening in this space."}</p>}
              {!s.thread.length && !off && (
                <div className={css.suggestions}>
                  {SUGGESTIONS.map((g) => (
                    <button
                      key={g.title}
                      type="button"
                      className={css.suggestion}
                      onClick={() => (g.task ? choose(g.task) : g.layer ? st().setLayer(g.layer) : (st().setLayer(null), useRooms.getState().create("devpulse")))}
                    >
                      <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d={g.d} fill="var(--mintx)" /></svg>
                      <span className={css.what}>
                        <span className={css.sugTitle}>{g.title}</span> <span className={css.sugDesc}>{fixed ? g.desc.replace("failing test", "test") : g.desc}</span>
                      </span>{" "}
                      <span className={css.tag}>{g.tag}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {plan && (
            <section ref={planAt} aria-label="Plan" className={css.plan}>
              <div>
                <h2 className={css.title}>{plan.title}</h2>
                <p role="status" className={css.muted}>{note}</p>
              </div>
              <div className={css.steps}>
                {reads.length > 0 && (
                  <>
                    <p className={css.label}>Reading and opening</p>
                    <ol aria-label="Reading and opening" className={css.list}>{reads.map(step)}</ol>
                  </>
                )}
                <div className={css.gate}>
                  <span className={css.gateTab}>{running ? "Approved" : finished ? "Approved by you" : "Your approval"}</span>
                  <span className={css.gateLine} data-gate-line aria-hidden="true" />
                  <span className={css.gateNote}>Changes below this line</span>
                </div>
                <ol aria-label="Changes below your approval" className={`${css.list} ${css.changes}`}>{list.filter((r) => r.kind === "change").map(step)}</ol>
              </div>
              {s.review && awaiting && (
                <dl className={css.review}>
                  <dt>Reads</dt>
                  <dd>{details(plan.task, included).reads}</dd>
                  <dt>Changes</dt>
                  <dd>{!changes.length ? "None" : moving ? `${changes.length === 1 ? "1 file moves" : `${changes.length} files move`}. None are deleted or overwritten.` : changes.map((r) => r.title).join(". ")}</dd>
                  <dt>Undo</dt>
                  <dd>{details(plan.task, included).undo}</dd>
                  <dt>Leaves this device</dt>
                  <dd>{s.sentOut ? "Your request and the included windows, sent once when you allowed it (simulated)" : "Nothing"}</dd>
                </dl>
              )}
            </section>
          )}
        </div>

        {row && (
          <div ref={foot} className={css.foot}>
            {/* Keyed by row, so one row's button is never silently reused as the next row's. */}
            {row === "planned" && (
              <div key={row} className={css.actions}>
                <Button size={46} variant="amber" disabled={!included.length || asking !== null} onClick={() => ai().approve()}>
                  {!included.length ? "Nothing selected" : moving ? `Approve ${plural(included.length, "move")}` : `Approve and run ${plural(included.length, "step")}`}
                </Button>
                <Button size={46} aria-expanded={s.review} onClick={() => ai().toggleReview()}>{s.review ? "Hide details" : "Review details"}</Button>
                <Button size={46} onClick={() => ai().toggleEdit()}>{s.edit ? "Finish editing" : "Edit steps"}</Button>
                <Button size={46} onClick={cancel}>Cancel</Button>
              </div>
            )}
            {row === "running" && (
              <div key={row} className={css.actions}>
                <div role="progressbar" aria-label="Plan progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * done) / included.length)} className={css.progress}>
                  <div style={{ transform: `scaleX(${done / included.length})` }} />
                </div>
                <Button onClick={() => ai().stop()}>Stop</Button>
              </div>
            )}
            {result && (
              <div key={row} className={css.bar} data-tone={ended}>
                <div role="status">
                  <p className={css.barTitle}>{result.title}</p>
                  <p>{result.body}</p>
                  {s.refused.map((why) => <p key={why}>Not undone: {why}</p>)}
                </div>
                <div className={css.barActions}>
                  {result.undo && <button type="button" className={css.solid} onClick={() => ai().undoRun()}>{result.undo}</button>}
                  <button
                    type="button"
                    className={css.outline}
                    onClick={() => {
                      st().open("ledger"); // also closes the layer
                      focusWindow("ledger");
                    }}
                  >
                    Open Action History
                  </button>
                  {ended === "stopped" ? (
                    <button type="button" className={css.plain} onClick={cancel}>Dismiss</button>
                  ) : (
                    <button type="button" className={css.plain} onClick={close}>Back to desktop</button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </Layer>
  );
}
