"use client";

// Source: design/source/Desktop.dc.html (the viewer window shows MemPreview, tall).
import { useRef, useState } from "react";
import { useMemory } from "../../features/memory/store";
import { useHeldFocus } from "../../ui/useHeldFocus";
import css from "../memory/Memory.module.css";
import { Preview } from "../memory/Preview";

export default function ViewerApp() {
  const view = useMemory((s) => s.ui.view);
  useMemory((s) => s.excl); // re-render on exclude or Undo so held focus is restored
  const [meta, setMeta] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const onFocus = useHeldFocus(body);
  return (
    <div className={css.root} onFocus={onFocus}>
      <div ref={body} tabIndex={-1} className={`${css.previewPane} ${css.viewer}`}>
        <Preview id={view} meta={meta} onMeta={setMeta} tall />
      </div>
    </div>
  );
}
