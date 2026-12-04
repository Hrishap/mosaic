"use client";

import { useId, useState } from "react";
import { Tab, TabList } from "../../ui/Tab";
import { areaPath, chartPoints, H, linePath, scoreState, summary, W } from "./derive";
import { CHECKS, DAYS, DOCS, REPO, REPOS, SCORES, TABS, type TabId } from "./fixtures";
import css from "./App.module.css";

const pts = chartPoints(SCORES);
const score = SCORES[SCORES.length - 1];

export default function BrowserApp() {
  const [tab, setTab] = useState<TabId>("dash");
  const uid = useId();
  const url = TABS.find((t) => t.id === tab)!.url;
  return (
    <div className={css.root}>
      <TabList label="Browser tabs" className={css.tabs}>
        {TABS.map((t) => (
          <Tab key={t.id} id={`${uid}tab-${t.id}`} controls={`${uid}panel-${t.id}`} label={t.name} active={tab === t.id} onSelect={() => setTab(t.id)} className={css.tab} />
        ))}
      </TabList>
      <div className={css.bar}>
        <p className={css.url}><span className={css.dot} aria-hidden="true" /><span className={css.sr}>Address, read-only: </span>{url}</p>
        <span className={css.sim}>Simulated page, no network</span>
      </div>
      <div id={`${uid}panel-dash`} role="tabpanel" aria-labelledby={`${uid}tab-dash`} tabIndex={0} hidden={tab !== "dash"} data-theme="light" className={`${css.page} ${css.dash}`}>
        {/* Web pages are light in both themes; the site's own sidebar is dark (source AppWeb). */}
        <div className={css.side} data-theme="dark">
          <strong className={css.brand}>DevPulse</strong>
          <span className={css.shead} aria-hidden="true">Repositories</span>
          <ul className={css.repos} aria-label="Repositories">
            {REPOS.map(([name, s]) => (
              <li key={name} className={css.repoRow} aria-current={name === REPO ? "true" : undefined}><span>{name}</span><span className={css.rscore}>{s}</span></li>
            ))}
          </ul>
        </div>
        <div className={css.main}>
        <div className={css.hero}>
          <span className={css.score} data-testid="web-score">{score}</span>
          <div>
            <h2 className={css.repo}>{REPO}</h2>
            <p className={css.sub}>Pulse score, last 7 days · <strong>{scoreState(score)}</strong></p>
          </div>
        </div>
        <svg className={css.chart} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <path d={areaPath(pts)} className={css.area} />
          <path d={linePath(pts)} className={css.line} />
          <path d={`M0 ${H - 1}H${W}`} className={css.axis} />
        </svg>
        <table className={css.table}>
          <caption className={css.sr}>{summary(DAYS, SCORES)}</caption>
          <thead><tr>{DAYS.map((d) => <th key={d} scope="col">{d}</th>)}</tr></thead>
          <tbody><tr>{SCORES.map((s, i) => <td key={DAYS[i]}>{s}</td>)}</tr></tbody>
        </table>
        <h3 className={css.h}>Recent checks</h3>
        <ul className={css.checks}>
          {CHECKS.map((c) => (
            <li key={c.name} className={css.check}>
              <span className={`${css.mark} ${c.result === "warn" ? css.warn : css.pass}`}>{c.result === "warn" ? "!" : "ok"}</span>
              <span className={css.cname}>{c.name}</span>
              <span className={css.when}>{c.when} · {c.detail}</span>
            </li>
          ))}
        </ul>
        </div>
      </div>
      <div id={`${uid}panel-docs`} role="tabpanel" aria-labelledby={`${uid}tab-docs`} tabIndex={0} hidden={tab !== "docs"} data-theme="light" className={`${css.page} ${css.docs}`}>
        <h2 className={css.dtitle}>{DOCS.title}</h2>
        <p className={css.sub}>{DOCS.meta}</p>
        <p>{DOCS.intro}</p>
        <pre className={css.route}>{DOCS.route}</pre>
        <p>{DOCS.outro}</p>
      </div>
    </div>
  );
}
