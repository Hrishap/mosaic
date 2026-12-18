"use client";

// Source: design/source/RoomConflict.dc.html. Each agent's version is a choice; the combined result can be written by hand.
import { useState } from "react";
import { AGENTS } from "../../features/agents/fixtures";
import type { Room, RoomFile } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import css from "./Room.module.css";
import { agentVar } from "./Overview";

const who = (f: RoomFile, tid: string) => { const p = f.props.find((q) => q.tid === tid); return p ? AGENTS[p.agent].name : "the chosen agent"; };

function Pane({ title, sub, lines, base, colour }: { title: string; sub: string; lines: string[] | null; base?: string[] | null; colour?: string }) {
  return (
    <section aria-label={`${title} version`} className={css.pane} style={colour ? agentVar(colour) : undefined}>
      <h3>{title}</h3>
      <p className={css.mu}>{sub}</p>
      <div tabIndex={0} role="region" aria-label={`${title} code`} className={css.code}>
        {(lines ?? ["(file does not exist)"]).map((t, i) => {
          const added = !!base && !!t.trim() && !base.includes(t);
          return <p key={i} data-new={added || undefined}><span>{i + 1}</span><span>{added ? "+" : ""}</span>{t || " "}</p>;
        })}
      </div>
    </section>
  );
}

export function Conflict({ r, f, locked }: { r: Room; f: RoomFile; locked: boolean }) {
  const s = useRooms();
  const start = (f.chosen === "manual" ? f.result : f.props[0].after)?.join("\n") ?? "";
  const [text, setText] = useState<string | null>(null); // null: the editor is closed
  const names = f.props.map((p) => AGENTS[p.agent].name);
  const final = f.state === "rejected" ? `Final result: the file stays as it is on ${r.branch} (rejected).`
    : f.state === "changes" ? "Final result: left out until the changes you asked for are made."
    : f.chosen ? `Final result will use ${f.chosen === "manual" ? "your combined edit" : who(f, f.chosen) + "’s version"}.`
    : "Nothing is chosen. This file blocks the merge until you decide.";
  return (
    <div className={css.conflict}>
      <div className={css.cHead}>
        <p><strong>Conflict: {names.join(" and ")} both changed this file</strong></p>
        <p>{final}</p>
        {!locked && (
          <fieldset className={css.versions}>
            <legend>Version to use</legend>
            {f.props.map((p) => (
              <label key={p.tid}><input type="radio" name={`pick-${f.path}`} checked={f.chosen === p.tid} onChange={() => s.review("pick", f.path, p.tid)} />{AGENTS[p.agent].name}’s version</label>
            ))}
            {f.chosen === "manual" && <label><input type="radio" name={`pick-${f.path}`} checked disabled />Your combined edit</label>}
            <label><input type="radio" name={`pick-${f.path}`} checked={!f.chosen} onChange={() => s.review("pick", f.path, null)} />Leave unresolved</label>
          </fieldset>
        )}
        {!locked && <Button size={32} aria-expanded={text !== null} onClick={() => setText(text === null ? start : null)}>Edit combined result manually</Button>}
      </div>
      {text === null ? (
        <div className={css.panes}>
          <Pane title={names[0]} sub={`modified by ${names[0]}`} lines={f.props[0].after} base={f.base} colour={`var(${AGENTS[f.props[0].agent].tone})`} />
          <Pane title={`Base · ${r.branch}`} sub="The file before either agent changed it." lines={f.base} />
          <Pane title={names[1]} sub={`modified by ${names[1]}`} lines={f.props[1].after} base={f.base} colour={`var(${AGENTS[f.props[1].agent].tone})`} />
        </div>
      ) : (
        <div className={css.manual}>
          <div className={css.row}>
            <span className={css.mu}>Start from</span>
            {f.props.map((p) => <Button key={p.tid} size={32} onClick={() => setText((p.after ?? []).join("\n"))}>{AGENTS[p.agent].name}’s version</Button>)}
          </div>
          <label className={css.field}>Combined result
            <textarea aria-label="Combined result" spellCheck={false} className={css.mono} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className={css.row}>
            <Button size={40} variant="primary" disabled={text === start} onClick={() => { if (s.review("saveManual", f.path, text)) setText(null); }}>Save combined result</Button>
            <span className={css.mu}>{text === start ? "Change the text to save." : "Not saved yet."}</span>
          </div>
        </div>
      )}
      {s.err && <p role="alert" className={css.alert}>{s.err}</p>}
    </div>
  );
}
