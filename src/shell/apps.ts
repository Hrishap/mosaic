import { CATALOG, SOFT_IDS, type SoftId } from '../features/software/fixtures'
import type { AppId } from './types'

/** One record entry per catalogue app, keyed by its window id. */
export const perSoft = <T>(make: (id: SoftId) => T) =>
  Object.fromEntries(SOFT_IDS.map((id) => [`x-${id}`, make(id)])) as Record<`x-${SoftId}`, T>

// Windows the AI never sees: no chip, no drop target, no "Ask MOSAIC AI" menu item.
export const AI_BLIND: AppId[] = ['settings', 'safe', 'store', 'memory', 'viewer', 'modes', 'git', 'logs', 'hub', 'room', 'agent', 'project', 'session', 'roomrev', ...SOFT_IDS.map((id) => `x-${id}` as const)]

// A window showing session content in place of the person's own app is blind too. The agent store says when: it
// cannot be imported here, because the stores read this file.
let showsSession: (app: AppId) => boolean = () => false
export const blindWhile = (test: typeof showsSession): void => { showsSession = test }
export const aiBlind = (app: AppId): boolean => AI_BLIND.includes(app) || showsSession(app)

// Source: Desktop.dc.html extApps(). Kinds without a glyph of their own use the editor's.
const CODE_GLYPH = 'M7 12L12 17L7 22V18L8.500 17L7 16ZM14 20H24V23H14Z'
const KIND_GLYPHS: Record<string, string> = {
  browser: 'M6 10H26V14H6ZM6 17H15V25H6ZM18 17H26V25H18Z',
  player: 'M11 8L26 17L11 26Z',
  image: 'M6 8H26V25H6ZM9 22H23L17 13L13 18L11 16Z',
  doc: 'M9 8H20L25 13V26H9ZM12 15V17H22V15ZM12 20V22H19V20Z',
  model: 'M16 6L26 12L16 18L6 12ZM6 15L15 20V28L6 23ZM17 20L26 15V23L17 28Z',
  paint: 'M7 25C9 18 13 22 15 16L23 7L26 10L17 19C15 25 11 25 7 25Z',
  wave: 'M6 14H9V20H6ZM11 8H14V26H11ZM16 12H19V22H16ZM21 10H24V24H21Z',
  graph: 'M6 7H13V14H6ZM20 9H26V15H20ZM13 20H20V27H13ZM12 12L16 21L14 22L10 13Z',
  mail: 'M6 10H26V24H6ZM9 13L16 19L23 13Z',
  vault: 'M8 14H24V27H8ZM11 14V9H21V14H18V12H14V14Z',
  cards: 'M10 7H26V21H23V10H10ZM6 12H21V26H6Z',
  sky: 'M16 5L19 14L28 17L19 19L16 28L14 19L5 17L14 14Z',
}

// Source: design/source/Desktop.dc.html apps(). `color` is a CSS custom property name, never hex.
export const APPS: Record<
  AppId,
  { name: string; color: string; glyph: string; title: string; w: number; h: number }
