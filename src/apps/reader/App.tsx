"use client";

import { useId } from "react";
import { BYLINE, DIAGRAM, FILE, PAGES } from "./fixtures";
import css from "./App.module.css";

export default function ReaderApp() {
  const uid = useId();
  return (
    <div className={css.root}>
      <div className={css.bar}>
        <span className={css.file}>{FILE}</span>
        <span className={css.sim}>Simulated document, nothing read from disk</span>
      </div>
      <div className={css.scroll} tabIndex={0} role="region" aria-label={`${FILE}, ${PAGES.length} pages`}>
        {PAGES.map((p, i) => (
          <div key={p.title} className={css.page}><article className={css.sheet} aria-labelledby={`${uid}h-${i}`}>
            <p className={css.meta}>{BYLINE} · Page {i + 1} of {PAGES.length}</p>
            <h2 id={`${uid}h-${i}`} className={css.title}>{p.title}</h2>
            <div className={css.rule} aria-hidden="true" />
            <p>{p.p1}</p>
            {i === 0 && (
              <svg className={css.diagram} viewBox="0 0 400 130" role="img" aria-label={DIAGRAM}>
                <path d="M0 30H100V100H0Z" className={css.bx1} />
                <path d="M150 30H250V80L230 100H150Z" className={css.bx2} />
                <path d="M300 30H400V100H300Z" className={css.bx3} />
                <path d="M104 62H140V55L150 65L140 75V68H104ZM254 62H290V55L300 65L290 75V68H254Z" className={css.arrow} />
                <text x="50" y="70" textAnchor="middle" className={css.t1}>Clients</text>
                <text x="200" y="70" textAnchor="middle" className={css.t2}>Gateway</text>
                <text x="350" y="70" textAnchor="middle" className={css.t3}>Pulse v2</text>
              </svg>
            )}
            <p>{p.p2}</p>
          </article></div>
        ))}
      </div>
    </div>
  );
}
