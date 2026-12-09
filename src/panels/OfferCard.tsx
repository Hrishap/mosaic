"use client";

import { allowText } from "../features/modes/engine";
import { useModes } from "../features/modes/store";
import { useNotify } from "../features/notify/store";
import { useQuick } from "../features/quick/store";
import { useShell } from "../store/shell";

const button = { height: 36, padding: "0 14px", border: 0, font: "inherit", cursor: "pointer" } as const;

/** Offered, never applied: it takes no focus and changes nothing unless chosen. */
export function OfferCard() {
  const offer = useNotify((s) => s.offer);
  const mode = useModes((s) => s.list.find((x) => x.name === offer));
  if (!offer || !mode) return null;
  const ALLOW = Object.fromEntries(Object.entries(mode.allow).filter(([, on]) => on));
  const n = Object.keys(ALLOW).length;
  const TEXT = n === 0 ? "lets no application through" : `lets ${n === 1 ? "only " : ""}${allowText(mode.allow)} through`;
  const close = () => useNotify.setState({ offer: null });
  const use = () => {
    useQuick.getState().useProfile(ALLOW);
    close();
    useShell.getState().say(`${offer} notification profile in use`, `During Focus it ${TEXT}. Change this in Notification settings.`, "mint");
  };
  return (
    <div role="alertdialog" aria-label="Notification profile" style={{ position: "absolute", right: 24, bottom: 24, zIndex: 640, width: 460, background: "var(--win2)", color: "var(--tx)", boxShadow: "14px 14px 0 var(--ambient-active)", borderTop: "6px solid var(--mint)", padding: "16px 20px" }}>
      <strong style={{ fontSize: 15 }}>{offer} mode: change the notification profile too?</strong>
      <div style={{ margin: "6px 0 14px", lineHeight: 1.5, color: "var(--mu)" }}>The {offer} profile {TEXT} during Focus. Nothing changes unless you choose it.</div>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" onClick={use} style={{ ...button, background: "var(--mint)", color: "var(--on-mint)", fontWeight: 700 }}>Use this profile</button>
        <button type="button" onClick={close} style={{ ...button, background: "var(--win3)", color: "var(--tx)" }}>Keep current settings</button>
      </div>
    </div>
  );
}
