import Link from "next/link";

export function SmallScreen() {
  return (
    <main style={{ padding: "var(--space-6)", maxWidth: "36rem" }}>
      <h1>MOSAIC OS</h1>
      <p>Simulated prototype. Nothing here is real.</p>
      <p>
        MOSAIC OS is a desktop prototype designed for screens at least 900 px wide. Open it on a larger window to try
        it, or read the guide to see what it does.
      </p>
      <p>
        <Link href="/guide" style={{ color: "var(--mintx)", textDecoration: "underline" }}>Read the guide</Link>
      </p>
    </main>
  );
}
