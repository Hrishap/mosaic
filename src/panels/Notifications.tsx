"use client";

import { useEffect, useRef } from "react";
import { isAsk, sections, unread, live, type Note, type Section, type Type } from "../features/notify/engine";
import { APPS } from "../features/notify/fixtures";
import { useNotify } from "../features/notify/store";
import { formatClock, FICTIONAL_NOW } from "../sim/clock";
import { useShell } from "../store/shell";
import { NotePrefs } from "./NotePrefs";
import { usePanelFocus } from "./focus";
import css from "./Notifications.module.css";

// Port of SysNotify.dc.html. Icon paths and wording are the source's; the type is also printed, so state never rests on colour.
export const ICONS: Record<Type, [string, string]> = {
  info: ["Information", "M2 2H20V20H2ZM9 9V17H13V9ZM9 5V7.500H13V5Z"],
  success: ["Success", "M2 11L6 7L9 10L16 3L20 7L9 18Z"],
  warning: ["Warning", "M11 2L21 20H1ZM9.500 8V14H12.500V8ZM9.500 15.500V18H12.500V15.500Z"],
  error: ["Error", "M2 2H20V14L14 20H2ZM6 8L9 11L6 14L8 16L11 13L14 16L16 14L13 11L16 8L14 6L11 9L8 6Z"],
  approval: ["Approval request", "M3 9H6V6L9 3H13L16 6V9H19V20H3ZM9 9H13V7H9ZM9.500 12V17H12.500V12Z"],
  system: ["System", "M2 2H10V10H2ZM12 2H20V16L16 20H12ZM2 12H10V20H2Z"],
  task: ["Background task", "M2 4H20V7H2ZM2 10H14V13H2ZM2 16H9V19H2ZM14 16L16 14L18 16L21 13V17L18 20Z"],
};
const tone = (n: Note) => (n.resolved ? "mu" : n.priority === "critical" || n.type === "error" ? "red" : isAsk(n) || n.type === "warning" ? "amb" : n.type === "success" ? "mint" : "mu");

export function Notifications() {
  const open = useShell((s) => s.panel === "notify");
  return open ? <Panel /> : null;
}

function Panel() {
  const ref = useRef<HTMLDivElement>(null);
  const n = useNotify();
  const close = () => useShell.getState().setPanel(null);
  usePanelFocus(ref, 'nav[aria-label=Spine] button[aria-label*="unread notifications"]');
  // A button that clears or restores a note unmounts under the keyboard: focus goes back to the panel, never to the page.
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  });
  const clock = formatClock(FICTIONAL_NOW);
  const un = unread(n.list), alive = live(n.list), prefs = n.view === "prefs";
  const snoozed = n.list.filter((x) => x.snooze);
  return (
    <>
      <button type="button" className={css.backdrop} tabIndex={-1} aria-label="Close panel" onClick={close} />
      <div className={css.shadow}>
        <div ref={ref} role="dialog" aria-label="Notification Center" tabIndex={-1} className={css.panel}>
          <header className={css.head}>
            <div className={css.date}>
              <span className={css.day}>27</span>
              <span className={css.dateText}><span className={css.weekday}>Friday</span><span className={css.month}>NOVEMBER 2026 · {clock.hh}:{clock.mm}</span></span>
              <button type="button" className={css.ghost} aria-label="Close Notification Center" onClick={close}>Esc</button>
            </div>
            <div className={css.tools}>
              <strong role="status" className={css.count} data-unread={un > 0 || undefined}>{un ? `${un} unread` : "All read"}</strong>
              {!prefs && <>
                <button type="button" className={css.btn} disabled={!un} onClick={n.readAll}>Mark all read</button>
                <button type="button" className={css.btn} disabled={!alive.length} onClick={n.clearAll}>Clear all</button>
              </>}
              <button type="button" className={css.primary} onClick={() => n.setView(prefs ? "list" : "prefs")}>{prefs ? "Back to list" : "Settings"}</button>
            </div>
          </header>
          {n.focus && (
            <div className={css.strip} data-tone="mint">
              <span><strong>Focus is on</strong><span className={css.stripSub}>Banners held. Presets and duration are in Quick Settings.</span></span>
              <button type="button" className={css.btn} onClick={() => useShell.getState().setPanel("control")}>Focus controls</button>
            </div>
          )}
          {!n.rules.on && (
            <div className={css.strip}><span>Notifications are off. New ones are not collected until you turn them on.</span> <button type="button" className={css.primary} onClick={() => n.setRule({ on: true })}>Turn on</button></div>
          )}
          <div className={css.scroll}>
            {prefs ? <div className={css.pad}><NotePrefs /></div> : (
              <>
                {n.trash.length > 0 && (
                  <div role="status" className={css.trash}><span>{n.trash.length} cleared{n.kept ? " · unanswered approvals were kept" : ""}</span><button type="button" className={css.link} onClick={n.restore}>Restore</button></div>
                )}
                {!alive.length && !snoozed.length && (
                  <div className={css.empty}><div className={css.emptyTitle}>Nothing waiting.</div><div className={css.sub}>New activity from applications, agents and the system appears here.</div></div>
                )}
                {sections(n.list, n.rules.group).map((s) => <Group key={s.key} s={s} />)}
                {snoozed.length > 0 && (
                  <section aria-label="Snoozed" className={css.snoozed}>
                    <strong>Snoozed</strong>
                    {snoozed.map((z) => (
                      <div key={z.id} className={css.zrow}>
                        <span className={css.grow}><span>{z.title}</span><span className={css.sub}>{z.snooze === "moment" ? "Returns in a few seconds" : z.snooze === "hour" ? "Until 15:20 (demo clock)" : "Until tomorrow 09:00"}</span></span>
                        <button type="button" className={css.btn} onClick={() => n.wake(z.id)}>Show now</button>
                      </div>
                    ))}
                  </section>
                )}
              </>
            )}
          </div>
          <footer className={css.foot}><span className={css.grow}>Sample notifications. This prototype has no live system feed.</span><button type="button" className={css.btn} onClick={() => useShell.getState().setPanel("control")}>Quick settings</button></footer>
        </div>
      </div>
    </>
  );
}

