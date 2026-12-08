"use client";

// Source: design/source/MemPrivacy.dc.html.
import { useRef } from "react";
import { dayLabel, index, summary } from "../../features/memory/engine";
import { EXCLUSION_KINDS, type Exclusion, type MemData } from "../../features/memory/fixtures";
import { useMemory } from "../../features/memory/store";
import { focusWindow } from "../../shell/Spine";
import { usePreferences } from "../../store/preferences";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { num } from "./go";
import css from "./Memory.module.css";

const DEFAULTS = [".env files", "SSH keys", "credential folders", "password databases", "node_modules", ".git internals", "virtual environments", "system folders"];
const SUGGEST: [Exclusion["kind"], string][] = [["Sensitive location", "~/Projects/client-contracts"], ["Sensitive location", "~/Notes/private"], ["Folder", "~/Notes/study"], ["File type", "*.csv"]];
const AI = [["local", "On device", "On this computer. Nothing is sent out."], ["cloud", "Ask for cloud", "Asks before each send and shows the data."], ["off", "Disabled", "AI is off."]] as const;
const DEMOS: [NonNullable<MemData["demo"]>, string][] = [["service", "Search service down"], ["corrupt", "Damaged index"], ["storage", "Storage full"]];

function copy(text: string) {
  const say = useShell.getState().say;
  const blocked = () => say("Copy is blocked here", "Select the text and copy it yourself.", "amb");
  if (!navigator.clipboard?.writeText) return blocked();
  navigator.clipboard.writeText(text).then(() => say("Copied", "Metadata copied to the clipboard.", "mint"), blocked);
}

