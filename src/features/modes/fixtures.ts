// Sample Adaptive Modes data, ported from design/source/Desktop.dc.html (modeBase, modeSeeds, modeRoles, modeSpaces, modeLayouts, modeDefault).
// App ids are plain strings here: the shell's AppId does not know every role app yet.
import type { AgentId } from '../agents/engine'
import type { AppKey } from '../notify/engine'
import type { Remembered } from './engine'

export type Slot = [role: string, x: number, y: number, w: number, h: number, z: number]
export type LayoutWin = { app: string; x: number; y: number; w: number; h: number; z: number; min?: boolean }
export type Layout = { name: string; desc: string; slots: Slot[]; wins?: LayoutWin[]; presenting?: boolean; display?: 'external'; id?: string }
export type Mode = {
  id: string; name: string; desc: string; icon: string; custom: boolean
  roles: Record<string, string>; open: Record<string, boolean>
  space: string; switchSpace: boolean; projectDir: string; termDir: string; webUrl: string; docsUrl: string; tabs: string; outDir: string
  layouts: string[]; layout: string; saved: (Layout & { id: string })[]; display: 'here' | 'external'
  allow: Partial<Record<AppKey, boolean>>; sound: 'keep' | 'silent' | 'allowed'; previews: 'keep' | 'hide' | 'show'
  focus: 'keep' | 'on' | 'off'; focusMin: number; breakEvery: number; colls: string[]; docs: string[]; agent: AgentId | ''
}
export type ModesData = {
  list: Mode[]; active: string | null; previous: string | null; recent: string[]; suggest: { on: boolean; never: string[] }
  memory: Record<string, Remembered>; term: Record<string, string>; web: Record<string, string>; brk: number; coll: string[]
  muted: AppKey[]; silenced: boolean; hid: boolean; startedFocus: boolean; allowBy: string; presenting: { layout: string; hidden: string[] } | null; n: number
}

export const modeBase = (id: string, name: string, desc: string, icon: string, more: Partial<Mode> = {}): Mode => ({
  id, name, desc, icon, custom: false, roles: {}, open: {}, space: '', switchSpace: false, projectDir: '', termDir: '', webUrl: '', docsUrl: '', tabs: '', outDir: '',
  layouts: [], layout: '', saved: [], display: 'here', allow: {}, sound: 'keep', previews: 'keep', focus: 'keep', focusMin: 50, breakEvery: 0, colls: [], docs: [], agent: '', ...more,
})

export const seeds = (): Mode[] => [
  modeBase('developer', 'Developer', 'Code leads. Terminal, browser and docs stay close.', 'code', { roles: { editor: 'code', terminal: 'term', browser: 'web', database: '', apitool: '', docs: 'pdf', git: 'git', logs: 'logs' }, open: { editor: true, terminal: true, browser: true }, space: 'dev', switchSpace: true, projectDir: '~/Projects', termDir: '~/Projects/devpulse', webUrl: 'localhost:5173', docsUrl: 'docs.example.org/api', tabs: 'src/api/pulse.ts, tests/pulse.test.ts', layouts: ['build', 'review', 'debug', 'devfocus'], layout: 'build', allow: { terminal: true, agent: true }, sound: 'allowed', focus: 'off', colls: ['c1'] }),
  modeBase('study', 'Study', 'The page and your notes, with fewer interruptions.', 'book', { roles: { reader: 'pdf', notes: 'notes', browser: 'web', refs: '', writer: 'x-libreoffice' }, open: { reader: true, notes: true }, space: 'study', switchSpace: true, projectDir: '~/Notes', webUrl: 'scholar.example.org', layouts: ['reading', 'research', 'writing', 'revision'], layout: 'reading', allow: { calendar: true }, sound: 'silent', focus: 'on', focusMin: 50, breakEvery: 25, colls: ['c2'] }),
  modeBase('creator', 'Creator', 'A wide canvas with assets and references at the edge.', 'frame', { roles: { image: 'x-gimp', video: '', audio: 'x-audacity', design: 'x-gimp', files: 'files', browser: 'web', assets: '', three: '' }, open: { image: true, files: true }, space: 'reel', switchSpace: true, projectDir: '~/Pictures/Screenshots', outDir: '~/Pictures/exports', layouts: ['design', 'video', 'audio', 'inspire'], layout: 'design', allow: { system: true, downloads: true }, sound: 'allowed', focus: 'off', colls: ['c4'] }),
  modeBase('meeting', 'Meeting', 'Quiet, presentable, with your notes ready.', 'people', { roles: { meeting: 'web', calendar: 'x-thunderbird', notes: 'notes', slides: 'x-libreoffice', comms: '' }, open: { meeting: true, notes: true }, layouts: ['attend', 'present', 'collab'], layout: 'attend', allow: { calendar: true }, sound: 'silent', previews: 'hide', focus: 'on', focusMin: 60, docs: ['standup'] }),
  modeBase('weekend', 'Weekend Side Projects', 'Slow Saturday building. Code, notes, nothing urgent.', 'spark', { custom: true, roles: { editor: 'code', terminal: 'term', notes: 'notes', browser: 'x-firefox' }, open: { editor: true, notes: true }, space: 'dev', switchSpace: false, projectDir: '~/Projects', termDir: '~/Projects/side', webUrl: 'docs.example.org/side-project', layouts: ['build', 'devfocus', 'research'], layout: 'devfocus', allow: {}, sound: 'silent', focus: 'on', focusMin: 90, colls: ['c3'] }),
  modeBase('podcast', 'Podcast Edit', 'Audio work from the archive drive.', 'wave', { custom: true, roles: { audio: 'x-audacity', files: 'files', notes: 'notes' }, open: { audio: true, files: true }, space: 'archive', switchSpace: true, projectDir: '/media/ASSETS', layouts: ['audio'], layout: 'audio', display: 'external', allow: { system: true }, sound: 'silent', focus: 'off' }),
]

