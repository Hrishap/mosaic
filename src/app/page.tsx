"use client";

import Link from "next/link";
import { useEffect } from "react";
import { sceneFromSearch } from "../shell/scenes";
import { MIN_DESKTOP_W } from "../shell/stageMath";
import { SmallScreen } from "../shell/SmallScreen";
import { Stage, useViewport } from "../shell/Stage";
import { Window, WindowLayer } from "../shell/Window";
import { Spine } from "../shell/Spine";
import { Toast } from "../shell/Toast";
import { Wallpaper } from "../shell/Wallpaper";
import { WORKSPACE_PANEL_ID, WorkspaceTabs, workspaceTabId } from "../shell/WorkspaceTabs";
import { APPS } from "../shell/apps";
import { useShell } from "../store/shell";

export default function Home() {
  const viewport = useViewport();
  const wins = useShell((s) => s.sets[s.current]);
  const current = useShell((s) => s.current);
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
          <Spine />
          <main aria-label="Desktop" style={{ position: "absolute", inset: 0 }}>
            <Wallpaper />
            <WorkspaceTabs />
            <p style={{ position: "absolute", left: "calc(var(--spine-w) + var(--space-4))", top: "var(--space-3)", color: "var(--mu)" }}>Simulated prototype</p>
            {/* Placeholder until the launcher lands. */}
            <Link href="/design" style={{ position: "absolute", left: "calc(var(--spine-w) + var(--space-4))", top: "var(--space-6)", color: "var(--mintx)", textDecoration: "underline" }}>Design gallery</Link>
            <WindowLayer id={WORKSPACE_PANEL_ID} labelledBy={workspaceTabId(current)}>
              {wins.map((w) => (
                <Window key={w.app} app={w.app}>
                  {/* Placeholder until the apps land. */}
                  <p style={{ padding: "var(--space-5)", color: "var(--tx)" }}>{APPS[w.app].name} content arrives in a later task. Simulated prototype.</p>
                </Window>
              ))}
            </WindowLayer>
          </main>
          <Toast />
        </Stage>
      )}
    </>
  );
}
