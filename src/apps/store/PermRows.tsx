// Source: design/source/SoftPerms.dc.html. Each state is written out; the bar only repeats it.
import type { PermRow } from "../../features/software/engine";
import type { SoftId } from "../../features/software/fixtures";
import { useSoftware } from "../../features/software/store";
import css from "./Store.module.css";

export function PermRows({ id, rows }: { id: SoftId; rows: PermRow[] }) {
  if (!rows.length) return <p className={css.noPerms}>This package requests no special permissions in the sample data.</p>;
  return (
    <ul>
      {rows.map(({ key, ...r }) => (
        <li key={key} className={css.perm}>
          <span aria-hidden="true" className={css.bar} data-tone={!r.on ? "off" : r.broad ? "broad" : "on"} />
          <div className={css.grow}>
            <div className={css.strong}>{r.name} <span className={css.soft}>· {r.level}</span></div>
            <div className={css.why}>{r.why}</div>
            <div className={css.how}><span className={css.control} data-kind={r.kind}>{r.control}</span> {r.how}</div>
          </div>
          {r.canToggle && key !== "none" && (
            <button type="button" role="switch" aria-checked={r.on} aria-label={`${r.name} access`} className={css.switch} onClick={() => useSoftware.getState().perm(id, key)}>
              {r.on ? "Allowed" : "Blocked"}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
