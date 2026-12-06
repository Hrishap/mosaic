// Source: design/source/LayerSearch.dc.html (sample results). Simulated: there is no real index.
import type { SpaceId } from "../../shell/fixtures";
import type { Result } from "./engine";

// `words` is what the simulated index holds for the item. Items with a nodeId take name and path from the files tree.
// The text here is the state before the test fix; engine.ts rewrites whatever the session has since changed.
export type Item = Omit<Result, "score"> & { words: string; space?: SpaceId };

const paper = (body: string) => ({ type: "paper" as const, body });
const code = (body: string) => ({ type: "code" as const, body });
const node = (id: string) => ({ id, nodeId: id, name: "", path: "" });

export const ITEMS: Item[] = [
  { ...node("f4"), kind: "Screenshots", words: "login sign in screen auth screenshot devpulse", why: "The image contains the words “Sign in to DevPulse”.", context: "Saved Tue 24, while the auth note was open", target: { reveal: "f4" }, preview: { type: "image" } },
  { id: "pulse", name: "pulse.ts", kind: "Code", path: "~/Projects/devpulse/src/api/pulse.ts", words: "pulse getpulse api v2 endpoint code", why: "Defines getPulse and the /v2 path.", context: "Part of the DevPulse project", target: { app: "code", codeFile: "pulse.ts" }, preview: code("export async function getPulse(\n  repoId: string,\n  window: Window = DEFAULT_WINDOW,\n): Promise<Pulse> {\n  const res = await client.get<Pulse>(\n    `/v2/repos/${repoId}/pulse`,\n    { query: { window } },\n  );") },
  { id: "pulse-test", name: "pulse.test.ts", kind: "Code", path: "~/Projects/devpulse/tests/pulse.test.ts", words: "pulse test failing v1 code", why: "Line 18 still expects the /v1 path.", context: "Related to the 2 failing tests", target: { app: "code", codeFile: "pulse.test.ts" }, preview: code("it('requests the repo endpoint', async () => {\n  const seen = server.capture();\n  await getPulse('r1');\n\n  expect(seen.path).toBe(\n    '/v1/repos/r1/pulse',\n  );\n});") },
  { ...node("f2"), kind: "Documents", words: "pulse api v2 migration design document pdf", why: "Title and body describe the v2 migration.", context: "Opened 3 times this week", target: { app: "pdf" }, preview: paper("Pulse API v2 migration\n\nThe repository pulse endpoint moves under a versioned prefix so that score semantics can change without breaking current clients.") },
  { ...node("f5"), kind: "Notes", words: "pulse api notes v1 removal", why: "Mentions the 15 December removal of /v1.", context: "Edited Thu 19", target: { reveal: "f5" }, preview: paper("Pulse API notes\n\nv2 keeps the response shape. score can exceed 100 before clamping. The v1 route is removed on 15 December.") },
  { id: "standup", name: "Standup, Fri 27 Nov", kind: "Notes", path: "~/Notes/standup-2026-11-27.md", words: "standup ananya review pulse meeting today", why: "Today’s note, linked to the 15:00 review.", context: "Part of DevPulse", target: { app: "notes" }, preview: paper("Standup, Fri 27 Nov\n\nAPI review with Ananya at 15:00. The client is on v2; the test suite is behind.") },
  { ...node("f9"), kind: "Notes", words: "auth login token refresh sketch", why: "Describes the login token flow.", context: "Edited today 11:05", target: { reveal: "f9" }, preview: paper("Auth sketch\n\nShort-lived access tokens, refresh in an HTTP-only cookie. Rotate on each use.") },
  { id: "terminal", name: "Terminal", kind: "Apps", path: "Application", words: "terminal shell command", why: "Application name.", context: "A command line", target: { app: "term" }, preview: code("devpulse ❯ npm test\nTests  46 passed · 2 failed") },
  { id: "safe", name: "Safe Space", kind: "Apps", path: "Application", words: "safe space sandbox isolate script", why: "Application name.", context: "For untrusted files", target: { app: "safe" }, preview: paper("Run untrusted files apart from your session.") },
  { id: "space-dev", space: "dev", name: "DevPulse", kind: "Spaces", path: "", words: "devpulse workspace project pulse login", why: "Workspace name and its files.", context: "", target: { spaces: true }, preview: paper("") },
  { id: "space-study", space: "study", name: "Thesis", kind: "Spaces", path: "", words: "thesis study paper research workspace", why: "Workspace name.", context: "", target: { spaces: true }, preview: paper("") },
];
