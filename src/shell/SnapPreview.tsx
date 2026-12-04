"use client";

import { useState } from "react";
import { useShell } from "../store/shell";
import type { Rect } from "./types";
import css from "./Window.module.css";

// Keeps the last target so the 120 ms fade-out stays where it was.
export function SnapPreview() {
  const ghost = useShell((s) => s.ghost);
  const [r, setLast] = useState<Rect>({ x: 0, y: 0, w: 0, h: 0 });
  if (ghost && ghost !== r) setLast(ghost);
  return (
    <div
      className={css.ghost}
      data-testid="snap-ghost"
      data-on={ghost ? "true" : "false"}
      aria-hidden="true"
      style={{ transform: `translate(${r.x}px, ${r.y}px)`, width: r.w, height: r.h }}
    />
  );
}
