import { applyPreset, nextUid, topZ } from './engine'
import { initialSets, snapshots, type Snapshot, type SpaceId } from './fixtures'
import type { SettingsSection } from '../apps/settings/sections'
import { sceneSession, SESSION_SCENE_IDS, type SceneSession } from '../features/session/engine'
import type { AppId, Rect, Win } from './types'

export type MenuState = { kind: 'win' | 'desk' | 'spine'; app?: AppId; x: number; y: number; id: number } // x, y: stage pixels (0..1440, 0..900)
export type Toast = { title: string; body: string; tone: string; action?: { label: string; run(): void } }
export type DragState = {
  app: AppId
  mode: 'move' | 'e' | 's' | 'se'
  ids: AppId[]
  orig: Partial<Record<AppId, Rect & { max: boolean }>>
  go: boolean // moved far enough to be a drag: only then do workspace drop targets exist
  over: SpaceId | 'ai' | null // the drop target under the pointer
  sx: number
  sy: number
  scale: number
  rl: number
  rt: number
}

export type ShellState = {
  current: SpaceId
  sets: Record<SpaceId, Win[]>
  snaps: Record<SpaceId, Snapshot[]> // session only
  panel: null | 'arrange' | 'notify' | 'control'
  layer: null | 'launcher' | 'spaces' | 'search' | 'command' | 'modereview' | 'modeswitch' // at most one layer
  menu: MenuState | null
  toast: Toast | null
  drag: DragState | null
  ghost: Rect | null
  themeOverride: 'dark' | 'light' | null
  saved: { space: SpaceId; wins: Win[] } | null // in-memory only; nothing is written to disk
  undo: { space: SpaceId; wins: Win[] } | null // the layout before the last preset, link or load
  settings: SettingsSection // the open category of the Settings window
}

const QUICK_SCENES = ['quick', 'wifi', 'focus', 'bluetooth', 'sound', 'display'] as const
export const NOTE_SCENES = ['notify', 'banner', 'noteprefs', 'noteempty', 'noteexpanded', 'modeoffer', ...QUICK_SCENES] as const
export type NoteScene = (typeof NOTE_SCENES)[number]
export const SW_SCENES = ['store', 'storeDetail', 'storeInstall', 'storeInstalled', 'storeUpdates', 'storePerms', 'storeSources'] as const
export type SwScene = (typeof SW_SCENES)[number]
export const MEM_SCENES = ['memory', 'memorySources', 'memorySearch', 'memoryAsk', 'memoryContext', 'memoryCollections', 'memoryActivity', 'memoryPrivacy', 'memoryDelete', 'memoryEmpty'] as const
export type MemScene = (typeof MEM_SCENES)[number]
export const MODE_SCENES = ['modes', 'modeReview', 'modeBuilder', 'modeSwitcher', 'modeSuggest', 'modeSuggestions', 'modeMeeting'] as const
export type ModeScene = (typeof MODE_SCENES)[number]
export const AGENT_SCENES = ['hub', 'agentadd', 'agentconnect', 'agentprefs', 'agentrooms', 'agentlaunch', 'agentsessions', 'agentwork', 'agentapproval'] as const
export type AgentScene = (typeof AGENT_SCENES)[number]
export const ROOM_SCENES = ['rooms', 'roomsetup', 'roomempty', 'room', 'roomdesk', 'roomtracks', 'roomtasks', 'roomcopies', 'review', 'roomconflict', 'roomtests', 'roommerge', 'roomsummary', 'approval'] as const
export type RoomScene = (typeof ROOM_SCENES)[number]
export type SceneId = 'work' | 'arrange' | 'light' | 'launcher' | 'history' | 'spaces' | 'search' | 'command' | 'settings' | 'safe' | 'startup' | 'boot' | 'welcome' | 'profile' | 'look' | 'ai' | 'perms' | 'setupreview' | 'login' | 'lock' | 'recovery' | 'locknotes' | NoteScene | SwScene | MemScene | ModeScene | AgentScene | RoomScene

// Panel layers sit over a blurred desktop; the others cover it.
export const isPanelLayer = (layer: ShellState['layer']) => layer === 'search' || layer === 'command'

export const initialShell = (): ShellState => ({
  current: 'dev', sets: initialSets(), snaps: snapshots(), panel: null, layer: null, menu: null, toast: null, drag: null, ghost: null, themeOverride: null, saved: null, undo: null, settings: 'appearance',
})

export const effectiveTheme = (prefsTheme: 'dark' | 'light', override: 'dark' | 'light' | null) =>
  override ?? prefsTheme

// The large app windows, both at the same place.
function bigScene(app: 'store' | 'memory'): ShellState {
  const s = initialShell()
  s.sets.dev = [...s.sets.dev, { uid: nextUid(), app, x: 56, y: 36, w: 1260, h: 828, z: topZ(s.sets.dev), min: false, max: false, group: null }]
  return s
}

function modeScene(id: ModeScene): ShellState {
  const s = initialShell()
  if (id === "modes" || id === "modeBuilder" || id === "modeSuggestions") s.sets.dev = [...s.sets.dev, { uid: nextUid(), app: "modes", x: 72, y: 40, w: 1240, h: 832, z: topZ(s.sets.dev), min: false, max: false, group: null }]
  if (id === "modeReview") s.layer = "modereview"
  if (id === "modeSwitcher") s.layer = "modeswitch"
  if (id === "modeSuggest") s.current = "study"
  return s
}

