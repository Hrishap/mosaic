"use client";

import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import styles from "./Tab.module.css";

type TabProps = {
  label: ReactNode;
  active: boolean;
  onSelect(): void;
  id?: string;
  controls?: string;
  /** Accessible name when `label` is rich content. */
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
};

// Roving tabindex: only the selected tab is in the Tab order; TabList moves focus with the arrow keys.
export function Tab({ label, active, onSelect, id, controls, ariaLabel, className, style }: TabProps) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      aria-selected={active}
      aria-controls={controls}
      aria-label={ariaLabel}
      tabIndex={active ? 0 : -1}
      className={[styles.tab, active ? styles.active : "", className].filter(Boolean).join(" ")}
      style={style}
      onClick={onSelect}
    >
      {label}
    </button>
  );
}

// Manual activation: arrows only move focus; Enter or click selects.
export function TabList({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const tabs = [...(ref.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const i = tabs.indexOf(document.activeElement as HTMLElement);
    const n = tabs.length;
    const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    tabs.forEach((t, j) => (t.tabIndex = j === to ? 0 : -1));
    tabs[to].focus();
  };
  return (
    <div ref={ref} role="tablist" aria-label={label} className={className} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}
