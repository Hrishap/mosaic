"use client";

// Source: design/source/SoftUpdates.dc.html.
import { useState } from "react";
import { hasUpdate, sizeText } from "../../features/software/engine";
import { CATALOG, SOFT_IDS, SOURCES, type SoftId } from "../../features/software/fixtures";
import { useSoftware } from "../../features/software/store";
import { Button } from "../../ui/Button";
import { AppTile } from "./Art";
import { Progress } from "./Detail";
import css from "./Store.module.css";

function Pending({ id }: { id: SoftId }) {
  const [open, setOpen] = useState(false);
  const s = useSoftware();
  const c = CATALOG[id], job = s.jobs[id], fail = job ? undefined : s.fail[id], off = !s.src[c.source];
  const label = job ? "Cancel" : fail ? "Retry" : "Update";
  return (
    <li data-app={id} className={css.pending}>
      <div className={css.item}>
        <AppTile id={id} />
        <div className={css.who}>
          <button type="button" className={css.name} onClick={() => s.show({ app: id })}>{c.name}</button>
          <div className={css.versions}>{s.apps[id]!.ver} → <span>{c.next}</span></div>
          <div className={css.meta}>{sizeText(c.umb!)} · {SOURCES.find((x) => x.id === c.source)!.name}{c.restart ? " · requires restart" : ""}</div>
        </div>
        <div className={css.state}>
          {job ? <Progress job={job} /> : fail ? <div role="alert" className={css.failed}>Failed. {fail}</div> : null}
          {!job && off ? <div className={css.soft}>Its source is disabled</div> : !job && !fail && <div className={css.soft}>Waiting for you</div>}
        </div>
        <Button size={32} aria-expanded={open} aria-label={`${open ? "Hide changes" : "Changelog"}: ${c.name}`} onClick={() => setOpen(!open)}>{open ? "Hide changes" : "Changelog"}</Button>
        {/* One node for Update, Cancel and Retry, so the focus stays on it. */}
        <Button size={32} className={css.go} variant={job ? "default" : "amber"} disabled={!job && off} aria-label={`${label} ${c.name}`} onClick={() => (job ? s.cancel(id) : s.update(id))}>{label}</Button>
      </div>
      {open && (
        <div className={css.log}>
          <div className={css.fine}>What changes in {c.next} · sample changelog</div>
          <ul>{c.changes!.map((t) => <li key={t}>· {t}</li>)}</ul>
        </div>
      )}
    </li>
  );
}

export function Updates() {
  const s = useSoftware();
  const list = SOFT_IDS.filter((id) => hasUpdate(s, id));
  const done = SOFT_IDS.filter((id) => s.apps[id] && s.done[id] && !hasUpdate(s, id));
  const ready = list.some((id) => !s.jobs[id] && s.src[CATALOG[id].source]);
  const mb = list.reduce((n, id) => n + CATALOG[id].umb!, 0);
  return (
    <div className={css.page}>
      <div className={css.upHead}>
        <div aria-hidden="true" className={css.big}>{list.length}</div>
        <div className={css.grow}>
          <h2 className={css.h28}>{list.length > 0 && <span className={css.srOnly}>{list.length} </span>}{list.length === 1 ? "update available" : list.length ? "updates available" : "Up to date"}</h2>
          <div className={css.sub}>{list.length ? `${sizeText(mb)} in total · sample data` : "Checked against sample sources"}</div>
        </div>
        <Button size={46} variant="primary" disabled={!ready} onClick={() => s.updateAll()}>Update all</Button>
      </div>
      {s.restart && (
        <div role="status" className={css.restart}>
          <div className={css.grow}>
            <strong>Restart needed to finish</strong>
            <div>The new Linux kernel is in place but not in use until the computer restarts.</div>
          </div>
          <Button variant="amber" onClick={() => s.show({ sheet: { kind: "restart" } })}>Restart…</Button>
        </div>
      )}
      <ul className={`${css.ruled} ${css.below}`}>{list.map((id) => <Pending key={id} id={id} />)}</ul>
      {!list.length && <p className={css.upToDate}>Everything in this demo is up to date.</p>}
      {done.length > 0 && (
        <>
          <h3 className={css.doneHead}>Updated</h3>
          <ul>
            {done.map((id) => (
              <li key={id} className={css.doneRow}>
                <span className={css.badge}>Done</span>
                <span className={css.strong}>{CATALOG[id].name}</span>
                <span className={`${css.grow} ${css.soft}`}>now {s.apps[id]!.ver}{CATALOG[id].restart && s.restart ? " · in use after restart" : s.stale[id] ? " · in use after you reopen it" : ""}</span>
                {s.stale[id] && <Button size={32} aria-label={`Reopen ${CATALOG[id].name} now`} onClick={() => s.reopen(id)}>Reopen now</Button>}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={`${css.fine} ${css.below}`}>Simulated: no packages are downloaded. In this demo GIMP’s first attempt fails so you can see recovery. Turning Wi-Fi off also makes downloads fail.</p>
    </div>
  );
}
