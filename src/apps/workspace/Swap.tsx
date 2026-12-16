"use client";

import { useRef, type ReactNode } from "react";
import { useHeldFocus } from "../../ui/useHeldFocus";
import css from "./Workspace.module.css";

// The own app is only hidden, so its state survives. The wrapper takes back the focus a swapped-out button held.
export default function Swap({ own, view }: { own: ReactNode; view: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const onFocus = useHeldFocus(root);
  return (
    <div ref={root} className={css.swap} tabIndex={-1} onFocus={onFocus}>
      <div className={css.own} hidden={!!view}>{own}</div>
      {view}
    </div>
  );
}
