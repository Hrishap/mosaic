// Moves out of and inside the Memory window, shared by its pages and the file viewer.
import { index, NO_FILTERS } from "../../features/memory/engine";
import { useMemory, type Ui } from "../../features/memory/store";
import { useShell } from "../../store/shell";

export const nav = (section: Ui["section"], patch?: Partial<Ui>) => useMemory.getState().go({ section, confirm: null, inspect: null, msg: "", undo: null, ...patch });

export const query = (q: string, patch?: Partial<Ui>) => nav("search", { mode: "find", q, sel: null, meta: false, f: NO_FILTERS, ...patch });

export const preview = (id: string) => {
  const file = index(useMemory.getState()).find((r) => r.id === id);
  if (file) query(file.name, { sel: id });
};

const SPACES = { Development: "dev", Study: "study", Creator: "reel" } as const;

export const openSpace = (ws: string) => {
  if (!Object.hasOwn(SPACES, ws)) return;
  const id = SPACES[ws as keyof typeof SPACES];
  const sh = useShell.getState();
  const there = sh.current === id;
  sh.setSpace(id);
  sh.say(`${ws} workspace`, there ? "You are already in this workspace." : "Memory stays open in the workspace you came from.", "mint");
};

export function copy(text: string) {
  const say = useShell.getState().say;
  const blocked = () => say("Copy is blocked here", "Select the text and copy it yourself.", "amb");
  if (!navigator.clipboard?.writeText) return blocked();
  navigator.clipboard.writeText(text).then(() => say("Copied", text.length > 80 ? "Metadata copied to the clipboard." : text, "mint"), blocked);
}

export const num = (n: number) => n.toLocaleString("en-US");
