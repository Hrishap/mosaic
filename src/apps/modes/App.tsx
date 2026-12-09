"use client";

import { iconPath, tintOf } from "../../features/modes/fixtures";
import { useModes } from "../../features/modes/store";
import { Button } from "../../ui/Button";
import { Editor } from "./Editor";
import { Home } from "./Home";
import { Suggest } from "./Suggest";
import css from "./Modes.module.css";

// Source: design/source/AppModes.dc.html. Simulated: modes arrange this prototype's sample windows only.
export default function ModesApp() {
  const page = useModes((s) => s.ui.page);
  const msg = useModes((s) => s.ui.msg);
  return (
    <div className={css.app}>
      <Side />
      <div className={css.main}>
        {msg && <p role="status" className={css.msg}>{msg}</p>}
        <div className={css.page}>{page === "home" ? <Home /> : page === "edit" ? <Editor /> : <Suggest />}</div>
      </div>
    </div>
  );
}

function Side() {
  const list = useModes((s) => s.list);
  const active = useModes((s) => s.active);
  const previous = useModes((s) => s.previous);
  const recent = useModes((s) => s.recent);
  const hinted = useModes((s) => s.hinted);
  const sel = useModes((s) => s.ui.sel);
  const page = useModes((s) => s.ui.page);
  const draftId = useModes((s) => s.draft?.id);
  const m = useModes.getState;
  const name = (id: string) => list.find((x) => x.id === id)?.name ?? "";
  const row = (x: (typeof list)[number]) => {
    const tag = active === x.id ? "Active" : hinted?.mode === x.id ? "Suggested" : previous === x.id ? "Previous" : x.custom ? "custom" : "";
    const on = page !== "suggest" && (page === "edit" && draftId ? draftId : sel) === x.id;
    return (
      <button key={x.id} type="button" className={css.side} aria-current={on} aria-label={`${x.name}${tag && tag !== "custom" ? `, ${tag}` : ""}`} data-on={on} style={{ "--tint": `var(${tintOf(x.id)})` } as never} onClick={() => m().select(x.id)}>
        <svg width="22" height="22" viewBox="0 0 18 18" aria-hidden="true"><path d={iconPath(x.icon)} fill={`var(${tintOf(x.id)})`} fillRule="evenodd" /></svg>
        <span className={css.sideName}><span className={css.strong}>{x.name}</span><span className={css.tag} data-tag={tag}>{tag}</span></span>
      </button>
    );
  };
  return (
    <div className={css.rail}>
      <div className={css.railHead}><h2 className={css.title}>Adaptive Modes</h2><p className={css.mono}>Active: {name(active ?? "") || "No mode"} · simulated</p></div>
      <nav aria-label="Modes" className={css.nav}>
        <p className={css.label}>built in</p>
        {list.filter((x) => !x.custom).map(row)}
        <p className={css.label}>yours</p>
        {list.filter((x) => x.custom).map(row)}
        {!list.some((x) => x.custom) && <p className={css.none}>None yet.</p>}
        <button type="button" className={css.create} onClick={() => m().newDraft()}>New custom mode</button>
      </nav>
      <div className={css.railFoot}>
        {recent.length > 0 && <><p className={css.mono}>recently used</p><p className={css.recent}>{recent.map(name).filter(Boolean).join(", ")}</p></>}
        {previous && name(previous) && <Button size={32} className={css.wide} onClick={() => m().review(previous, { source: m().memory[previous] ? "memory" : "config" })}>Return to {name(previous)}</Button>}
        <button type="button" className={css.sug} aria-current={page === "suggest"} onClick={() => m().page("suggest")}>Suggestions</button>
      </div>
    </div>
  );
}
