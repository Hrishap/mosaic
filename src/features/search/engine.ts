// Pure search over sample data and the in-memory files tree. Source: design/source/LayerSearch.dc.html.
import type { FileName } from "../../apps/code/fixtures";
import { inTrash, pathOf, type FilesState } from "../../apps/files/filesEngine";
import { SPACES, type SpaceId } from "../../shell/fixtures";
import type { AppId } from "../../shell/types";
import { ITEMS } from "./fixtures";

export type Kind = "Code" | "Documents" | "Notes" | "Screenshots" | "Apps" | "Spaces";
export const KINDS: ("All" | Kind)[] = ["All", "Code", "Documents", "Notes", "Screenshots", "Apps", "Spaces"];
export type Target = { app: AppId; codeFile?: FileName } | { reveal: string } | { spaces: true }; // reveal: a file node id
export type Result = {
  id: string;
  name: string;
  kind: Kind;
  path: string;
  why: string;
  context: string;
  score: 2 | 3 | 4;
  target: Target;
  nodeId?: string;
  preview: { type: "image" } | { type: "code" | "paper"; body: string };
};

export const emptyHeading = (current: SpaceId) => `Close to what you are doing in ${SPACES[current].name}`;

export const strength = (score: Result["score"], hasQuery: boolean) =>
  score === 4 ? "Strong: the name matches" : score === 2 ? "Possible: partial match" : hasQuery ? "Related: contents match" : "Related to what you are doing";

export function search(query: string, fs: FilesState, current: SpaceId): Result[] {
  void current; // shortcut: the sample results are the same in every space; rank by space when there is per-space data
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found: Result[] = [];
  for (const { words: indexed, ...item } of ITEMS) {
    if (item.nodeId) {
      const node = fs.nodes[item.nodeId];
      if (!node || inTrash(fs, node.id)) continue;
      item.name = node.name;
      item.path = pathOf(fs, node.id);
    }
    if (!words.length) {
      if (item.id !== "space-study") found.push({ ...item, why: "Used with this space recently", score: 3 });
      continue;
    }
    const name = item.name.toLowerCase();
    const all = `${name} ${indexed} ${item.kind.toLowerCase()}`;
    if (words.every((w) => all.includes(w))) found.push({ ...item, score: words.every((w) => name.includes(w)) ? 4 : indexed.includes(words[0]) ? 3 : 2 });
  }
  return found.sort((a, b) => b.score - a.score);
}
