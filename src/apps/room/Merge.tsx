"use client";

// Source: design/source/RoomMerge.dc.html (gate banner, lists, preview, confirm). Nothing here changes a real repository.
import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import { diffCount, filesOf, gateOf, OPEN_STATES, projectsOf, reviewWord, testsOf, type GateReason, type Room, type RoomFile } from "../../features/rooms/engine";
import { unfinishedOf } from "../../features/rooms/review";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import hub from "../hub/Hub.module.css";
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
  const merged = r.phase === "merged";
  const wasMerged = useRef(merged);
  useEffect(() => { if (wasMerged.current && !merged) status.current?.focus(); wasMerged.current = merged; }, [merged]); // after Undo merge
  const projects = projectsOf(s.projects);
  const files = filesOf(projects, r);
  const tests = testsOf(r, files);
  const gate = gateOf(r, files, tests);
  const m = r.merge;
  const acc = files.filter((f) => f.state === "accepted");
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
  const canPreview = !merged && r.phase !== "closed" && stage !== "merging" && stage !== "preview" && (gate === "ready" || (gate === "tests" && m.ack));
  const unfinished = unfinishedOf(r);
  const fix = () => { if (g[4] === "review" && gate === "conflict") open(files.find((f) => f.state === "conflict")!.path); else s.setTab(g[4]); };

  const readOnly = r.phase === "closed";
  const via = (f: RoomFile) => (f.chosen === "manual" ? "your combined edit" : f.chosen && f.conflict ? `${AGENTS[f.props.find((p) => p.tid === f.chosen)!.agent].name}’s version` : f.props.map((p) => AGENTS[p.agent].name).join(", "));
  const head = projects[r.project].head;
  const copies = r.tasks.map((q) => {
    const mine = files.flatMap((f) => f.props.filter((p) => p.tid === q.id).map((p) => diffCount(f.base, p.after)));
    return { q, add: mine.reduce((a, c) => a + c.add, 0), del: mine.reduce((a, c) => a + c.del, 0) };
  });
  const con: [string, string][] = [[`# plan for ${r.name}`, "mu"], [`snapshot   ${r.branch} @ ${head}   (kept before anything changes)`, stage === "merging" ? "mint" : ""], ["", ""]];
  for (const q of r.tasks) {
    const mine = acc.filter((f) => (f.conflict ? f.chosen === q.id : f.props[0].tid === q.id));
    con.push([`from       ${q.branch}`, "hi"]);
    if (!mine.length) con.push(["  nothing taken", "mu"]);
    for (const f of mine) con.push([`  ${{ A: "add   ", M: "apply ", D: "delete", C: "apply " }[f.st]} ${f.path}   +${f.add} −${f.del}`, "mint"]);
  }
  for (const f of acc.filter((x) => x.chosen === "manual")) con.push(["from       your edit", "hi"], [`  apply  ${f.path}`, "mint"]);
  for (const f of files.filter((x) => x.state !== "accepted")) con.push([`skip       ${f.path}   (${REVIEW_WORD[f.state].toLowerCase()})`, f.state === "rejected" ? "red" : "amb"]);
  con.push(["", ""], [`tests      ${tests.passed} passed · ${tests.failed} failed · ${tests.skipped} skipped`, tests.failed ? "red" : "mint"]);
  if (stage === "failed") con.push(["error      base branch moved; stopped before writing (simulated)", "red"]);
  if (stage === "merging") con.push(["merging…", "mint"]);

  return (
    <div className={css.mgWrap} data-merged={merged || undefined}>
      <div className={css.mgCopies}>
        <h2>Working copies</h2>
        {copies.map(({ q, add, del }) => (
          <button key={q.id} type="button" className={css.mgCopy} style={{ "--agent": `var(${AGENTS[q.agent].tone})` } as CSSProperties} onClick={() => { const first = files.find((f) => f.props.some((p) => p.tid === q.id)); if (first) s.openFile(first.path); s.setTab("review"); }}>
            <span aria-hidden="true" className={css.tsTile}>{AGENTS[q.agent].short}</span>
            <span className={css.grow}><strong>{AGENTS[q.agent].name}</strong><span className={css.mono}>{q.branch}</span></span>
            <span className={css.mono}>+{add}<br />−{del}</span>
          </button>
        ))}
        <div className={css.mgBase}><span className={css.mu}>Base branch</span><strong className={css.mono}>{r.branch} @ {head}</strong></div>
      </div>
      <div className={css.mgCon}>
        <p className={css.mgConHead}><strong>Integration console</strong> <span className={css.mu}>· drawn by MOSAIC, no command runs</span></p>
        <div role="log" aria-label="Integration console" tabIndex={0} className={css.mgLog}>
          {con.map(([line, tone], i) => <div key={i} data-tone={tone || undefined}>{line || " "}</div>)}
        </div>
      </div>
      <div className={css.mgMain}>
        <div className={css.row}>
          <div className={css.grow}><h2 className={css.tsTitle}>{r.name}</h2><p className={css.mu}>{acc.length} of {files.length} files selected · {reviewWord(r, files, gate)}</p></div>
          <span className={hub.chip} data-tone={merged ? "--mint" : stage === "merging" ? "--mint" : "--mu"}>{merged ? "Merged" : stage === "merging" ? "Merging" : readOnly ? "Closed" : "Open"}</span>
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
                      <span aria-hidden="true">{REVIEW_MARK[f.state]}</span><span className={`${css.grow} ${css.mono}`}>{f.path}</span><span className={css.mu}>{f.state === "accepted" ? via(f) : REVIEW_WORD[f.state]}</span>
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
                <button type="button" role="checkbox" aria-checked={m.ack} disabled={readOnly} className={css.mgCheck} onClick={() => s.review("risk")}>{m.ack ? "☑" : "☐"} I know a test fails and still want to review the merge</button>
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
