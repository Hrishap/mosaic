// Moves inside the Memory window, shared by its pages.
import { index } from "../../features/memory/engine";
import { useMemory, type Ui } from "../../features/memory/store";

export const nav = (section: Ui["section"], patch?: Partial<Ui>) => useMemory.getState().patchUi({ section, confirm: null, inspect: null, msg: "", ...patch });

export const preview = (id: string) => {
  const file = index(useMemory.getState()).find((r) => r.id === id);
  if (file) nav("search", { mode: "find", q: file.name, sel: id });
};

export const num = (n: number) => n.toLocaleString("en-US");
