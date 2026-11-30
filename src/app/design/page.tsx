"use client";

import { useState, useSyncExternalStore } from "react";
import { usePreferences } from "../../store/preferences";
import { Badge, BADGE_STATUSES, Button, CutCorner, Gate, Tab } from "../../ui";
import styles from "./page.module.css";

// Token names and jobs from docs/02 (Colour table). Swatches resolve through CSS variables.
const TOKENS: [string, string][] = [
  ["ink", "Ground, wallpaper base"], ["spine", "The Spine"], ["win", "Window body"],
  ["win2", "Panels, menus, sidebars"], ["win3", "Controls, hover, menu highlight"], ["tab", "Inactive tab"],
  ["tx", "Text; the active tab is this colour, inverted"], ["mu", "Secondary text"], ["mint", "Active, safe, done (fill)"],
  ["mintx", "Mint as text"], ["amb", "Approval, isolation, caution (fill)"], ["ambx", "Amber as text"],
  ["red", "Destructive only"],
];

const TYPE: [string, string, React.CSSProperties][] = [
  ["Geist 700 · 92 · -0.06em", "01", { font: "700 92px/1 var(--font-ui)", letterSpacing: "-0.06em", color: "var(--mintx)" }],
  ["Geist 500 · 38-40 · -0.035em", "Ask a question", { font: "500 40px/1.1 var(--font-ui)", letterSpacing: "-0.035em" }],
  ["Geist 600 · 24 · -0.03em", "Window and panel heading", { font: "600 24px/1.2 var(--font-ui)", letterSpacing: "-0.03em" }],
  ["Geist 600 · 15-19", "Section heading", { font: "600 17px/1.2 var(--font-ui)" }],
  ["Geist 400 · 13 / 20", "Interface text. Most copy lives here.", { font: "400 13px/20px var(--font-ui)" }],
  ["JetBrains Mono · 11-12", "~/Projects/devpulse · 14:20", { font: "400 12px/1.4 var(--font-mono)" }],
  ["Geist 700 · 11 label", "YOUR APPROVAL", { font: "700 11px/1 var(--font-ui)", letterSpacing: "0.04em", color: "var(--ambx)" }],
];

const noop = () => () => {};

function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick(): void }) {
  return (
    <span className={styles.row}>
      <Button size={32} variant={on ? "primary" : "default"} aria-pressed={on} onClick={onClick}>{label}</Button>
      <span className={styles.state}>{on ? "on" : "off"}</span>
    </span>
  );
}

export default function DesignGallery() {
  // Stored prefs differ from server defaults; show defaults until mounted to avoid a hydration mismatch.
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  const stored = usePreferences();
  const prefs = mounted ? stored : { theme: "dark", motion: "on", transparency: "on" };
  const [tab, setTab] = useState(0);

  return (
    <main className={styles.page}>
      <header>
        <p className={styles.eyebrow}>Simulated prototype: design gallery</p>
        <h1 className={styles.title}>Tokens, geometry, motion</h1>
      </header>
      <div className={styles.rule} />

      <section aria-labelledby="g-settings">
        <h2 className={styles.h2} id="g-settings">Settings</h2>
        <div className={styles.row}>
          <Button size={32} variant={prefs.theme === "dark" ? "primary" : "default"} aria-pressed={prefs.theme === "dark"} onClick={() => stored.set({ theme: "dark" })}>Dark theme</Button>
          <Button size={32} variant={prefs.theme === "light" ? "primary" : "default"} aria-pressed={prefs.theme === "light"} onClick={() => stored.set({ theme: "light" })}>Light theme</Button>
          <Toggle label="Reduce motion" on={prefs.motion === "off"} onClick={() => stored.set({ motion: prefs.motion === "off" ? "on" : "off" })} />
          <Toggle label="Reduce transparency" on={prefs.transparency === "off"} onClick={() => stored.set({ transparency: prefs.transparency === "off" ? "on" : "off" })} />
        </div>
      </section>

      <section aria-labelledby="g-colour">
        <h2 className={styles.h2} id="g-colour">Colour by job</h2>
        <table className={styles.table}>
          <thead><tr><th scope="col">Token</th><th scope="col">Dark / light</th><th scope="col">Job</th></tr></thead>
          <tbody>
            {TOKENS.map(([name, job]) => (
              <tr key={name}>
                <td>--{name}</td>
                <td>
                  <span className={styles.pair}>
                    {(["dark", "light"] as const).map((t) => (
                      <span key={t} data-theme={t} className={styles.chip} style={{ background: `var(--${name})` }} role="img" aria-label={`${name} in ${t}`} />
                    ))}
                  </span>
                </td>
                <td>{job}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="g-type">
        <h2 className={styles.h2} id="g-type">Type</h2>
        {TYPE.map(([spec, sample, style]) => (
          <div key={spec} className={styles.type}>
            <span className={styles.spec}>{spec}</span>
            <span style={style}>{sample}</span>
          </div>
        ))}
      </section>

      <section aria-labelledby="g-geo">
        <h2 className={styles.h2} id="g-geo">Geometry and shadows</h2>
        <div className={styles.row}>
          {(["s", "m", "l"] as const).map((s) => (
            <CutCorner key={s} size={s} className={styles.cut}>Cut corner {s}</CutCorner>
          ))}
        </div>
        <div className={styles.shadows}>
          <div className={`${styles.box} ${styles.sActive}`}>Active 16/16</div>
          <div className={`${styles.box} ${styles.sInactive}`}>Inactive 6/6</div>
          <div className={`${styles.box} ${styles.sMenu}`}>Menu 12/12</div>
        </div>
      </section>

      <section aria-labelledby="g-buttons">
        <h2 className={styles.h2} id="g-buttons">Buttons</h2>
        {([32, 40, 46] as const).map((size) => (
          <div key={size} className={styles.panel}>
            <p className={styles.label}>{size} px</p>
            <div className={styles.row}>
              <Button size={size}>Secondary</Button>
              <Button size={size} variant="primary">Primary</Button>
              <Button size={size} variant="amber">Approve 2 steps</Button>
              <Button size={size} variant="danger">Close window</Button>
              <Button size={size} disabled>Nothing selected</Button>
            </div>
          </div>
        ))}
      </section>

      <section aria-labelledby="g-badges">
        <h2 className={styles.h2} id="g-badges">Status badges</h2>
        <div className={styles.badges}>{BADGE_STATUSES.map((s) => <Badge key={s} status={s} />)}</div>
      </section>

      <section aria-labelledby="g-tabs">
        <h2 className={styles.h2} id="g-tabs">Tab and Gate</h2>
        <div role="tablist" aria-label="Sample window tabs" className={styles.tabs}>
          {["Code", "Browser", "Terminal"].map((l, i) => <Tab key={l} label={l} active={tab === i} onSelect={() => setTab(i)} />)}
        </div>
        <p className={styles.label} style={{ marginTop: "var(--space-4)" }}>Reads above the line, changes below it</p>
        <Gate />
      </section>
    </main>
  );
}
