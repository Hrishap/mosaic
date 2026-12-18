"use client";

// Source: design/source/RoomTests.dc.html (summary, rows, note, and the per-agent column).
import type { CSSProperties } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import { filesOf, projectsOf, testsOf, type Room } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import css from "./Room.module.css";

export function Tests({ r }: { r: Room }) {
  const projects = useRooms((s) => s.projects);
  const files = filesOf(projectsOf(projects), r);
  const t = testsOf(r, files);
  const accepted = files.filter((f) => f.state === "accepted").length;
  const failing = t.list.filter((c) => !c.ok);
  // A failing pulse test is fixed in its test file; anything else in the source file.
  const fix = failing[0]?.name.startsWith("pulse") ? "tests/pulse.test.ts" : "src/api/pulse.ts";
  const others = t.passed - t.list.filter((c) => c.ok).length;
  return (
    <div className={css.tsWrap}>
    <div className={css.tsMain}>
      <h2 className={css.tsTitle}>Result for your current selection</h2>
      <p className={css.mu}>{accepted ? `${accepted} accepted ${accepted === 1 ? "file" : "files"} on top of ${r.branch}. It updates as you change decisions.` : `No file accepted yet, so this is ${r.branch} as it is.`}</p>
      <div role="status" className={css.tsSum} data-failed={failing.length > 0 || undefined}>
        {([["passed", t.passed], ["failed", t.failed], ["skipped", t.skipped]] as const).map(([k, n]) => <div key={k}><strong>{n}</strong><span>{k}</span></div>)}
        {t.coverage !== null && (
          <div className={css.tsCov}>
            <p><span>Line coverage</span><strong>{t.coverage}%</strong></p>
            <div aria-hidden="true" className={css.tsBar}><span style={{ width: `${t.coverage}%` }} /></div>
            <small>Sample figure; base branch 61%.</small>
          </div>
        )}
      </div>
      <ul className={css.tsList}>
        {[...t.list].sort((a, b) => Number(a.ok) - Number(b.ok)).map((c) => (
          <li key={c.name} data-ok={c.ok}>
            <span aria-hidden="true" className={css.tsMark}>{c.ok ? "✓" : "✕"}</span>
            <div className={css.grow}>
              <strong className={css.mono}>{c.name}</strong>
              <p className={css.mu}>{c.ok ? "Relevant changes" : "Affected by"}: {c.by}</p>
              {!c.ok && <pre className={css.tsOut}>{c.out}</pre>}
            </div>
            <strong>{c.ok ? "Pass" : "Fail"}</strong>
          </li>
        ))}
      </ul>
      {others > 0 && <p className={css.mu}>Plus {others} other passing tests from the base project, and {t.skipped} skipped.</p>}
      {failing.length > 0 && r.phase !== "merged" && r.phase !== "closed" && (
        <p className={css.tsFix}>
          <strong>A failing test blocks the merge unless you accept the risk.</strong>
          <button type="button" className={css.tsLink} onClick={() => { const s = useRooms.getState(); s.openFile(fix); s.setTab("review"); }}>Go to Review</button>
        </p>
      )}
      <p className={css.mu}>This result is worked out from the selected files; nothing was run. Simulated.</p>
    </div>
    <aside className={css.tsAgents} aria-label="What each agent reported">
      <h2>What each agent reported <span className={css.mu}>· from its own copy</span></h2>
      {r.tasks.map((q) => (
        <section key={q.id} className={css.tsAgent} style={{ "--agent": `var(${AGENTS[q.agent].tone})` } as CSSProperties}>
          <div className={css.row}>
            <span aria-hidden="true" className={css.tsTile}>{AGENTS[q.agent].short}</span>
            <div className={css.grow}>
              <strong>{AGENTS[q.agent].name}</strong>
              <p className={css.mu}>{q.tests ? q.tests.by : q.denied.includes("run npm test") ? "Not run: you denied the command" : q.st === "done" ? "Reported no test result" : "No result yet"}</p>
            </div>
            <strong className={css.mono}>{q.tests ? `${q.tests.passed} ✓  ${q.tests.failed} ✕  ${q.tests.skipped} –` : "—"}</strong>
          </div>
          {q.tests && <pre className={css.tsOut}>{q.tests.out.join("\n")}</pre>}
        </section>
      ))}
    </aside>
    </div>
  );
}
