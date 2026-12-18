"use client";

// Source: design/source/RoomReview.dc.html. Reads the open room from the store so a pop-out window can reuse it.
import { AGENTS } from "../../features/agents/fixtures";
import { filesOf, projectsOf } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { Conflict } from "./Conflict";
import { Diff } from "./Diff";
import css from "./Room.module.css";
import { REVIEW_MARK, REVIEW_WORD, reviewHeadline, reviewProgress, reviewSections, reviewTotals } from "./view";

const KIND = { A: "Added", M: "Modified", D: "Deleted", C: "Conflicting changes" };
const VERDICTS = [["none", "Not reviewed"], ["accepted", "Accepted"], ["rejected", "Rejected"], ["changes", "Needs changes"]] as const;

export function Review() {
  const s = useRooms();
  const r = s.rooms.find((x) => x.id === s.sel);
  if (!r) return null;
  const files = filesOf(projectsOf(s.projects), r);
  if (!files.length) return <div className={css.body}><p className={css.mu}>No agent has changed a file yet.</p></div>;
  const locked = r.phase === "merged" || r.phase === "closed";
  const cur = files.find((f) => f.path === s.file) ?? files.find((f) => f.state === "conflict") ?? files[0];
  const i = files.indexOf(cur);
  const next = () => { const rest = [...files.slice(i + 1), ...files.slice(0, i + 1)]; s.openFile((rest.find((f) => f.state === "none" || f.state === "conflict") ?? rest[0]).path); };
  return (
    <div className={css.split}>
      <div className={css.rvList}>
        <div className={css.rvTop}><p><strong>{reviewHeadline(files)}</strong></p><p className={css.mu}>{reviewTotals(files)}</p></div>
        <div className={css.rvScroll}>
          {reviewSections(files).map((sec) => (
            <div key={sec.title}>
              <h2 className={css.rvHead}>{sec.title}</h2>
              {sec.files.map((f) => (
                <button key={f.path} type="button" className={css.rvFile} aria-pressed={f.path === cur.path} data-state={f.state} onClick={() => s.openFile(f.path)}>
                  <strong className={css.mono}>{f.st}</strong>
                  <span className={css.grow}>
                    <strong className={css.mono}>{f.path}</strong>
                    <span>{f.props.map((p) => AGENTS[p.agent].short).join(" ")} · +{f.add} −{f.del} · {REVIEW_WORD[f.state]}</span>
                  </span>
                  <span aria-hidden="true" className={css.rvMark}>{REVIEW_MARK[f.state]}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className={css.rvFoot}>
          <div aria-hidden="true" className={css.rvBar}>{files.map((f) => <span key={f.path} data-state={f.state} />)}</div>
          <p role="status">{reviewProgress(files)}</p>
          <div className={css.row}>
            <Button size={32} disabled={locked || !files.some((f) => f.state === "none" && !f.conflict)} onClick={() => s.review("acceptRest")}>Accept remaining files without conflicts</Button>
            <Button size={32} onClick={() => s.setTab("tests")}>Tests</Button>
            <Button size={32} onClick={() => s.setTab("merge")}>Integration →</Button>
          </div>
        </div>
      </div>
      <div className={css.rvDetail}>
        <div className={css.rvTop}>
          <h2 className={css.mono}><strong>{cur.path}</strong></h2>
          <p className={css.mu}>{KIND[cur.conflict ? "C" : cur.st as "A"]}{locked ? " · review closed" : ""} · {cur.props.map((p) => `${{ A: "added", M: "modified", D: "deleted" }[p.st]} by ${AGENTS[p.agent].name}`).join(" · ")}</p>
        </div>
        <div className={css.rvMain}>
          {cur.conflict
            ? <Conflict key={cur.path} r={r} f={cur} locked={locked} />
            : <Diff from={cur.base} to={cur.result !== undefined ? cur.result : cur.props[0].after} left={`${r.branch} (original)`} right={AGENTS[cur.props[0].agent].name} label={cur.path} />}
        </div>
        {!cur.conflict && s.err && <p role="alert" className={css.alert}>{s.err}</p>}
        <div role="group" aria-label="Review decision" className={css.rvDecide}>
          <strong>Decision</strong>
          {VERDICTS.map(([k, label]) => <button key={k} type="button" className={css.seg} aria-pressed={cur.state === k} disabled={locked || (cur.conflict && !cur.chosen && k !== "rejected" && k !== "changes")} onClick={() => s.review("verdict", cur.path, k)}>{label}</button>)}
          <span className={css.grow}>{cur.conflict && !cur.chosen ? "Choose a version to accept it." : ""}</span>
          <Button size={32} onClick={next}>Next file →</Button>
        </div>
      </div>
    </div>
  );
}
