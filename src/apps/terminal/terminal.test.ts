import { describe, expect, it } from "vitest";
import { APP_BODY } from "../../shell/appBody";
import TerminalApp from "./App";
import { NOT_AVAILABLE, runCommand } from "./runCommand";

describe("runCommand", () => {
  it("is registered for the terminal window", () => {
    expect(APP_BODY.term).toBe(TerminalApp);
  });
  it("npm test shows the failing pulse.test.ts:18 story", () => {
    const { out, clear } = runCommand("npm test");
    expect(clear).toBeUndefined();
    expect(out.join("\n")).toContain("tests/pulse.test.ts:18");
    expect(out.join("\n")).toContain("2 failed");
  });
  it("npm test passes once the test is fixed", () => {
    const { out } = runCommand("npm test", true);
    expect(out.at(-1)).toContain("48 passed");
    expect(out.join("\n")).not.toContain("failed");
  });
  it("only a fixed npm test reports a pass", () => {
    expect(runCommand("npm test", true).passed).toBe(true);
    expect(runCommand("npm test").passed).toBeUndefined();
    expect(runCommand("ls", true).passed).toBeUndefined();
  });
  it("git status lists the edited test once fixed", () => {
    const { out } = runCommand("git status", true);
    expect(out).toContain("  modified: tests/pulse.test.ts");
    expect(out.filter((l) => l.includes("modified:"))).toHaveLength(4);
  });
  it("ls lists the project", () => {
    expect(runCommand("ls").out.join(" ")).toContain("package.json");
  });
  it("git status names the branch and 3 changed files", () => {
    const { out } = runCommand("git status");
    expect(out[0]).toContain("feat/api-v2");
    expect(out.filter((l) => l.includes("modified:"))).toHaveLength(3);
  });
  it("clear clears and prints nothing", () => {
    expect(runCommand("clear")).toEqual({ out: [], clear: true });
  });
  it("trims whitespace and collapses inner spaces", () => {
    expect(runCommand("  git   status ")).toEqual(runCommand("git status"));
  });
  it("empty or whitespace input prints nothing", () => {
    expect(runCommand("")).toEqual({ out: [] });
    expect(runCommand("  \t ")).toEqual({ out: [] });
  });
  it("is case sensitive: unknown", () => {
    expect(runCommand("LS").out).toEqual([NOT_AVAILABLE]);
    expect(runCommand("Npm Test").out).toEqual([NOT_AVAILABLE]);
  });
  it("extra args and unknown input are not available", () => {
    for (const c of ["ls -la", "npm test --watch", "clear all", "rm -rf /", "git", "curl http://x", "ls; rm -rf /", "npm test && x", "ls | cat", "$(ls)"])
      expect(runCommand(c)).toEqual({ out: [NOT_AVAILABLE] });
    expect(NOT_AVAILABLE).toBe("simulated terminal: command not available");
  });
  it("very long input is safe and not echoed", () => {
    const r = runCommand("x".repeat(100_000));
    expect(r).toEqual({ out: [NOT_AVAILABLE] });
  });
});
