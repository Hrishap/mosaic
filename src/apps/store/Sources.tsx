"use client";

// Source: design/source/SoftSources.dc.html.
import { CATALOG, SOFT_IDS, SOURCES, type Source } from "../../features/software/fixtures";
import { useSoftware } from "../../features/software/store";
import { Button } from "../../ui/Button";
import css from "./Store.module.css";

const GROUPS: [Source["group"], string, string][] = [
  ["flatpak", "Flatpak remotes", "Sandboxed desktop applications."],
  ["distro", "Distribution package sources", "System components and tools. Changing these needs administrator approval on a real system."],
];

export function Sources() {
  const s = useSoftware();
  return (
    <div className={css.page}>
      <h2 className={css.h30}>Software sources</h2>
      <p className={css.intro}>Software Center is a management screen over the package systems already used by Linux: Flatpak and the distribution’s package manager. It is not a new package format or a separate store.</p>
      {GROUPS.map(([group, name, note]) => (
        <section key={group}>
          <h3 className={css.groupHead}>{name}</h3>
          <div className={css.groupNote}>{note}</div>
          <ul className={css.ruled}>
            {SOURCES.filter((x) => x.group === group).map((x) => {
              const on = s.src[x.id];
              return (
                <li key={x.id} data-source={x.id} className={css.source}>
                  <div className={css.sourceId}>
                    <div className={css.sourceName}>{x.name}</div>
                    <div className={css.url}>{x.url}</div>
                  </div>
                  <div className={css.trust}>
                    <div>{x.trust}</div>
                    <div className={css.fine}>{x.sign}</div>
                  </div>
                  <div className={css.uses}>{SOFT_IDS.filter((id) => CATALOG[id].source === x.id).length} in catalog</div>
                  <button type="button" role="switch" aria-checked={on} aria-label={`${x.name} source`} className={`${css.switch} ${css.sourceSwitch}`} onClick={() => s.source(x.id)}>{on ? "Enabled" : "Disabled"}</button>
                  {/* Always mounted, so a change is announced. */}
                  <div role="status" className={css.sourceNote}>{on ? x.onText : x.offText}</div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className={css.sourcesFine}>“Signature checking” describes how a source is configured. It is not MOSAIC vouching for the software in it. Distribution addresses are placeholders on example.org because MOSAIC’s base distribution is not decided.</p>
      <div className={css.reset}>
        <Button onClick={() => s.show({ sheet: { kind: "reset" } })}>Reset demo data…</Button>
        <span className={css.soft}>Restores the sample applications, pins, permissions and sources.</span>
      </div>
    </div>
  );
}
