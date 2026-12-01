// Source: design/source/AppFiles.dc.html (sample tree). Simulated: there is no real file system.
import type { FileNode, FilesState } from "./filesEngine";

const d = (id: string, name: string, parent: string | null, when = "Today"): FileNode => ({ id, name, kind: "dir", parent, when, size: "" });
const f = (id: string, name: string, parent: string, when: string, size: string): FileNode => ({ id, name, kind: "file", parent, when, size });

const list: FileNode[] = [
  d("home", "~", null),
  d("trash", "Trash", null),
  d("downloads", "Downloads", "home"),
  d("documents", "Documents", "home", "Wed 25"),
  d("projects", "Projects", "home"),
  d("videos", "Videos", "home", "Fri 20"),
  d("finance", "Finance", "documents", "Wed 25"),
  d("devpulse", "devpulse", "projects"),
  d("design", "design", "devpulse", "Mon 16"),
  d("docs", "docs", "devpulse"),
  d("meetings", "Meetings", "videos", "Fri 20"),
  f("f1", "cleanup-tool.sh", "downloads", "Today", "3 KB"),
  f("f2", "pulse-v2-design.pdf", "downloads", "Wed 18", "1.2 MB"),
  f("f3", "node-v22-linux.tar.xz", "downloads", "3 Nov", "29 MB"),
  f("f4", "login-flow-v3.png", "downloads", "Tue 24", "412 KB"),
  f("f5", "pulse-api-notes.md", "downloads", "Thu 19", "6 KB"),
  f("f6", "invoice-oct-2026.pdf", "downloads", "2 Nov", "88 KB"),
  f("f7", "standup-recording.webm", "downloads", "Fri 20", "31 MB"),
  f("f8", "dashboard-grid.png", "design", "Mon 16", "280 KB"),
  f("f9", "auth-sketch.md", "docs", "Today", "4 KB"),
  f("f10", "migration-plan.md", "docs", "Thu 19", "9 KB"),
  f("f11", "budget-2026.ods", "finance", "1 Nov", "22 KB"),
];

export const INITIAL: FilesState = { nodes: Object.fromEntries(list.map((n) => [n.id, n])), next: 1 };

export const PLACES: { id: string; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "downloads", label: "Downloads" },
  { id: "design", label: "devpulse / design" },
  { id: "docs", label: "devpulse / docs" },
  { id: "finance", label: "Documents / Finance" },
  { id: "meetings", label: "Videos / Meetings" },
  { id: "trash", label: "Trash" },
];
