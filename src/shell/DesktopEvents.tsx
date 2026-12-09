"use client";

import { useEffect, useRef } from "react";
import { useNotify } from "../features/notify/store";
import { useSession } from "../features/session/store";
import { useShell } from "../store/shell";
import { activeApp } from "./engine";
import { attachDesktopKeys, EDITABLE } from "./keys";
import { requestMenu } from "./Menu";
import { useStageRect, useStageScale } from "./Stage";
import { runKeepingFocus } from "./Toast";
import type { AppId } from "./types";

const SPINE = 68;
const NOT_DESK = '[data-testid^="win-"], nav, [role=dialog], [role=menu], [role=tablist]';

// Renders nothing; wires keys and the context menu onto the stage element that holds it.
export function DesktopEvents() {
  const mark = useRef<HTMLSpanElement>(null);
  const scale = useStageScale();
  const getRect = useStageRect();
  useEffect(() => {
    const root = mark.current!.parentElement!;
    const st = useShell.getState;
    const off = attachDesktopKeys(root, {
      layers: () => ({ menu: !!st().menu, layer: !!st().layer, panel: !!st().panel || !!useNotify.getState().offer, toast: !!st().toast, dragging: !!st().drag }),
      closeMenu: () => st().closeMenu(),
      closeLayer: () => st().setLayer(null),
      closePanel: () => (st().panel ? st().setPanel(null) : useNotify.setState({ offer: null })),
      closeToast: () => runKeepingFocus({ run: st().closeToast }),
      toggleSearch: () => st().setLayer(st().layer === "search" ? null : "search"),
      toggleCommand: () => st().setLayer(st().layer === "command" ? null : "command"),
      enabled: () => useSession.getState().phase === "desktop",
      lock: () => useSession.getState().lock(),
      notify: () => st().setPanel(st().panel === "notify" ? null : "notify"),
      quick: () => st().setPanel(st().panel === "control" ? null : "control"),
      modes: () => st().setLayer(st().layer === "modeswitch" ? null : "modeswitch"),
      openWindowMenu() {
        const wins = st().sets[st().current];
        const app = activeApp(wins);
        const w = wins.find((q) => q.app === app);
        if (!w) return requestMenu({ kind: "desk", x: SPINE + 640, y: 380 });
        const g = w.max ? { x: 0, y: 0 } : w;
        requestMenu({ kind: "win", app: w.app, x: SPINE + g.x + 40, y: g.y + 34 });
      },
    });
    // Editable targets keep the native menu (copy, paste); everywhere else the browser menu stays out of the stage.
    const onContext = (e: MouseEvent) => {
      const t = e.target as Element;
      if (e.defaultPrevented || t.closest(EDITABLE) || useSession.getState().phase !== "desktop") return;
      e.preventDefault();
      const r = getRect();
      const at = { x: Math.round((e.clientX - r.left) / scale), y: Math.round((e.clientY - r.top) / scale) };
      const frame = t.closest<HTMLElement>('[data-testid^="win-"]');
      if (t.closest('nav[aria-label="Spine"]')) requestMenu({ kind: "spine", ...at });
      else if (frame && t.closest("[data-wintab]")) requestMenu({ kind: "win", app: frame.dataset.testid!.slice(4) as AppId, ...at });
      else if (!t.closest(NOT_DESK)) requestMenu({ kind: "desk", ...at });
    };
    root.addEventListener("contextmenu", onContext);
    return () => {
      off();
      root.removeEventListener("contextmenu", onContext);
    };
  }, [getRect, scale]);
  return <span ref={mark} hidden />;
}
