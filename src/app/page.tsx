import Link from "next/link";

export default function Home() {
  return (
    <main style={{ padding: "var(--space-6)" }}>
      <h1>MOSAIC OS</h1>
      <p>Simulated prototype. Nothing here is real.</p>
      <p>
        <Link href="/design" style={{ color: "var(--mintx)", textDecoration: "underline" }}>Design gallery</Link>
      </p>
    </main>
  );
}
