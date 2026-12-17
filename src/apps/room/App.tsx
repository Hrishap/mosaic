"use client";

// Source: design/source/AppRoom.dc.html. One window: the room list, the setup steps, or one room.
import { useRooms } from "../../features/rooms/store";
import hub from "../hub/Hub.module.css";
import { Rooms } from "../hub/Rooms";
import { RoomView } from "./Room";
import css from "./Room.module.css";
import { Setup } from "./Setup";

export default function RoomApp() {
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
