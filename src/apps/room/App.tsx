"use client";

// Source: design/source/AppRoom.dc.html. One window: the room list, the setup steps, or one room.
import { useEffect, useRef, type ReactNode } from "react";
import { useRooms } from "../../features/rooms/store";
import hub from "../hub/Hub.module.css";
import { Rooms } from "../hub/Rooms";
import { RoomView } from "./Room";
import css from "./Room.module.css";
import { Setup } from "./Setup";

/** Steps and views replace the button that was pressed; keep the keyboard in the window when that happens. */
function Frame({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  useRooms(); // every change to the rooms may remove the focused control
  useEffect(() => {
    if (held.current && document.activeElement === document.body) ref.current?.focus();
  });
  return (
    <div ref={ref} tabIndex={-1} data-room-frame className={css.frame} onFocus={() => { held.current = true; }} onBlur={(e) => { if (e.relatedTarget) held.current = e.currentTarget.contains(e.relatedTarget); }}>
      {children}
    </div>
  );
}

function View() {
  const view = useRooms((s) => s.view);
  const sel = useRooms((s) => s.sel);
  if (view === "setup") return <Setup />;
  if (view === "room") return <RoomView key={sel} />;
  return (
    <div className={hub.root}>
      <div className={`${hub.scroll} ${css.list}`} tabIndex={0} role="region" aria-label="Rooms">
        <Rooms />
      </div>
    </div>
  );
}

export default function RoomApp() {
  return <Frame><View /></Frame>;
}
