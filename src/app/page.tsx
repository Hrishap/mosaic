"use client";

import Link from "next/link";
import { useEffect } from "react";
import { sceneFromSearch } from "../shell/scenes";
import { MIN_DESKTOP_W } from "../shell/stageMath";
import { SmallScreen } from "../shell/SmallScreen";
import { Stage, useViewport } from "../shell/Stage";
import { ThemeOverride } from "../shell/ThemeOverride";
import { useShell } from "../store/shell";

export default function Home() {
  const viewport = useViewport();
  useEffect(() => {
    useShell.getState().applyScene(sceneFromSearch(window.location.search).state);
  }, []);
  return (
    <>
      <ThemeOverride />
      {viewport.w < MIN_DESKTOP_W ? (
        <SmallScreen />
      ) : (
        <Stage viewport={viewport}>
          <main aria-label="Desktop" style={{ padding: "var(--space-6)" }}>
            <p>Simulated prototype</p>
            {/* Placeholder until windows and the Spine land. */}
            <Link href="/design" style={{ color: "var(--mintx)", textDecoration: "underline" }}>Design gallery</Link>
          </main>
        </Stage>
      )}
    </>
  );
}
