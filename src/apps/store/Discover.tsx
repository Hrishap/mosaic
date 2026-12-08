"use client";

// Source: design/source/AppStore.dc.html: Discover home, one category, and search results.
import { hasUpdate } from "../../features/software/engine";
import { CATALOG, CATEGORIES, SOFT_IDS, type Category, type SoftId } from "../../features/software/fixtures";
import { useSoftware, type View } from "../../features/software/store";
import { Button } from "../../ui/Button";
import { AppTile, Art } from "./Art";
import css from "./Store.module.css";

const open = (app: SoftId) => useSoftware.getState().show({ app, sheet: null });
const show = (patch: Partial<View>) => useSoftware.getState().show(patch);
const inCategory = (name: Category) => SOFT_IDS.filter((id) => CATALOG[id].category === name);

// Tile corner shapes, in CATEGORIES order.
const SHAPES = ["M96 0V96H0Z", "M40 96V40h56v56Z", "M96 24A72 72 0 0 0 24 96H96Z", "M96 40L60 96H96Z", "M30 96L96 30V96Z", "M0 96V70h30V44h30V18h36v78Z"];
const COLUMNS: [string, SoftId[]][] = [["For study and writing", ["obsidian", "anki", "stellarium", "libreoffice"]], ["Everyday tools", ["thunderbird", "keepassxc", "audacity", "vlc"]]];

function Row({ id }: { id: SoftId }) {
  const s = useSoftware();
  const c = CATALOG[id], installed = s.apps[id], job = s.jobs[id];
  const label = job ? `${job.pct}%` : hasUpdate(s, id) ? "Update" : installed ? (c.noOpen ? "Details" : "Open") : "View";
  const act = () => (label === "Open" ? s.open(id) : label === "Update" ? show({ tab: "updates", app: null, q: "", cat: null }) : open(id));
  return (
    <li className={css.row}>
      <AppTile id={id} />
      <button type="button" className={css.rowText} onClick={() => open(id)}>
        <span className={css.rowName}>{c.name} <span className={css.rowCat}>{c.category}</span></span>
        <span className={css.rowSummary}>{c.summary}</span>
      </button>
      <Button size={32} className={css.act} variant={label === "Open" ? "primary" : label === "Update" ? "amber" : "default"} aria-label={`${label} ${c.name}`} onClick={act}>{label}</Button>
    </li>
  );
}

const Rows = ({ ids }: { ids: SoftId[] }) => <ul className={css.ruled}>{ids.map((id) => <Row key={id} id={id} />)}</ul>;

export function Results() {
  const view = useSoftware((s) => s.view);
  const apps = useSoftware((s) => s.apps);
  const needle = view.q.trim().toLowerCase(), words = needle.split(/\s+/);
  const inName = (id: SoftId) => Number(CATALOG[id].name.toLowerCase().includes(needle));
  const found = SOFT_IDS.filter((id) => {
    const c = CATALOG[id];
    const text = [c.name, c.category, c.summary, c.desc, c.by, ...c.features].join(" ").toLowerCase();
    return words.every((w) => text.includes(w)) && (view.status === "any" || (view.status === "installed") === !!apps[id]) && (!view.fcat || c.category === view.fcat);
  }).sort((a, b) => inName(b) - inName(a));
  return (
    <div className={css.page}>
      <h2 className={css.h26}><span role="status">{found.length} {found.length === 1 ? "result" : "results"} for “{view.q.trim()}”</span></h2>
      <div className={css.filters}>
        <div role="group" aria-label="Filter by status" className={css.filterGroup}>
          {([["any", "Any status"], ["installed", "Installed"], ["available", "Not installed"]] as const).map(([status, name]) => (
            <button key={status} type="button" className={css.pick} aria-pressed={view.status === status} onClick={() => show({ status })}>{name}</button>
          ))}
        </div>
        <div role="group" aria-label="Filter by category" className={css.filterGroup}>
          {[null, ...CATEGORIES.map((c) => c.name)].map((fcat) => (
            <button key={fcat ?? "all"} type="button" className={css.pick} aria-pressed={view.fcat === fcat} onClick={() => show({ fcat })}>{fcat ?? "All kinds"}</button>
          ))}
        </div>
      </div>
      {found.length ? <div className={css.below}><Rows ids={found} /></div> : (
        <div className={css.nothing}>
          <div className={css.nothingHead}>Nothing matches</div>
          <p>Try a task such as “photo”, “code” or “video”, or remove a filter. This demo catalog holds {SOFT_IDS.length} entries.</p>
          <Button onClick={() => show({ q: "", status: "any", fcat: null })}>Clear search and filters</Button>
        </div>
      )}
    </div>
  );
}

