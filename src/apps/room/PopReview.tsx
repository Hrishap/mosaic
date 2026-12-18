"use client";

// Source: design/source/Desktop.dc.html roomrev window. The same Review as the room's tab, in a window of its own.
import { useRooms } from "../../features/rooms/store";
import css from "./Room.module.css";
import { Review } from "./Review";

export default function PopReview() {
  const open = useRooms((s) => s.view === "room" && s.rooms.some((x) => x.id === s.sel));
  // .root carries the room's button, font and colour rules, which the pop-out window would otherwise lack.
  return <div className={css.root}>{open ? <Review /> : <div className={css.body}><p className={css.mu}>This window shows data from the desktop.</p></div>}</div>;
}
