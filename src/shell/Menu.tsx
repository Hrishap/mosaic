"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { useSession } from "../features/session/store";
import { useShell } from "../store/shell";
import { AI_BLIND, APPS } from "./apps";
import { activeApp } from "./engine";
import { focusWindow } from "./Spine";
import { SPACES } from "./fixtures";
import type { MenuState } from "./scenes";
import css from "./Menu.module.css";

const W = 272; // --menu-w
const EDGE = 16; // keeps the 12 px hard shadow inside the stage
type Item = { label: string; key?: string; run: () => void; danger?: boolean } | "sep";

// Where focus returns on close. Set by every opener, so a double-mounted effect (StrictMode) cannot lose it.
let origin: Element | null = null;
let pending = 0;

export function requestMenu(target: Omit<MenuState, "id">) {
  const a = document.activeElement;
  if (a && !a.closest("[role=menu]")) origin = a;
  useShell.getState().openMenu(target);
}

function restoreFocus() {
  const a = document.activeElement;
  if (a && a !== document.body) return; // something else already took focus (a click, an action)
  const ok = origin instanceof HTMLElement && origin.isConnected && !origin.closest("[inert]");
  (ok ? (origin as HTMLElement) : document.querySelector<HTMLElement>("nav[aria-label=Spine] button"))?.focus({ preventScroll: true });
  origin = null;
}

// Stage coordinates in, top-left out. Height follows the source: 62 header + 32 per item + 9 per separator.
export function clampMenu(x: number, y: number, items: number, seps: number) {
  const h = 62 + items * 32 + seps * 9;
  return { x: Math.max(4, Math.min(x, 1440 - W - EDGE)), y: Math.max(4, Math.min(y, 900 - h - EDGE)) };
}

function build(m: MenuState): { title: string; sub: string; items: Item[] } | null {
  const st = useShell.getState();
  const later = (what: string, phase: number) => () =>
    st.say(`Not built yet (Phase ${phase})`, `${what} arrives in Phase ${phase}. This prototype is simulated.`, "neutral");
  const wins = st.sets[st.current];
  const space = SPACES[st.current];
  if (m.kind === "win") {
    const w = wins.find((q) => q.app === m.app);
    if (!w || !m.app) return null;
    const app = m.app;
    const front = activeApp(wins) === app;
    return {
      title: APPS[app].name,
      sub: `Window · ${space.name}`,
      items: [
        ...(front ? [] : [{ label: "Bring to front", run: () => st.focus(app) }]),
        {
          label: "Minimize",
          run() {
            origin = document.querySelector(`[data-spine-app="${app}"]`) ?? origin; // the window will be inert
            st.minimize(app);
          },
        },
        { label: w.max ? "Restore size" : "Maximize", key: "Double-click", run: () => st.toggleMax(app) },
        "sep",
        ...(Object.keys(SPACES) as (keyof typeof SPACES)[])
          .filter((id) => id !== st.current)
          .map((id) => ({ label: `Move to ${SPACES[id].name}`, key: SPACES[id].num, run: () => st.moveWindow(app, id) })),
        ...(AI_BLIND.includes(app) ? [] : [{
          label: `Ask MOSAIC AI about ${APPS[app].name}`,
          run() {
            // The panel returns focus to whatever holds it as it opens, and this menu is about to vanish.
            if (origin instanceof HTMLElement) origin.focus({ preventScroll: true });
            st.askAI(app);
          },
        }]),
        "sep",
        { label: "Close window", danger: true, run: () => st.close(app) },
      ],
    };
  }
  if (m.kind === "spine") {
    return {
      title: "Spine",
      sub: "Icons only",
      items: [
        { label: "Show labels under icons", run: later("Spine labels", 3) },
        "sep",
        { label: "Arrange this space…", run: () => st.setPanel("arrange") },
        { label: "Settings", run() { st.openSettings(); focusWindow("settings"); } },
        "sep",
        { label: "Lock screen", key: "Ctrl Alt L", run: () => useSession.getState().lock() },
        { label: "Sign out", run: () => useSession.getState().signOut("login") },
      ],
    };
  }
  return {
    title: `${space.name} desktop`,
    sub: `Workspace ${space.num}`,
    items: [
      { label: "Arrange this space…", run: () => st.setPanel("arrange") },
      { label: "Show desktop", run: () => wins.forEach((w) => st.minimize(w.app)) },
      { label: `Save a snapshot of ${space.name}`, run: () => st.saveSnapshot(st.current) },
      "sep",
      { label: "Ask MOSAIC AI", key: "Ctrl Space", run: () => st.setLayer("command") },
      { label: "Search", key: "Ctrl K", run: () => st.setLayer("search") },
      { label: "Clipboard history", run: later("Clipboard history", 3) },
      "sep",
      { label: "Wallpaper and appearance…", run() { st.openSettings("appearance"); focusWindow("settings"); } },
    ],
  };
}

export function Menu() {
  const m = useShell((s) => s.menu);
  useShell((s) => s.current); // the content depends on the workspace and its windows
  useShell((s) => s.sets);
  return m ? <MenuBody key={m.id} m={m} /> : null;
}

function MenuBody({ m }: { m: MenuState }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    cancelAnimationFrame(pending);
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    return () => {
      pending = requestAnimationFrame(restoreFocus);
    };
  }, []);
  const view = build(m);
  if (!view) return null;
  const st = useShell.getState();
  const n = view.items.filter((i) => i !== "sep").length;
  const { x, y } = clampMenu(m.x, m.y, n, view.items.length - n);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]"));
    const i = items.indexOf(document.activeElement as HTMLElement);
    const to = (k: number) => {
      e.preventDefault();
      items[(k + items.length) % items.length]?.focus({ preventScroll: true });
    };
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i < 0 ? items.length - 1 : i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(items.length - 1);
    else if (e.key === "Tab") {
      e.preventDefault();
      st.closeMenu();
    } // Esc belongs to keys.ts: one owner
  };
  const away = (e: { preventDefault(): void }) => {
    e.preventDefault();
    st.closeMenu();
  };

  return (
    <>
      <div className={css.scrim} onPointerDown={away} onContextMenu={away} />
      <div className={css.shadow} style={{ left: x, top: y, width: W }}>
        <div ref={ref} role="menu" aria-label={view.title} className={css.menu} onKeyDown={onKeyDown}>
          <div className={css.head}>
            <span className={css.title}>{view.title}</span>
            <span className={css.sub}>{view.sub}</span>
          </div>
          {view.items.map((it, i) =>
            it === "sep" ? (
              <div key={i} role="separator" className={css.sep} />
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={css.item}
                data-danger={it.danger || undefined}
                onClick={() => {
                  st.closeMenu();
                  it.run();
                }}
              >
                <span className={css.label}>{it.label}</span>
                {it.key && <span className={css.key}>{it.key}</span>}
              </button>
            ),
          )}
        </div>
      </div>
    </>
  );
}
