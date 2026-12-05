// Source: design/source/AppTerm.dc.html. Agrees with the Code app: feat/api-v2, 3 changed, 2 failing.
export const PROMPT = "devpulse ❯";
export const REPORT = [
  "✓ http.test.ts (14)",
  "✓ types.test.ts (22)",
  "✗ pulse.test.ts (2 failed, 10 passed)",
  "  expected  /v1/repos/r1/pulse",
  "  received  /v2/repos/r1/pulse",
  "  at tests/pulse.test.ts:18",
  "",
  "Tests  46 passed · 2 failed   1.84s",
];
// After the simulated test fix.
export const REPORT_FIXED = [
  "✓ http.test.ts (14)",
  "✓ types.test.ts (22)",
  "✓ pulse.test.ts (12)",
  "",
  "Tests  48 passed   1.84s",
];
export const LS = ["coverage/  design/  docs/  node_modules/  src/  tests/  package.json"];
export const GIT_STATUS = [
  "On branch feat/api-v2",
  "  modified: src/api/pulse.ts",
  "  modified: src/api/types.ts",
  "  modified: package.json",
];
export const GIT_STATUS_FIXED = [...GIT_STATUS, "  modified: tests/pulse.test.ts"];
// The session opens after a test run, as in the source (testsRan).
export const HISTORY = [`${PROMPT} npm test`, ...REPORT, ""];
