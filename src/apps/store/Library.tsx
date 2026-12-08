"use client";

// Source: design/source/SoftLibrary.dc.html.
import { sizeText } from "../../features/software/engine";
import { CATALOG, SOFT_IDS, SOURCES } from "../../features/software/fixtures";
import { isRunning, useSoftware, type View } from "../../features/software/store";
import { APPS } from "../../shell/apps";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { AppTile } from "./Art";
import css from "./Store.module.css";

const FILTERS: [View["filter"], string][] = [["all", "All"], ["running", "Running"], ["recent", "Recently used"], ["system", "System packages"]];
const EMPTY: Record<View["filter"], string> = {
  all: "No applications to show.",
  running: "Nothing from this list is running. Open an application to see it here.",
  recent: "No recently used applications.",
  system: "No applications to show.",
};
const BUILTINS = ["code", "web", "term", "files", "notes", "pdf", "settings"] as const;

export function Library() {
  const s = useSoftware();
  const sets = useShell((x) => x.sets);
  const { filter } = s.view;
  const all = SOFT_IDS.filter((id) => s.apps[id]);
  const total = all.reduce((n, id) => n + CATALOG[id].disk, 0);
  const big = [...all].sort((a, b) => CATALOG[b].disk - CATALOG[a].disk);
  const named = (id: (typeof all)[number]) => `${CATALOG[id].name} ${sizeText(CATALOG[id].disk)}`;
  const list = all.filter((id) =>
    filter === "running" ? isRunning(sets, id) : filter === "recent" ? s.apps[id]!.recent > 0 : filter === "system" ? CATALOG[id].source !== "flathub" : true);
  if (filter === "recent") list.sort((a, b) => s.apps[b]!.recent - s.apps[a]!.recent);

  return (
    <div className={css.page}>
      <div className={css.libHead}>
        <div>
          <h2 className={css.h30}>Installed</h2>
          <div className={css.sub}>{all.length} applications and packages · {all.filter((id) => isRunning(sets, id)).length} running</div>
        </div>
        <div className={css.storage}>
          <div className={css.storageHead}><span className={css.strong}>Application storage</span><span className={css.soft}>{sizeText(total)} · sample data</span></div>
          <div role="img" aria-label={`Storage by application: ${big.map(named).join(", ")}`} className={css.bars}>
            {big.map((id) => <span key={id} title={named(id)} style={{ flex: `${Math.max(CATALOG[id].disk, total / 80)} 1 0`, background: `var(${CATALOG[id].color})` }} />)}
          </div>
          <div className={css.legend}>
            {big.slice(0, 4).map((id) => <span key={id}><span aria-hidden="true" style={{ background: `var(${CATALOG[id].color})` }} />{named(id)}</span>)}
          </div>
        </div>
      </div>
      <div role="group" aria-label="Show" className={`${css.filterGroup} ${css.show}`}>
        {FILTERS.map(([id, name]) => (
          <button key={id} type="button" className={css.pick} aria-pressed={filter === id} onClick={() => s.show({ filter: id })}>{name}</button>
        ))}
      </div>
      <ul className={`${css.ruled} ${css.list}`}>
        {list.map((id) => {
          const c = CATALOG[id], st = s.apps[id]!, running = isRunning(sets, id);
          return (
            <li key={id} data-app={id} className={css.item}>
              <AppTile id={id} />
              <div className={css.who}>
                <button type="button" className={css.name} onClick={() => s.show({ app: id })}>{c.name}</button>
                {running && <span className={css.badge}>Running</span>}
                <div className={css.meta}>Version {st.ver} · {SOURCES.find((x) => x.id === c.source)!.name}</div>
              </div>
              <div className={css.used}>
                <div>{sizeText(c.disk)}</div>
                <div className={css.fine}>Last used: {st.used}</div>
              </div>
              <div className={css.itemActions}>
                {!c.noOpen && <Button size={32} variant="primary" aria-label={`Open ${c.name}`} onClick={() => s.open(id)}>Open</Button>}
                {running && <Button size={32} aria-label={`Close ${c.name}`} onClick={() => s.close(id)}>Close</Button>}
                {!c.noOpen && (
                  <>
                    <button type="button" className={css.pick} aria-pressed={st.pin} aria-label={`${st.pin ? "Unpin Spine" : "Pin Spine"}: ${c.name}`} onClick={() => s.pin(id)}>{st.pin ? "Unpin Spine" : "Pin Spine"}</button>
                    <button type="button" className={css.pick} aria-pressed={st.lpin} aria-label={`${st.lpin ? "Unpin launcher" : "Pin launcher"}: ${c.name}`} onClick={() => s.launcherPin(id)}>{st.lpin ? "Unpin launcher" : "Pin launcher"}</button>
                  </>
                )}
                <Button size={32} aria-label={`Permissions for ${c.name}`} onClick={() => s.show({ tab: "permissions", perm: id })}>Permissions</Button>
                <Button size={32} aria-label={`Details of ${c.name}`} onClick={() => s.show({ app: id })}>Details</Button>
                {c.fixed
                  ? <span className={css.fine}>Required by the system</span>
                  : <Button size={32} aria-label={`Uninstall ${c.name}`} onClick={() => s.show({ sheet: { kind: "remove", id } })}>Uninstall</Button>}
              </div>
            </li>
          );
        })}
      </ul>
      {!list.length && <p className={css.empty}>{EMPTY[filter]}</p>}
      <h3 className={css.builtinsHead}>Part of MOSAIC</h3>
      <div className={css.builtins}>
        {BUILTINS.map((id) => (
          <button key={id} type="button" className={css.builtin} onClick={() => (id === "settings" ? useShell.getState().openSettings() : useShell.getState().open(id))}>
            <span aria-hidden="true" style={{ background: `var(${APPS[id].color})` }} />{APPS[id].name}
          </button>
        ))}
      </div>
      <p className={css.fine}>Built-in applications are updated with the system and cannot be uninstalled here.</p>
    </div>
  );
}
