// Desktop-level keys. Window moves (Alt+Arrow, Alt+Enter) live on the window tab itself (Window.tsx), not here.
export type KeyDispatch = {
  layers(): { menu: boolean; layer: boolean; panel: boolean; toast: boolean; dragging: boolean };
  closeMenu(): void;
  closeLayer(): void;
  closePanel(): void;
  closeToast(): void;
  openWindowMenu(): void;
};

// Anything the user types into keeps its keys (and its native context menu).
export const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

export function attachDesktopKeys(root: HTMLElement, d: KeyDispatch): () => void {
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as Element | null;
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!t || !root.contains(t) || t.closest?.(EDITABLE)) return;
    if (e.key === "Escape") {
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
