"use client";

// Source: design/source/RoomCopies.dc.html. A conceptual view: no worktree, branch or commit exists.
import { useState } from "react";
import { filesOf, projectsOf, type Room } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "../hub/AgentTile";
import hub from "../hub/Hub.module.css";
import { Diff } from "./Diff";
import { agentVar } from "./Overview";
import css from "./Room.module.css";
import { count, type TaskView } from "./view";

const KIND = { A: "Added", M: "Modified", D: "Deleted" };

export function Copies({ r, tasks }: { r: Room; tasks: TaskView[] }) {
  const s = useRooms();
  const projects = projectsOf(s.projects), project = projects[r.project];
  const files = filesOf(projects, r);
  const [pick, setPick] = useState<{ tid?: string; path?: string }>({});
  const t = tasks.find((q) => q.id === pick.tid) ?? tasks.find((q) => q.files.length) ?? tasks[0];
  const cur = t && (t.files.find((f) => f.path === pick.path) ?? t.files.find((f) => f.overlap.length) ?? t.files[0]);
  const over = files.filter((f) => f.props.length > 1);
  const paths = t ? [...new Set([...project.tree, ...t.files.map((f) => f.path)])].sort() : [];
  const seen = new Set<string>();
  return (
    <div className={css.split}>
      <div className={css.copyList}>
        <div className={css.baseHead}>
          <div className={css.grow}><p className={css.mu}>Base project</p><p className={css.strong}>{project.name}</p><p className={css.mono}>{project.dir}</p></div>
          <div><p className={css.mono}><strong>{r.branch} @ {project.head}</strong></p><p className={css.mu}>{r.phase === "merged" ? "Merged · pre-merge snapshot kept" : "Unchanged by the agents"}</p></div>
        </div>
        {!!over.length && (
          <div role="status" className={css.alertBar}>
            <span aria-hidden="true" className={css.hatch} />
            <p className={css.grow}><strong>Overlap.</strong> {over.map((f) => `${f.path} is changed by ${f.props.map((p) => tasks.find((q) => q.id === p.tid)!.name).join(" and ")}${f.conflict ? (f.chosen ? " (you have chosen a result)" : " with different content") : ""}.`).join(" ")}</p>
            <Button size={32} variant="amber" onClick={() => s.setTab("review")}>Compare versions</Button>
          </div>
        )}
        <div className={css.tree}>
          {tasks.map((q) => (
            <button key={q.id} type="button" className={css.copyRow} style={agentVar(q.colour)} aria-pressed={q.id === t?.id} aria-label={`${q.name} working copy ${q.branch}`} onClick={() => setPick({ tid: q.id })}>
              <AgentTile id={q.agent} size={30} />
              <span className={css.grow}>
                <strong className={css.mono}>{q.branch}</strong>
                <span>{q.name} · {count(q.files.length, "file")} changed · {count(q.commits, "commit")} · updated {q.mins ? `${q.duration} of work` : "not yet"}</span>
                <span className={css.fileTags}>{q.files.map((f) => <span key={f.path} data-overlap={f.overlap.length ? "" : undefined}>{f.st} {f.path.split("/").pop()}{f.overlap.length ? " ⚠ overlap" : ""}</span>)}</span>
              </span>
              <span className={hub.chip} data-tone={q.tone}>{q.state}</span>
            </button>
          ))}
        </div>
        <p className={css.mu}>A conceptual view. No Git worktree, branch or commit was created; commit counts are sample figures.</p>
      </div>
      <div className={css.copyPane}>
        {!t ? <p className={css.mu}>No working copy to show.</p> : (
          <>
            <p className={css.mono}><strong>{t.dir}/</strong></p>
            <p className={css.mu}>Working copy of {t.name} · based on {r.branch} @ {project.head}</p>
            <div className={css.treeBox} data-theme="dark" tabIndex={0} role="region" aria-label="Files in the working copy">
              {paths.map((path) => {
                const parts = path.split("/"), f = t.files.find((x) => x.path === path);
                const dirs = parts.slice(0, -1).map((name, k) => ({ dir: parts.slice(0, k + 1).join("/"), name, k })).filter((d) => !seen.has(d.dir) && !!seen.add(d.dir));
                return (
                  <div key={path}>
                    {dirs.map((d) => <p key={d.dir} style={{ paddingLeft: 14 + d.k * 16 }}><strong>{d.name}/</strong></p>)}
                    <button type="button" disabled={!f} style={{ paddingLeft: 14 + (parts.length - 1) * 16 }} aria-pressed={f ? cur?.path === path : undefined} aria-label={path + (f ? `, ${KIND[f.st]}` : ", unchanged")} onClick={() => setPick({ tid: t.id, path })}>
                      <span>{parts.at(-1)}</span><strong>{f?.st}</strong>
                    </button>
                  </div>
                );
              })}
            </div>
            {cur ? <Diff from={cur.st === "A" ? null : files.find((x) => x.path === cur.path)?.base} to={cur.after} left="Base" right={t.name} label={cur.path} /> : <p className={css.mu}>This copy matches the base so far.</p>}
          </>
        )}
      </div>
    </div>
  );
}
