// Source: design/source/AppCode.dc.html. Agrees with the Terminal app: feat/api-v2, 3 changed, 2 failing.
export type FileName = "pulse.ts" | "pulse.test.ts";
export type Kind = "kw" | "str" | "fn" | "cm" | "";
export type Part = [text: string, kind: Kind];

const K = "kw", S = "str", F = "fn", C = "cm", N = "";

export const SOURCE: Record<FileName, Part[][]> = {
  "pulse.ts": [
    [["import", K], [" { client } ", N], ["from", K], [" './http'", S], [";", N]],
    [["import type", K], [" { Pulse, Window } ", N], ["from", K], [" './types'", S], [";", N]],
    [],
    [["const", K], [" DEFAULT_WINDOW: Window = ", N], ["'7d'", S], [";", N]],
    [],
    [["/** Health summary for one repository. */", C]],
    [["export async function", K], [" getPulse", F], ["(", N]],
    [["  repoId: ", N], ["string", F], [",", N]],
    [["  window: Window = DEFAULT_WINDOW,", N]],
    [["): ", N], ["Promise", F], ["<Pulse> {", N]],
    [["  const", K], [" res = ", N], ["await", K], [" client.", N], ["get", F], ["<Pulse>(", N]],
    [["    `/v2/repos/${repoId}/pulse`", S], [",", N]],
    [["    { query: { window } },", N]],
    [["  );", N]],
    [],
    [["  if", K], [" (!res.ok) {", N]],
    [["    throw new", K], [" PulseError", F], ["(res.status, repoId);", N]],
    [["  }", N]],
    [["  return", K], [" {", N]],
    [["    ...res.data,", N]],
    [["    score: ", N], ["clamp", F], ["(res.data.score, 0, 100),", N]],
    [["  };", N]],
    [["}", N]],
    [],
    [["export class", K], [" PulseError ", F], ["extends", K], [" Error {}", N]],
  ],
  "pulse.test.ts": [
    [["import", K], [" { getPulse } ", N], ["from", K], [" '../src/api/pulse'", S], [";", N]],
    [["import", K], [" { server } ", N], ["from", K], [" './server'", S], [";", N]],
    [],
    [["describe", F], ["(", N], ["'getPulse'", S], [", () => {", N]],
    [["  it", F], ["(", N], ["'returns a clamped score'", S], [", ", N], ["async", K], [" () => {", N]],
    [["    server.", N], ["reply", F], ["({ score: 140 });", N]],
    [["    const", K], [" pulse = ", N], ["await", K], [" getPulse", F], ["(", N], ["'r1'", S], [");", N]],
    [["    expect", F], ["(pulse.score).", N], ["toBe", F], ["(100);", N]],
    [["  });", N]],
    [],
    [["  it", F], ["(", N], ["'requests the repo endpoint'", S], [", ", N], ["async", K], [" () => {", N]],
    [["    const", K], [" seen = server.", N], ["capture", F], ["();", N]],
    [["    await", K], [" getPulse", F], ["(", N], ["'r1'", S], [");", N]],
    [],
    [["    // updated before the v2 migration", C]],
    [["    expect", F], ["(seen.method).", N], ["toBe", F], ["(", N], ["'GET'", S], [");", N]],
    [["    expect", F], ["(seen.path).", N], ["toBe", F], ["(", N]],
    [["      '/v1/repos/r1/pulse'", S], [",", N]],
    [["    );", N]],
    [["  });", N]],
    [["});", N]],
  ],
};

export const DEFAULT_LINE: Record<FileName, number> = { "pulse.ts": 12, "pulse.test.ts": 18 };
export const CRUMB: Record<FileName, string> = {
  "pulse.ts": "src / api / pulse.ts / getPulse",
  "pulse.test.ts": "tests / pulse.test.ts / requests the repo endpoint",
};
// badge: M = modified (3 changed, as git status), a number = failing tests.
export const FILES: { name: string; depth: number; badge?: string; open?: FileName }[] = [
  { name: "src", depth: 0 },
  { name: "api", depth: 1 },
  { name: "http.ts", depth: 2 },
  { name: "pulse.ts", depth: 2, badge: "M", open: "pulse.ts" },
  { name: "types.ts", depth: 2, badge: "M" },
  { name: "tests", depth: 0 },
  { name: "pulse.test.ts", depth: 1, badge: "2", open: "pulse.test.ts" },
  { name: "server.ts", depth: 1 },
  { name: "package.json", depth: 0, badge: "M" },
];
export const BANNER = { file: "pulse.test.ts" as FileName, line: 18, text: "pulse.test.ts:18 still requests /v1", detail: "pulse.ts moved to /v2 on 19 Nov. 2 tests fail." };
export const STATUS = "feat/api-v2 · 3 changed · 2 failing";
export const text = (file: FileName, line: number, source = SOURCE) => source[file][line - 1].map(([t]) => t).join("");

const FIXED = {
  source: { ...SOURCE, "pulse.test.ts": SOURCE["pulse.test.ts"].map((parts, i): Part[] => (i === BANNER.line - 1 ? [["      '/v2/repos/r1/pulse'", S], [",", N]] : parts)) },
  files: FILES.map((f) => (f.name === "pulse.test.ts" ? { ...f, badge: "M" } : f)),
  banner: { ...BANNER, text: "pulse.test.ts:18 now requests /v2", detail: "The test was edited. It has not been run yet." },
  status: "feat/api-v2 · 4 changed · test edited, not yet run",
  passed: false,
};
const PASSED = { ...FIXED, banner: { ...FIXED.banner, detail: "The tests have run: 48 passed." }, status: "feat/api-v2 · 4 changed · 48 passed", passed: true };
// The sample project before the simulated test fix, after it, and after the tests have run.
export const project = (fixed: boolean, ran = false) => (!fixed ? { source: SOURCE, files: FILES, banner: BANNER, status: STATUS, passed: false } : ran ? PASSED : FIXED);
