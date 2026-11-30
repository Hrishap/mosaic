import styles from "./Gate.module.css";

export function Gate({ label = "Your approval" }: { label?: string }) {
  return <div role="separator" aria-label={label} className={styles.gate}>{label}</div>;
}
