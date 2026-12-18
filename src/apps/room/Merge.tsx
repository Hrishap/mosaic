"use client";

// Source: design/source/RoomMerge.dc.html (gate banner, lists, preview, confirm). Nothing here changes a real repository.
import { useEffect, useRef } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import { filesOf, gateOf, OPEN_STATES, projectsOf, reviewWord, testsOf, type GateReason, type Room } from "../../features/rooms/engine";
import { unfinishedOf } from "../../features/rooms/review";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import css from "./Room.module.css";
import { Summary } from "./Summary";
import { REVIEW_MARK, REVIEW_WORD, WORD } from "./view";

const LISTS = [["Accepted · will be merged", "accepted"], ["Rejected · left out", "rejected"], ["Needs changes · left out", "changes"], ["Conflict unresolved", "conflict"], ["Not reviewed", "none"]] as const;
const KIND = { A: "Added", M: "Changed", D: "Deleted", C: "Changed" } as const;
type Tone = "amb" | "red" | "mint" | "grey";

export function Merge({ r }: { r: Room }) {
  const s = useRooms();
  const heading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const stage = r.merge.stage;
  useEffect(() => { if (stage === "preview") heading.current?.focus(); }, [stage]);
  const was = useRef(stage);
  useEffect(() => { if ((was.current === "merging") && stage !== "merging") status.current?.focus(); was.current = stage; }, [stage]);
  const projects = projectsOf(s.projects);
  const files = filesOf(projects, r);
  const tests = testsOf(r, files);
  const gate = gateOf(r, files, tests);
  const m = r.merge;
  const acc = files.filter((f) => f.state === "accepted");
  const merged = r.phase === "merged";
  const open = (path: string) => { s.openFile(path); s.setTab("review"); };
  const work = r.tasks.filter((t) => OPEN_STATES.includes(t.st)).map((t) => `${AGENTS[t.agent].name} (${WORD[t.st].toLowerCase()})`).join(", ");
  const conflicts = files.filter((f) => f.state === "conflict").map((f) => f.path).join(", ");
  const G: Record<GateReason, [string, string, Tone, string, string]> = {
    working: ["Review incomplete", `Still open: ${work}.`, "amb", "See the lanes", "overview"],
    empty: ["Nothing to merge", "No agent changed a file.", "grey", "See the lanes", "overview"],
    conflict: ["Conflict unresolved", `${conflicts} needs your choice.`, "amb", "Resolve conflict", "review"],
    incomplete: ["Review incomplete", `${files.filter((f) => f.state === "none").length} files are not reviewed.`, "amb", "Continue review", "review"],
    nothing: ["Nothing selected", "Accept at least one file to merge.", "grey", "Continue review", "review"],
    tests: ["Tests failed", `${tests.failed} test fails with this selection.`, "red", "View test results", "tests"],
    ready: ["Ready for merge", `${acc.length} files, all tests pass.`, "mint", "", ""],
  };
  let g: [string, string, Tone, string, string] = G[gate];
  if (stage === "preview") g = ["Merge preview", `Nothing has changed yet. A snapshot will be recorded first: ${r.branch} @ ${projects[r.project].head}.${tests.failed ? ` Warning: ${tests.failed} test fails.` : ""}`, tests.failed ? "amb" : "mint", "", ""];
  if (stage === "merging") g = ["Merging", "Recording the snapshot, then applying accepted files.", "mint", "", ""];
  if (stage === "failed") g = ["Merge failed", "The base branch moved while merging (simulated). Nothing was changed and your decisions are kept. Preview again to retry.", "red", "", ""];
  const canPreview = !merged && stage !== "merging" && stage !== "preview" && (gate === "ready" || (gate === "tests" && m.ack));
  const unfinished = unfinishedOf(r);
  const fix = () => { if (g[4] === "review" && gate === "conflict") open(files.find((f) => f.state === "conflict")!.path); else s.setTab(g[4]); };

  return (
    <div className={css.mgWrap}>
      <div className={css.mgMain}>
        <div className={css.row}>
          <div className={css.grow}><h2 className={css.tsTitle}>{r.name}</h2><p className={css.mu}>{acc.length} of {files.length} files selected · {reviewWord(r, files, gate)}</p></div>
        </div>
        {merged ? <p ref={status} role="status" tabIndex={-1} className={css.mgBanner} data-tone="mint"><strong>Merged (simulated)</strong> Nothing in a real repository changed.</p> : (
          <div role="status" className={css.mgBanner} data-tone={g[2]}>
            <strong>{g[0]}</strong>
            <p ref={status} tabIndex={-1}>{g[1]}</p>
            {!!g[3] && <Button size={32} onClick={fix}>{g[3]}</Button>}
          </div>
        )}
        {merged ? <Summary r={r} files={files} tests={tests} /> : (
          <>
            {stage === "preview" && (
              <section aria-labelledby="mg-prev" className={css.mgPrev}>
                <h3 id="mg-prev" ref={heading} tabIndex={-1}>What will be merged into {r.branch}</h3>
                <ul>
                  {(["Added", "Changed", "Deleted"] as const).map((k) => {
                    const list = acc.filter((f) => KIND[f.st] === k);
                    return <li key={k}><strong>{k} · {list.length}</strong>{list.length > 0 && <span className={css.mono}> {list.map((f) => f.path).join(", ")}</span>}</li>;
                  })}
                </ul>
                {r.phase === "stopped" && unfinished.length > 0 && (
                  <p><strong>Left unfinished:</strong> {unfinished.map((t) => `${AGENTS[t.agent].name} (${WORD[t.st].toLowerCase()})`).join(", ")}. Their saved changes are only merged if you accepted them.</p>
                )}
                <p>A snapshot, <span className={css.mono}>{r.branch} @ {projects[r.project].head}</span>, is recorded first.</p>
              </section>
            )}
            {stage !== "preview" && LISTS.map(([title, k]) => {
              const list = files.filter((f) => f.state === k);
              return list.length > 0 && (
                <div key={k}>
                  <h3 className={css.mgHead}>{title} · {list.length}</h3>
                  {list.map((f) => (
                    <button key={f.path} type="button" className={css.mgFile} aria-label={`Open ${f.path} in review`} onClick={() => open(f.path)}>
                      <span aria-hidden="true">{REVIEW_MARK[f.state]}</span><span className={`${css.grow} ${css.mono}`}>{f.path}</span><span className={css.mu}>{REVIEW_WORD[f.state]}</span>
                    </button>
                  ))}
                </div>
              );
            })}
            <button type="button" className={css.mgTests} data-failed={tests.failed > 0 || undefined} onClick={() => s.setTab("tests")}>
              <span className={css.grow}>Test status</span><strong>{tests.passed} passed · {tests.failed} failed · {tests.skipped} skipped</strong>
            </button>
            <div className={css.mgFoot}>
              {gate === "tests" && stage === "none" && (
                <button type="button" role="checkbox" aria-checked={m.ack} className={css.mgCheck} onClick={() => s.review("risk")}>{m.ack ? "☑" : "☐"} I know a test fails and still want to review the merge</button>
              )}
              {(stage === "none" || stage === "failed") && <Button variant="primary" disabled={!canPreview} onClick={() => s.review("preview")}>Preview merge</Button>}
              {stage === "preview" && (
                <>
                  <p>Once merged, nothing on this screen can take it back. Only Undo merge on the summary can, and everything here is simulated: no repository file or branch changes.</p>
                  <button type="button" role="checkbox" aria-checked={m.ok} className={css.mgCheck} onClick={() => s.review("confirmBox")}>{m.ok ? "☑" : "☐"} I reviewed this summary. Merge these files into {r.branch}.</button>
                  <div className={css.row}>
                    <Button variant="primary" disabled={!m.ok} onClick={() => s.review("merge")}>Confirm simulated merge</Button>
                    <Button onClick={() => s.review("back")}>Keep reviewing</Button>
                  </div>
                  <div className={css.row}>
                    <span className={css.mu}>Demo control:</span>
                    <Button size={32} disabled={!m.ok} onClick={() => s.review("merge", true)}>Merge fails (demo)</Button>
                  </div>
                </>
              )}
              {stage === "merging" && <p role="status"><strong>Merging (simulated)…</strong></p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
