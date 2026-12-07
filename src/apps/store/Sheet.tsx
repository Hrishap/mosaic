"use client";

// The review step before anything is installed, removed, restarted or reset. Copy: design/source/AppStore.dc.html.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useSession } from "../../features/session/store";
import { permRows, sizeText } from "../../features/software/engine";
import { CATALOG, SOURCES } from "../../features/software/fixtures";
import { useSoftware, type Sheet as SheetView } from "../../features/software/store";
import { useShell } from "../../store/shell";
import { Button } from "../../ui/Button";
import { PermRows } from "./PermRows";
import css from "./Store.module.css";

function copy(sheet: NonNullable<SheetView>) {
  const s = useSoftware.getState();
  if (!("id" in sheet))
    return sheet.kind === "restart"
      ? { kind: "System request", title: "Restart to finish updating?", body: "The prototype shows the startup and sign-in screens. Running application installs and agent sessions stop.", confirm: "Restart now", yes: () => { s.show({ sheet: null }); useSession.getState().power("restart"); } }
      : { kind: "Demo data", title: "Reset Software Center?", body: "Installed applications, updates, pins, permissions and sources go back to the sample starting state. Desktop settings and your profile are not changed.", confirm: "Reset demo data", yes: () => s.reset() };
  const { id } = sheet, c = CATALOG[id];
  if (sheet.kind === "install") {
    const source = SOURCES.find((x) => x.id === c.source)!.name;
    return { kind: "Review before installing", title: `Install ${c.name}?`, body: `${c.ver} · ${sizeText(c.mb)} download · ${sizeText(c.disk)} on disk · from ${source}. These are the permissions it asks for.`, confirm: "Confirm install (simulated)", yes: () => { s.show({ sheet: null }); s.install(id); } };
  }
  const running = Object.values(useShell.getState().sets).some((l) => l.some((w) => w.app === `x-${id}`));
  return { kind: "Uninstall · simulated", title: `Uninstall ${c.name}?`, body: `${running ? "It is running and will be closed. " : ""}The application and its pins are removed from this demo. Your documents stay where they are.${c.source === "flathub" ? "" : " On a real system, removing a distribution package needs administrator approval."}`, confirm: "Uninstall", yes: () => s.uninstall(id) };
}

export function Sheet({ sheet }: { sheet: NonNullable<SheetView> }) {
  const uid = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Read while rendering: the content behind turns inert, and drops focus, in the same commit.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const c = copy(sheet);
  const no = () => useSoftware.getState().show({ sheet: null });

  useEffect(() => {
    const root = box.current!.parentElement!;
    cancelRef.current?.focus({ preventScroll: true });
    return () => {
      const a = document.activeElement;
      if (a && a !== document.body) return;
      const back = opener?.isConnected && opener !== document.body ? opener : root.querySelector<HTMLElement>("[data-view]");
      back?.focus({ preventScroll: true });
    };
  }, [opener]);

  // Capture: the Stage's native Esc listener runs before any bubbling React handler.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      no();
    } else if (e.key === "Tab") {
      const stops = [...box.current!.querySelectorAll<HTMLElement>('button, [tabindex="0"]')];
      const next = stops.indexOf(document.activeElement as HTMLElement) + (e.shiftKey ? -1 : 1);
      e.preventDefault();
      stops.at(next % stops.length)?.focus();
    }
  };

  return (
    // Focusable so a click on the veil keeps the keys, and Esc, in here.
    <div ref={box} className={css.veil} tabIndex={-1} onKeyDownCapture={onKey}>
      <div role="alertdialog" aria-modal="true" aria-labelledby={`${uid}title`} aria-describedby={`${uid}body`} className={css.sheet}>
        <div aria-hidden="true" className={css.hazard} />
        <div className={css.sheetHead}>
          <div className={css.sheetKind}>{c.kind}</div>
          <h2 id={`${uid}title`} className={css.sheetTitle}>{c.title}</h2>
          <p id={`${uid}body`} className={css.sheetBody}>{c.body}</p>
        </div>
        {sheet.kind === "install" && (
          <div className={css.sheetPerms} tabIndex={0} role="group" aria-label="Requested permissions">
            <div className={css.ruled}><PermRows id={sheet.id} rows={permRows(sheet.id)} /></div>
          </div>
        )}
        <div className={css.sheetActions}>
          <Button ref={cancelRef} onClick={no}>Cancel</Button>
          <Button variant="amber" onClick={c.yes}>{c.confirm}</Button>
        </div>
      </div>
    </div>
  );
}
