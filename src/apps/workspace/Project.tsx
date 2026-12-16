"use client";

// Source: design/source/AgentExplorer.dc.html.
import { AGENTS } from "../../features/agents/fixtures";
import { PROJECTS } from "../../features/agents/scripts";
import { useAgents } from "../../features/agents/store";
import { fileOf, focusOf, tree } from "../../features/agents/view";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import NoSession from "./NoSession";
import css from "./Workspace.module.css";

const WORD = { A: "added", M: "modified", D: "deleted" };
const indent = (depth: number) => ({ paddingLeft: 14 + depth * 14 });

export default function Project() {
  const q = useAgents(focusOf);
  const chosen = useAgents((s) => (s.focus ? s.file[s.focus] : undefined));
  if (!q) return <NoSession />;
  const P = PROJECTS[q.project], open = fileOf(q, chosen).path;
  // folders first, then the files at the root
  const files = tree(q).sort((a, b) => Number(b.path.includes("/")) - Number(a.path.includes("/")) || a.path.localeCompare(b.path));
  const seen = new Set<string>();

  return (
    <div className={css.root}>
      <div className={css.title}>
        <h2>{P.name}/</h2>
        <p>{P.dir}</p>
        <p>Sample project, simulated</p>
      </div>
      <div className={css.tree} role="group" aria-label="Project files" tabIndex={0}>
        {files.flatMap((f) => {
          const parts = f.path.split("/"), name = parts[parts.length - 1];
          const dirs = parts.slice(0, -1).flatMap((part, i) => {
            const key = parts.slice(0, i + 1).join("/");
            if (seen.has(key)) return [];
            seen.add(key);
            return <div key={`${key}/`} className={css.dir} style={indent(i)}>{part}/</div>;
          });
          return [...dirs,
            <button key={f.path} type="button" className={css.node} aria-pressed={f.path === open} data-read={f.read || undefined}
             
              style={{ ...indent(parts.length - 1), ...(f.read ? { boxShadow: `inset 4px 0 0 var(${AGENTS[q.agent].tone})` } : {}) }}
              onClick={() => useAgents.getState().showFile(f.path)}>
              <span className={css.cut} data-st={f.mark === "D" ? "D" : undefined}>{name}</span>
              <span className={css.mark} data-st={f.mark ?? undefined}>{f.mark}</span>
              {/* Named by its content (WCAG 2.5.3); this spells out the letter and the folder. */}
              <span className={css.srOnly}>{f.mark ? `, ${WORD[f.mark]}` : ""}{f.read ? ", just read" : ""}, {f.path}</span>
            </button>,
          ];
        })}
      </div>
      <div className={css.legend}>
        <p><strong data-st="A">A</strong> added&nbsp; <strong data-st="M">M</strong> modified&nbsp; <strong data-st="D">D</strong> deleted</p>
        <p>▍ marks files the agent has just read.</p>
        <Button size={32} onClick={() => useShell.getState().open("files")}>Open Files</Button>
      </div>
    </div>
  );
}
