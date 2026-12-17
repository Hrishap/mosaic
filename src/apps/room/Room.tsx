"use client";

// Source: design/source/AppRoom.dc.html (header, settings, tabs). The views behind the tabs arrive in Phases 6b and 6c.
import { canStop, filesOf, projectsOf, statusOf } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import hub from "../hub/Hub.module.css";
import css from "./Room.module.css";

const TABS: [id: string, label: string, part: string][] = [
  ["overview", "Overview", "6b"], ["tracks", "Agent tracks", "6b"], ["tasks", "Tasks", "6b"], ["copies", "Working copies", "6b"],
  ["review", "Review", "6c"], ["tests", "Tests", "6c"], ["merge", "Integration", "6c"],
];
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function RoomView() {
  const s = useRooms();
  const r = s.rooms.find((x) => x.id === s.sel);
  if (!r) return null;
  const projects = projectsOf(s.projects);
  const [status, tone] = statusOf(r, filesOf(projects, r));
  const state = (st: string) => r.tasks.filter((t) => t.st === st).length;
  const tab = TABS.find(([id]) => id === s.tab) ?? TABS[0];
  const meta = [count(new Set(r.tasks.map((t) => t.agent)).size, "agent"), count(r.tasks.length, "task"), `${state("working")} working`,
    state("waiting") ? `${state("waiting")} awaiting approval` : "", `${state("done")} completed`, `started ${r.started}`].filter(Boolean).join(" · ");
  return (
    <div className={css.root}>
      <header className={css.header}>
        <button type="button" className={css.back} onClick={s.list}>← Rooms</button>
        <div className={css.grow}>
          <h1 className={css.title}><span className={css.mu}>{projects[r.project].name} /</span> {r.name}</h1>
          <p className={css.meta}><span className={css.mono}>{r.branch}</span> · {meta}</p>
        </div>
        <span role="status" className={hub.chip} data-tone={tone}>{status}</span>
        <Button size={32} aria-expanded={s.settings} onClick={s.toggleSettings}>Room settings</Button>
        {canStop(r) && <Button size={32} onClick={s.stop}>Stop room</Button>}
      </header>
      {s.settings && (
        <div role="group" aria-label="Room settings" className={css.settings}>
          {/* Saved on leaving the field, so a half-typed or refused name never replaces the old one. */}
          <label className={css.field}>Room name<input type="text" defaultValue={r.name} onBlur={(e) => { if (!s.rename(e.target.value)) e.target.value = r.name; }} onKeyDown={(e) => { if (e.key === "Enter" && !s.rename(e.currentTarget.value)) e.currentTarget.value = r.name; }} /></label>
          <Button size={32} onClick={s.remove}>Remove from demo</Button>
          <span className={css.mu}>Removing cannot be undone.</span>
          <p className={css.mu}>{r.objective}</p>
        </div>
      )}
      <nav aria-label="Room views" className={css.tabs}>
        {TABS.map(([id, label]) => <button key={id} type="button" className={css.tab} aria-current={tab[0] === id ? "page" : undefined} onClick={() => s.setTab(id)}>{label}</button>)}
      </nav>
      <div className={css.body}>
        {tab[0] === "overview" && !r.tasks.length
          ? <p className={css.mu}>No tasks yet · {r.objective || "Not planned yet."}</p>
          : <p className={css.mu}>Arrives in Phase {tab[2]}. This prototype is simulated: nothing is running.</p>}
      </div>
    </div>
  );
}
