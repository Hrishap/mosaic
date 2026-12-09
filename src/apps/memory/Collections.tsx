// Source: design/source/MemColl.dc.html.
import { useRef } from "react";
import { index, type CollItem, type MemFile } from "../../features/memory/engine";
import { useMemory } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import { copy, openSpace } from "./go";
import css from "./Memory.module.css";

const SPACES = ["Development", "Study", "Creator"];

type Row = { id: string; kind: string; name: string; sub: string; words: string; label: string; open?: () => void; openLabel?: string };

/** A file item is named only from the permitted index. */
function rowsOf(items: CollItem[], by: Map<string, MemFile>): Row[] {
  let gone = 0;
  return items.map(({ k, id }) => {
    const row = (kind: string, name: string, sub: string, more?: Partial<Row>): Row => ({ id, kind, name, sub, words: "", label: name, ...more });
    if (k === "link") return row("Saved link", id.replace(/^https?:\/\//, ""), "You saved this link. Its page is not indexed.", { open: () => copy(id), openLabel: "Copy link" });
    if (k === "ws") return row("Workspace", `${id} workspace`, "Workspace reference", { open: () => openSpace(id), openLabel: "Open" });
    const r = by.get(id);
    if (!r) return row("Unavailable", "Unavailable file", "Not in the permitted index now", { label: `unavailable file ${++gone}` });
    return row(r.type, r.name, r.path, { words: r.words, open: () => useMemory.getState().openFile(id), openLabel: "Open" });
  });
}

export function Collections() {
  const s = useMemory();
  const { coll, cq, picker, draft, rename, path, msg, confirm } = s.ui;
  const files = index(s);
  const c = s.colls.find((x) => x.id === coll) ?? s.colls[0];
  const rows = c ? rowsOf(c.items, new Map(files.map((r) => [r.id, r]))) : [];
  const shown = rows.filter((r) => !cq || `${r.name} ${r.sub} ${r.words}`.toLowerCase().includes(cq.toLowerCase()));
  const has = new Set(c?.items.map((i) => i.id));
  const choices: [string, CollItem][] = [
    ...files.filter((f) => !has.has(f.id)).map((f): [string, CollItem] => [f.name, { k: "file", id: f.id }]),
    ...SPACES.filter((w) => !has.has(w)).map((w): [string, CollItem] => [`${w} workspace`, { k: "ws", id: w }]),
  ];
  const opener = useRef<HTMLButtonElement>(null);
  const keep = () => { s.patchUi({ confirm: null }); opener.current?.focus(); };

  return (
    <div className={css.colls}>
      <div className={css.collList}>
        {s.colls.map((x) => (
          <button key={x.id} type="button" className={css.collPick} aria-pressed={x.id === c?.id} onClick={() => s.patchUi({ coll: x.id, rename: null, cq: "", picker: false, confirm: null, msg: "" })}>
            <strong>{x.name}</strong>
            <span className={css.mono}>{x.items.length} {x.items.length === 1 ? "item" : "items"}</span>
          </button>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); s.collNew(); }}>
          <input type="text" className={css.input} aria-label="New collection name" placeholder="New collection name" value={draft} onChange={(e) => s.patchUi({ draft: e.target.value, msg: "" })} />
          <Button size={32} type="submit">Create collection</Button>
        </form>
        {msg && <div role="alert" className={css.caution}>{msg}</div>}
      </div>
      <div className={css.collMain}>
        {!c && <h3 className={css.lead}>No collections yet. Name one to begin.</h3>}
        {c && (
          <>
            {rename === null ? (
              <div className={css.collHead}>
                <h2 className={css.grow}>{c.name}</h2>
                <Button size={32} onClick={() => s.patchUi({ rename: c.name })}>Rename</Button>
                <Button size={32} ref={opener} onClick={() => s.patchUi({ confirm: { kind: "coll", id: c.id } })}>Delete collection</Button>
              </div>
            ) : (
              <form className={css.collHead} onSubmit={(e) => { e.preventDefault(); s.collRename(c.id, rename); }}>
                <input type="text" className={css.input} aria-label="Collection name" autoFocus value={rename} onChange={(e) => s.patchUi({ rename: e.target.value, msg: "" })} />
                <Button size={32} type="submit">Save name</Button>
                <Button size={32} onClick={() => s.patchUi({ rename: null })}>Cancel</Button>
              </form>
            )}
            {confirm?.kind === "coll" && confirm.id === c.id && (
              <div role="alertdialog" aria-label="Delete collection" className={css.confirm} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); keep(); } }}>
                <strong>Delete the collection “{c.name}”?</strong>
                <p>Only the list is deleted, and it cannot be restored. The files stay on your computer and in the index.</p>
                <div className={css.wrap}>
                  <Button size={32} variant="danger" onClick={() => s.collDelete(c.id)}>Delete list</Button>
                  <Button size={32} autoFocus onClick={keep}>Keep it</Button>
                </div>
              </div>
            )}
            <p className={css.soft}>Your collection · you chose these items. MOSAIC does not treat it as verified knowledge.</p>
            <input type="text" className={`${css.input} ${css.full}`} aria-label="Collection description" placeholder="Add a description" value={c.desc} onChange={(e) => s.collDesc(c.id, e.target.value)} />
            <div className={css.row}>
              <input type="text" className={css.input} aria-label="Search within this collection" placeholder="Search within this collection" value={cq} onChange={(e) => s.patchUi({ cq: e.target.value })} />
              <Button size={32} variant="primary" aria-expanded={picker} onClick={() => s.patchUi({ picker: !picker })}>Add items</Button>
            </div>
            {picker && (
              <div className={css.box}>
                <div className={`${css.wrap} ${css.choices}`}>
                  {choices.map(([name, item]) => <button key={item.id} type="button" className={css.pick} onClick={() => s.collAdd(c.id, item)}>+ {name}</button>)}
                </div>
                <form className={css.row} onSubmit={(e) => { e.preventDefault(); s.collLink(c.id, path); }}>
                  <input type="text" className={css.input} aria-label="Link to save" placeholder="https://… a link you want to keep" value={path} onChange={(e) => s.patchUi({ path: e.target.value, msg: "" })} />
                  <Button size={32} type="submit">Save link</Button>
                </form>
              </div>
            )}
            {shown.map((r) => (
              <div key={r.id} data-item={r.name} className={css.collItem}>
                <span className={`${css.mono} ${css.soft}`}>{r.kind}</span>
                <span className={css.grow}>
                  <strong>{r.name}</strong>
                  <span className={`${css.mono} ${css.block}`}>{r.sub}</span>
                </span>
                {r.open && <Button size={32} aria-label={`${r.openLabel} ${r.name}`} onClick={r.open}>{r.openLabel}</Button>}
                <Button size={32} aria-label={`Remove ${r.label} from collection`} onClick={() => s.collRemove(c.id, r.id)}>Remove</Button>
              </div>
            ))}
            {!shown.length && <p className={css.soft}>{rows.length ? "Nothing in this collection matches your search." : "This collection is empty. Choose “Add items”."}</p>}
          </>
        )}
      </div>
    </div>
  );
}
