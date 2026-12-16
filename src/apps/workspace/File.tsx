"use client";

// Source: design/source/AgentFile.dc.html.
import { useAgents } from "../../features/agents/store";
import { fileOf, focusOf } from "../../features/agents/view";
import { Button } from "../../ui/Button";
import css from "./Workspace.module.css";

const WORD = { A: "Added", M: "Modified", D: "Deleted" };

export default function File() {
  const q = useAgents(focusOf);
  const chosen = useAgents((s) => (s.focus ? s.file[s.focus] : undefined));
  const text = useAgents((s) => s.opts.text);
  if (!q) return null; // the person's own editor shows instead
  const f = fileOf(q, chosen), c = f.change;
  const rows: [string, string][] = c ? c.diff : f.lines.map((t) => [" ", t]);
  const numbers = rows.map(([mark], i) => (mark === "-" ? "−" : String(rows.slice(0, i + 1).filter((r) => r[0] !== "-").length)));

  return (
    <div className={css.root}>
      <div className={css.bar}>
        <span className={css.chip} data-st={c?.st}>{c ? WORD[c.st] : "Unchanged"}</span>
        <span className={`${css.cut} ${css.grow} ${css.path}`}>{f.path}</span>
        <Button size={32} onClick={() => useAgents.getState().ownEditor()}>Your editor</Button>
      </div>
      <div className={css.pane} data-theme="dark">
        <div className={css.code} role="group" aria-label={`Contents of ${f.path}`} tabIndex={0} style={{ fontSize: text }}>
          {rows.map(([mark, line], i) => (
            <div key={i} className={css.line} data-d={mark}>
              <span className={css.ln}>{numbers[i]}</span>
              {/* the number column shows removals; additions need their own sign */}
              <span className={css.sign}>{mark === "+" ? mark : ""}</span>
              <span>{line}</span>
            </div>
          ))}
        </div>
        <p className={css.legend}>{c ? "Changed lines from this session · sample" : "Read-only sample contents"}</p>
      </div>
    </div>
  );
}
