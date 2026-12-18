import { CATALOG, type SoftId } from '../features/software/fixtures'
import { APPS } from '../shell/apps'
import type { AppId, Win } from '../shell/types'

type Installed = Partial<Record<SoftId, { lpin: boolean }>>

// Pinned apps first, then apps of this workspace (front to back), then the rest in APPS order.
export function launcherApps(wins: Win[], query: string, installed: Installed): { app: AppId; state: 'Running here' | 'Pinned' | 'Open' }[] {
  const here = [...wins].sort((a, b) => b.z - a.z).map((w) => w.app)
  const rest = (Object.keys(APPS) as AppId[]).filter((a) => !here.includes(a))
  const q = query.trim().toLowerCase()
  const soft = (a: AppId) => (a.startsWith('x-') ? (a.slice(2) as SoftId) : null)
  const pinned = (a: AppId) => { const id = soft(a); return !!id && !!installed[id]?.lpin }
  // Git and Logs open only from a mode's layout, Project and Session only from the agent workspace;
const HIDDEN: AppId[] = ['viewer', 'git', 'logs', 'project', 'session', 'roomrev']
// A catalogue app is listed once installed, if it has a window; the Software Center and Memory only when searched for; the viewer never.
  const listed = (a: AppId) => { const id = soft(a); return id ? !!installed[id] && !CATALOG[id].noOpen : !HIDDEN.includes(a) && ((a !== 'store' && a !== 'memory') || !!q) }
  return [...here, ...rest]
    .filter((a) => listed(a) && APPS[a].name.toLowerCase().includes(q))
    .sort((a, b) => Number(pinned(b)) - Number(pinned(a)))
    .map((app) => ({ app, state: here.includes(app) ? 'Running here' : pinned(app) ? 'Pinned' : 'Open' }))
}
