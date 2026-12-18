"use client";

// Source: design/source/AppRoom.dc.html (header, settings, tabs, alert).
import { useState } from "react";
import { useShell } from "../../store/shell";
import { canStop, filesOf, projectsOf, statusOf, testsOf } from "../../features/rooms/engine";
import { useRooms } from "../../features/rooms/store";
import { Button } from "../../ui/Button";
import hub from "../hub/Hub.module.css";
import { Copies } from "./Copies";
import { Detailed, Simple } from "./Overview";
import { Merge } from "./Merge";
import { Review } from "./Review";
import css from "./Room.module.css";
import { Session } from "./Session";
import { Tasks } from "./Tasks";
import { Tests } from "./Tests";
import { Tracks } from "./Tracks";
import { count, taskViews } from "./view";

const TABS: [id: string, label: string][] = [
  ["overview", "Overview"], ["tracks", "Agent tracks"], ["tasks", "Tasks"], ["copies", "Working copies"],
  ["review", "Review"], ["tests", "Tests"], ["merge", "Integration"],
];

export function RoomView() {
  const s = useRooms();
  const [detail, setDetail] = useState(false);
  const r = s.rooms.find((x) => x.id === s.sel);
  if (!r) return null;
  const projects = projectsOf(s.projects);
  const files = filesOf(projects, r);
  const [status, tone] = statusOf(r, files);
  const tasks = taskViews(projects, r);
  const waiting = tasks.filter((t) => t.st === "waiting");
  const unresolved = files.filter((f) => f.state === "conflict").length;
  const open = tasks.find((t) => t.id === s.ses?.tid);
  const badges: Record<string, [n: number, tone: string]> = {
    tasks: [r.tasks.length, "--mu"],
    review: [unresolved || files.filter((f) => f.state === "none").length, unresolved ? "--amb" : "--mu"],
    tests: [files.length ? testsOf(r, files).failed : 0, "--red"],
  };
  const state = (st: string) => r.tasks.filter((t) => t.st === st).length;
  const tab = TABS.find(([id]) => id === s.tab) ?? TABS[0];
  const meta = [count(new Set(r.tasks.map((t) => t.agent)).size, "agent"), count(r.tasks.length, "task"), `${state("working")} working`,
    state("waiting") ? `${state("waiting")} awaiting approval` : "", `${state("done")} completed`,
    state("failed") ? `${state("failed")} failed` : "", status === "Review required" ? "review required" : "", `started ${r.started}`].filter(Boolean).join(" · ");
  return (
    <div className={css.root}>
      <header className={css.header}>
        <button type="button" className={css.back} onClick={s.list}>← Rooms</button>
        <div className={css.grow}>
          <h1 className={css.title}><span className={css.mu}>{projects[r.project].name} /</span> {r.name}</h1>
          <p className={css.meta}><span className={css.mono}>{r.branch}</span> · {meta}</p>
        </div>
        <span role="status" className={hub.chip} data-tone={tone}>{status}</span>
        {r.phase === "running" && !r.live && r.tasks.some((t) => t.st === "working" || t.st === "queued") && <Button size={32} onClick={s.play}>Play sample</Button>}
        <Button size={32} onClick={() => useShell.getState().open("roomrev")}>Pop out review</Button>
        <Button size={32} onClick={() => { useShell.getState().applyPreset("roomdesk"); if (s.tab === "review") s.setTab("overview"); }}>Arrange for review</Button>
        <Button size={32} aria-expanded={s.settings} onClick={s.toggleSettings}>Room settings</Button>
        {canStop(r) && <Button size={32} onClick={s.stop}>Stop room</Button>}
        {r.phase === "stopped" && <Button size={32} onClick={() => s.act("resumeRoom")}>Reopen room</Button>}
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
        {TABS.map(([id, label]) => {
          const [n, badgeTone] = badges[id] ?? [0, ""];
          return (
            <button key={id} type="button" className={css.tab} aria-current={!open && tab[0] === id ? "page" : undefined} onClick={() => s.setTab(id)}>
              {label}{!!n && <> <span className={`${hub.chip} ${css.badge}`} data-tone={badgeTone}>{n}</span></>}
            </button>
          );
        })}
        {!open && tab[0] === "overview" && (
          <div role="group" aria-label="Overview detail" className={css.detail}>
            <button type="button" className={css.seg} aria-pressed={!detail} onClick={() => setDetail(false)}>Simple</button>
            <button type="button" className={css.seg} aria-pressed={detail} onClick={() => setDetail(true)}>Detailed</button>
          </div>
        )}
      </nav>
      {!!waiting.length && !open && tab[0] !== "overview" && (
        <div role="status" className={css.alertBar}>
          <span aria-hidden="true" className={css.hatch} />
          <p className={`${css.grow} ${css.cut}`}><strong>{waiting[0].name} is waiting: {waiting[0].need?.title}{waiting.length > 1 ? ` (+${waiting.length - 1} more)` : ""}</strong> <span className={css.mono}>{waiting[0].need?.target}</span></p>
          <Button size={32} variant="amber" onClick={() => s.ask(r.id, waiting[0].id)}>Review request</Button>
        </div>
      )}
      {s.err && !open && tab[0] !== "review" && <p role="alert" className={css.alert}>{s.err}</p>}
      {s.msg && <p role="status" className={css.msg}>{s.msg}</p>}
      {open ? <Session key={open.id} r={r} t={open} view={s.ses!.view} file={s.ses!.file} />
        : tab[0] === "tracks" ? <div className={css.fill}><Detailed r={r} tasks={tasks} /></div>
        : tab[0] === "tasks" ? <Tasks r={r} tasks={tasks} />
        : tab[0] === "copies" ? <Copies r={r} tasks={tasks} />
        : tab[0] === "review" ? <Review />
        : tab[0] === "tests" ? <Tests r={r} />
        : tab[0] === "merge" ? <Merge r={r} />
        : tab[0] === "overview" && detail ? <Tracks r={r} tasks={tasks} />
        : (
          <div className={css.body}>
            {tab[0] === "overview" ? <Simple r={r} tasks={tasks} detail={() => setDetail(true)} />
              : <p className={css.mu}>Arrives in Phase 6c. This prototype is simulated: nothing is running.</p>}
          </div>
        )}
    </div>
  );
}
