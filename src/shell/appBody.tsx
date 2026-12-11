import type { ComponentType } from 'react'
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
import ReaderApp from '../apps/reader/App'
import SafeApp from '../apps/safe/App'
import SoftApp from '../apps/soft/App'
import StoreApp from '../apps/store/App'
import SettingsApp from '../apps/settings/App'
import TerminalApp from '../apps/terminal/App'
import ViewerApp from '../apps/viewer/App'
import { perSoft } from './apps'
import type { AppId } from './types'

// Window content per app.
export const APP_BODY: Record<AppId, ComponentType> = {
  code: CodeApp,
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
  git: GitApp,
  logs: LogsApp,
  hub: HubApp,
  agent: AgentApp,
  ...perSoft((id) => function SoftWindow() { return <SoftApp id={id} /> }),
};

export function AppBody({ app }: { app: AppId }) {
  const Body = APP_BODY[app];
  return <Body />;
}
