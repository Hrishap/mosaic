"use client";

import { useShell } from "../store/shell";
import { APPS } from "./apps";
import { dropRects } from "./dropRects";
import { SPACES } from "./fixtures";
import css from "./WorkspaceDrop.module.css";

// Pointer only, while one window is being dragged. The keyboard route is "Move to <space>" and "Ask MOSAIC AI about <app>" in the window menu.
export function WorkspaceDrop() {
  const drag = useShell((s) => s.drag);
  const current = useShell((s) => s.current);
  const sets = useShell((s) => s.sets);
  if (!drag || drag.mode !== "move" || drag.ids.length !== 1 || !drag.go) return null;
  const rects = dropRects(current, drag.app);
  const head = `Drop ${APPS[drag.app].name} on a target: move it, or ask MOSAIC AI`;
  return (
    <div role="group" aria-label={head} className={css.host}>
      <div className={css.head} style={{ top: rects[0].y - 36 }}>{head}</div>
      {rects.map(({ id, x, y, w, h }) => (
        <div key={id} className={css.target} data-drop={id} data-over={drag.over === id} style={{ left: x, top: y, width: w, height: h }}>
          <span className={css.bar} style={{ background: `var(${id === "ai" ? "--mint" : SPACES[id].color})` }} aria-hidden="true" />
          <span className={css.text}>
            <span className={css.label}>{id === "ai" ? "Ask MOSAIC AI about it" : `Move to ${SPACES[id].name}`}</span>
            <span className={css.sub}>{id === "ai" ? "Included as read-only context" : `${SPACES[id].num} · ${sets[id].length} open`}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
