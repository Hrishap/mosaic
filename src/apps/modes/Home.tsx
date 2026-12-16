import { useMemo } from "react";
import { layoutOf, plan } from "../../features/modes/engine";
import { iconPath, SPACES, tintOf } from "../../features/modes/fixtures";
import { docsOf, layoutIds, summaryOf } from "../../features/modes/form";
import { previewOf } from "../../features/modes/preview";
import { appName, installed, openTarget, readWorld, useModes } from "../../features/modes/store";
import { useAgents } from "../../features/agents/store";
import { useMemory } from "../../features/memory/store";
import { useNotify } from "../../features/notify/store";
import { useQuick } from "../../features/quick/store";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { Preview } from "./Preview";
import { useCtx } from "./ctx";
import css from "./Modes.module.css";

export function Home() {
  const m = useModes();
  const ctx = useCtx();
  useShell((s) => s.sets); useQuick((s) => s.focus); useNotify((s) => s.rules);
  const def = useAgents((s) => s.def), st = useAgents((s) => s.st);
  const sel = m.list.find((x) => x.id === m.ui.sel) ?? m.list[0];
  const pending = useMemo(() => plan(useModes.getState(), readWorld(m.display, m.brk), sel.id, "config", {}), [m, sel.id, def, st]); // eslint-disable-line react-hooks/exhaustive-deps -- readWorld reads them
  const lay = m.ui.look?.id === sel.id ? m.ui.look.layout : sel.layout;
  const L = layoutIds(sel);
  const active = m.active === sel.id;
  const tag = active ? "Active" : m.hinted?.mode === sel.id ? "Suggested" : m.previous === sel.id ? "Previous" : "";
  const mem = m.memory[sel.id];
  const other = lay !== sel.layout && !!layoutOf(sel, lay);
  const docs = sel.id === "study" || sel.docs.length ? docsOf(sel, ctx).slice(0, 3) : [];
  const unapproved = useMemory.getState().src.filter((x) => !x.removed && !x.perm).map((x) => x.path);
  const opts = { has: installed, name: appName };
  const layoutName = (id: string) => layoutOf(sel, id)?.name ?? id;
  return (
    <div className={css.scroll}>
      <div className={css.hero}>
        <svg width="46" height="46" viewBox="0 0 18 18" aria-hidden="true"><path d={iconPath(sel.icon)} fill={`var(${tintOf(sel.id)})`} fillRule="evenodd" /></svg>
        <div className={css.grow}><div className={css.row}><h2 className={css.title}>{sel.name}</h2>{tag && <span className={css.badge} data-tag={tag}>{tag}</span>}</div><p className={css.mu}>{sel.desc}</p></div>
        <Button variant="primary" onClick={() => m.review(sel.id, { layout: m.ui.look?.id === sel.id ? m.ui.look.layout : undefined })}>{active ? "Preview applying again" : "Preview switch"}</Button>
      </div>
      <div className={css.actions}>
        <Button size={32} onClick={() => m.editMode(sel.id, 0)}>Customize</Button>
        <Button size={32} onClick={() => m.duplicate(sel.id)}>Duplicate</Button>
        {sel.custom ? <Button size={32} variant="danger" onClick={() => m.askDelete(sel.id)}>Delete</Button> : <Button size={32} onClick={() => m.resetMode(sel.id)}>Reset to original</Button>}
        {m.undoable && active && <Button size={32} onClick={() => m.undo()}>Undo last switch</Button>}
        <span className={css.grow} />
        <span className={css.mono}>{!pending ? "" : pending.items.length === 0 ? "Matches your desktop now" : `${pending.items.length} ${pending.items.length === 1 ? "change" : "changes"} would be offered`}</span>
      </div>
      {m.ui.confirm === sel.id && (
        <div role="alertdialog" aria-label="Delete mode" className={css.confirm}>
          <div className={css.grow}><strong>Delete {sel.name}?</strong><div className={css.mu}>This cannot be restored. Only this configuration is removed. Apps, files, workspaces and current settings stay.</div></div>
          <Button size={32} variant="amber" onClick={() => m.remove(sel.id)}>Delete mode</Button>
          <Button size={32} onClick={() => m.cancelDelete()}>Keep it</Button>
        </div>
      )}
      <div className={css.cols}>
        <div>
          <div className={css.stage}><Preview pv={previewOf(sel, { ...opts, layout: lay })} /></div>
          <div role="group" aria-label="Layouts" className={css.layouts}>
            {L.map((id) => {
              const name = layoutName(id);
              return (
                <button key={id} type="button" className={css.lay} aria-pressed={id === lay} onClick={() => m.look(sel.id, id)}>
                  <span className={css.thumb}><Preview mini pv={previewOf(sel, { ...opts, layout: id })} /></span>
                  <span className={css.strong}>{name}</span>
                  <span className={css.mono}>{id === sel.layout ? "used by this mode" : id.startsWith("saved") ? "saved by you" : "also available"}</span>
                </button>
              );
            })}
          </div>
          <p className={css.mu}>{(lay && layoutOf(sel, lay)?.desc) || "This mode has no layout yet."}</p>
          {other && <Button size={32} className={css.gap} onClick={() => m.review(sel.id, { layout: lay })}>Preview switch with {layoutName(lay)}</Button>}
        </div>
        <div>
          {pending && pending.blocked.length > 0 && (
            <div className={css.attn}><strong>Needs attention</strong>{pending.blocked.map((b) => <div key={b.title} className={css.gap}><div>{b.title}</div><Button size={32} onClick={() => (b.act === "edit" ? m.editMode(sel.id, (b.v as { step?: number } | null)?.step ?? 0) : openTarget(b.act, b.v))}>{b.label}</Button></div>)}</div>
          )}
          <h3 className={css.h3}>What this mode does</h3>
          <dl className={css.dl}>{summaryOf(sel, ctx).map((r) => <div key={r.k} className={css.dlRow}><dt className={css.mono}>{r.k}</dt><dd>{r.v}</dd></div>)}</dl>
          {mem && (
            <div className={css.mem}>
              <h3 className={css.h3}>As you left it · {mem.when}</h3>
              <p className={css.mu}>{SPACES[mem.space]?.name} · {mem.wins.filter((w) => !w.min).length} windows open. Remembered per mode. This is not a workspace snapshot.</p>
              <div className={css.memStage}><Preview mini pv={previewOf(sel, { ...opts, wins: mem.wins })} /></div>
              {mem.wins.some((w) => !installed(w.app)) && <p className={css.warn}>Not available any more: {mem.wins.filter((w) => !installed(w.app)).map((w) => appName(w.app)).join(", ")}</p>}
              <div className={css.row}><Button size={32} onClick={() => m.review(sel.id, { source: "memory" })}>Preview restoring it</Button><Button size={32} onClick={() => m.forget(sel.id)}>Forget how I left it</Button></div>
            </div>
          )}
          {docs.length > 0 && (
            <div className={css.gap}>
              <h3 className={css.h3}>Suggested from approved folders</h3>
              {docs.map((f) => <div key={f.id} className={css.doc}><div>{f.name}</div><div className={css.mono}>{f.path}</div></div>)}
              {sel.id === "study" && unapproved.length > 0 && <><p className={css.mu}>Not looked in, because you have not approved it: {unapproved.join(", ")}</p><Button size={32} onClick={() => openTarget("memory", "sources")}>Review in Memory</Button></>}
            </div>
          )}
          {sel.id === "study" && <Button size={32} className={css.gap} onClick={() => m.simBreak()}>Simulate a break reminder (simulated)</Button>}
          <p className={css.small}>Sample configuration. Opening apps, moving windows and changing sound are simulated inside this prototype.</p>
        </div>
      </div>
    </div>
  );
}
