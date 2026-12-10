"use client";

// Source: design/source/HubRooms.dc.html and RoomList.dc.html. Sample rooms only: Rooms are built in Phase 6.
import { ROOMS, type Room } from "../../features/agents/fixtures";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { AgentTile } from "./AgentTile";
import css from "./Hub.module.css";

const roomsLater = () => useShell.getState().say("Not built yet (Phase 6)", "Agent Rooms arrive in Phase 6. This prototype is simulated.", "neutral");

const GROUPS: [string, Room[]][] = [["Active rooms", ROOMS.filter((r) => !r.done)], ["Recently completed", ROOMS.filter((r) => r.done)]];
const FILTERS = ["All", ...GROUPS.map(([title, rows]) => `${title} ${rows.length}`), "Saved rooms 0", "Room history 0"];
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function Rooms() {
  return (
    <div className={css.prefs}>
      <div className={css.page}>
        <div className={css.head}>
          <div className={css.grow}>
            <h1 className={css.h1small}>Agent Rooms</h1>
            <p className={css.intro}>Multiple agents, independent work, one unified review. You make the final decision.</p>
          </div>
          <Button size={46} variant="primary" onClick={roomsLater}>Create new room</Button>
        </div>
        <div className={css.filters}>
          {FILTERS.map((label, i) => <button key={label} type="button" className={css.seg} aria-pressed={i === 0} onClick={roomsLater}>{label}</button>)}
        </div>
        {GROUPS.map(([title, rows]) => (
          <section key={title} aria-label={title}>
            <h2 className={css.roomHead}>{title} <span className={css.mu}>{rows.length}</span></h2>
            <ul>
              {rows.map((r) => {
                const name = `${r.project} — ${r.name}`;
                // Each sample room has one task per agent.
                const n = r.agents.length;
                return (
                  <li key={r.id}>
                    <button type="button" className={css.room} style={{ boxShadow: `inset 4px 0 0 var(${r.tone})` }} onClick={roomsLater}>
                      <span className={css.tiles}>{r.agents.map((id) => <AgentTile key={id} id={id} size={26} />)}</span>
                      <span className={css.grow}>
                        <span className={css.roomName}>{name}</span>
                        <span className={css.roomMeta} title={r.objective}>{count(n, "agent")} · {count(n, "task")} · {r.objective}</span>
                      </span>
                      <span className={css.roomState}>
                        <span className={css.chip} data-tone={r.tone}>{r.status}</span>
                        <span className={css.roomReview}>Review: {r.review}</span>
                      </span>
                      <span className={css.last}>{r.last}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <div className={css.prefFoot}>
        <p className={`${css.mu} ${css.grow}`}>Sample rooms. No agent process, worktree or merge is real.</p>
        <Button size={32} onClick={roomsLater}>Reset room demo data</Button>
      </div>
    </div>
  );
}
