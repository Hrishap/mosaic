// Source: design/source/MemPreview.dc.html. The Search pane and the file viewer both show a file through this.
import { dayLabel, index, sources, type Hit } from "../../features/memory/engine";
import { FILES } from "../../features/memory/fixtures";
import { useMemory } from "../../features/memory/store";
import { Button } from "../../ui/Button";
import { copy, openSpace } from "./go";
import css from "./Memory.module.css";
import { Shot } from "./Shot";

/** Sits where the excluded file was. It never names the file. */
export function Excluded({ id }: { id: string }) {
  return (
    <div className={css.between}>
      <strong>File excluded from Memory</strong>
      <Button size={32} onClick={() => useMemory.getState().include(id)}>Undo</Button>
    </div>
  );
}

export function Preview({ id, hit, meta, onMeta, tall }: { id: string; hit?: Hit; meta: boolean; onMeta: (show: boolean) => void; tall?: boolean }) {
  const s = useMemory();
  // Looked up again on every render: a revoked or excluded file must go at once.
  const r = index(s).find((x) => x.id === id);
  if (!r) {
    const path = FILES.find((x) => x.id === id)?.path;
    const own = s.excl.find((e) => e.kind === "File" && e.value === path);
    return (
      <div className={css.missing}>
        <div role="status">{own && <Excluded id={own.id} />}</div>
        <h3 className={css.lead}>File unavailable</h3>
        <p className={css.soft}>It is not in the permitted index now. Check the folder permission and exclusions in Memory.</p>
      </div>
    );
  }
  const source = sources(s).find((x) => x.id === r.src)?.path ?? "—";
  const facts = [
    ["Name", r.name], ["Full path", r.path], ["Category", r.cat], ["Modified", dayLabel(r.day)], ["Last opened", dayLabel(r.opened)], ["Indexed from", source],
    ["Content stored", r.meta ? "Name and date only" : r.shot ? "Text found in the image, thumbnail" : "Extracted text"], ["Entry id", `sample-${r.id}`],
  ];

  return (
    <>
      <div className={css.stage} data-size={tall ? "tall" : r.shot ? "image" : undefined}>
        {r.shot ? <Shot kind={r.shot} />
          : r.type === "Code" ? <pre className={css.codeText} aria-label="File text" tabIndex={0}>{r.text}</pre>
          : r.meta ? (
            <div className={css.unsupported}>
              <strong>Unsupported format</strong>
              <span>Only the name and date are indexed. Open the file in an app that can read it.</span>
            </div>
          ) : (
            <div className={css.paperText} role="group" aria-label="File text" tabIndex={0}>
              {r.page && <div className={css.mono}>Matching page {r.page}</div>}
              {r.text}
            </div>
          )}
      </div>
      <div className={css.details}>
        <div>
          <h3 className={css.fileName}>{r.name}</h3>
          <div className={`${css.mono} ${css.soft}`}>{r.path}</div>
        </div>
        <div className={css.excerpt}>{r.excerpt}</div>
        {hit && !!hit.why.length && (
          <div>
            <h3>Why it matched · {hit.level}</h3>
            {hit.why.map((w) => <div key={w} className={css.soft}>— {w}</div>)}
          </div>
        )}
        <div className={css.soft}>Source {source} · {r.ws} workspace · {r.project || "No project"} · changed {dayLabel(r.day)}</div>
        <div className={css.wrap}>
          <Button size={32} variant="primary" onClick={() => s.openFile(r.id)}>Open file</Button>
          <Button size={32} onClick={() => s.reveal(r.id)}>Reveal in folder</Button>
          <Button size={32} onClick={() => openSpace(r.ws)}>Open associated workspace</Button>
          <Button size={32} onClick={() => copy(r.path)}>Copy file path</Button>
          <Button size={32} aria-expanded={meta} onClick={() => onMeta(!meta)}>Inspect indexed metadata</Button>
          <Button size={32} onClick={() => s.show({ section: "context", tab: "context", ctx: r.id })}>Related context</Button>
          <Button size={32} onClick={() => s.exclude("File", r.path)}>Exclude this file</Button>
        </div>
        {meta && (
          <dl className={css.metadata}>
            {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className={css.mono}>{v}</dd></div>)}
          </dl>
        )}
        <div role="group" aria-label="Collections for this file" className={css.wrap}>
          <span className={css.soft}>Collections:</span>
          {s.colls.map((c) => {
            const has = c.items.some((i) => i.id === r.id);
            return (
              <button key={c.id} type="button" className={`${css.pick} ${css.member}`} aria-pressed={has} onClick={() => (has ? s.collRemove(c.id, r.id) : s.collAdd(c.id, { k: "file", id: r.id }))}>
                <span aria-hidden="true">{has ? "✓ " : "+ "}</span>{c.name}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
