"use client";

import { useState } from "react";
import { useProject } from "../../store/project";
import { HISTORY, PROMPT } from "./fixtures";
import { runCommand } from "./runCommand";
import css from "./App.module.css";

// Tone follows the leading glyph, which is always printed, so colour never carries state alone.
const tone = (l: string) =>
  l.startsWith("✓") ? css.ok : l.startsWith("✗") ? css.warn : l.includes("received") ? css.warn : l.startsWith(PROMPT) || l.startsWith("  ") ? css.mu : "";

export default function TerminalApp() {
  const [lines, setLines] = useState<string[]>(HISTORY);
  const [cmd, setCmd] = useState("");

  const submit = () => {
    const { fixed, setRan } = useProject.getState();
    const { out, clear, passed } = runCommand(cmd, fixed);
    if (passed) setRan();
    setCmd("");
    if (!cmd.trim()) return;
    if (clear) return setLines([]);
    setLines((p) => [...p, `${PROMPT} ${cmd.trim()}`, ...out, ""]);
  };

  // The terminal stays dark in both themes (docs/02): its subtree takes the dark tokens.
  return (
    <div className={css.root} data-theme="dark" data-term="">
      <p className={css.label}>Simulated: scripted output, no real shell</p>
      <div className={css.scroll}>
        <div className={css.inner}>
        <div role="log" aria-label="Terminal output" className={css.log}>
          {lines.map((l, i) => (
            <div key={i} className={`${css.line} ${tone(l)}`}>{l || " "}</div>
          ))}
        </div>
        <form className={css.row} onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <span className={css.prompt} aria-hidden="true">{PROMPT}</span>
          {/* Typing must never reach window or shell shortcuts. */}
          <input
            className={css.input}
            aria-label="Terminal command"
            value={cmd}
            autoComplete="off"
            spellCheck={false}
            placeholder="npm test, ls, git status, clear"
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </form>
        </div>
      </div>
    </div>
  );
}