// `hub` sits a little lower and larger than the other Agent Hub scenes, as in the source.
function agentScene(id: AgentScene): ShellState {
  const s = initialShell()
  if (id === 'agentwork' || id === 'agentapproval') { s.sets.dev = applyPreset('workspace', s.sets.dev); return s } // the workspace, not the Hub
  s.sets.dev = [...s.sets.dev, { uid: nextUid(), app: 'hub', x: 112, ...(id === 'hub' ? { y: 52, w: 1180, h: 800 } : { y: 40, w: 1160, h: 820 }), z: topZ(s.sets.dev), min: false, max: false, group: null }]
  return s
}

function roomScene(id?: RoomScene): ShellState {
  const s = initialShell()
  if (id === 'roomdesk') { s.sets.dev = applyPreset('roomdesk', s.sets.dev); return s }
  s.sets.dev = [...s.sets.dev, { uid: nextUid(), app: 'room', x: 14, y: 14, w: 1344, h: 872, z: topZ(s.sets.dev), min: false, max: false, group: null }]
  return s
}

const SCENES: Record<SceneId, () => ShellState> = {
  ...(Object.fromEntries(SESSION_SCENE_IDS.map((id) => [id, initialShell])) as Record<SceneId, () => ShellState>), // session scenes show the desktop under their screen
  work: initialShell,
  arrange() {
    const s = initialShell()
    s.sets.dev = applyPreset('build', s.sets.dev)
    s.panel = 'arrange'
    return s
  },
  ...(Object.fromEntries(NOTE_SCENES.map((id) => [id, () => ({ ...initialShell(), panel: id === 'banner' || id === 'modeoffer' ? null : (QUICK_SCENES as readonly string[]).includes(id) ? 'control' : 'notify' })])) as Record<NoteScene, () => ShellState>), // banner has no panel: its cards sit over the desktop
  light: () => ({ ...initialShell(), themeOverride: 'light' }),
  ...(Object.fromEntries(SW_SCENES.map((id) => [id, () => bigScene('store')])) as Record<SwScene, () => ShellState>), // the view inside the window is the software store's
  ...(Object.fromEntries(MEM_SCENES.map((id) => [id, () => bigScene('memory')])) as Record<MemScene, () => ShellState>), // likewise Memory's
  ...(Object.fromEntries(MODE_SCENES.map((id) => [id, () => modeScene(id)])) as Record<ModeScene, () => ShellState>), // the state inside is the modes store's
  ...(Object.fromEntries(AGENT_SCENES.map((id) => [id, () => agentScene(id)])) as Record<AgentScene, () => ShellState>), // the page inside is the agents store's
  ...(Object.fromEntries(ROOM_SCENES.map((id) => [id, () => roomScene(id)])) as Record<RoomScene, () => ShellState>), // the view inside is the rooms store's
  launcher: () => ({ ...initialShell(), layer: 'launcher' }),
  spaces: () => ({ ...initialShell(), layer: 'spaces' }),
  search: () => ({ ...initialShell(), layer: 'search' }),
  command: () => ({ ...initialShell(), layer: 'command' }), // page.tsx loads the planned prepare task
  settings() {
    const s = initialShell()
    s.sets.dev = [...s.sets.dev, { uid: nextUid(), app: 'settings', x: 220, y: 70, w: 960, h: 700, z: topZ(s.sets.dev), min: false, max: false, group: null }]
    return s
  },
  safe() {
    const s = initialShell()
    s.sets.dev = [...s.sets.dev, { uid: nextUid(), app: 'safe', x: 120, y: 56, w: 1130, h: 780, z: topZ(s.sets.dev), min: false, max: false, group: null }]
    return s
  },
  history() {
    const s = initialShell()
    s.sets.dev = [...s.sets.dev, { uid: nextUid(), app: 'ledger', x: 150, y: 74, w: 1100, h: 740, z: topZ(s.sets.dev), min: false, max: false, group: null }]
    return s
  },
}

export const SCENE_IDS = Object.keys(SCENES) as SceneId[]

// Pure: reads only the given string, never preferences or storage.
export function sceneFromSearch(search: string): { id: SceneId; state: ShellState; session: SceneSession | null; notify: string | null; software: string | null; memory: SceneId | null; modes: SceneId | null; agents: SceneId | null; rooms: SceneId | null } {
  const all = typeof search === 'string' ? new URLSearchParams(search).getAll('scene') : []
  const v = all.length === 1 ? all[0] : ''
  const id = (Object.hasOwn(SCENES, v) ? v : 'work') as SceneId
  return { id, state: SCENES[id](), session: sceneSession(id), notify: id === 'locknotes' || ([...NOTE_SCENES, ...AGENT_SCENES, ...ROOM_SCENES] as readonly string[]).includes(id) ? id : null, software: (SW_SCENES as readonly string[]).includes(id) ? id : null, memory: Object.hasOwn(SCENES, v) ? id : null, modes: Object.hasOwn(SCENES, v) ? id : null, agents: Object.hasOwn(SCENES, v) ? id : null, rooms: Object.hasOwn(SCENES, v) ? id : null } // null only without a scene: no scene writes Memory, Modes, agent or room data
}
