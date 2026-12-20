import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'
import { useAgents } from '../features/agents/store'
import { focusOf } from '../features/agents/view'
// Kept apart from APPS: app bodies may use the stores, and the stores read APPS.
import CodeApp from '../apps/code/App'
import BrowserApp from "../apps/browser/App"
import NotesApp from '../apps/notes/App'
import ReaderApp from '../apps/reader/App'
import TerminalApp from '../apps/terminal/App'
import Changes from '../apps/workspace/Changes'
import File from '../apps/workspace/File'
import Overview from '../apps/workspace/Overview'
import Project from '../apps/workspace/Project'
import Swap from '../apps/workspace/Swap'
import { perSoft } from './apps'
import type { AppId } from './types'

// Opened on demand: each is its own chunk, fetched the first time its window opens. The five static apps above are in the
// default desktop, so they stay in the first load.
const AgentApp = dynamic(() => import('../apps/agent/App'), { ssr: false })
const HistoryApp = dynamic(() => import('../apps/history/App'), { ssr: false })
const FilesApp = dynamic(() => import('../apps/files/App'), { ssr: false })
const GitApp = dynamic(() => import('../apps/git/App'), { ssr: false })
const LogsApp = dynamic(() => import('../apps/logs/App'), { ssr: false })
const HubApp = dynamic(() => import('../apps/hub/App'), { ssr: false })
const ModesApp = dynamic(() => import('../apps/modes/App'), { ssr: false })
const MemoryApp = dynamic(() => import('../apps/memory/App'), { ssr: false })
const RoomApp = dynamic(() => import('../apps/room/App'), { ssr: false })
const PopReview = dynamic(() => import('../apps/room/PopReview'), { ssr: false })
const SafeApp = dynamic(() => import('../apps/safe/App'), { ssr: false })
const SoftApp = dynamic(() => import('../apps/soft/App'), { ssr: false })
const StoreApp = dynamic(() => import('../apps/store/App'), { ssr: false })
const SettingsApp = dynamic(() => import('../apps/settings/App'), { ssr: false })
const ViewerApp = dynamic(() => import('../apps/viewer/App'), { ssr: false })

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
