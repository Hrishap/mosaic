"use client";

// Source: design/source/SoftDetail.dc.html.
import { useState } from "react";
import { hasUpdate, permRows, sizeText, type Job } from "../../features/software/engine";
import { CATALOG, SOURCES, type SoftId } from "../../features/software/fixtures";
import { useSoftware } from "../../features/software/store";
import { Button } from "../../ui/Button";
import { AppTile, Art } from "./Art";
import { PermRows } from "./PermRows";
import css from "./Store.module.css";

/** Only the phase is live: a percentage in the region would be announced on every tick. */
export function Progress({ job }: { job: Job }) {
  const label = job.phase === "download" ? "Downloading" : job.type === "update" ? "Applying update" : "Installing";
  return (
    <>
      <div className={css.jobLabel}><span role="status">{label}</span> · {job.pct}%</div>
      <div role="progressbar" aria-label={label} aria-valuenow={job.pct} aria-valuemin={0} aria-valuemax={100} className={css.track}>
        <div className={css.fill} data-phase={job.phase} style={{ transform: `scaleX(${job.pct / 100})` }} />
      </div>
    </>
  );
}

export function Detail({ id }: { id: SoftId }) {
  const [alt, setAlt] = useState(false);
  const s = useSoftware();
  const c = CATALOG[id], installed = s.apps[id], job = s.jobs[id], fail = job ? undefined : s.fail[id];
  const source = SOURCES.find((x) => x.id === c.source)!;
  const off = !s.src[c.source], update = hasUpdate(s, id);
  const version = installed?.ver ?? c.ver;
  const facts = [
    ["Version", update ? `${version} (update ${c.next} available)` : version],
    ["Publisher", c.by],
    ["Package source", source.name],
    ["Package", c.pkg],
    ["Package type", source.type],
    ["Download size", sizeText(c.mb)],
    ["Installed size", sizeText(c.disk)],
    ...(c.packaging ? [["Packaging", c.packaging]] : []),
  ];

  return (
    <div className={css.page}>
      <Button size={32} onClick={() => s.show({ app: null, sheet: null })}>Back</Button>
      <div className={css.detail}>
        <div className={css.about}>
          <div className={css.shot}><Art kind={c.kind} color={c.color} alt={alt} /></div>
          <div className={css.thumbs}>
            {[false, true].map((v, i) => (
              <button key={i} type="button" className={css.thumb} aria-pressed={alt === v} aria-label={`Preview ${i + 1}`} onClick={() => setAlt(v)}>
                <Art kind={c.kind} color={c.color} alt={v} hidden />
              </button>
            ))}
            <span className={css.fine}>Illustrative previews, not real screenshots</span>
          </div>
          <p className={css.desc}>{c.desc}</p>
          <ul className={`${css.features} ${css.ruled}`}>
            {c.features.map((f) => (
              <li key={f}><span aria-hidden="true" style={{ background: `var(${c.color})` }} />{f}</li>
            ))}
          </ul>
          <h3 className={css.factsHead}>Package details</h3>
          <dl>
            {facts.map(([k, v]) => (
              <div key={k} className={css.fact}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <p className={`${css.fine} ${css.below}`}>Versions, sizes and permission lists are sample data. A real build would read them from the package source.</p>
        </div>
        <div className={css.aside}>
          <div className={css.identity}>
            <AppTile id={id} size={72} />
            <div>
              <h2 className={css.appName}>{c.name}</h2>
              <div className={css.byline}>{c.by} · {c.category}</div>
            </div>
          </div>
          <div className={css.box} style={{ boxShadow: `inset 0 4px 0 var(${c.color})` }}>
            {!installed && !job && !fail && (
              <div className={css.actions}>
                <Button variant="primary" disabled={off} onClick={() => s.show({ sheet: { kind: "install", id } })}>Install</Button>
                <span className={css.soft}>{sizeText(c.mb)} download · {source.name}</span>
              </div>
            )}
            {off && (
              <p className={css.warn}>
                {source.name} is disabled. <button type="button" className={css.link} onClick={() => s.show({ tab: "sources", app: null, q: "" })}>Open software sources</button>
              </p>
            )}
            {job && (
              <>
                <Progress job={job} />
                <div className={css.jobFoot}>
                  <span>Step {job.phase === "install" ? 2 : 1} of 2 · simulated</span>
                  <Button size={32} onClick={() => s.cancel(id)}>Cancel</Button>
                </div>
              </>
            )}
            {fail && (
              <>
                <div role="alert" className={css.fail}>{fail}</div>
                <Button variant="primary" disabled={off} onClick={() => (installed ? s.update(id) : s.install(id))}>Try again</Button>
              </>
            )}
            {installed && (
              <>
                {s.fresh[id] ? (
                  <>
                    <div role="status" className={css.done}>Installed in this demo</div>
                    <p className={css.ready}>{c.name} {version} is ready. Nothing was installed on your real computer.</p>
                  </>
                ) : (
                  <div className={css.ready}>Installed · version {version}</div>
                )}
                <div className={css.actions}>
                  {!c.noOpen && <Button variant="primary" onClick={() => s.open(id)}>Open application</Button>}
                  {update && <Button variant="amber" onClick={() => s.show({ tab: "updates", app: null, q: "" })}>Update to {c.next}</Button>}
                  {!c.fixed && <Button onClick={() => s.show({ sheet: { kind: "remove", id } })}>Uninstall</Button>}
                </div>
                {!c.noOpen && (
                  <div className={css.pins}>
                    <button type="button" className={css.pick} aria-pressed={installed.pin} aria-label={`${installed.pin ? "Unpin from Spine" : "Pin to Spine"}: ${c.name}`} onClick={() => s.pin(id)}>{installed.pin ? "Unpin from Spine" : "Pin to Spine"}</button>
                    <button type="button" className={css.pick} aria-pressed={installed.lpin} aria-label={`${installed.lpin ? "Unpin from launcher" : "Pin to launcher"}: ${c.name}`} onClick={() => s.launcherPin(id)}>{installed.lpin ? "Unpin from launcher" : "Pin to launcher"}</button>
                    <button type="button" className={css.pick} onClick={() => s.openStore({ tab: "permissions", perm: id })}>View permissions</button>
                  </div>
                )}
              </>
            )}
          </div>
          <h3 className={css.permsHead}>{installed ? "Permissions" : "Permissions it will ask for"}</h3>
          <p className={css.permsNote}>
            {c.source !== "flathub" ? "This distribution package is not sandboxed. It runs with the access of the account that starts it." : installed ? "Changes apply the next time the app opens." : "Review these before installing. You can change supported ones afterwards."}
          </p>
          <PermRows id={id} rows={permRows(id, installed)} />
        </div>
      </div>
    </div>
  );
}
