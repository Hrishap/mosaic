import { describe, expect, it } from "vitest";
import { APP_BODY } from "../../shell/appBody";
import NotesApp from "./App";
import { NOTE } from "./fixtures";

describe("notes", () => {
  it("is registered for the notes window", () => {
    expect(APP_BODY.notes).toBe(NotesApp);
  });
  it("opens the standup note", () => {
    expect(NOTE.file).toBe("standup-2026-11-27.md");
    expect(NOTE.text).toContain("Ananya");
  });
});
