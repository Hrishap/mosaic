"use client";

// Source: design/source/RoomSummary.dc.html. The room after a merge: facts, remaining issues, files, tasks, Undo merge.
import { useEffect, useRef, useState } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import type { Room, RoomFile, Tests } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import css from "./Room.module.css";
import { REVIEW_MARK, REVIEW_WORD, WORD } from "./view";

export function Summary({ r, files, tests }: { r: Room; files: RoomFile[]; tests: Tests }) {
  const s = useRooms();
  const [asking, setAsking] = useState(false);
  const undo = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const first = useRef(true);
  // The button that was pressed leaves the page, so focus moves to its replacement.
  useEffect(() => { if (first.current) first.current = false; else (asking ? keep : undo).current?.focus(); }, [asking]);
  const n = (st: string) => files.filter((f) => f.state === st).length;
  const conflicts = files.filter((f) => f.conflict);
  const issues = [
    ...files.filter((f) => f.state !== "accepted").map((f) => `${f.path}: ${REVIEW_WORD[f.state].toLowerCase()}, not integrated.`),
    ...r.tasks.filter((t) => t.st !== "done").map((t) => `${AGENTS[t.agent].name}: task ${WORD[t.st].toLowerCase()}.`),
    ...r.tasks.flatMap((t) => t.denied.map((d) => `${AGENTS[t.agent].name} was not allowed to ${d}.`)),
    ...(tests.failed ? [`${tests.failed} test failing in the final selection.`] : []),
  ];
  const facts: [string, string][] = [
    ["Total agents", String(new Set(r.tasks.map((t) => t.agent)).size)], ["Tasks completed", `${r.tasks.filter((t) => t.st === "done").length} of ${r.tasks.length}`],
    ["Files changed", String(files.length)], ["Files accepted", String(n("accepted"))], ["Files rejected", `${n("rejected")}${n("changes") ? ` · ${n("changes")} need changes` : ""}`],
    ["Conflicts resolved", `${conflicts.filter((f) => f.state === "accepted").length} of ${conflicts.length}`], ["Test results", `${tests.passed} passed · ${tests.failed} failed · ${tests.skipped} skipped`],
    ["Merge state", "Merged (simulated)"], ["Pre-merge snapshot", r.merge.snapshot || "None needed"], ["Started", r.started],
  ];
  return (
    <section aria-label="Room summary" className={css.smWrap}>
      <h3 className={css.smHead}>Room completed · merged into {r.branch} (simulated)</h3>
      <dl className={css.smFacts}>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <h3 className={css.mgHead}>Remaining issues</h3>
      {(issues.length ? issues : ["None recorded."]).map((t, i) => <p key={i} className={css.smIssue}>{t}</p>)}
      <h3 className={css.mgHead}>Files</h3>
      <ul className={css.smList}>{files.map((f) => <li key={f.path}><span aria-hidden="true">{REVIEW_MARK[f.state]}</span><span className={`${css.grow} ${css.mono}`}>{f.path}</span><span className={css.mu}>{f.state === "accepted" ? "Integrated" : REVIEW_WORD[f.state]}</span></li>)}</ul>
      <h3 className={css.mgHead}>Tasks</h3>
      <ul className={css.smList}>{r.tasks.map((t) => <li key={t.id}><strong>{AGENTS[t.agent].name}</strong><span className={css.mu}> · {WORD[t.st]} · {t.last || t.title}</span></li>)}</ul>
      <div className={css.row}>
        <Button size={32} onClick={() => s.setTab("review")}>View final changes</Button>
        <Button size={32} onClick={() => s.setTab("overview")}>View activity timeline</Button>
        <Button size={32} aria-pressed={r.saved} onClick={() => s.review("saveSummary")}>{r.saved ? "Summary saved ✓" : "Save room summary"}</Button>
        {!r.closed && <Button size={32} onClick={() => s.review("closeRoom")}>Close room</Button>}
        {!asking && <Button ref={undo} size={32} onClick={() => setAsking(true)}>Undo merge</Button>}
      </div>
      {asking && (
        <div role="group" aria-label="Confirm undo merge" className={css.smAsk}>
          <p><strong>Undo this merge?</strong> The room goes back to review with every decision kept. Simulated: no repository was changed, so nothing real is taken back.</p>
          <div className={css.row}>
            <Button size={32} variant="danger" onClick={() => s.review("undoMerge")}>Confirm undo merge</Button>
            <Button ref={keep} size={32} onClick={() => setAsking(false)}>Keep merged</Button>
          </div>
        </div>
      )}
      <p className={css.mu}>The merge is simulated: no repository file or branch was changed. Save and close are simulated too. No time savings or productivity figures are estimated.</p>
    </section>
  );
}
