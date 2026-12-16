"use client";

// Source: design/source/AgentChanges.dc.html.
import { PROJECTS } from "../../features/agents/scripts";
import { useAgents } from "../../features/agents/store";
import { focusOf, totals } from "../../features/agents/view";
import { Button } from "../../ui/Button";
import css from "./Workspace.module.css";

const WORD = { A: "Added", M: "Modified", D: "Deleted" };

export default function Changes() {
  const q = useAgents(focusOf);
  const openChange = useAgents((s) => s.openChange);
  const text = useAgents((s) => s.opts.text);
  if (!q) return null; // the person's own Git client shows instead
  const list = q.changes, n = totals(q);
  const sel = list.find((c) => c.path === openChange) ?? list[0];

  return (
    <div className={css.root}>
      <div className={css.bar}>
        <h2>{list.length} {list.length === 1 ? "change" : "changes"}</h2>
        <span className={css.count} data-st="A">{n.added} added</span>
        <span className={css.count} data-st="M">{n.modified} modified</span>
        <span className={css.count} data-st="D">{n.deleted} deleted</span>
        <span className={css.note}>Sample diff · no file on disk changes</span>
      </div>
      {!sel ? (
        <div className={css.none}>
          <h3>No changes yet</h3>
          <p>Files the agent adds, edits or deletes in {PROJECTS[q.project].name} appear here.</p>
        </div>
      ) : (
        <div className={css.split}>
          <div className={css.list} role="group" aria-label="Changed files">
            {list.map((c) => {
              const parts = c.path.split("/");
              return (
                <button key={c.path} type="button" className={css.change} aria-pressed={c === sel} aria-label={`${WORD[c.st]} ${c.path}`} onClick={() => useAgents.getState().pickChange(c.path)}>
                  <span className={css.badge} data-st={c.st}>{c.st}</span>
                  <span className={css.grow}>
                    <span className={css.cut}><strong>{parts[parts.length - 1]}</strong></span>
                    <span className={`${css.cut} ${css.sub}`}>{WORD[c.st]}{parts.length > 1 ? ` · ${parts.slice(0, -1).join("/")}` : ""}</span>
                  </span>
                  <span className={css.num}>+{c.add} −{c.del}</span>
                </button>
              );
            })}
          </div>
          <div className={css.pane} data-theme="dark">
            <div className={css.paneHead}>
              <span className={`${css.cut} ${css.grow}`}>{sel.path}</span>
              <Button size={32} onClick={() => useAgents.getState().showFile(sel.path)}>Open in editor</Button>
            </div>
            <div className={css.code} role="group" aria-label={`Diff of ${sel.path}`} tabIndex={0} style={{ fontSize: text }}>
              {sel.diff.map(([mark, line], i) => <div key={i} className={css.line} data-d={mark}>{mark} {line}</div>)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
