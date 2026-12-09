// Desktop-level keys. Window moves (Alt+Arrow, Alt+Enter) live on the window tab itself (Window.tsx), not here.
export type KeyDispatch = {
  layers(): { menu: boolean; layer: boolean; panel: boolean; toast: boolean; dragging: boolean };
  closeMenu(): void;
  closeLayer(): void;
  closePanel(): void;
  closeToast(): void;
  openWindowMenu(): void;
  toggleSearch(): void;
  toggleCommand(): void;
  enabled(): boolean; // false while a session screen (boot, setup, sign-in, lock, recovery) covers the desktop
  lock(): void;
  notify(): void; // Ctrl Alt N
  quick(): void; // Ctrl Alt Q
  modes(): void; // Ctrl Alt M
};

// Anything the user types into keeps its keys (and its native context menu).
export const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

export function attachDesktopKeys(root: HTMLElement, d: KeyDispatch): () => void {
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as Element | null;
    if (e.defaultPrevented || e.metaKey || !t || !root.contains(t) || !d.enabled()) return;
    if (e.altKey) {
      const k = e.key.toLowerCase();
      const run = e.ctrlKey && !e.shiftKey ? ({ l: d.lock, n: d.notify, q: d.quick, m: d.modes } as Record<string, (() => void) | undefined>)[k] : undefined;
      if (run) {
        e.preventDefault();
        if (!e.repeat) run();
      }
      return;
    }
    const typing = !!t.closest?.(EDITABLE);
    if (e.ctrlKey) {
      // A window's text field (Terminal, Notes) keeps Ctrl K and Ctrl Space; a layer's field does not.
      const toggle = e.key.toLowerCase() === "k" ? d.toggleSearch : e.key === " " ? d.toggleCommand : null;
      if (e.shiftKey || !toggle || (typing && !t.closest("[role=dialog]"))) return;
      e.preventDefault();
      if (!e.repeat) toggle();
    } else if (typing) {
      return;
    } else if (e.key === "Escape") {
      const l = d.layers();
      if (l.dragging) return; // the window cancels its own drag
      const close = l.menu ? d.closeMenu : l.layer ? d.closeLayer : l.panel ? d.closePanel : l.toast ? d.closeToast : null;
      if (!close) return;
      e.preventDefault();
      close();
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      if (!d.layers().layer) d.openWindowMenu(); // nothing fires behind an open layer
    }
  };
  root.addEventListener("keydown", onKey);
  return () => root.removeEventListener("keydown", onKey);
}
