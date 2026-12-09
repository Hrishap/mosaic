// A labelled sample for the "Log viewer" role of Developer mode. Nothing runs: these lines are made up.
const LINES = ["[14:02:11] vite ready in 412 ms", "[14:02:14] GET /v2/repos/r1/pulse 200", "[14:03:40] test: 2 failed, 14 passed", "[14:03:41] warn: legacyScore is no longer imported"];

export default function LogsApp() {
  return (
    <div style={{ padding: "var(--space-4)", font: "400 12px/1.7 var(--font-mono)", color: "var(--tx)", background: "var(--spine)", minHeight: "100%" }}>
      <p style={{ color: "var(--ambx)", margin: 0 }}>Sample output, simulated</p>
      {LINES.map((l) => <p key={l} style={{ margin: 0 }}>{l}</p>)}
    </div>
  );
}
