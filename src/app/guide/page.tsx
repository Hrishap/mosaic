import Link from "next/link";
import type { Metadata } from "next";
import styles from "./page.module.css";
import shots from "../../../public/guide/shots.json";

export const metadata: Metadata = { title: "MOSAIC OS guide" };

const FIRST_RUN: [string, string][] = [
  ["Look at the desktop.", "The Spine on the left is the only control strip. The big number at the bottom is your workspace (DevPulse, Thesis, Demo reel). The line beside it is what MOSAIC noticed, for example failing tests."],
  ["Press Ctrl Space, or the mint Spine button, and type: continue my DevPulse work and show me the failing tests.", "MOSAIC AI shows a plan first. Everything it reads sits above an amber line labelled Your approval."],
  ["Read the plan and the sources.", "Each answer says which files, notes or logs it used. If something is missing, it says so instead of guessing."],
  ["Approve, or close the layer.", "Only after you approve does anything change, and only the steps listed below the amber line. Closing does nothing."],
  ["Open Action History.", "Your approved action is in the ledger. Reversible items have Undo next to them. Final items say so before you approve."],
  ["Press Ctrl K and search for a project file.", "Every result shows its path and why it matched."],
];

const FEATURES: { name: string; open: string; does: string; helps: string }[] = [
  { name: "Workspaces", open: "Spaces on the Spine, or the large number bottom left", does: "Each workspace keeps its own windows and named snapshots. Restoring a snapshot reopens the windows, tells you what is missing, writes a history entry and can be undone.", helps: "You resume a task in one step instead of re-opening everything and hunting for context." },
  { name: "MOSAIC AI", open: "Ctrl Space", does: "You ask in plain language. It plans, lists the permissions it needs, waits for approval, runs the approved steps and offers Undo.", helps: "Routine chores such as organising Downloads or preparing a project become reviewable plans, not blind automation." },
  { name: "Universal Search", open: "Ctrl K", does: "Searches your projects and files. Each result shows its source path and why it matched.", helps: "You find things by meaning and see why, so you can trust or reject a result." },
  { name: "Action History", open: "Spine, Action History", does: "A ledger of what you and MOSAIC did, split into reversible and final.", helps: "Nothing is a mystery after the fact, and mistakes are one click from undone when they can be." },
  { name: "Safe Space", open: "Spine, Safe Space (amber)", does: "A disposable, isolated environment with a visible boundary. Amber means isolation.", helps: "Try risky downloads, scripts or installs without touching your real files." },
  { name: "Personal Memory", open: "Spine, Memory", does: "An opt-in local index. You choose sources, see what is indexed and exclude anything.", helps: "Context carries across sessions, and you stay in charge of what is remembered." },
  { name: "Adaptive Modes", open: "Spine, Modes, or Ctrl Alt M", does: "Previews a list of changes (layout, notifications, apps) before applying a mode, and can undo it.", helps: "Switch from Build to Focus or Review without fiddling with settings." },
  { name: "Agent Hub and Rooms", open: "Spine, Agent Hub", does: "Third-party coding agents work as guests with limited access. Rooms run several agents in separate Git worktrees, then show one unified review before merge.", helps: "Parallel AI coding without agents overwriting each other or your main branch." },
  { name: "Software Center", open: "Applications button, then Store", does: "Browse apps, read each app's permissions, then install or update.", helps: "You know what an app can touch before it is installed." },
  { name: "Windows and layouts", open: "Drag a tab; Arrange on the Spine", does: "Slanted tabs, snapping, linked windows that move together, and layout presets (build, review, focus).", helps: "A tidy desk in a click, and related windows stay together." },
];

const KEYS: [string, string][] = [
  ["Ctrl Space", "MOSAIC AI"], ["Ctrl K", "Search"], ["Ctrl Alt M", "Mode switcher"],
  ["Ctrl Alt N / Q", "Notifications / Quick settings"], ["Ctrl Alt L", "Lock"],
  ["Alt `", "Window switcher: hold Alt, press again to step, release to open"],
  ["Alt Shift V", "Clipboard history"], ["Esc", "Close the top layer, panel or menu"],
];

