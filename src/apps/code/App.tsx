"use client";

import { useEffect, useId, useState } from "react";
import { useAgents } from "../../features/agents/store";
import { Tab, TabList } from "../../ui/Tab";
import { useWindowSpace } from "../../shell/Window";
import { takeIntent } from "../../store/intent";
import { useProject } from "../../store/project";
import { CRUMB, SOURCE, project, type FileName } from "./fixtures";
import { goToBanner, openFile, type View } from "./highlight";
import css from "./App.module.css";

const NAMES = Object.keys(SOURCE) as FileName[];

export default function CodeApp() {
  const [view, setView] = useState<View>(openFile("pulse.ts"));
  const [tree, setTree] = useState(true);
  const uid = useId();
  const id = (n: string, kind: string) => `${uid}${kind}-${n.replace(/\W/g, "-")}`;
  const { fixed, ran } = useProject();
  const space = useWindowSpace();
  useEffect(() => takeIntent("code", space, (i) => { setView(openFile(i.file)); useAgents.getState().ownEditor(); }), [space]);
  const { source, files, banner, status, passed } = project(fixed, ran);
  const warn = view.file === "pulse.test.ts" && !passed;
  const [branch, changed, tests] = status.split(" · ");

  return (
    <div className={css.root}>
      <p className={css.label}>Simulated: read-only sample project, no real files</p>
      <div className={css.main}>
        <div className={css.rail}>
          <button type="button" className={css.railBtn} aria-expanded={tree} aria-controls={`${uid}tree`} onClick={() => setTree(!tree)}>Files</button>
        </div>
        {tree && (
          <nav id={`${uid}tree`} aria-label="File tree" className={css.tree}>
            <div className={css.proj}>devpulse</div>
            {files.map((f) => {
              const pad = { paddingLeft: 12 + f.depth * 14 };
              const badge = f.badge && <span className={css.badge} role="img" aria-label={f.badge === "M" ? "modified" : `${f.badge} failing`}>{f.badge}</span>;
              return f.open ? (
                <button key={f.name} type="button" className={css.file} style={pad} aria-current={view.file === f.open ? "true" : undefined} onClick={() => setView(openFile(f.open!))}>
                  <span>{f.name}</span>{badge}
                </button>
              ) : (
                <div key={f.name} className={`${css.file} ${css.dim}`} style={pad}><span>{f.name}</span>{badge}</div>
              );
            })}
          </nav>
        )}
        <div className={css.editor}>
          <TabList label="Open files" className={css.tabs}>
            {NAMES.map((n) => (
              <Tab key={n} id={id(n, "tab")} controls={id(n, "panel")} label={n} active={view.file === n} onSelect={() => setView(openFile(n))} />
            ))}
          </TabList>
          <div className={css.crumb}>{CRUMB[view.file]}</div>
          {NAMES.map((n) => (
            <div
              key={n}
              id={id(n, "panel")}
              role="tabpanel"
              aria-labelledby={id(n, "tab")}
              tabIndex={0}
              hidden={view.file !== n}
              className={css.code}
            >
              {source[n].map((parts, i) => {
                const hot = view.file === n && view.line === i + 1;
                return (
                  <div key={i} className={`${css.line} ${hot ? (warn ? css.hotWarn : css.hot) : ""}`} aria-current={hot ? "location" : undefined}>
                    <span className={css.num}><span aria-hidden="true">{hot ? "▸" : " "}</span>{i + 1}</span>
                    <span className={css.src}>
                      {parts.map(([t, k], j) => <span key={j} className={k ? css[k] : undefined}>{t}</span>)}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
          <div className={css.banner} data-passed={passed || undefined}>
            <div className={css.bannerText}>
              <strong>{banner.text}</strong>
              <span>{banner.detail}</span>
            </div>
            <button type="button" className={css.go} onClick={() => setView(goToBanner())}>Go to line</button>
          </div>
        </div>
      </div>
      <div className={css.status}>
        <span className={css.branch}>{branch}</span>
        <span>{changed}</span>
        <span className={passed ? css.pass : css.fail}>{tests}</span>
        <span className={css.grow} />
        <span>TypeScript</span>
        <span>UTF-8</span>
      </div>
    </div>
  );
}