> = {
  code: { name: 'Code', color: '--mint', glyph: CODE_GLYPH, title: 'devpulse — pulse.ts', w: 756, h: 604 },
  web: { name: 'Browser', color: '--app-web', glyph: 'M6 10H26V14H6ZM6 17H15V25H6ZM18 17H26V25H18Z', title: 'localhost:5173', w: 760, h: 520 },
  term: { name: 'Terminal', color: '--app-term', glyph: 'M6 11L13 17L6 23V19L8.500 17L6 15ZM15 21H25V24H15Z', title: '~/Projects/devpulse', w: 520, h: 350 },
  files: { name: 'Files', color: '--app-files', glyph: 'M6 11H14L17 14H26V24H6Z', title: 'Home', w: 760, h: 500 },
  notes: { name: 'Notes', color: '--app-notes', glyph: 'M8 10H24V13H8ZM8 16H24V19H8ZM8 22H18V25H8Z', title: 'standup-2026-11-27.md', w: 560, h: 520 },
  pdf: { name: 'Reader', color: '--coral', glyph: 'M9 9H19L24 14V25H9ZM12 16V18H21V16ZM12 20V22H21V20Z', title: 'pulse-v2-design.pdf', w: 700, h: 760 },
  ledger: { name: 'History', color: '--app-ledger', glyph: 'M8 8H12V26H8ZM15 10H25V14H15ZM15 20H22V24H15Z', title: 'actions MOSAIC manages', w: 1040, h: 700 },
  settings: { name: 'Settings', color: '--app-settings', glyph: 'M6 11H18V9H22V11H26V14H22V16H18V14H6ZM6 20H10V18H14V20H26V23H14V25H10V23H6Z', title: 'system preferences', w: 940, h: 680 },
  safe: { name: 'Safe Space', color: '--amb', glyph: 'M7 7H13V10H10V13H7ZM19 7H25V13H22V10H19ZM7 19H10V22H13V25H7ZM22 19H25V25H19V22H22ZM13 13H19V19H13Z', title: 'isolated · temporary', w: 1080, h: 740 },
  store: { name: 'Software Center', color: '--mint', glyph: 'M4 4H15V15H4ZM17 4H28V15L22 15L17 10ZM4 17H15V28H4ZM17 22H21V17H24V22H28V25H24V30H21V25H17Z', title: 'applications · demo', w: 1260, h: 828 },
  memory: { name: 'Memory', color: '--app-mem', glyph: 'M5 6H27V12H5ZM8 14H24V19H8ZM11 21H21V27H11Z', title: 'permitted sources · simulated', w: 1260, h: 828 },
  modes: { name: 'Modes', color: '--sw-lilac', glyph: 'M6 6H17V17H6ZM19 6H26V12H19ZM19 15H26V26H19ZM6 20H17V26H6Z', title: 'adaptive desktop', w: 1240, h: 832 },
  git: { name: 'Changes', color: '--mint', glyph: 'M7 5H12V27H7ZM15 9H26V13H15ZM19 5H22V17H19ZM15 21H26V25H15Z', title: 'devpulse worktrees', w: 640, h: 400 },
  logs: { name: 'Logs', color: '--amb', glyph: 'M6 8H10V11H6ZM12 8H26V11H12ZM6 15H10V18H6ZM12 15H22V18H12ZM6 22H10V25H6ZM12 22H25V25H12Z', title: 'dev server output · sample', w: 660, h: 380 },
  hub: { name: 'Agent Hub', color: '--app-hub', glyph: 'M5 5H15V15H5ZM18 5H27V10H18ZM18 13H27V27H18ZM5 18H15V27H5Z', title: 'third-party coding agents', w: 1160, h: 820 },
  room: { name: 'Agent Rooms', color: '--sw-lilac', glyph: 'M4 5H20V11H4ZM10 13H28V19H10ZM4 21H16V27H4ZM19 21H28V27H19Z', title: 'parallel agents · simulated', w: 1344, h: 860 },
  agent: { name: 'Agent Terminal', color: '--sw-clay', glyph: 'M5 5H20V9H5ZM7 14L13 19L7 24V20.500L9 19L7 17.500ZM15 22H26V25H15Z', title: 'agent sessions', w: 632, h: 522 },
  project: { name: 'Project', color: '--sw-sand', glyph: 'M6 6H15V11H6ZM11 11H13V25H11ZM13 15H18V13H27V19H18V17H13ZM13 23H18V21H27V27H18V25H13Z', title: 'devpulse', w: 300, h: 480 },
  session: { name: 'Session', color: '--app-hub', glyph: 'M5 5H27V10H5ZM5 13H15V27H5ZM18 13H27V19H18ZM18 22H27V27H18Z', title: 'agent session overview', w: 436, h: 372 },
  roomrev: { name: 'Unified Review', color: '--sw-lilac', glyph: 'M5 5H15V27H5ZM18 5H27V10H18ZM18 13H27V18H18ZM18 21H27V27H18Z', title: 'agent room changes', w: 900, h: 720 },
  viewer: { name: 'Preview', color: '--app-term', glyph: 'M7 6H25V26H7ZM10 10V22H22V10Z', title: 'original file', w: 560, h: 700 },
  ...perSoft((id) => ({ name: CATALOG[id].name, color: CATALOG[id].color, glyph: KIND_GLYPHS[CATALOG[id].kind] ?? CODE_GLYPH, title: 'simulated application', w: 760, h: 540 })),
}
