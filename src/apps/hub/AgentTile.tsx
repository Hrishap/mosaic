import { AGENTS } from "../../features/agents/fixtures";
import type { AgentId } from "../../features/agents/engine";
import css from "./Hub.module.css";

/** The agent's initials on its own colour. Decorative: the name is always next to it. */
export function AgentTile({ id, size }: { id: AgentId; size: 26 | 30 | 40 | 46 | 56 | 60 }) {
  return (
    <span aria-hidden="true" className={`${css.tile} ${css[`t${size}`]}`} style={{ background: `var(${AGENTS[id].tone})` }}>
      {AGENTS[id].short}
    </span>
  );
}