export function CategoryPage({ name }: { name: Category }) {
  const cat = CATEGORIES.find((c) => c.name === name)!;
  const [lead, ...rest] = inCategory(name);
  const c = CATALOG[lead];
  return (
    <div>
      <div className={css.catHead} style={{ background: `var(${cat.color})` }}>
        <button type="button" className={css.allCats} onClick={() => show({ cat: null })}>All categories</button>
        <h2>{cat.name}</h2>
        <span className={css.catLine}>{cat.line}</span>
        <div role="group" aria-label="Other categories" className={css.filterGroup}>
          {CATEGORIES.filter((x) => x.name !== name).map((x) => (
            <button key={x.name} type="button" className={css.otherCat} onClick={() => show({ cat: x.name })}>{x.name}</button>
          ))}
        </div>
      </div>
      <div className={css.catBody}>
        <button type="button" className={css.lead} onClick={() => open(lead)}>
          <span className={css.leadArt}><Art kind={c.kind} color={c.color} hidden /></span>
          <span className={css.leadText}>
            <span className={css.leadName}>{c.name}</span>
            <span>{c.desc}</span>
          </span>
        </button>
        <div className={css.rest}><Rows ids={rest} /></div>
      </div>
    </div>
  );
}

export function Home() {
  const hero = CATALOG.blender, second = CATALOG.vscode, third = CATALOG.krita;
  return (
    <div className={css.page}>
      <div className={css.picks}>
        <div className={css.hero}>
          <Art kind={hero.kind} color={hero.color} />
          <div className={css.pitch} style={{ boxShadow: `inset 0 5px 0 var(${hero.color})` }}>
            <h2>{hero.name}</h2>
            <p>Model, animate and render in one place.</p>
            <Button variant="primary" onClick={() => open("blender")}>View {hero.name}</Button>
          </div>
        </div>
        <div className={css.side}>
          <button type="button" className={css.second} onClick={() => open("vscode")}>
            <span className={css.secondArt}><Art kind={second.kind} color={second.color} hidden /></span>
            <span className={css.secondText}>
              <span className={css.secondName}>{second.name}</span>
              <span className={css.secondPitch}>A code editor with terminals, debugging and extensions.</span>
            </span>
          </button>
          <button type="button" className={css.third} style={{ background: `var(${third.color})` }} onClick={() => open("krita")}>
            <span className={css.thirdText}>
              <span className={css.thirdName}>{third.name}</span>
              <span>Digital painting with brushes made for artists.</span>
            </span>
            <span className={css.thirdArt}><Art kind={third.kind} color={third.color} alt hidden /></span>
          </button>
        </div>
      </div>
      <h2 className={css.h20}>Browse by kind of work</h2>
      <div className={css.cats}>
        {CATEGORIES.map((c, i) => (
          <button key={c.name} type="button" className={css.cat} style={{ background: `var(${c.color})` }} onClick={() => show({ cat: c.name })}>
            <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true"><path d={SHAPES[i]} /></svg>
            <span className={css.catName}>{c.name}</span>
            <span className={css.catApps}>{inCategory(c.name).map((id) => CATALOG[id].name).join(", ")}</span>
          </button>
        ))}
      </div>
      <div className={css.columns}>
        {COLUMNS.map(([name, ids]) => (
          <div key={name} className={css.column}>
            <h2 className={css.h20}>{name}</h2>
            <Rows ids={ids} />
          </div>
        ))}
      </div>
    </div>
  );
}
