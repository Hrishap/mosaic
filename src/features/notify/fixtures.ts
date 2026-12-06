import { canSnooze, type AppKey, type Dest, type Note, type Priority, type Type } from './engine'

// Name, tile colour token, two-letter mark. The colour is a CSS variable name, never a hex value.
export const APPS: Record<AppKey, { name: string; tone: string; mark: string }> = {
  system: { name: 'System', tone: '--mu', mark: 'Sy' },
  calendar: { name: 'Calendar', tone: '--hi', mark: 'Ca' },
  terminal: { name: 'Terminal', tone: '--mu', mark: 'Te' },
  browser: { name: 'Browser', tone: '--hi', mark: 'Br' },
  downloads: { name: 'Downloads', tone: '--hi', mark: 'Dl' },
  software: { name: 'Software Center', tone: '--mint', mark: 'Sc' },
  ai: { name: 'MOSAIC AI', tone: '--mint', mark: 'AI' },
  agent: { name: 'Agent Hub', tone: '--mu', mark: 'Ah' },
}
export const WHY: Record<AppKey, string> = { terminal: 'Builds, test failures and git results', agent: 'Coding agent approvals', calendar: 'Events and meeting requests', system: 'Everyday system notices', downloads: 'Finished downloads', software: 'Updates and installs', browser: 'Page and request errors', ai: 'Plans and finished tasks' }

const N = (id: string, order: number, app: AppKey, type: Type, priority: Priority, time: string, read: boolean, title: string, body: string, detail: string, action: string, dest: Dest): Note => ({ id, order, app, type, priority, time, read, title, body, detail, action, dest, canSnooze: canSnooze({ type, priority }) })
export const samples = (): Note[] => [
  N('cal-review', 110, 'calendar', 'info', 'important', '14:20', false, 'API review with Ananya at 15:00', 'In 40 minutes. 2 tests are still failing.', 'Sample event · DevPulse · 30 minutes', 'Open review notes', { app: 'notes' }),
  N('ag-folder', 100, 'agent', 'approval', 'important', '14:16', false, 'Claude Code requires permission to access a folder', '~/Projects/devpulse. Nothing is read until you answer.', 'Request: read the project and edit its own worktree. Simulated agent request.', 'Review request', { app: 'hub', sheet: 'grant' }),
  N('sys-disk', 90, 'system', 'error', 'critical', '13:58', false, 'Startup disk is 94% full', '12 GB free of 256 GB. Updates may fail.', 'Sample reading · /dev/nvme0n1p2 · largest recent files are in Downloads', 'Review files', { app: 'files' }),
  N('web-errors', 85, 'browser', 'warning', 'normal', '13:57', true, 'localhost:5173 reported 2 request errors', 'The dashboard asked for a v2 address that returned 404.', 'GET /v2/repos/r1/pulse → 404 (sample)', 'Open browser', { app: 'web' }),
  N('term-tests', 80, 'terminal', 'task', 'important', '13:55', false, 'DevPulse tests completed — 46 passed, 2 failed', 'npm test finished in the DevPulse workspace.', 'tests/pulse.test.ts:18 · expected /v1/repos/r1/pulse · received /v2/repos/r1/pulse', 'Open terminal', { app: 'term' }),
  N('dl-invoice', 70, 'downloads', 'success', 'normal', '12:40', false, 'invoice-oct-2026.pdf downloaded', 'Saved to Downloads.', '~/Downloads/invoice-oct-2026.pdf · 214 KB (sample)', 'Show in Files', { app: 'files' }),
  N('dl-video', 60, 'downloads', 'success', 'normal', '11:12', true, 'standup-recording.webm downloaded', 'Saved to Downloads.', '~/Downloads/standup-recording.webm · 48 MB (sample)', 'Show in Files', { app: 'files' }),
  N('sw-updates', 50, 'software', 'info', 'normal', '10:05', false, 'Updates are available', 'Review them in Software Center.', 'Sample sources · nothing is downloaded until you choose', 'View updates', { store: 'updates' }),
  N('ai-summary', 40, 'ai', 'task', 'background', '09:48', false, 'Summary of auth-sketch.md is ready', 'Prepared on this computer. Nothing was sent out.', 'Simulated background task', 'Open note', { app: 'notes' }),
  N('cal-standup', 30, 'calendar', 'info', 'normal', '09:30', true, 'Stand-up notes are due', 'The team reads them at 10:00.', 'Sample reminder', 'Open notes', { app: 'notes' }),
  N('ai-plan', 95, 'ai', 'approval', 'important', '14:05', false, 'A plan to organize 4 downloads is waiting for your approval', 'Nothing moves until you approve it.', 'Simulated MOSAIC AI plan · every move can be reviewed first', 'Review plan', { layer: 'command', ai: 'organize' }),
  N('sys-update', 55, 'system', 'system', 'important', '10:12', false, 'System update available: Linux kernel', 'Security fixes. Review it in Software Center; a restart is needed.', 'Sample update from the distribution source', 'View update', { store: 'updates' }),
  N('sys-drive', 25, 'system', 'warning', 'normal', '09:56', true, 'Drive “ASSETS” is not connected', 'DevPulse was restored without 1 item. Connect the drive to open it.', 'Sample device message', 'Open Files', { app: 'files' }),
  N('sys-index', 20, 'system', 'system', 'background', '09:05', true, 'Search index updated', '1,591 sample items in the folders you selected.', 'Simulated system message', 'Open Memory', { app: 'memory' }),
]
