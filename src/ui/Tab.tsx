import styles from "./Tab.module.css";

// Arrow-key roving tabindex is a later concern.
export function Tab({ label, active, onSelect }: { label: string; active: boolean; onSelect(): void }) {
  return (
    <button type="button" role="tab" aria-selected={active} className={`${styles.tab} ${active ? styles.active : ""}`} onClick={onSelect}>
      {label}
    </button>
  );
}
