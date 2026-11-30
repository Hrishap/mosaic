import styles from "./Badge.module.css";

export const BADGE_STATUSES = ["Read only", "Needs approval", "Skipped", "Done", "Undone", "Cannot undo"] as const;
export type BadgeStatus = (typeof BADGE_STATUSES)[number];

// Status is always the visible word; colour only reinforces it.
const tone: Record<BadgeStatus, string> = {
  "Read only": styles.readonly,
  "Needs approval": styles.approval,
  Skipped: styles.skipped,
  Done: styles.done,
  Undone: styles.undone,
  "Cannot undo": styles.cannot,
};

export function Badge({ status }: { status: BadgeStatus }) {
  return <span className={`${styles.badge} ${tone[status]}`}>{status}</span>;
}
