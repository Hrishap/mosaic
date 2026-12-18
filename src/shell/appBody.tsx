import type { ComponentType } from 'react'
import { useAgents } from '../features/agents/store'
import { focusOf } from '../features/agents/view'
// Kept apart from APPS: app bodies may use the stores, and the stores read APPS.
import AgentApp from '../apps/agent/App'
import CodeApp from '../apps/code/App'
import HistoryApp from '../apps/history/App'
import FilesApp from "../apps/files/App";
import BrowserApp from "../apps/browser/App"
import GitApp from '../apps/git/App'
import LogsApp from '../apps/logs/App'
import HubApp from '../apps/hub/App'
import ModesApp from '../apps/modes/App'
import MemoryApp from '../apps/memory/App'
import NotesApp from '../apps/notes/App'
import RoomApp from '../apps/room/App'
import PopReview from '../apps/room/PopReview'
import ReaderApp from '../apps/reader/App'
import SafeApp from '../apps/safe/App'
import SoftApp from '../apps/soft/App'
import StoreApp from '../apps/store/App'
import SettingsApp from '../apps/settings/App'
import TerminalApp from '../apps/terminal/App'
import ViewerApp from '../apps/viewer/App'
import Changes from '../apps/workspace/Changes'
import File from '../apps/workspace/File'
import Overview from '../apps/workspace/Overview'
import Project from '../apps/workspace/Project'
import Swap from '../apps/workspace/Swap'
import { perSoft } from './apps'
import type { AppId } from './types'

// With a session focused these windows show it; the person's own app stays mounted underneath.
function GitWindow() {
  const on = useAgents((s) => !!focusOf(s))
  return <Swap own={<GitApp />} view={on && <Changes />} />
}
function CodeWindow() {
  const on = useAgents((s) => s.fileView && !!focusOf(s))
  return <Swap own={<CodeApp />} view={on && <File />} />
}

// Window content per app.
export const APP_BODY: Record<AppId, ComponentType> = {
  code: CodeWindow,
  web: BrowserApp,
  files: FilesApp,
  notes: NotesApp,
  pdf: ReaderApp,
  term: TerminalApp,
  ledger: HistoryApp,
  settings: SettingsApp,
  safe: SafeApp,
  store: StoreApp,
  memory: MemoryApp,
  viewer: ViewerApp,
  modes: ModesApp,
  git: GitWindow,
  logs: LogsApp,
  hub: HubApp,
  room: RoomApp,
  roomrev: PopReview,
  agent: AgentApp,
  project: Project,
  session: Overview,
  ...perSoft((id) => function SoftWindow() { return <SoftApp id={id} /> }),
};

export function AppBody({ app }: { app: AppId }) {
  const Body = APP_BODY[app];
  return <Body />;
}