export default function Guide() {
  return (
    <main className={styles.page}>
      <header>
        <p className={styles.eyebrow}>Simulated prototype · guide</p>
        <h1 className={styles.title}>Using MOSAIC OS</h1>
        <p className={styles.lead}>MOSAIC OS is a desktop that remembers how you work, helps you act across your files, tools and projects, and asks before it changes anything. This guide shows what to do, what happens, and how it saves you effort.</p>
      </header>
      <div className={styles.rule} />
      <nav aria-label="On this page" className={styles.toc}>
        <a href="#first">Try it in five minutes</a><a href="#screens">What it looks like</a><a href="#ai">How the AI behaves</a><a href="#features">What each part does</a>
        <a href="#keys">Keyboard</a><a href="#simulated">What is simulated</a>
      </nav>

      <section aria-labelledby="first">
        <h2 className={styles.h2} id="first">Try it in five minutes</h2>
        <ol className={styles.steps}>
          {FIRST_RUN.map(([a, b], i) => (
            <li key={a}><span className={styles.n}>{String(i + 1).padStart(2, "0")}</span><span><strong>{a}</strong> {b}</span></li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="screens">
        <h2 className={styles.h2} id="screens">What it looks like</h2>
        <p className={styles.p}>Captured {shots.captured} from this prototype at {shots.size}. Everything shown is simulated.</p>
        <div className={styles.shots}>
          {shots.shots.map((s) => (
            <figure key={s.id} className={styles.shot}>
              {/* eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized JPEGs */}
              <img src={`/guide/${s.id}.jpg`} alt={s.alt} width={1440} height={900} loading="lazy" />
              <figcaption>{s.alt} · simulated</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section aria-labelledby="ai">
        <h2 className={styles.h2} id="ai">How the AI behaves</h2>
        <p className={styles.p}>The AI is a capability behind a permission system, not an autopilot. Four promises hold everywhere:</p>
        <ul className={styles.rules} style={{ marginTop: "var(--space-3)" }}>
          <li><strong>Read above, change below.</strong> It reads freely above the amber Your approval line and changes things only below it, after you approve.</li>
          <li><strong>Sources every time.</strong> Every answer names what it used. Missing context is stated, never guessed.</li>
          <li><strong>Undo beside every reversible result.</strong> Irreversible actions say so before you approve.</li>
          <li className={styles.warn}><strong>Nothing happens by accident.</strong> Gestures and background events never approve, close or move anything. Mint means active or done, amber means approval or isolation, red means destructive.</li>
        </ul>
        <p className={styles.p} style={{ marginTop: "var(--space-3)" }}>It is also useful with AI off: workspaces, search, history and layouts work without it.</p>
      </section>

      <section aria-labelledby="features">
        <h2 className={styles.h2} id="features">What each part does</h2>
        <div className={styles.cards}>
          {FEATURES.map((f) => (
            <article key={f.name} className={styles.card}>
              <h3>{f.name}</h3>
              <p><b>Where</b>{f.open}</p>
              <p><b>What happens</b>{f.does}</p>
              <p><b>How it helps</b>{f.helps}</p>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="keys">
        <h2 className={styles.h2} id="keys">Keyboard</h2>
        <table className={styles.table}>
          <thead><tr><th>Keys</th><th>Action</th></tr></thead>
          <tbody>{KEYS.map(([k, a]) => <tr key={k}><td>{k}</td><td>{a}</td></tr>)}</tbody>
        </table>
        <p className={styles.sim} style={{ marginTop: "var(--space-2)" }}>Your browser may keep some shortcuts, such as Ctrl K. Every action also has an on-screen button. Reduce motion and Reduce transparency are in Settings and apply everywhere.</p>
      </section>

      <section aria-labelledby="simulated">
        <h2 className={styles.h2} id="simulated">What is simulated</h2>
        <p className={styles.p}>This web prototype has no backend. No real files, commands, Git, agents or installs are touched, and no provider is really connected. Never type real passwords or keys. The real shell (KDE Plasma on Wayland) is a later phase.</p>
      </section>

      <footer className={styles.sim}>
        <Link prefetch={false} href="/" className={styles.back}>Back to the desktop</Link> · <Link prefetch={false} href="/design" className={styles.back}>Design gallery</Link>
      </footer>
    </main>
  );
}
