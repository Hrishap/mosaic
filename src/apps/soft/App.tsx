"use client";

import { permRows } from "../../features/software/engine";
import { CATALOG, type SoftId } from "../../features/software/fixtures";
import { useSoftware } from "../../features/software/store";
import { APPS } from "../../shell/apps";
import { Button } from "../../ui/Button";
import css from "./App.module.css";

// Source: design/source/SoftApp.dc.html. The placeholder window of an installed catalogue app.
export default function SoftApp({ id }: { id: SoftId }) {
  const installed = useSoftware((s) => s.apps[id]);
  const stale = useSoftware((s) => s.stale[id]);
  const c = CATALOG[id];
  const st = useSoftware.getState;
  const blocked = permRows(id, installed).filter((r) => !r.on && r.key !== "none").map((r) => r.name.toLowerCase());

  return (
    <div className={css.root}>
      <header className={css.head}>
        <span aria-hidden="true" className={css.tile} style={{ background: `var(${c.color})` }}>{c.mono}</span>
        <div className={css.title}>
          <div className={css.name}>{c.name} {installed?.ver ?? c.ver}</div>
          <div className={css.sim}>Simulated window. No real program is running.</div>
        </div>
        <Button size={32} onClick={() => st().openStore({ tab: "permissions", perm: id })}>Permissions</Button>
      </header>
      {stale && (
        <div role="status" className={css.stale}>
          <span>{stale}</span>
          <Button size={32} onClick={() => st().reopen(id)}>Reopen now</Button>
        </div>
      )}
      <div className={css.stage}>
        <svg className={css.art} viewBox="0 0 32 32" role="img" aria-label="Illustrative preview, not a real screenshot">
          <path d={APPS[`x-${id}`].glyph} style={{ fill: `var(${c.color})` }} />
        </svg>
        <div className={css.caption}>
          <strong>Illustrative preview</strong>
          <div className={css.limits}>{blocked.length ? `Blocked for this app: ${blocked.join(", ")}.` : "All requested permissions are currently allowed."}</div>
        </div>
      </div>
    </div>
  );
}
