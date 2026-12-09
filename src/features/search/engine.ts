// Pure search over sample data and the in-memory files tree. Source: design/source/LayerSearch.dc.html.
import { project, type FileName } from "../../apps/code/fixtures";
import { inTrash, pathOf, type FilesState } from "../../apps/files/filesEngine";
import { PROMPT, REPORT_FIXED } from "../../apps/terminal/fixtures";
import { APPS } from "../../shell/apps";
import type { Snapshot, SpaceId } from "../../shell/fixtures";
import type { AppId, Win } from "../../shell/types";
import { ITEMS, type Item } from "./fixtures";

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

// The session state the results describe. The caller reads it from useProject and the shell store.
export type Live = { fixed: boolean; ran: boolean; snaps: Record<SpaceId, Snapshot[]>; sets: Record<SpaceId, Win[]>; readable: (path: string, id: string) => boolean };
const FILE_KINDS: Kind[] = ["Code", "Documents", "Notes", "Screenshots"];

// The sample set is DevPulse's, so an empty query names DevPulse in every workspace.
export const EMPTY_HEADING = "Close to what you are doing in DevPulse";

export const strength = (score: Result["score"], hasQuery: boolean) =>
  score === 4 ? "Strong: the name matches" : score === 2 ? "Possible: partial match" : hasQuery ? "Related: contents match" : "Related to DevPulse work";

// Rewrites the sample text that the session can make false.
function asNow(item: Item, { fixed, ran, snaps, sets, readable }: Live): Item {
  const open = (app: AppId) => sets.dev.some((w) => w.app === app);
  if (item.space) {
    const list = snaps[item.space];
    const last = list[list.length - 1];
    const latest = last.when === "Today, just now" ? last : list[0]; // saved ones are appended; otherwise the first is the newest
    const apps = latest.wins.map((w) => APPS[w.app].name).join(", ") || "no windows";
    return {
      ...item,
      path: `Workspace · saved ${latest.when}`,
      context: `${list.length} snapshot${list.length === 1 ? "" : "s"}`,
      preview: { type: "paper", body: `Last saved with: ${apps}.\nSnapshots: ${list.map((s) => s.name).join(", ")}.` },
    };
  }
  if (item.id === "pulse") return open("code") ? { ...item, context: "Open in DevPulse now" } : item;
  if (item.id === "pulse-test" && fixed && item.preview.type === "code") {
    const { banner } = project(fixed, ran);
    return { ...item, words: "pulse test v2 code", why: `${banner.text}.`, context: banner.detail, preview: { type: "code", body: item.preview.body.replace("/v1/", "/v2/") } };
  }
  if (item.id === "terminal" && item.preview.type === "code") {
    const note = !fixed ? "" : ran ? project(fixed, ran).banner.detail : "The last run is from before the edit.";
    const context = [open("term") ? "Running in DevPulse" : "", note].filter(Boolean).join(". ") || item.context;
    if (!fixed) return { ...item, context };
    const test = readable(ITEMS.find((i) => i.id === "pulse-test")!.path, "pulse-test"); // an unreadable file is not named here either
    const body = ran ? `${PROMPT} npm test\n${REPORT_FIXED[REPORT_FIXED.length - 1]}` : `${item.preview.body}${test ? "\nThis run is from before pulse.test.ts was edited." : ""}`;
    return { ...item, context, preview: { type: "code", body } };
  }
  return item;
}

export function search(query: string, fs: FilesState, current: SpaceId, live: Live): Result[] {
  void current; // shortcut: the sample results are the same in every space; rank by space when there is per-space data
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found: Result[] = [];
  for (const sample of ITEMS) {
    const { words: indexed, space, ...item } = asNow(sample, live);
    if (item.nodeId) {
      const node = fs.nodes[item.nodeId];
      if (!node || inTrash(fs, node.id)) continue;
      item.name = node.name;
      item.path = pathOf(fs, node.id);
    }
    if (FILE_KINDS.includes(item.kind) && !live.readable(item.path, item.id)) continue;
    if (!words.length) {
      if (item.id === "safe") continue; // typed queries only, as in the source
      if (space !== "study") found.push({ ...item, why: "Used with DevPulse recently", score: 3 });
      continue;
    }
    const name = item.name.toLowerCase();
    const all = `${name} ${indexed} ${item.kind.toLowerCase()}`;
    if (words.every((w) => all.includes(w))) found.push({ ...item, score: words.every((w) => name.includes(w)) ? 4 : indexed.includes(words[0]) ? 3 : 2 });
  }
  return found.sort((a, b) => b.score - a.score);
}
