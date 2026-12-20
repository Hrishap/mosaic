"use client";

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useAgents } from "../features/agents/store";
import { roomSubtitle, useRooms } from "../features/rooms/store";
import { subtitleOf } from "../features/agents/view";
import { useShell } from "../store/shell";
import { APPS } from "./apps";
import { activeApp, MAX_FRAME, tabWidth } from "./engine";
import type { SpaceId } from "./fixtures";
import { SnapPreview } from "./SnapPreview";
import { useStageExtra, useStageRect, useStageScale } from "./Stage";
import type { AppId } from "./types";
import { WorkspaceDrop } from "./WorkspaceDrop";
import css from "./Window.module.css";

const STEP = 16;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

// CSS animations are already off under reduce motion, so no animationend would ever fire: skip the wait.
function release() {
  const p = live;
  live = null;
  if (p?.el.hasPointerCapture(p.id)) p.el.releasePointerCapture(p.id);
}

const reducedMotion = () =>
  document.documentElement.dataset.motion === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// One drag exists at a time (the store refuses a second), so one module-level capture record serves every window.
let live: { id: number; el: HTMLElement } | null = null;

const SpaceContext = createContext<SpaceId>("dev");
// The workspace holding the window an app body is drawn in; it changes when the window is moved.
export const useWindowSpace = () => useContext(SpaceContext);

// The layer is the tabpanel the workspace tabs control.
export function WindowLayer({ id, labelledBy, children }: { id?: string; labelledBy?: string; children: ReactNode }) {
  return (
    <div className={css.layer} id={id} role={id ? "tabpanel" : undefined} aria-labelledby={labelledBy}>
      {children}
      <SnapPreview />
      <WorkspaceDrop />
    </div>
  );
}

