// Source: design/source/AppWeb.dc.html. Agrees with Code/Terminal: feat/api-v2, pulse API v2, /v1 removed 15 Dec.
export type TabId = "dash" | "docs";
export const TABS: { id: TabId; name: string; url: string }[] = [
  { id: "dash", name: "DevPulse · Overview", url: "localhost:5173/repos/pulse-web" },
  { id: "docs", name: "Pulse API v2", url: "docs.devpulse.local/api/v2/pulse" },
];

export const REPO = "pulse-web";
// Sidebar list. shortcut: only pulse-web has a page, so the rows are not buttons; make them buttons when the others get pages.
export const REPOS: [name: string, score: number][] = [[REPO, 86], ["pulse-api", 71], ["auth-service", 93], ["docs-site", 64]];
export const DAYS = ["Sat 21", "Sun 22", "Mon 23", "Tue 24", "Wed 25", "Thu 26", "Fri 27"];
export const SCORES = [58, 66, 62, 74, 72, 81, 86];

export type Check = { name: string; when: string; result: "pass" | "warn"; detail: string };
export const CHECKS: Check[] = [
  { name: "Build on feat/api-v2", when: "14:02", result: "pass", detail: "Passed" },
  { name: "Contract tests for /v2", when: "13:55", result: "warn", detail: "2 failing" },
  { name: "Dependency audit", when: "Yesterday", result: "pass", detail: "Passed" },
];

export const DOCS = {
  title: "Pulse endpoint, version 2",
  meta: "API reference · changed 19 November",
  intro: "The repository pulse moved under the v2 prefix. The response shape is unchanged except for score, which may now exceed 100 before clamping.",
  route: "GET /v2/repos/{repoId}/pulse?window=7d",
  outro: "Update clients and tests that still call /v1. The old route is removed on 15 December.",
};
