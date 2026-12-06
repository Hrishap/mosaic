import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, parsePrefs } from "../preferences/engine";
import { attempt, BLANK, canReach, parseSetup, sceneSession, slugUser, validateProfile } from "./engine";

describe("session engine", () => {
  it("validates the profile with the source's messages", () => {
    expect(validateProfile({ ...BLANK, name: " " }, "", "").name).toBe("Enter the name shown on this computer.");
    expect(validateProfile({ ...BLANK, name: "Hrishap", username: "root" }, "abcdefgh", "abcdefgh").username).toContain("reserved");
    expect(validateProfile({ ...BLANK, method: "pin" }, "123456", "123456").secret).toBe("That PIN is too easy to guess.");
    expect(validateProfile({ ...BLANK, name: "Hrishap", username: "hrishap" }, "abcdefgh", "abcdefgx").repeat).toBe("The two entries do not match.");
    expect(validateProfile({ ...BLANK, name: "Hrishap", username: "hrishap" }, "abcdefgh", "abcdefgh")).toEqual({ name: "", username: "", secret: "", repeat: "" });
  });

  it("keeps an already chosen secret when nothing was typed", () => {
    expect(validateProfile({ ...BLANK, name: "Hrishap", username: "hrishap", secretSet: true }, "", "")).toEqual({ name: "", username: "", secret: "", repeat: "" });
  });

  it("makes a username from the first name", () => {
    expect(slugUser("Hrishap Joshi")).toBe("hrishap");
    expect(slugUser("42 Ana")).toBe("");
  });

  it("only lets setup reach steps already reached", () => {
    expect(canReach("profile", 0)).toBe(true);
    expect(canReach("look", 0)).toBe(false);
    expect(canReach("review", 4)).toBe(true);
  });

  it("pauses after three failures and passes a good secret", () => {
    expect(attempt(2, "wrong", "password")).toEqual({ ok: false, tries: 0, paused: true, message: "Too many attempts. Wait 8 seconds." });
    expect(attempt(0, "wrong", "password")).toMatchObject({ ok: false, tries: 1, paused: false });
    expect(attempt(0, "abcd", "password")).toEqual({ ok: true });
    expect(attempt(0, "12345", "pin")).toMatchObject({ ok: false });
    expect(attempt(0, "123456", "pin")).toEqual({ ok: true });
    expect(attempt(0, "", "password")).toMatchObject({ ok: false, message: "Enter your password." });
  });

  it("never reads a secret from stored setup, and rejects junk", () => {
    const saved = parseSetup('{"v":1,"done":true,"user":{"name":"A","username":"a","password":"x","pin":"1","secretSet":true},"grant":["~/Notes","~/.ssh",3]}');
    expect(saved?.profile).not.toHaveProperty("password");
    expect(saved?.profile).not.toHaveProperty("pin");
    expect(saved?.grant).toEqual(["~/Notes"]);
    expect(parseSetup('{"v":2}')).toBeNull();
    expect(parseSetup("{bad")).toBeNull();
    expect(parseSetup(null)).toBeNull();
    expect(parseSetup('{"v":1,"done":"yes","user":5}')).toBeNull();
  });

  it("maps scene ids to session states", () => {
    expect(sceneSession("boot")).toEqual({ phase: "boot", hold: true });
    expect(sceneSession("setupreview")).toEqual({ phase: "setup", step: "review" });
    expect(sceneSession("startup")).toEqual({ phase: "boot", fresh: true });
    expect(sceneSession("recovery")).toEqual({ phase: "recovery", reason: "startup" });
    expect(sceneSession("work")).toBeNull();
  });

  it("fills the new preference fields and drops junk in them", () => {
    expect(parsePrefs('{"v":1,"lockPreview":"x","bright":50,"night":1,"keyboard":"zz"}')).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS).toMatchObject({ night: "off", bright: 100, keyboard: "us", lockPreview: "names" });
  });
});
