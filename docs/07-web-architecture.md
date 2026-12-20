# Web prototype architecture (Next.js)

## Stack
Versions listed on the npm registry on 29 November 2026. Pin what `create-next-app` installs and record it in the README.

| Package | Version seen | Use |
|---|---|---|
| next | 16.4.6 | App Router; needs Node 20.9 or newer |
| react, react-dom | 19.3.1 | UI |
| typescript | 7.0.2 is latest | Keep the version the scaffold chooses; check tool support before moving to 7 |
| zustand | 5.1.0 | State |
| vitest | 5.1.2 | Unit tests |
| @playwright/test | 1.65.1 | End-to-end and visual tests |
| @axe-core/playwright | 4.14.1 | Accessibility checks |

Before first deploy, check Next.js security advisories and update to a patched release.

Styling: CSS Modules plus `design/tokens.css`. The geometry (clip-paths, offset shadows) is clearer in plain CSS than in utility classes. No component library, no animation library to start; CSS transitions cover the motion table.

No backend. Prefer a static export (`output: 'export'`), which can be hosted on Vercel or any static host.

## Routes
| Route | Purpose |
|---|---|
| `/` | The desktop. `?scene=<id>` opens any state in docs/04. |
| `/design` | Tokens and components gallery |
| `/guide` | User guide with screenshots |

## Structure
```
src/
  app/                 routes and layout (fonts with next/font)
  shell/               Stage, Spine, Wallpaper, WorkspaceTabs, Window, SnapPreview, Menu, Toast
  layers/              Launcher, Command, Search, Spaces, Switcher
  panels/              Notifications, QuickSettings, Clipboard, Arrange
  apps/<name>/         one folder per window app
  system/              Boot, Setup, Login, Lock, Recovery, ApprovalSheet
  features/<name>/     history, notifications, software, memory, modes, agents, rooms
    store.ts  engine.ts (pure logic)  fixtures.ts  *.test.ts
  store/               root store composition, persistence, scenes
  ui/                  Button, Badge, CutCorner, Tab, Gate, ...
  sim/                 clock, scheduler
  styles/              tokens.css, globals.css
```

## Principles
- Logic in pure functions (`engine.ts`), views only render and dispatch.
- Client components for the desktop; the page shell may be a server component.
- One scheduler in `sim/` owns all timers, so tests can step time. The fictional clock is Friday 27 November 2026, 14:20.
- Scenes are functions that produce a complete initial state. Deep links and tests use them. Opening a scene must not overwrite saved user data.
- The stage is designed at 1440 × 900. Scale it to fit larger or smaller desktop windows. Only the setup flow has a 1280 × 800 design. Below about 900 px wide, show a short explanation and the guide.

## State slices
shell (workspace, windows, layer, panel, sheet, drag, toast), preferences, session, snapshots, history, notifications, software, memory, modes, agents, rooms.

Persist to localStorage with versioned keys, wrapped in try/catch: `mosaic.setup.v1`, `mosaic.system.v1`, `mosaic.software.v1`, `mosaic.memory.v1`, `mosaic.modes.v1`, `mosaic.agents.v1`, `mosaic.rooms.v1`. Never store a password. Provide "reset demo data".

## Porting map for Desktop.dc.html
Search for these method names or prefixes.

| Topic | Methods |
|---|---|
| Initial data | `make`, `apps`, `snapshots` |
| Windows | `W`, `opened`, `open`, `focus`, `preset`, `startDrag`, `onMove`, `onUp`, `moveWin` |
| Keys and focus | `attachKeys`, `renderVals` (returns `key`, `keyUp`), `rememberFocus` |
| Menus, drag and drop | `openMenu`, `menu*`, `fileDrop*`, `drop*` |
| Switcher, clipboard | `swList`, `swStep`, `swOpen`, `swCommit`, `clip*` (other `sw*` methods belong to Software Center) |
| Session | `initSession`, `toPhase`, `lockNow`, `signOut`, `bootDone`, `finish`, `recover` |
| History, restore | `addEntry`, `restore`, `undo`, `aiDone`, `aiUndo` |
| Notifications | `nc*`, `deliver`, `notify`, `startFocus`, `endFocus` |
| Software | `sw*`, `catalog` |
| Modes | `mode*` |
| Agents | `ag*` |
| Rooms | `rm*` |
| Memory | `mem*` |

Do not copy the structure of that file: it is one very large component. Port behaviour feature by feature with tests.

## Testing
- Unit: engines (permissions, undo, snapping, conflicts, notification rules).
- End to end: the six steps of the demo script in docs/01, keyboard only for at least one run.
- Visual: one Playwright screenshot per scene at 1440 × 900 with motion off, compared by eye against `design/screens/` (font rendering will differ; use your own baselines for regression).
- Accessibility: axe on every scene in both themes; check both Reduce settings. `e2e/a11y.spec.ts` is the all-scenes sweep (axe, Reduce motion, Reduce transparency, focus rings). `AXE_INCOMPLETE=1` also prints axe's unresolved contrast nodes for a manual look.
- Performance: blur and glow stay smooth on an integrated GPU; animate only opacity and transform where possible. App windows other than the five in the default desktop load as separate chunks on first open; measure with `e2e/perf.spec.ts` (see its header).

## Security and honesty
No secrets in the repository, no analytics without asking, no real credential fields, no `dangerouslySetInnerHTML` with user text. Simulated actions are labelled.
