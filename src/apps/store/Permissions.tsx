"use client";

// Source: design/source/AppStore.dc.html, the Permissions view.
import { permRows, permSummary } from "../../features/software/engine";
import { CATALOG, SOFT_IDS, SOURCES } from "../../features/software/fixtures";
import { useSoftware } from "../../features/software/store";
import { Button } from "../../ui/Button";
import { AppTile } from "./Art";
import { PermRows } from "./PermRows";
import css from "./Store.module.css";

export function Permissions() {
  const s = useSoftware();
  const installed = SOFT_IDS.filter((id) => s.apps[id]);
  const id = installed.find((x) => x === s.view.perm) ?? installed[0]; // never empty: the kernel cannot be removed
  const c = CATALOG[id], source = SOURCES.find((x) => x.id === c.source)!;
  return (
    <div className={css.permView}>
      <div role="group" aria-label="Choose an application" className={css.permApps}>
        <div className={css.permAppsHead}>Installed applications</div>
        {installed.map((x) => (
          <button key={x} type="button" className={css.permApp} aria-pressed={x === id} onClick={() => s.show({ perm: x })}>
            <AppTile id={x} size={30} />
            <span>
              <span className={css.permName}>{CATALOG[x].name}</span>
              <span className={css.permSum}>{permSummary(x, s.apps[x])}</span>
            </span>
          </button>
        ))}
      </div>
      <div className={css.permMain}>
        <div className={css.permTitle}>
          <h2 className={`${css.h30} ${css.grow}`}>{c.name}</h2>
          <Button size={32} onClick={() => s.show({ app: id })}>Details</Button>
        </div>
        <div className={css.sub}>{source.name} · {source.type}</div>
        {s.stale[id] && (
          <div role="status" className={css.stale}>
            <span className={css.grow}>{s.stale[id]}</span>
            <Button size={32} onClick={() => s.reopen(id)}>Reopen now</Button>
          </div>
        )}
        <div className={`${css.ruled} ${css.permList}`}><PermRows id={id} rows={permRows(id, s.apps[id])} /></div>
        <div className={css.enforce}>
          <strong>Who enforces what</strong>
          <div><b className={css.sandboxWord}>Flatpak sandbox</b> limits are applied when an app starts.</div>
          <div><b className={css.nativeWord}>Needs MOSAIC</b> means the sandbox alone cannot enforce it; the operating system would have to.</div>
          <div><b className={css.nativeWord}>Not sandboxed</b> packages cannot be limited here at all.</div>
        </div>
      </div>
    </div>
  );
}
