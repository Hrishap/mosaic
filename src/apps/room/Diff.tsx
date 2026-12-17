"use client";

// Source: design/source/RoomDiff.dc.html (unified). Added and removed lines carry + and − marks, not colour alone.
import css from "./Room.module.css";
import { diffRows } from "./view";

export function Diff({ from, to, left, right, label }: { from: string[] | null | undefined; to: string[] | null | undefined; left: string; right: string; label: string }) {
  const rows = diffRows(from, to);
  const added = rows.filter((r) => r.mark === "+").length, removed = rows.filter((r) => r.mark === "−").length;
  return (
    <div className={css.diff} data-theme="dark">
      <p className={css.diffHead}><strong>{left} → {right}</strong> <span className={css.mu}>+{added} −{removed}</span></p>
      <div tabIndex={0} role="region" aria-label={`${label} diff, ${added} lines added and ${removed} removed`} className={css.diffBody}>
        <div>
          {rows.map((r, i) => (
            <p key={i} data-mark={r.mark || undefined}><span>{r.a}</span><span>{r.b}</span><span>{r.mark}</span>{r.text || " "}</p>
          ))}
        </div>
      </div>
    </div>
  );
}
