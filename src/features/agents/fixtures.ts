// Sample agents, ported from design/source (HubDetail, HubAdd, Desktop agName/agBy/agProfiles/agSamples/agView, rmSamples). Nothing here is installed, signed in or run.
import type { AgentId, Perms, ProfileId } from './engine'
import { PROJECTS, SCRIPTS } from './scripts'
import type { Phase, Session } from './sessions'

export type Agent = {
  name: string; short: string; by: string
  tone: string // CSS custom property name
  text: string; how: string[]; sign: string; fail: string; cmd: string; install: string; account: string; source: string
}
export type Room = {
  id: string; project: string; name: string; agents: AgentId[]; objective: string; status: string
  tone: string // CSS custom property name
  review: string; last: string; done: boolean
}

export const AGENTS: Record<AgentId, Agent> = {
  claude: { name: 'Claude Code', short: 'CC', by: 'Anthropic', tone: '--coral', text: 'Reads a codebase, edits files and runs commands from the terminal.', how: ['Claude Code is found on this computer.', 'You choose Connect; the CLI opens your browser.', 'You sign in on Anthropic’s page and return here.'], sign: 'Your browser would open Anthropic’s sign-in.', fail: 'The browser sign-in was closed before it finished. Try again, and check which account the browser is using.', cmd: 'claude', install: 'curl -fsSL https://claude.ai/install.sh | bash', account: 'Pro, Max, Team, Enterprise or Console account. The free claude.ai plan is not included.', source: 'code.claude.com/docs/en/setup' },
  gemini: { name: 'Gemini CLI', short: 'GM', by: 'Google', tone: '--sw-mauve', text: 'A command-line agent for code and project questions.', how: ['Gemini CLI is found on this computer.', 'You choose Connect; the CLI asks how to authenticate.', 'You finish that choice in the CLI, with Google.'], sign: 'Gemini CLI would be asking how to authenticate.', fail: 'The account was not accepted. Google no longer serves personal AI plans in this CLI; use a supported account.', cmd: 'gemini', install: 'npm install -g @google/gemini-cli', account: 'Code Assist Standard or Enterprise, or a paid API key. Personal accounts stopped being served on 18 June 2026.', source: 'geminicli.com/docs/get-started/installation' },
  codex: { name: 'Codex', short: 'CX', by: 'OpenAI', tone: '--app-web', text: 'Works through coding tasks and reviews changes.', how: ['Codex is found on this computer.', 'You choose Connect; Codex shows its own sign-in choices.', 'You pick “Sign in with ChatGPT” or another method there, with OpenAI.'], sign: 'Codex would be waiting at its own sign-in step.', fail: 'OpenAI did not confirm the sign-in. Try again, or choose another method inside Codex.', cmd: 'codex', install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', account: 'Check OpenAI’s documentation for plans and limits.', source: 'developers.openai.com/codex/cli' },
  custom: { name: 'Custom Agent', short: '+', by: 'your own program', tone: '--sw-sage', text: 'Any command-line agent you already trust.', how: ['You name the program and the command that starts it.', 'MOSAIC checks that the command exists. It does not review the program.', 'The program signs in its own way, if it needs to.'], sign: 'MOSAIC would start your program and wait for it to report ready.', fail: 'The program did not report ready. Check the command and that it runs in a terminal.', cmd: 'not set', install: '', account: 'Whatever your program requires.', source: 'Chosen by you · not verified by MOSAIC' },
  agy: { name: 'Antigravity CLI', short: 'AG', by: 'Google', tone: '--agent-agy', text: 'Google’s newer command-line agent. Not simulated here.', how: ['Get it from Google’s official download page.', 'Locate the install on this computer.', 'Sign in with Google when the program asks.'], sign: 'Complete sign-in with Google.', fail: 'Sign-in was not completed.', cmd: 'agy', install: '', account: 'Google’s newer agent for personal accounts.', source: 'antigravity.google/download' },
}

/** The word, and the colour of it as text. Blocked is amber: red is for destructive actions only. */
export const PHASE: Record<Phase, [word: string, tone: string]> = { working: ['Running', '--mintx'], waiting: ['Waiting for approval', '--ambx'], blocked: ['Blocked', '--ambx'], done: ['Completed', '--tx'], stopped: ['Stopped', '--mu'] }

export const PROFILES: Record<ProfileId, { name: string; text: string; perms: Perms | null }> = {
  readonly: { name: 'Read-only', perms: { read: 'allow', edit: 'off', run: 'off', net: 'off' }, text: 'Reads the project and explains. Changes nothing, runs nothing, no internet.' },
  developer: { name: 'Developer', perms: { read: 'allow', edit: 'allow', run: 'ask', net: 'ask' }, text: 'Reads and edits the project. Asks before every command and before using the internet.' },
  restricted: { name: 'Restricted', perms: { read: 'allow', edit: 'allow', run: 'off', net: 'off' }, text: 'Edits project files only. Cannot run commands or reach the internet.' },
  custom: { name: 'Custom', perms: null, text: 'You set each category for this session.' },
}

type Sample = Partial<Session> & Pick<Session, 'id' | 'agent' | 'project' | 'name' | 'task' | 'phase' | 'i' | 'started' | 'mins' | 'last' | 'op' | 'log' | 'activity'>
const base = (more: Sample): Session => ({ context: [], grants: {}, flags: {}, req: null, ro: false, changes: [], read: [], dir: PROJECTS[more.project].dir, perms: { ...PROFILES.developer.perms! }, profile: 'developer', sample: true, ...more })

// Ported from agSamples.
export const SESSIONS: Session[] = [
  base({ id: 's2', agent: 'gemini', project: 'moodmenu', name: 'Menu scoring tests', task: PROJECTS.moodmenu.task, phase: 'done', i: 4, started: 'Wed 25 Nov 20:41', mins: 11, last: 'Wed 25 Nov 20:52', op: 'Finished', flags: { tested: true }, changes: SCRIPTS.moodmenu.flatMap((x) => x.ch ?? []), log: [['› ' + PROJECTS.moodmenu.task, 'task'], ['  create tests/score.edge.test.ts', 'ok'], ['  $ npm test', ''], ['  14 passed', 'ok'], ['Done. 3 files changed.', 'done']], activity: [['20:52', 'Finished'], ['20:49', 'You allowed npm test once'], ['20:41', 'Started']] }),
  base({ id: 's1', agent: 'claude', project: 'parallel', name: 'Timeline ordering', task: PROJECTS.parallel.task, phase: 'stopped', i: 1, started: 'Tue 24 Nov 17:05', mins: 4, last: 'Tue 24 Nov 17:09', op: 'Stopped by you', log: [['› ' + PROJECTS.parallel.task, 'task'], ['  read   src/story/timeline.ts', ''], ['Stopped by you.', 'warn']], activity: [['17:09', 'You stopped the session'], ['17:05', 'Started']] }),
  base({ id: 's3', context: ['pulse-api-notes.md'], agent: 'codex', project: 'devpulse', name: 'Review API v2', task: 'Review the v2 request code', phase: 'blocked', i: 0, started: 'Tue 24 Nov 11:30', mins: 1, last: 'Tue 24 Nov 11:31', op: 'Sign-in needed', block: 'auth', log: [['› Review the v2 request code', 'task'], ['Blocked: Codex is no longer signed in.', 'err']], activity: [['11:31', 'Blocked: sign-in needed'], ['11:30', 'Started']] }),
]

export const ROOMS: Room[] = [
  { id: 'r1', project: 'DevPulse', name: 'API v2', agents: ['claude', 'codex', 'gemini'], objective: 'Make the v2 pulse request fast, safe and tested.', status: 'Review required', tone: '--amb', review: 'Conflict unresolved', last: '13:14', done: false },
  { id: 'r3', project: 'ParallelLives', name: 'Performance', agents: ['claude'], objective: 'Make long timelines feel instant.', status: 'Working', tone: '--mint', review: 'Not ready', last: '14:07', done: false },
  { id: 'r5', project: 'MoodMenu', name: 'Offline menu', agents: ['claude', 'gemini'], objective: 'Show saved suggestions without a connection.', status: 'Needs attention', tone: '--red', review: 'Review required', last: '16:21', done: false },
  { id: 'r4', project: 'DevPulse', name: 'Dependency tidy', agents: [], objective: 'Not planned yet.', status: 'Empty', tone: '--mu', review: 'Nothing to review', last: '09:16', done: false },
  { id: 'r2', project: 'MoodMenu', name: 'Authentication', agents: ['claude', 'codex'], objective: 'Add sign-in sessions without storing passwords.', status: 'Completed', tone: '--mint', review: 'Merged', last: '18:15', done: true },
]
