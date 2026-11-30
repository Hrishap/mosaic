# Behaviour

The reference implementation is the script in `design/source/Desktop.dc.html` and its imports. Where this page is brief, follow that code.

## Stage and session
- Stage: Spine, windows of the current workspace, workspace tabs with the large number, at most one full layer, side panels, menus, toasts, banners, approval sheet.
- Session phases: boot, setup steps (welcome, profile, look, AI, permissions, review), login, lock, recovery, desktop. Guest and power flows exist.
- Setup preview changes apply live and are rolled back if setup is left.

## Windows
- One window per app per workspace: `{app, x, y, w, h, z, min, max, group}`.
- Click or focus raises. Drag the tab to move; double-click maximizes; buttons on the tab are not drag handles.
- Linked windows (same group) move together and show a mint edge.
- Snap: left 808 px, right 516 px, top fills; show the target before release.
- Layout presets: `build`, `review`, `focus`, `workspace`, `roomdesk`, `bench`. Exact frames are in `preset()`.
- Dragging a window to a drop target moves it to a workspace or sends it to MOSAIC AI as read-only context.

## Workspaces
DevPulse (01), Thesis (02), Demo reel (03). Each keeps its own windows and named snapshots. Restoring shows what is missing, staggers windows by 55 ms, writes a history entry and can be undone.

## Layers and panels
Layers: launcher, MOSAIC AI (`command`), search, spaces, mode switcher, mode review. Panels: arrange, quick settings (`control`), notifications, clipboard. One layer at a time. Opening focuses its field; closing returns focus to the origin.

## Keyboard (rebindable in a real build)
| Keys | Action |
|---|---|
| Ctrl Space | MOSAIC AI |
| Ctrl K | Search |
| Ctrl Alt M | Mode switcher |
| Ctrl Alt N / Q | Notifications / Quick settings |
| Ctrl Alt L | Lock |
| Alt ` | Window switcher: hold Alt, press again to step, release to open |
| Alt Shift V | Clipboard history |
| Menu, Shift F10 | Options for the active window |
| Arrows, Home, End, Enter, Esc | Menus |
| F2, Delete, Ctrl Shift N | Rename, move to Trash, new folder in Files |
| Esc | Close the top layer, panel or menu |

Browsers and operating systems reserve some of these (for example Ctrl K). The web build must call `preventDefault` only while the desktop has focus and always offer an on-screen control.

## AI plan states
idle, planned, editing, reviewing, running, stopped, done, disabled. Read steps above the gate run freely within granted sources. Change steps each have Included or Skipped. Approve is disabled when nothing is included. Stop is available while running. Results name what changed and offer undo only for reversible steps. Effects per state: docs/03. The AI answers only from included windows and files and follows a few scripted plans.

## Permissions
| Class | Examples | Rule |
|---|---|---|
| Read | search granted folders, summarise selected files | inside granted scope; show sources |
| Open | launch app, open folder, restore workspace | when the user asked; report what is missing |
| Modify | move, rename, edit configuration | preview, approve, record before and after |
| Destructive | delete, overwrite, remove index | explicit confirm; prefer Trash |
| External | send, upload, call a service | per request, showing destination and data |
| Privileged | install, system settings | OS elevation; the model never authorises itself |

## Action History
Entry: `{id: 'AH-0424', time, cat, title, detail, before, after, can, why, undone}`. Categories include Workspace, AI, File. Reversible entries show Undo with a confirmation; final entries explain why not.

## Notifications
Spec: `{app, type, priority, title, body, detail, action, dest}`. Priorities: critical, important, normal, background. Types include info, success, warning, error, task, approval. At most three banners; non-critical ones leave after 7 s unless "until dismissed". Focus holds notifications. Approvals and errors cannot be snoozed and approvals are never answered from the lock screen. Selecting one opens its destination.

## Agent sessions
States: queued, working, needs approval, finished, stopped, blocked. Defaults: project read-only plus one worktree per agent; commands Ask; internet Ask; data sharing off. An approval sheet attaches to the Spine, never steals focus, and offers Deny, Allow once, Allow in this room (or session), Decide later. Only the final merge offers undo.

## Agent Rooms
Setup: project, name, agents, tasks and dependencies, isolation, review and start. Views: overview (simple or detailed), tracks, tasks, working copies, review, tests, integration, summary. The same file changed by two agents is a conflict that must be resolved. A failing test blocks the merge unless the risk is accepted. Merge needs an explicit confirmation.

## Memory
Nothing is indexed until a folder is allowed. Default exclusions include .env files, SSH keys, credential folders, password databases, node_modules, git internals, virtual environments and system folders. States: up to date, scanning, paused, permission required, unavailable, failed. Controls: pause, rescan, revoke, exclude, delete index (confirmed), rebuild, export metadata.

## Modes
Developer, Study, Creator, Meeting and custom. Applying always previews a change list where each item can be turned off; applying can be undone. Suggestions are offered, never applied automatically.

## Software Center
Discover, details, permission review, confirm, progress, installed, updates, per-app permissions with who enforces them, sources.
