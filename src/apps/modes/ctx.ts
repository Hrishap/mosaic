import { useMemo } from "react";
import { agentName } from "../../features/agents/engine";
import { useAgents } from "../../features/agents/store";
import type { Ctx } from "../../features/modes/form";
import { index, sources } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { appName, installed, useModes } from "../../features/modes/store";
import { useNotify } from "../../features/notify/store";
import { useSoftware } from "../../features/software/store";

/** What the form and summary read from the rest of the desktop; recomputed only when one of those changes. */
export function useCtx(): Ctx {
  const apps = useSoftware((s) => s.apps);
  const colls = useMemory((s) => s.colls);
  const src = useMemory((s) => s.src);
  const excl = useMemory((s) => s.excl);
  const deleted = useMemory((s) => s.deleted);
  const display = useModes((s) => s.display);
  const important = useNotify((s) => s.rules.important);
  const st = useAgents((s) => s.st);
  const custom = useAgents((s) => s.custom);
  return useMemo(() => {
    const mem = useMemory.getState();
    return {
      has: installed, name: appName, important, display,
      agentName: (id) => agentName(useAgents.getState(), id), agentReady: (id) => st[id] === "ready",
      colls: colls.map((c) => ({ id: c.id, name: c.name, n: c.items.length, files: c.items.filter((i) => i.k === "file").map((i) => i.id) })),
      folders: sources(mem).filter((x) => x.perm && !x.files).map((x) => x.path),
      files: index(mem).map((r) => ({ id: r.id, name: r.name, path: r.path, ws: r.ws })),
    };
    // apps, src, excl, deleted and custom are inputs through the stores read above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apps, colls, src, excl, deleted, display, important, st, custom]);
}
