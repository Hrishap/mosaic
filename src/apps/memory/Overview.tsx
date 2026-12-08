"use client";

// Source: design/source/MemOverview.dc.html.
import { useState } from "react";
import { dayLabel, index, summary } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import { nav, num, preview } from "./go";
import css from "./Memory.module.css";

const NEVER = ".env files, SSH keys, credentials, password databases, node_modules, .git, virtual environments, system folders";
const KEY = ["Up to date", "Scanning files", "Index paused", "Permission required", "File unavailable", "Indexing failed"];
const ATTENTION = ["Permission required", "File unavailable", "Indexing failed"];

export function Overview() {
  const s = useMemory();
  const sum = summary(s);
  const [q, setQ] = useState("");
  const search = () => nav("search", { mode: "find", q, sel: null, meta: false });
  const items = sum.sources.reduce((a, x) => a + x.count, 0) || 1;
  const recent = index(s).filter((r) => r.day >= 24).sort((a, b) => b.day - a.day).slice(0, 4);
  const inside = sum.sources.filter((x) => x.searchable).map((x) => x.path);

  return (
    <div className={css.page}>
      <form className={css.row} onSubmit={(e) => { e.preventDefault(); search(); }}>
        <input type="text" className={`${css.input} ${css.ask}`} aria-label="Search memory" placeholder="Ask for a file: Find the API endpoint I changed last week" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button size={46} variant="primary" type="submit">Search memory</Button>
      </form>
      <div className={css.overview}>
        <div>
          <div className={css.total}>
            <div className={css.huge}>{num(sum.total)}</div>
            <div>
              <div className={css.lead}>items from {sum.folderCount} {sum.folderCount === 1 ? "folder" : "folders"}</div>
              <div className={css.soft}>{sum.single ? `plus ${sum.single} files you approved one by one` : "Sample values for this demo"}</div>
            </div>
          </div>
          <div role="img" aria-label="Share of indexed items by folder" className={css.bars}>
            {sum.sources.map((x, i) => x.count > 3 && <span key={x.id} data-key={i % 7} style={{ flexGrow: Math.max(x.count / items, 0.03) }} />)}
          </div>
          {sum.sources.map((x, i) => (
            <button key={x.id} type="button" className={css.folderRow} onClick={() => nav("sources", { inspect: x.id })}>
              <span className={css.swatch} data-key={x.count ? i % 7 : undefined} />
              <span className={css.path}>{x.path}</span>
              <span className={css.num}>{num(x.count)}</span>
              <span className={ATTENTION.includes(x.status) ? css.caution : css.soft}>{x.status}</span>
            </button>
          ))}
          <dl className={css.stats}>
            <div><dt>Last successful scan</dt><dd>{sum.last}</dd></div>
            <div>
              <dt>Index storage</dt>
              <dd>
                {num(sum.used)} MB of 2 GB
                <span className={css.track} aria-hidden="true">
                  <span className={css.fill} data-full={s.demo === "storage" || undefined} style={{ width: `${Math.min(100, Math.max(sum.used ? 3 : 0, sum.used / 20.48))}%` }} />
                </span>
              </dd>
            </div>
            <div><dt>Indexed folders</dt><dd>{sum.folderCount}</dd></div>
          </dl>
          <div role="group" aria-label="Quick actions" className={css.wrap}>
            <Button onClick={() => nav("sources", { adding: true })}>Add folder</Button>
            <Button onClick={s.indexing ? s.pauseAll : s.resumeAll}>{s.indexing ? "Pause indexing" : "Resume indexing"}</Button>
            <Button onClick={() => nav("privacy")}>Review exclusions</Button>
            <Button onClick={s.rebuild}>Rebuild index</Button>
          </div>
        </div>
        <div className={css.column}>
          <div className={css.boundary}>
            <h3>Inside memory</h3>
            <p className={css.soft}>{inside.length ? inside.join(" · ") : "No folder yet. Nothing is remembered."}</p>
            <div className={css.dashed} />
            <h3>Never indexed</h3>
            <p className={css.soft}>{NEVER}{s.excl.length ? `, and ${s.excl.length} of your own` : ""}</p>
          </div>
          {!!sum.scanning.length && (
            <div>
              <div className={css.between}><h3>Indexing now</h3><span className={css.mono}>{sum.percent}%</span></div>
              <div className={`${css.mono} ${css.soft}`}>{sum.scanning.join(" · ")}</div>
              <div className={css.track} aria-hidden="true"><span className={css.fill} style={{ width: `${sum.percent}%` }} /></div>
            </div>
          )}
          {!!sum.paused.length && (
            <div>
              <h3>Paused</h3>
              <div className={`${css.mono} ${css.soft}`}>{sum.paused.join(" · ")}</div>
            </div>
          )}
          {!!sum.attention.length && (
            <div>
              <h3 className={css.caution}>Needs attention</h3>
              {sum.attention.map((a) => (
                <button key={a.id} type="button" className={css.attention} onClick={() => nav("sources", { inspect: a.id })}>
                  <span className={css.mono}>{a.path}</span> · <strong>{a.status}</strong>
                  <span className={css.block}>{a.next}</span>
                </button>
              ))}
            </div>
          )}
          <div>
            <h3>Recent discoveries</h3>
            {recent.map((r) => (
              <button key={r.id} type="button" className={css.recent} onClick={() => preview(r.id)}>
                <span>{r.name}</span>
                <span className={`${css.mono} ${css.soft}`}>{dayLabel(r.day)}</span>
              </button>
            ))}
            {!recent.length && <p className={css.soft}>Nothing yet. New files from allowed folders appear here.</p>}
          </div>
        </div>
      </div>
      <div className={css.legend}>
        <strong>Status key</strong>
        {KEY.map((name) => <span key={name}><span className={css.dot} data-status={name} />{name}</span>)}
      </div>
    </div>
  );
}