// One node per window uid, mounted for as long as the window exists, also across a move; other workspaces' windows are only hidden.
export function Window({ space, app, children }: { space: SpaceId; app: AppId; children?: ReactNode }) {
  const win = useShell((s) => s.sets[space].find((w) => w.app === app));
  const shown = useShell((s) => s.current === space);
  const active = useShell((s) => activeApp(s.sets[space]) === app);
  const dragging = useShell((s) => s.drag !== null);
  const isDragged = useShell((s) => s.current === space && s.drag?.app === app);
  const agentTitle = useAgents((s) => subtitleOf(s, app));
  const roomTitle = useRooms((s) => (app === "room" ? roomSubtitle(s) : null));
  const subtitle = roomTitle ?? agentTitle;
  const scale = useStageScale();
  const extra = useStageExtra();
  const getRect = useStageRect();
  const [leave, setLeave] = useState<"min" | "close" | null>(null);
  const done = useRef(false);
  // A minimized window is inert, so focus would fall to body: hand it to its Spine button instead.
  const minimizeToSpine = () => {
    const a = document.activeElement;
    // After a workspace switch the Spine shows another set of apps, so focus is left alone.
    const held = useShell.getState().current === space && (!a || a === document.body || !!a.closest(`[data-testid="win-${app}"]`));
    useShell.getState().minimize(app, space);
    if (held) document.querySelector<HTMLElement>(`[data-spine-app="${app}"]`)?.focus();
  };
  const finish = (kind: "min" | "close") => {
    if (done.current) return; // animationend and the timer race: only the first completes
    done.current = true;
    setLeave(null);
    if (kind === "min") minimizeToSpine();
    else useShell.getState().close(app, space);
  };

  // Fallback if animationend never comes (background tab, hidden ancestor, animation overridden): close duration + 100 ms.
  // Anything that touches this window first (reopening it, above all) wins over the pending minimize or close.
  useEffect(() => {
    if (!leave) return;
    done.current = false;
    const find = (s: ReturnType<typeof useShell.getState>) => s.sets[space].find((w) => w.app === app);
    const from = find(useShell.getState());
    const off = useShell.subscribe((s) => {
      if (done.current || find(s) === from) return;
      done.current = true;
      setLeave(null);
    });
    const t = window.setTimeout(() => finish(leave), 300);
    return () => { off(); window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- finish only reads refs, the store and a stable app id
  }, [leave]);

  // Esc during a drag cancels it: frame restored, no snap.
  useEffect(() => {
    if (!isDragged) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      release();
      useShell.getState().cancelDrag();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDragged]);

  if (!win) return null;
  const { name, color, glyph, title } = APPS[app];
  const st = useShell.getState;
  const g = win.max ? { ...MAX_FRAME, w: MAX_FRAME.w + extra } : win;
  const tabW = tabWidth(g.w);
  const linked = win.group !== null;
  const sub = (linked ? "Linked · " : "") + (subtitle ?? title); // the accessible name must contain the visible text

  const begin = (mode: "move" | "e" | "s" | "se") => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary || st().drag) return;
    if (mode === "move" && (e.target as Element).closest("[data-ctl]")) return;
    const r = getRect();
    st().startDrag(app, mode, { x: e.clientX, y: e.clientY, rl: r.left, rt: r.top }, scale);
    if (st().drag?.app !== app) return; // e.g. a maximized window only takes focus
    e.currentTarget.setPointerCapture(e.pointerId);
    live = { id: e.pointerId, el: e.currentTarget };
  };
  // Cancel and lost capture never snap or move: they restore the original frame.
  const abort = () => {
    if (!live) return;
    release();
    st().cancelDrag();
  };
  const dragHandlers = {
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (live?.id === e.pointerId) st().moveDrag({ x: e.clientX, y: e.clientY });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (live?.id !== e.pointerId) return;
      const dropped = st().drag?.over;
      release();
      st().endDrag();
      // A window that left took the focus with it. It has no Spine button here any more, so the launcher gets it.
      if (dropped && !st().sets[st().current].some((w) => w.app === app)) document.querySelector<HTMLElement>("[data-launcher]")?.focus({ preventScroll: true });
    },
    onPointerCancel: abort,
    onLostPointerCapture: abort,
  };
  const handle = (mode: "e" | "s" | "se") => ({ onPointerDown: begin(mode), ...dragHandlers });

  const leaveThen = (kind: "min" | "close") => () => {
    if (reducedMotion()) return kind === "min" ? minimizeToSpine() : st().close(app);
    setLeave(kind);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey) return;
    const d = ARROWS[e.key];
    if (d) {
      e.preventDefault();
      if (e.shiftKey) st().nudgeSize(app, d[0] * STEP, d[1] * STEP);
      else st().nudge(app, d[0] * STEP, d[1] * STEP);
    } else if (e.key === "Enter") {
      e.preventDefault();
      st().toggleMax(app);
    }
  };

  const frameStyle: CSSProperties = {
    transform: `translate(${g.x}px, ${g.y}px)`,
    width: g.w,
    height: g.h,
    zIndex: 10 + win.z,
  };
  const grip = linked ? "var(--mint)" : active ? "var(--hi)" : "var(--tab)";

  return (
    <div
      className={css.frame}
      role="group"
      aria-label={name}
      data-app={app}
      data-testid={shown ? `win-${app}` : `away-${space}-${app}`}
      data-min={win.min}
      data-dragging={dragging}
      aria-hidden={win.min ? true : undefined}
      hidden={!shown}
      inert={win.min || !shown}
      style={frameStyle}
      onPointerDownCapture={() => st().focus(app)}
      onFocusCapture={() => st().focus(app)}
    >
      <div
        className={css.motion}
        data-min={win.min}
        data-leave={leave ?? undefined}
        style={{ "--to-spine": `${-g.x}px` } as CSSProperties}
        onAnimationEnd={(e) => {
          if (e.target !== e.currentTarget || !leave) return;
          finish(leave);
        }}
      >
        <div
          className={css.tab}
          data-wintab=""
          data-active={active}
          style={{ width: tabW }}
          onPointerDown={begin("move")}
          onDoubleClick={(e) => {
            if (!(e.target as Element).closest("[data-ctl]")) st().toggleMax(app);
          }}
          {...dragHandlers}
        >
          <button type="button" className={css.title} aria-label={`${name} ${sub} window: use Alt+Arrow keys to move`} onKeyDown={onKeyDown}>
            <svg className={css.tile} width="18" height="18" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M0 0H23L32 9V32H0Z" style={{ fill: `var(${color})` }} />
              <path className={css.glyph} d={glyph} />
            </svg>
            <span className={css.name}>{name}</span>{" "}
            <span className={css.sub}>{sub}</span>
          </button>
          <button type="button" data-ctl className={css.ctl} aria-label={`Minimize ${name}`} onClick={leaveThen("min")}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 8H11V11H1Z" fill="currentColor" /></svg>
          </button>
          <button type="button" data-ctl className={css.ctl} aria-label={`Maximize ${name}`} aria-pressed={win.max} onClick={() => st().toggleMax(app)}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1H11V11H1ZM3 4V9H9V4Z" fill="currentColor" fillRule="evenodd" /></svg>
          </button>
          <button type="button" data-ctl className={css.ctl} aria-label={`Close ${name}`} onClick={leaveThen("close")}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1H4L11 8V11H8L1 4ZM11 1V4L8 7L5.500 4.500L8 1ZM1 11V8L4 5L6.500 7.500L4 11Z" fill="currentColor" /></svg>
          </button>
        </div>
        <div className={css.body} data-active={active} data-linked={linked}>
          {/* Interface scale zooms the content only. Always present, so changing it never remounts an app. */}
          <div className={css.content} data-wincontent="">
            <SpaceContext.Provider value={space}>{children}</SpaceContext.Provider>
          </div>
        </div>
        <div className={`${css.handle} ${css.e}`} data-handle="e" aria-hidden="true" {...handle("e")} />
        <div className={`${css.handle} ${css.s}`} data-handle="s" aria-hidden="true" {...handle("s")} />
        <div className={`${css.handle} ${css.se}`} data-handle="se" aria-hidden="true" {...handle("se")} style={{ "--grip": grip } as CSSProperties}>
          <svg className={css.grip} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M18 2V18H2V13H8V8H13V2Z" /></svg>
        </div>
      </div>
    </div>
  );
}