/** Role id to its label and the apps that can fill it. */
export const ROLES: Record<string, { name: string; apps: string[] }> = {
  editor: { name: 'Code editor', apps: ['code', 'x-vscode'] }, terminal: { name: 'Terminal', apps: ['term'] }, browser: { name: 'Browser', apps: ['web', 'x-firefox'] },
  database: { name: 'Database app', apps: [] }, apitool: { name: 'API testing tool', apps: [] }, docs: { name: 'Documentation', apps: ['pdf', 'web', 'x-firefox', 'notes'] },
  git: { name: 'Git client', apps: ['git'] }, logs: { name: 'Log viewer', apps: ['logs'] }, reader: { name: 'PDF reader', apps: ['pdf'] },
  notes: { name: 'Notes', apps: ['notes', 'x-obsidian'] }, refs: { name: 'Reference manager', apps: [] }, writer: { name: 'Document editor', apps: ['x-libreoffice', 'notes'] },
  image: { name: 'Image editor', apps: ['x-gimp', 'x-krita'] }, video: { name: 'Video editor', apps: [] }, audio: { name: 'Audio editor', apps: ['x-audacity'] },
  design: { name: 'Design app', apps: ['x-gimp', 'x-krita'] }, files: { name: 'File manager', apps: ['files'] }, assets: { name: 'Asset browser', apps: [] },
  three: { name: '3D app', apps: ['x-blender'] }, meeting: { name: 'Meeting app', apps: ['web', 'x-firefox'] }, calendar: { name: 'Calendar', apps: ['x-thunderbird'] },
  slides: { name: 'Presentation', apps: ['x-libreoffice', 'pdf'] }, comms: { name: 'Communication', apps: ['x-thunderbird'] },
}

export type ModeSpace = { name: string; ok: boolean; note: string }
export const SPACES: Record<string, ModeSpace> = {
  dev: { name: 'Development · DevPulse', ok: true, note: '' },
  study: { name: 'Study · Thesis', ok: true, note: '' },
  reel: { name: 'Creator · Demo reel', ok: true, note: 'Its asset drive “ASSETS” is not connected, so some files will be missing.' },
  archive: { name: 'Client archive (on USB drive)', ok: false, note: 'It lives on the drive “ASSETS”, which is not connected.' },
}