export function Privacy() {
  const s = useMemory();
  const ai = usePreferences((p) => p.ai);
  const sum = summary(s);
  const { ex, exKind, msg, exported, confirm } = s.ui;
  const enabled = sum.sources.filter((x) => x.perm);
  const asker = useRef<HTMLButtonElement>(null);
  const cancel = () => { s.patchUi({ confirm: null }); asker.current?.focus(); };
  const files = exported ? index(s).map((r) => ({ name: r.name, path: r.path, type: r.type, modified: dayLabel(r.day) })) : [];
  const exportText = JSON.stringify({ note: "Sample metadata. No file contents.", items: files.length, entries: files }, null, 1);
  const facts = [
    ["Stored at", "~/.local/share/mosaic/memory (sample path)"],
    ["Storage used", `${num(sum.used)} MB of 2 GB (sample)`],
    ["Last indexing", sum.last],
    ["Enabled folders", String(enabled.length)],
    ["Excluded", `8 default rules and ${s.excl.length} of yours`],
    ["Cloud sharing", "Off. The index is never uploaded."],
    ["AI privacy", AI.find(([v]) => v === ai)![2]],
  ];

  return (
    <div className={css.page}>
      <h2>Exclusions and privacy</h2>
      <p className={css.soft}>MOSAIC does not record your screen, keystrokes or activity. It reads only the files in folders you allow.</p>
      {confirm?.kind === "delete" && (
        <div role="alertdialog" aria-label="Delete memory index" className={css.danger} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
          <h3 className={css.lead}>Delete the memory index?</h3>
          <div className={css.halves}>
            <div>
              <strong className={css.removed}>Removed</strong>
              <p>Extracted text and thumbnails for {num(sum.total + sum.single)} indexed items<br />File metadata: names, dates, types<br />Suggested links and your corrections to them<br />The indexing activity log</p>
            </div>
            <div>
              <strong className={css.kept}>Kept</strong>
              <p>Every original file, unchanged<br />Your collections (items show as unindexed)<br />Your exclusions and folder choices<br />Action History</p>
            </div>
          </div>
          <p>The deleted index cannot be restored, but it can be rebuilt from your files. Indexing stays paused until you do.</p>
          <div className={css.wrap}>
            <Button variant="danger" onClick={s.deleteIndex}>Delete memory index</Button>
            <Button autoFocus onClick={cancel}>Cancel</Button>
          </div>
        </div>
      )}
      <div className={css.privacy}>
        <div>
          <div className={css.boundary}>
            <h3>Inside the boundary: enabled folders</h3>
            {enabled.map((x) => (
              <div key={x.id} className={css.between}>
                <span className={css.path}>{x.path}{x.gone ? " (drive not connected)" : ""}</span>
                <Button size={32} aria-label={`Revoke ${x.path}`} onClick={() => s.revoke(x.id)}>Revoke</Button>
              </div>
            ))}
            {!enabled.length && <p className={css.soft}>None. Nothing is remembered.</p>}
          </div>
          <div className={css.hazard} aria-hidden="true" />
          <div className={css.box}>
            <h3>Outside: never indexed by default</h3>
            <div className={css.wrap}>
              {DEFAULTS.map((d) => <span key={d} className={`${css.mono} ${css.rule}`}>{d}</span>)}
            </div>
            <h3>Your exclusions</h3>
            {s.excl.map((e) => (
              <div key={e.id} data-exclusion={e.value} className={css.exclusion}>
                <span className={css.soft}>{e.kind}</span>
                <span className={css.path}>{e.value}</span>
                <Button size={32} aria-label={`Remove exclusion ${e.value}`} onClick={() => s.include(e.id)}>Remove</Button>
              </div>
            ))}
            <form className={css.row} onSubmit={(e) => { e.preventDefault(); s.exclude(exKind, ex); }}>
              <select className={css.select} aria-label="Kind of exclusion" value={exKind} onChange={(e) => s.patchUi({ exKind: e.target.value as Exclusion["kind"], msg: "" })}>
                {EXCLUSION_KINDS.map((k) => <option key={k}>{k}</option>)}
              </select>
              <input type="text" className={css.input} aria-label="Path or file type to exclude" placeholder={exKind === "File type" ? ".csv" : exKind === "File" ? "~/Notes/diary.md" : "~/Notes/private"} value={ex} onChange={(e) => s.patchUi({ ex: e.target.value, msg: "" })} />
              <Button size={32} variant="primary" type="submit">Exclude</Button>
            </form>
            {msg && <div role="alert" className={css.caution}>{msg}</div>}
            <div className={css.wrap}>
              <span className={css.soft}>Suggested:</span>
              {SUGGEST.filter(([, value]) => !s.excl.some((e) => e.value === value)).map(([kind, value]) => (
                <Button key={value} size={32} className={css.mono} aria-label={`Exclude ${value}`} onClick={() => s.exclude(kind, value)}>{value}</Button>
              ))}
            </div>
          </div>
        </div>
        <div>
          <h3>Privacy dashboard</h3>
          <dl className={css.facts}>
            {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <div role="group" aria-label="AI model privacy" className={css.wrap}>
            {AI.map(([v, name]) => (
              <button key={v} type="button" className={css.pick} aria-pressed={ai === v} onClick={() => usePreferences.getState().set({ ai: v })}>{name}</button>
            ))}
          </div>
          <h3>Controls</h3>
          <div className={css.controls}>
            <Button onClick={s.indexing ? s.pauseAll : s.resumeAll}>{s.indexing ? "Pause all indexing" : "Resume all indexing"}</Button>
            <Button onClick={s.rebuild}>Rebuild index</Button>
            <Button aria-expanded={exported} onClick={() => s.patchUi({ exported: !exported })}>Export memory metadata</Button>
            <Button onClick={() => { useShell.getState().openSettings("memory"); focusWindow("settings"); }}>Manage permissions</Button>
            <Button ref={asker} variant="danger" disabled={s.deleted} onClick={() => s.patchUi({ confirm: { kind: "delete" } })}>Delete memory index</Button>
          </div>
          {exported && (
            <div>
              <p className={css.soft}>Preview of the export. No file is written in this demo.</p>
              <pre className={css.export} aria-label="Exported metadata" tabIndex={0}>{exportText}</pre>
              <Button size={32} onClick={() => copy(exportText)}>Copy metadata</Button>
            </div>
          )}
          <h3>Test problem states</h3>
          <p className={css.soft}>Demo controls. Nothing real breaks.</p>
          <div className={css.wrap}>
            {DEMOS.map(([id, name]) => (
              <button key={id} type="button" className={`${css.pick} ${css.demo}`} aria-pressed={s.demo === id} onClick={() => s.setDemo(s.demo === id ? null : id)}>{name}</button>
            ))}
            <Button size={32} onClick={s.reset}>Reset memory demo data</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
