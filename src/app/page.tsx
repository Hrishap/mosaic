"use client";

import Link from "next/link";
import { useEffect } from "react";
import { createManualScheduler } from "../sim/scheduler";
import { ArrangePanel } from "../shell/ArrangePanel";
import { SPACE_IDS } from "../shell/fixtures";
import { DesktopEvents } from "../shell/DesktopEvents";
import { Command } from "../layers/Command";
import { ModeReview } from "../layers/ModeReview";
import { ModeSwitch } from "../layers/ModeSwitch";
import { Launcher } from "../layers/Launcher";
import { Search } from "../layers/Search";
import { Spaces } from "../layers/Spaces";
import { Menu } from "../shell/Menu";
import { isPanelLayer, sceneFromSearch } from "../shell/scenes";
import desktop from "../shell/Desktop.module.css";
import { MIN_DESKTOP_W } from "../shell/stageMath";
import { SmallScreen } from "../shell/SmallScreen";
import { Stage, useViewport } from "../shell/Stage";
import { Window, WindowLayer } from "../shell/Window";
import { Spine } from "../shell/Spine";
import { Banners } from "../panels/Banners";
import { Notifications } from "../panels/Notifications";
import { useNotify } from "../features/notify/store";
import { Quick } from "../panels/Quick";
import { AgentSheet } from "../panels/AgentSheet";
import { OfferCard } from "../panels/OfferCard";
import { ModeCard, ModeStatus } from "../panels/ModeCard";
import { Screen } from "../panels/Screen";
import { useQuick } from "../features/quick/store";
import { Toast } from "../shell/Toast";
import { Wallpaper } from "../shell/Wallpaper";
import { WORKSPACE_PANEL_ID, WorkspaceTabs, workspaceTabId } from "../shell/WorkspaceTabs";
import { AppBody } from "../shell/appBody";
import { useAI } from "../features/ai/store";
import { usePreferences } from "../store/preferences";
import { useSession } from "../features/session/store";
import { useSoftware, watchWindows } from "../features/software/store";
import { SessionLayer } from "../system/SessionLayer";
import { useHistory } from "../features/history/store";
import { useMemory } from "../features/memory/store";
import { useModes } from "../features/modes/store";
import { useAgents } from "../features/agents/store";
import { useRooms } from "../features/rooms/store";
import { useProject } from "../store/project";
import { swapScheduler, useShell } from "../store/shell";

export default function Home() {
  const viewport = useViewport();
  const sets = useShell((s) => s.sets);
  const current = useShell((s) => s.current);
  const layer = useShell((s) => s.layer);
  const away = useSession((s) => s.phase !== "desktop");
  const visit = useSession((s) => s.mode);
  // Back on the desktop: approvals that came in while away show once. They still wait for an answer.
  useEffect(() => {
    if (!away) useNotify.getState().arrive();
  }, [away]);
  useEffect(() => watchWindows(), []);
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      // Test hooks. __scheduler.manual() swaps the toast timer for one the test steps by hand.
      const w = window as unknown as { __shell: typeof useShell; __history: typeof useHistory; __project: typeof useProject; __session: typeof useSession; __notify: typeof useNotify; __ai: typeof useAI; __software: typeof useSoftware; __memory: typeof useMemory; __modes: typeof useModes; __agents: typeof useAgents; __rooms: typeof useRooms; __scheduler: { manual(): void; step(ms: number): void } };
      w.__shell = useShell;
      w.__history = useHistory;
      w.__project = useProject;
      w.__session = useSession;
      w.__ai = useAI;
      w.__notify = useNotify;
      w.__software = useSoftware;
      w.__memory = useMemory;
      w.__modes = useModes;
      w.__agents = useAgents;
      w.__rooms = useRooms;
      let manual = createManualScheduler();
      w.__scheduler = { manual: () => swapScheduler((manual = createManualScheduler())), step: (ms) => manual.step(ms) };
    }
    const scene = sceneFromSearch(window.location.search);
    useShell.getState().applyScene(scene.state);
    useSession.getState().load(scene.session);
    useNotify.getState().load(scene.notify);
    useQuick.getState().load(scene.notify);
    useSoftware.getState().load(scene.software);
    useMemory.getState().scene(scene.memory);
    useModes.getState().load(scene.modes); // like Memory: a named scene writes nothing
    useAgents.getState().load(scene.agents);
    useRooms.getState().load(scene.rooms);
    if (scene.id === "locknotes") usePreferences.setState({ lockPreview: "full" });
    if (scene.id === "command") useAI.getState().load("prepare");
  }, []);
  return (
    <>
      {viewport.w < MIN_DESKTOP_W ? (
        <SmallScreen />
      ) : (
        <Stage viewport={viewport}>
          <Toast />
          {/* Inert behind a session screen: no key, click or focus reaches the desktop, so nothing can be approved there. */}
          <div inert={away} aria-hidden={away || undefined} style={{ position: "absolute", inset: 0 }} data-testid="session-gate">
          <Spine />
          <main aria-label="Desktop" style={{ position: "absolute", inset: 0 }}>
            {/* Inert behind a layer: no key or focus reaches the desktop under it. */}
            <div className={desktop.desktop} data-testid="desktop" data-blur={isPanelLayer(layer) || undefined} inert={layer !== null}>
              <Wallpaper />
              <WorkspaceTabs />
              <p style={{ position: "absolute", left: "calc(var(--spine-w) + var(--space-4))", top: "var(--space-3)", color: "var(--mu)" }}>Simulated prototype</p>
              {/* Developer route; not an app, so the launcher does not list it. */}
              <Link prefetch={false} href="/guide" style={{ position: "absolute", left: "calc(var(--spine-w) + var(--space-4))", top: "var(--space-6)", color: "var(--mintx)", textDecoration: "underline" }}>Guide</Link>
              {visit && (
                <p role="status" style={{ position: "absolute", left: "calc(var(--spine-w) + var(--space-4))", top: "calc(var(--space-6) + var(--space-5))", color: "var(--ambx)" }}>
                  {visit === "safe" ? "Safe startup mode · restart to leave it" : "Guest session · nothing is kept"}
                </p>
              )}
              <WindowLayer id={WORKSPACE_PANEL_ID} labelledBy={workspaceTabId(current)}>
                {/* Keyed and ordered by uid, so a move between workspaces keeps the node where it is. */}
                {SPACE_IDS.flatMap((space) => sets[space].map((w) => ({ ...w, space })))
                  .sort((a, b) => a.uid - b.uid)
                  .map(({ uid, space, app }) => (
                    <Window key={uid} space={space} app={app}>
                      <AppBody app={app} />
                    </Window>
                  ))}
              </WindowLayer>
            </div>
            <Menu />
          </main>
          <ArrangePanel />
          <Notifications />
          <Quick />
          <Banners />
          <OfferCard />
          <ModeCard />
          <ModeStatus />
          <AgentSheet />
          {layer === "launcher" && <Launcher />}
          {layer === "spaces" && <Spaces />}
          {layer === "search" && <Search />}
          {layer === "command" && <Command />}
          {layer === "modereview" && <ModeReview />}
          {layer === "modeswitch" && <ModeSwitch />}
          </div>
          <DesktopEvents />
          <SessionLayer />
          <Screen />
        </Stage>
      )}
    </>
  );
}
