"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "../../ui/Button";
import { useHistory } from "../../features/history/store";
import { focusWindow } from "../../shell/Spine";
import { useShell } from "../../store/shell";
import { useWindowSpace } from "../../shell/Window";
import { useFiles } from "../../store/files";
import { takeIntent } from "../../store/intent";
import { undoEntry } from "../../store/undo";
import { PLACES } from "./fixtures";
import { children, HOME, inTrash, newFolder, pathOf, rename, restore, trash, TRASH, type FilesState, type Outcome } from "./filesEngine";
import css from "./App.module.css";

export default function FilesApp() {
  const uid = useId();
  const fs = useFiles((s) => s.fs); // shared by every Files window; folder and selection stay here
  const [folder, setFolder] = useState(HOME);
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState<{ text: string; warn: boolean; entry?: string } | null>(null);
  const [last, setLast] = useState<string | null>(null); // History entry of the last change made here
  const lastEntry = useHistory((s) => s.entries.find((e) => e.id === last));
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const space = useWindowSpace();

  // "Show in Files": open the item's folder with the item selected.
  useEffect(
    () =>
      takeIntent("files", space, ({ id }) => {
        const parent = useFiles.getState().fs.nodes[id]?.parent;
        if (!parent) return;
        setFolder(parent);
        setSel(id);
        setEditing(null);
        setErr("");
        setNote(null);
      }),
    [space],
  );

  const items = children(fs, folder);
  const inBin = folder === TRASH;
  const active = sel && items.some((n) => n.id === sel) ? sel : null;
  const tab = active ?? items[0]?.id; // roving tabindex: one stop in the list
  const cur = active ? fs.nodes[active] : null;
  const runnable = cur?.id === "f1" && !inBin; // the one sample script
  const toSafe = () => {
    useShell.getState().open("safe"); // opens the window only: nothing runs until Run is pressed there
    focusWindow("safe");
  };
  const say = (text: string, warn = false, entry?: string) => setNote({ text, warn, entry });

  // After a change the focused row may be gone: put focus back inside Files, never on <body>.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      (listRef.current?.querySelector<HTMLElement>('[tabindex="0"]') ?? rootRef.current)?.focus();
    }
  });

  // Runs one engine call. Success: the shared tree changes, History records it, and a status message.
  const run = (o: Outcome, then?: (next: FilesState, id?: string) => void) => {
    if (!o.ok) return say(o.error, true), false;
    const { entry } = useFiles.getState().apply(o);
    if (entry) setLast(entry);
    say(o.message, false, entry);
    then?.(o.state, o.id);
    return true;
  };

  const go = (id: string) => {
    setFolder(id);
    setSel(null);
    setEditing(null);
    setErr("");
    setNote(null);
  };
  const startRename = () => {
    if (!cur) return say("Select an item first.", true);
    if (inBin) return say("Items in Trash cannot be renamed. Restore it first.", true);
    setDraft(cur.name);
    setErr("");
    setEditing(cur.id);
  };
  const stopEdit = () => (setEditing(null), setErr(""));
  const commit = () => {
    if (!editing) return;
    const o = rename(fs, editing, draft);
    if (!o.ok) return setErr(o.error), say(o.error, true);
    run(o);
    stopEdit();
    refocus.current = true;
  };
  const toTrash = () => {
    if (!cur) return say("Select an item first.", true);
    const at = items.indexOf(cur);
    if (run(trash(fs, cur.id), () => setSel((items[at + 1] ?? items[at - 1])?.id ?? null))) refocus.current = true;
  };
  const doRestore = () => {
    if (!cur) return say("Select an item first.", true);
    const at = items.indexOf(cur);
    if (run(restore(fs, cur.id), () => setSel((items[at + 1] ?? items[at - 1])?.id ?? null))) refocus.current = true;
  };
  const makeFolder = () =>
    run(newFolder(fs, folder), (next, id) => {
      if (!id) return;
      setSel(id);
      setDraft(next.nodes[id].name);
      setEditing(id);
    });
  const doUndo = () => {
    if (!last) return;
    const r = undoEntry(last);
    if (!r.ok) return say(r.error, true);
    stopEdit();
    // Undoing the folder being viewed sends it to Trash: do not stay inside it.
    if (folder !== TRASH && !inTrash(fs, folder) && inTrash(useFiles.getState().fs, folder)) setFolder(HOME);
    say("Undone. Nothing else was touched.");
    refocus.current = true;
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement) return; // typing in the rename box is never a Files shortcut
    const mod = e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "n";
    if (e.key === "F2" || e.key === "Delete" || mod) {
      e.preventDefault();
      if (e.key === "F2") startRename();
      else if (e.key === "Delete") toTrash();
      else makeFolder();
    }
    else if ((e.target as HTMLElement).getAttribute("role") === "option" && ["ArrowDown", "ArrowUp", "Home", "End", "Enter"].includes(e.key)) {
      e.preventDefault();
      if (e.key === "Enter") return runnable ? toSafe() : active && fs.nodes[active].kind === "dir" ? go(active) : undefined;
      const at = items.findIndex((n) => n.id === tab);
      const i = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : Math.min(items.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
      setSel(items[i].id);
      setNote(null);
      refocus.current = true;
    }
  };

  const parent = fs.nodes[folder].parent;
  const title = PLACES.find((p) => p.id === folder)?.label ?? fs.nodes[folder].name;
  // A change undone from History no longer reads as done here.
  const undone = note?.entry && note.entry === lastEntry?.id && lastEntry.undone;
  const status = undone ? { text: "Undone. Nothing else was touched.", warn: false } : note ?? { text: runnable ? "Unverified script. Open runs it in Safe Space only." : cur ? `${cur.name} selected · F2 rename · Delete moves to Trash (reversible)` : `${items.length} ${items.length === 1 ? "item" : "items"}`, warn: false };

  return (
    // Keys are handled here on the Files root only, never on window or document.
    <div ref={rootRef} tabIndex={-1} className={css.root} onKeyDown={onKeyDown}>
      <nav aria-label="Places" className={css.nav}>
        {PLACES.map((p) => (
          <button key={p.id} type="button" className={css.place} aria-current={folder === p.id ? "page" : undefined} onClick={() => go(p.id)}>
            <span>{p.label}</span>
            <span className={css.count}>{children(fs, p.id).length}</span>
          </button>
        ))}
        <p className={css.drive}>Drive “ASSETS” is not connected</p>
      </nav>
      <div className={css.main}>
        <header className={css.head}>
          <h2 className={css.title}>{title}</h2>
          <p className={css.path}>{pathOf(fs, folder)}</p>
          <p className={css.sim}>Simulated: no real file system, nothing is saved</p>
        </header>
        <div role="toolbar" aria-label="File actions" className={css.bar}>
          <Button size={32} disabled={!parent} onClick={() => parent && go(parent)}>Up</Button>
          <Button size={32} disabled={inBin} onClick={makeFolder} title="Ctrl Shift N">New folder</Button>
          <Button size={32} disabled={!cur || inBin} onClick={startRename} title="F2">Rename</Button>
          {runnable && <Button size={32} onClick={toSafe}>Run in Safe Space</Button>}
          {inBin ? (
            <Button size={32} disabled={!cur} onClick={doRestore}>Restore</Button>
          ) : (
            <Button size={32} disabled={!cur} onClick={toTrash} title="Delete">Move to Trash</Button>
          )}
        </div>
        {editing && (
          <form className={css.edit} onSubmit={(e) => {
              e.preventDefault();
              commit();
            }}>
            <label htmlFor={`${uid}rename`}>New name for “{fs.nodes[editing]?.name}”</label>
            <input
              id={`${uid}rename`}
              ref={inputRef}
              type="text"
              value={draft}
              spellCheck={false}
              aria-invalid={err ? true : undefined}
              aria-describedby={err ? `${uid}rename-err` : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setErr("");
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key !== "Escape") return;
                e.preventDefault();
                stopEdit();
                say("Rename cancelled.");
                refocus.current = true;
              }}
              onBlur={(e) => !e.currentTarget.form?.contains(e.relatedTarget) && stopEdit()}
            />
            {/* mousedown default is prevented so focus stays in the input: no blur, the click lands (Safari/Firefox Mac do not focus buttons) */}
            <Button size={32} type="submit" variant="primary" onMouseDown={(e) => e.preventDefault()}>Save name</Button>
            {err && <p id={`${uid}rename-err`} className={css.err}><span aria-hidden="true">! </span>{err}</p>}
          </form>
        )}
        <div className={css.body}>
          {items.length === 0 ? (
            <p className={css.empty}>{inBin ? "Trash is empty. Items you move here can be restored. Nothing here is ever erased." : "This folder is empty."}</p>
          ) : (
            <>
              <div className={css.cols} aria-hidden="true"><span>Name</span><span>Changed</span><span>Size</span></div>
              <div ref={listRef} role="listbox" aria-label={`Items in ${title}`} className={css.list}>
                {items.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    role="option"
                    aria-selected={n.id === active}
                    tabIndex={n.id === tab ? 0 : -1}
                    className={css.row}
                    onClick={() => (setSel(n.id), setNote(null))}
                    onDoubleClick={() => n.kind === "dir" && go(n.id)}
                  >
                    <svg width="16" height="19" viewBox="0 0 48 56" aria-hidden="true" focusable="false" className={n.kind === "dir" ? css.dir : css.doc}><path d="M0 0H34L48 14V56H0Z" /></svg>
                    <span className={css.name}>{n.name}{n.kind === "dir" ? " (folder)" : ""}</span>
                    <span className={css.meta}>{n.when}</span>
                    <span className={`${css.meta} ${css.size}`}>{n.size}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <footer className={css.foot}>
          <p role="status" className={`${css.status} ${status.warn ? css.warn : ""}`}>
            {status.warn && <span aria-hidden="true">! </span>}{status.text}
          </p>
          {lastEntry && !lastEntry.undone && <Button size={32} onClick={doUndo}>Undo</Button>}
        </footer>
      </div>
    </div>
  );
}
