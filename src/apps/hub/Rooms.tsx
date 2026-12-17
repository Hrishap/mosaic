"use client";

// Source: design/source/HubRooms.dc.html and RoomList.dc.html. The same list in Agent Hub and in the Agent Rooms window. Nothing here runs.
import { filesOf, gateOf, projectsOf, reviewWord, statusOf, testsOf, type Room } from "../../features/rooms/engine";
import { useRooms, type RoomFilter } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import { AgentTile } from "./AgentTile";
import css from "./Hub.module.css";

const history = (r: Room) => r.phase === "closed" || r.phase === "stopped";
const GROUPS: [RoomFilter, string, (r: Room) => boolean, string][] = [
  ["active", "Active rooms", (r) => r.phase !== "merged" && !history(r), "No active rooms. Create one to put agents to work."],
  ["done", "Recently completed", (r) => r.phase === "merged", "Nothing completed yet."],
  ["saved", "Saved rooms", (r) => r.saved, "Save a room summary to keep it here."],
  ["history", "Room history", history, "Closed and stopped rooms appear here."],
];
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function Rooms() {
  const { rooms, projects, filter, setFilter, open, create, reset } = useRooms();
  const all = projectsOf(projects);
  const groups = GROUPS.map(([id, title, is, empty]) => ({ id, title, empty, rows: rooms.filter(is) }));
  const shown = groups.filter((g) => (filter === "all" ? g.id === "active" || g.rows.length : g.id === filter));
  return (
    <div className={css.prefs}>
      <div className={css.page}>
        <div className={css.head}>
          <div className={css.grow}>
            <h1 className={css.h1small}>Agent Rooms</h1>
            <p className={css.intro}>Multiple agents, independent work, one unified review. You make the final decision.</p>
          </div>
          <Button size={46} variant="primary" onClick={() => create()}>Create new room</Button>
        </div>
        <div className={css.filters}>
          {[["all", "All"] as const, ...groups.map((g) => [g.id, `${g.title} ${g.rows.length}`] as const)].map(([id, label]) => (
            <button key={id} type="button" className={css.seg} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>
        {shown.map((g) => (
          <section key={g.id} aria-label={g.title}>
            <h2 className={css.roomHead}>{g.title} <span className={css.mu}>{g.rows.length}</span></h2>
            {!g.rows.length && <p className={css.note}>{g.empty}</p>}
            <ul>
              {g.rows.map((r) => {
                const files = filesOf(all, r);
                const [status, tone] = statusOf(r, files);
                const agents = new Set(r.tasks.map((t) => t.agent)).size;
                return (
                  <li key={r.id}>
                    <button type="button" className={css.room} style={{ boxShadow: `inset 4px 0 0 var(${tone})` }} onClick={() => open(r.id)}>
                      <span className={css.tiles}>{r.tasks.slice(0, 4).map((t) => <AgentTile key={t.id} id={t.agent} size={26} />)}</span>
                      <span className={css.grow}>
                        <span className={css.roomName}>{all[r.project].name} — {r.name}</span>
                        <span className={css.roomMeta} title={r.objective}>{count(agents, "agent")} · {count(r.tasks.length, "task")}{r.objective && ` · ${r.objective}`}</span>
                      </span>
                      <span className={css.roomState}>
                        <span className={css.chip} data-tone={tone}>{status}</span>
                        <span className={css.roomReview}>Review: {reviewWord(r, files, gateOf(r, files, testsOf(r, files)))}</span>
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
        <p className={`${css.mu} ${css.grow}`}>Sample rooms. No agent process, worktree or merge is real. Reset deletes rooms you made and cannot be undone.</p>
        <Button size={32} onClick={reset}>Reset room demo data</Button>
      </div>
    </div>
  );
}
