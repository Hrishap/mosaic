import { APPS } from '../shell/apps'
import type { AppId, Win } from '../shell/types'

// Apps of this workspace first (front to back), then the rest in APPS order.
export function launcherApps(wins: Win[], query: string): { app: AppId; state: 'Running here' | 'Open' }[] {
  const here = [...wins].sort((a, b) => b.z - a.z).map((w) => w.app)
  const rest = (Object.keys(APPS) as AppId[]).filter((a) => !here.includes(a))
  const q = query.trim().toLowerCase()
  return [...here, ...rest]
    .filter((a) => APPS[a].name.toLowerCase().includes(q))
    .map((app) => ({ app, state: here.includes(app) ? 'Running here' : 'Open' }))
}