const L = (name: string, desc: string, slots: Slot[], more: Partial<Layout> = {}): Layout => ({ name, desc, slots, ...more })
export const LAYOUTS: Record<string, Layout> = {
  build: L('Build', 'Editor leads, browser and terminal stacked beside it. Docs wait in the Spine.', [['editor', 16, 16, 808, 868, 3], ['browser', 840, 16, 516, 488, 2], ['terminal', 840, 520, 516, 364, 1]]),
  review: L('Review', 'The running page leads. Changes and docs beside it.', [['browser', 16, 16, 872, 868, 3], ['git', 904, 16, 452, 524, 2], ['docs', 904, 556, 452, 328, 1]]),
  debug: L('Debug', 'Editor, a tall terminal and the log, all in view.', [['editor', 16, 16, 660, 556, 3], ['terminal', 692, 16, 664, 868, 2], ['logs', 16, 588, 660, 296, 1]]),
  devfocus: L('Focus', 'The editor alone. Everything else is minimised, not closed.', [['editor', 150, 24, 1072, 852, 3]]),
  reading: L('Reading', 'The paper wide, notes in the margin.', [['reader', 16, 16, 860, 868, 3], ['notes', 892, 16, 464, 868, 2]]),
  research: L('Research', 'Browser for sources, paper and notes stacked.', [['browser', 16, 16, 704, 868, 3], ['reader', 736, 16, 620, 524, 2], ['notes', 736, 556, 620, 328, 1]]),
  writing: L('Writing', 'The draft leads with the source open beside it.', [['writer', 16, 16, 884, 868, 3], ['reader', 916, 16, 440, 868, 2]]),
  revision: L('Revision', 'Your notes large, the paper to check against.', [['notes', 16, 16, 620, 868, 3], ['reader', 652, 100, 704, 700, 2]]),
  design: L('Design', 'Canvas first. Files and references down the right.', [['image', 16, 16, 972, 868, 3], ['files', 1004, 16, 352, 430, 2], ['browser', 1004, 462, 352, 422, 1]]),
  video: L('Video Editing', 'Timeline across the top, footage and notes below.', [['video', 16, 16, 1340, 560, 3], ['files', 16, 592, 700, 292, 2], ['notes', 732, 592, 624, 292, 1]]),
  audio: L('Audio Production', 'Tracks and mixer in one wide editor, references and notes around.', [['audio', 16, 16, 940, 560, 3], ['notes', 972, 16, 384, 868, 2], ['files', 16, 592, 940, 292, 1]]),
  inspire: L('Inspiration', 'References large, your own files and notes to the side.', [['browser', 16, 16, 780, 868, 3], ['files', 812, 16, 544, 430, 2], ['notes', 812, 462, 544, 422, 1]]),
  attend: L('Attend', 'Meeting leads. Notes and calendar stay reachable.', [['meeting', 16, 16, 900, 868, 3], ['notes', 932, 16, 424, 540, 2], ['calendar', 932, 572, 424, 312, 1]]),
  present: L('Present', 'Only the presentation. Every other window is minimised out of view.', [['slides', 16, 16, 1340, 832, 3]], { presenting: true, display: 'external' }),
  collab: L('Collaborate', 'Meeting and shared document side by side, notes below.', [['meeting', 16, 16, 556, 868, 3], ['writer', 588, 16, 768, 556, 2], ['notes', 588, 588, 768, 296, 1]]),
}

export const defaultData = (guest = false): ModesData => ({
  list: seeds(), active: guest ? null : 'developer', previous: null, recent: guest ? [] : ['developer'], suggest: { on: true, never: [] },
  memory: {}, term: {}, web: {}, brk: 0, coll: [], muted: [], silenced: false, hid: false, startedFocus: false, allowBy: guest ? '' : 'Developer', presenting: null, n: 1,
})

export const ICONS: Record<string, string> = { code: 'M2 3H16V15H2ZM4 6L7 9L4 12V10.500L5.500 9L4 7.500ZM8 11H13V13H8Z', book: 'M2 3L8 5V16L2 14ZM10 5L16 3V14L10 16Z', frame: 'M2 2H11V11H2ZM7 7H16V16H7Z', people: 'M3 3H8V8H3ZM10 5H15V10H10ZM1 10H9V16H1ZM11 12H17V16H11Z', spark: 'M9 0L11 7L18 9L11 11L9 18L7 11L0 9L7 7Z', wave: 'M1 7H3V11H1ZM5 3H7V15H5ZM9 6H11V12H9ZM13 1H15V17H13Z', moon: 'M6 1L9 2C5 5 7 13 16 12L13 16C5 19 -1 10 2 5Z', flag: 'M3 1H5V17H3ZM6 2H16L13 6L16 10H6Z' }
export const iconPath = (k: string): string => ICONS[k] ?? 'M2 2H16V16H2Z'
/** A CSS custom property name, never a colour. */
export const tintOf = (id: string): string => ({ developer: '--mint', study: '--amb', creator: '--coral', meeting: '--app-web' }[id] ?? '--sw-lilac')
