"use client";

import Link from "next/link";
import { useEffect } from "react";
import { sceneFromSearch } from "../shell/scenes";
import { MIN_DESKTOP_W } from "../shell/stageMath";
import { SmallScreen } from "../shell/SmallScreen";
import { Stage, useViewport } from "../shell/Stage";
import { Window, WindowLayer } from "../shell/Window";
import { APPS } from "../shell/apps";
import { useShell } from "../store/shell";

export default function Home() {
  const viewport = useViewport();
  const wins = useShell((s) => s.sets[s.current]);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") (window as unknown as { __shell: typeof useShell }).__shell = useShell; // test hook
    useShell.getState().applyScene(sceneFromSearch(window.location.search).state);
  }, []);
  return (
    <>
      {viewport.w < MIN_DESKTOP_W ? (
        <SmallScreen />
      ) : (
        <Stage viewport={viewport}>
          <main aria-label="Desktop" style={{ padding: "var(--space-6)" }}>
            <p>Simulated prototype</p>
            {/* Placeholder until the Spine lands. */}
            <Link href="/design" style={{ color: "var(--mintx)", textDecoration: "underline" }}>Design gallery</Link>
            <WindowLayer>
              {wins.map((w) => (
                <Window key={w.app} app={w.app}>
                  {/* Placeholder until the apps land. */}
                  <p style={{ padding: "var(--space-5)", color: "var(--tx)" }}>{APPS[w.app].name} content arrives in a later task. Simulated prototype.</p>
                </Window>
              ))}
            </WindowLayer>
          </main>
        </Stage>
      )}
    </>
  );
}