function Group({ s }: { s: Section }) {
  const n = useNotify();
  const name = s.app ? APPS[s.app].name : s.name;
  const isOpen = n.open[s.key] === undefined ? !s.closed && !(s.limit && s.items.length > 2) : n.open[s.key];
  const limit = s.closed ? (isOpen ? s.items.length : 0) : s.limit && !isOpen ? s.limit : s.items.length;
  const un = s.items.filter((x) => !x.read).length;
  const more = limit < s.items.length ? `Show ${s.items.length - limit} more from ${name}` : s.limit && isOpen && s.items.length > s.limit ? "Show less" : "";
  return (
    <section aria-label={name}>
      <div className={css.ghead} data-tone={s.tone}>
        {s.app && <span aria-hidden="true" className={css.mark}>{APPS[s.app].mark}</span>}
        <button type="button" className={css.gname} aria-expanded={isOpen} aria-label={`${isOpen ? "Collapse" : "Expand"} ${name} group`} onClick={() => n.group(s.key, !isOpen)}>
          {name} <span className={css.meta}>{s.items.length}{un ? ` · ${un} unread` : ""}</span>
        </button>
        {s.items.some((x) => !isAsk(x)) && <button type="button" className={css.ghost} aria-label={`Clear ${name} group`} onClick={() => n.clearGroup(s.items.map((x) => x.id))}>Clear group</button>}
      </div>
      {s.items.slice(0, limit).map((x) => <Row key={x.id} n={x} />)}
      {more && <button type="button" className={css.more} onClick={() => n.group(s.key, !isOpen)}>{more}</button>}
    </section>
  );
}

function Row({ n: x }: { n: Note }) {
  const n = useNotify();
  const [typeName, icon] = ICONS[x.type];
  const app = APPS[x.app], ex = !!n.exp[x.id], pending = isAsk(x);
  const hide = !n.rules.previews && !ex;
  const meta = [app.name, x.priority === "critical" ? "Critical" : x.priority === "important" ? "Important" : "", x.resolved ? `Answered: ${x.resolved}` : "", x.held ? "Held during Focus" : "", x.read ? "Read" : "Unread"].filter(Boolean).join(" · ");
  return (
    <article data-note={x.id} aria-label={`${app.name}: ${x.title}${x.read ? ", read" : ", unread"}`} className={css.note} data-read={x.read || undefined} data-tone={tone(x)}>
      <svg width="22" height="22" viewBox="0 0 22 22" role="img" aria-label={typeName} className={css.icon}><path d={icon} fill="currentColor" fillRule="evenodd" /></svg>
      <div className={css.grow}>
        <button type="button" className={css.expand} aria-expanded={ex} onClick={() => n.expand(x.id)}>
          <span className={css.line}><span className={css.title}>{hide ? `${app.name} notification` : x.title}</span><span className={css.time}>{x.time}</span></span>
          <span className={css.body}>{hide ? "Preview hidden. Select to read." : x.body}</span>
        </button>
        <div className={css.sub}>{meta}</div>
        {ex && <div className={css.detail}>{x.detail}</div>}
        <div className={css.acts}>
          {x.action && <button type="button" className={css.go} data-ask={pending || undefined} onClick={() => n.go(x.id)}>{x.resolved ? (x.app === "ai" ? "Open history" : "Open Agent Hub") : x.action}</button>}
          {x.canSnooze && <button type="button" className={css.btn} aria-expanded={n.snoozing === x.id} onClick={() => n.askSnooze(x.id)}>Snooze</button>}
          {!pending && <button type="button" className={css.ghost} aria-label={`Dismiss ${x.title}`} onClick={() => n.dismiss(x.id)}>Dismiss</button>}
        </div>
        {n.snoozing === x.id && (
          <div role="group" aria-label="Snooze for" className={css.snz}>
            {([["moment", "In 8 s (demo)"], ["hour", "1 hour"], ["tomorrow", "Tomorrow"]] as const).map(([k, label]) => <button key={k} type="button" className={css.primary} onClick={() => n.snooze(x.id, k)}>{label}</button>)}
          </div>
        )}
      </div>
    </article>
  );
}
