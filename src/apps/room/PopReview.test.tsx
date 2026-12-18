import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useRooms } from "../../features/rooms/store";
import PopReview from "./PopReview";

describe("pop-out review", () => {
  it("says it shows desktop data when no room is open", () => {
    useRooms.getState().load("rooms");
    expect(renderToStaticMarkup(<PopReview />)).toContain("This window shows data from the desktop.");
  });
  // Server rendering reads the store's initial state (no room open), so the open case is covered by Review's own tests and the e2e scene.
});
