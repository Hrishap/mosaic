// A labelled sample for the "Git client" role of Developer mode. No Git runs: these lines are made up.
const LINES: [string, string][] = [["M", "src/api/pulse.ts"], ["M", "src/api/types.ts"], ["D", "src/api/legacyScore.ts"], ["A", "tests/pulse.test.ts"]];

export default function GitApp() {
  return (
    <div style={{ padding: "var(--space-4)", font: "400 13px/1.5 var(--font-ui)", color: "var(--tx)" }}>
      <p style={{ color: "var(--ambx)", font: "400 11px var(--font-mono)" }}>Sample changes, simulated</p>
      <h2 style={{ margin: "var(--space-2) 0", font: "600 19px var(--font-ui)" }}>feat/api-v2</h2>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {LINES.map(([k, f]) => (
          <li key={f} style={{ display: "flex", gap: "var(--space-3)", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <span style={{ font: "700 12px var(--font-mono)", width: 18 }} aria-label={{ M: "modified", D: "deleted", A: "added" }[k]}>{k}</span>
            <span style={{ font: "400 12px var(--font-mono)" }}>{f}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
