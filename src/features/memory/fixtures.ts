// Sample Memory data, ported from design/source/Desktop.dc.html (memFiles, memRelDef, memDefault). No file is ever read.
export type Source = { id: string; path: string; n: number; types: string; ws: string; perm: boolean; paused: boolean; gone: boolean; failed?: boolean; files?: boolean; scan: number; indexed: boolean; removed: boolean; last: string; ex: number }
export const EXCLUSION_KINDS = ['Folder', 'File type', 'File', 'Sensitive location'] as const
export type Exclusion = { id: string; kind: (typeof EXCLUSION_KINDS)[number]; value: string; n: number; src: string }
export type CollItem = { k: 'file' | 'link' | 'ws'; id: string }
export type Collection = { id: string; name: string; desc: string; items: CollItem[] }
export const ACTIVITY_OPS = ['Scan', 'Updated', 'New', 'Skipped', 'Unsupported', 'Failed', 'Permission'] as const
export type Activity = { id: number; file: string; path: string; op: (typeof ACTIVITY_OPS)[number]; time: string; result: string; retry?: boolean }
export const REL_KINDS = ['Related', 'Implements', 'Reference', 'Older version'] as const
export type RelKind = (typeof REL_KINDS)[number]
export type Relation = { id: string; a: string; b: string; kind: RelKind; reason: string }
export type MemData = {
  src: Source[]; excl: Exclusion[]; colls: Collection[]
  rel: { removed: Record<string, boolean>; kind: Record<string, string>; kept: Record<string, boolean> }
  act: Activity[]; deleted: boolean; indexing: boolean; rebuilding: boolean; demo: null | 'service' | 'corrupt' | 'storage'; last: string; seq: number; nc: number
}
export type MemFile = {
  id: string; name: string; type: 'Screenshots' | 'Code' | 'Documents' | 'Notes' | 'Images' | 'Other'; path: string; src: string
  day: number; opened: number // day of November 2026; today is 27, zero and below are October
  ws: string; project: string; excerpt: string; text: string; words: string; fact: string; cat: string
  app?: 'code' | 'pdf' | 'notes' | 'viewer'; note?: string; shot?: string; ext?: 'pdf'; page?: number; topic?: 'api2'; near?: 1; meta?: 1
}

type More = Partial<MemFile> & { cat: string }
const F = (id: string, name: string, type: MemFile['type'], path: string, src: string, day: number, ws: string, project: string, excerpt: string, text: string, words: string, fact: string, more: More): MemFile =>
  ({ id, name, type, path, src, day, opened: day, ws, project, excerpt, text, words, fact, ...more })

export const FILES: readonly MemFile[] = [
  F('login3', 'login-flow-v3.png', 'Screenshots', '~/Downloads/login-flow-v3.png', 'downloads', 24, 'Development', 'DevPulse', 'Text in image: “Sign in to DevPulse · Work email · Password · Continue”', '', 'login sign in screen auth screenshot devpulse page', 'A sign-in screen with a dark brand panel beside the form.', { shot: 'login3', cat: 'Design', near: 1 }),
  F('pulse', 'pulse.ts', 'Code', '~/Projects/devpulse/src/api/pulse.ts', 'projects', 19, 'Development', 'DevPulse', '`/v2/repos/${repoId}/pulse` inside getPulse()', "export async function getPulse(\n  repoId: string,\n  window: Window = DEFAULT_WINDOW,\n): Promise<Pulse> {\n  const res = await client.get<Pulse>(\n    `/v2/repos/${repoId}/pulse`,\n    { query: { window } },\n  );", 'api endpoint route pulse getpulse v2 code changed', 'getPulse() requests the /v2/repos/{id}/pulse route.', { app: 'code', cat: 'Source code', topic: 'api2', near: 1 }),
  F('ptest', 'pulse.test.ts', 'Code', '~/Projects/devpulse/tests/pulse.test.ts', 'projects', 20, 'Development', 'DevPulse', "expect(seen.path).toBe('/v1/repos/r1/pulse')", "it('requests the repo endpoint', async () => {\n  const seen = server.capture();\n  await getPulse('r1');\n\n  expect(seen.path).toBe(\n    '/v1/repos/r1/pulse',\n  );\n});", 'pulse test failing api endpoint v1 code', 'The test still expects the /v1 path (line 18).', { cat: 'Source code', topic: 'api2', near: 1, opened: 27 }),
  F('design', 'pulse-v2-design.pdf', 'Documents', '~/Downloads/pulse-v2-design.pdf', 'downloads', 18, 'Development', 'DevPulse', '“The repository pulse endpoint moves under a versioned prefix.”', 'Pulse API v2 migration\n\nThe repository pulse endpoint moves under a versioned prefix so that score semantics can change without breaking current clients.', 'pulse api v2 migration design document pdf endpoint', 'The design moves the pulse endpoint under a versioned prefix.', { app: 'pdf', ext: 'pdf', page: 1, cat: 'Design document', topic: 'api2', near: 1, opened: 26 }),
  F('apinotes', 'pulse-api-notes.md', 'Notes', '~/Downloads/pulse-api-notes.md', 'downloads', 19, 'Development', 'DevPulse', '“v2 keeps the response shape… The v1 route is removed on 15 December.”', 'Pulse API notes\n\nv2 keeps the response shape. score can exceed 100 before clamping. The v1 route is removed on 15 December.', 'pulse api notes v1 v2 removal endpoint migration', 'v2 keeps the response shape; the v1 route is removed on 15 December.', { app: 'notes', note: 'api', cat: 'Working note', topic: 'api2', near: 1 }),
  F('standup', 'standup-2026-11-27.md', 'Notes', '~/Notes/standup-2026-11-27.md', 'notes', 27, 'Development', 'DevPulse', '“The client is on v2; the test suite is behind.”', 'Standup, Fri 27 Nov\n\nAPI review with Ananya at 15:00. The client is on v2; the test suite is behind.', 'standup ananya review pulse api meeting today v2', 'Today’s standup says the client is on v2 and the tests are behind.', { app: 'notes', note: 'standup', cat: 'Meeting note', topic: 'api2', near: 1 }),
  F('auth', 'auth-sketch.md', 'Notes', '~/Projects/devpulse/docs/auth-sketch.md', 'projects', 27, 'Development', 'DevPulse', '“Short-lived access tokens, refresh in an HTTP-only cookie.”', 'Auth sketch\n\nShort-lived access tokens, refresh in an HTTP-only cookie. Rotate on each use.', 'auth login token refresh sketch', 'Describes short-lived access tokens with a rotating refresh cookie.', { app: 'notes', note: 'auth', cat: 'Working note', near: 1 }),
  F('migr', 'api-v2-migration.md', 'Notes', '~/Notes/api-v2-migration.md', 'notes', 18, 'Development', 'DevPulse', '“1. Move the client. 2. Update tests. 3. Remove v1.”', 'API v2 migration checklist\n\n1. Move the client to /v2.\n2. Update tests.\n3. Remove the v1 route after 15 December.', 'api v2 migration checklist endpoint pulse', 'The checklist is: move the client, update tests, then remove v1.', { cat: 'Working note', topic: 'api2' }),
  F('legacy', 'legacy-routes.ts', 'Code', '~/Projects/devpulse/src/api/legacy-routes.ts', 'projects', -10, 'Development', 'DevPulse', "router.get('/v1/repos/:id/pulse', legacyPulse)", "// Kept until the v1 removal date\nrouter.get('/v1/repos/:id/pulse', legacyPulse);\nrouter.get('/v1/repos/:id/score', legacyScore);", 'api endpoint route legacy v1 code changed', 'Defines the old /v1 routes.', { cat: 'Source code', topic: 'api2' }),
  F('dbrep', 'database-replication.md', 'Notes', '~/Notes/study/database-replication.md', 'notes', 26, 'Study', 'Thesis', '“Leader–follower replication: followers apply the leader’s log in order.”', 'Database replication\n\nLeader–follower replication: followers apply the leader’s log in order. Synchronous replicas trade latency for durability. Read replicas can lag.', 'database replication leader follower lag consistency', 'Followers apply the leader’s log in order; synchronous replicas trade latency for durability.', { cat: 'Study note' }),
  F('outline', 'thesis-outline.md', 'Notes', '~/Notes/thesis-outline.md', 'notes', 26, 'Study', 'Thesis', '“Chapter 3 compares replication in raft-consensus.pdf with primary–backup.”', 'Thesis outline\n\n1. Problem\n2. Background\n3. Chapter 3 compares replication in raft-consensus.pdf with primary–backup.\n4. Evaluation', 'thesis outline chapter replication research', 'Chapter 3 compares Raft replication with primary–backup.', { cat: 'Study note' }),
  F('raft', 'raft-consensus.pdf', 'Documents', '~/Projects/thesis/papers/raft-consensus.pdf', 'projects', 9, 'Study', 'Thesis', 'Page 7: “A log entry is committed once the leader has replicated it on a majority of the servers.”', 'In Search of an Understandable Consensus Algorithm (sample text)\n\n5.3 Log replication\n\nA log entry is committed once the leader has replicated it on a majority of the servers.', 'raft consensus paper pdf thesis log replication leader', 'Page 7 states that an entry is committed once a majority of servers has it.', { app: 'viewer', ext: 'pdf', page: 7, cat: 'Research paper', opened: 25 }),
  F('draft', 'thesis-draft.odt', 'Documents', '~/Documents/Thesis/thesis-draft.odt', 'documents', 23, 'Study', 'Thesis', '“Draft of chapter 2: background on replicated state machines.”', 'Chapter 2 — Background\n\nReplicated state machines keep copies consistent by applying the same log.', 'thesis draft chapter background document replication', 'The draft of chapter 2 covers replicated state machines.', { cat: 'Study document' }),
  F('login2', 'login-flow-v2.png', 'Screenshots', '~/Pictures/Screenshots/login-flow-v2.png', 'shots', 17, 'Creator', 'DevPulse', 'Text in image: “Sign in · Email · Password · Sign in with key”', '', 'login sign in screen auth screenshot page design', 'An earlier sign-in screen: one centred column with a second “Sign in with key” button.', { shot: 'login2', cat: 'Design' }),
  F('dash', 'dashboard-ref.png', 'Screenshots', '~/Pictures/Screenshots/dashboard-ref.png', 'shots', 3, 'Creator', '', 'Text in image: “Overview · Throughput · Errors”', '', 'dashboard reference design chart screenshot', 'A dashboard layout with a wide chart and two side panels.', { shot: 'dash', cat: 'Design' }),
  F('lag', 'replica-lag.png', 'Screenshots', '~/Pictures/Screenshots/replica-lag.png', 'shots', 26, 'Study', 'Thesis', 'Text in image: “Replica lag (ms) · follower-2”', '', 'replication lag diagram chart database screenshot', 'A chart labelled replica lag for follower-2.', { shot: 'lag', cat: 'Study material' }),
  F('routing', 'agent-routing.py', 'Code', '~/Projects/ai-lab/agent-routing.py', 'projects', 12, 'Development', 'AI Projects', 'def route(task): pick the local model first', 'def route(task):\n    """Pick the local model first."""\n    if task.size < LIMIT:\n        return "local"\n    return "ask-user"', 'agent routing model python ai local', 'Routes small tasks to the local model and asks for anything larger.', { cat: 'Source code' }),
  F('interview', 'system-design-prep.md', 'Notes', '~/Notes/interview/system-design-prep.md', 'notes', -17, 'Study', 'Interview Preparation', '“Explain sharding and replication trade-offs for a database.”', 'System design preparation\n\nExplain sharding and replication trade-offs for a database. Practise a rate limiter.', 'interview system design database replication sharding preparation', 'A practice list covering sharding, replication and a rate limiter.', { cat: 'Study note' }),
  F('mock', 'review-board.sketch', 'Other', '~/Projects/devpulse/design/review-board.sketch', 'projects', 16, 'Creator', 'DevPulse', 'Contents not read: unsupported format. Name and date only.', '', 'review board design sketch', 'Only the name and date are indexed.', { cat: 'Unsupported', meta: 1 }),
  F('cache', 'cache-survey.pdf', 'Documents', '~/Research/cache-survey.pdf', 'research', 6, 'Study', 'Thesis', '“Write-through caches keep replicas simple at the cost of latency.”', 'A survey of caching (sample)\n\nWrite-through caches keep replicas simple at the cost of latency.', 'cache survey research paper replica thesis', 'The survey notes the latency cost of write-through caching.', { ext: 'pdf', page: 3, cat: 'Research paper' }),
  F('refgrid', 'grid-reference.png', 'Images', '~/Design/References/grid-reference.png', 'refs', 11, 'Creator', '', 'Image you added. No readable text.', '', 'grid layout reference design image', 'A layout reference image.', { shot: 'dash', cat: 'Design' }),
]

const R = (id: string, a: string, b: string, kind: RelKind, reason: string): Relation => ({ id, a, b, kind, reason })

export const RELATIONS: readonly Relation[] = [
  R('r1', 'apinotes', 'pulse', 'Implements', 'The note is about the v2 route; pulse.ts requests the /v2/repos path.'),
  R('r2', 'apinotes', 'ptest', 'Related', 'The note gives the v1 removal date; the test still expects a /v1 path.'),
  R('r3', 'apinotes', 'migr', 'Related', 'Both files are about moving the pulse API to v2.'),
  R('r4', 'apinotes', 'design', 'Reference', 'The design document describes the same v2 migration.'),
  R('r5', 'apinotes', 'standup', 'Related', 'The standup note says the client is on v2 and tests are behind.'),
  R('r6', 'auth', 'login3', 'Related', 'The screenshot was saved while the auth note was open. Timing only, so check it.'),
  R('r7', 'login3', 'login2', 'Older version', 'Similar file names and the same sign-in wording.'),
  R('r8', 'outline', 'raft', 'Reference', 'The outline names raft-consensus.pdf.'),
  R('r9', 'outline', 'dbrep', 'Related', 'Both discuss replication.'),
  R('r10', 'pulse', 'ptest', 'Related', 'The test calls getPulse, defined in pulse.ts.'),
  R('r11', 'dbrep', 'lag', 'Related', 'The note mentions lagging replicas; the chart is labelled replica lag.'),
]

export const sourceDef = (id: string, path: string, n: number, types: string, ws: string, more?: Partial<Source>): Source =>
  ({ id, path, n, types, ws, perm: true, paused: false, gone: false, scan: 100, indexed: true, removed: false, last: '14:05', ex: 0, ...more })

/** Sample folders that have files when added: id, item count, types, workspace. */
export const KNOWN_FOLDERS: Partial<Record<string, [string, number, string, string]>> = { '~/Research': ['research', 38, 'PDF, Markdown', 'Study'], '~/Design/References': ['refs', 64, 'Images', 'Creator'] }
/** Sample entry counts shown when these folders are excluded. */
export const EXCLUDED_COUNTS: Partial<Record<string, number>> = { '~/Notes/private': 11, '~/Projects/client-contracts': 37, '~/Notes/study': 14 }

const S = sourceDef
const f = (id: string): CollItem => ({ k: 'file', id })
const C = (id: string, name: string, desc: string, items: CollItem[]): Collection => ({ id, name, desc, items })
const A = (id: number, file: string, path: string, op: Activity['op'], time: string, result: string, retry?: boolean): Activity =>
  ({ id, file, path, op, time, result, ...(retry === undefined ? {} : { retry }) })

export function defaultData(empty = false): MemData {
  const src = empty ? [] : [S('projects', '~/Projects', 1284, 'Source code, PDF, Markdown', 'Development', { ex: 6 }), S('notes', '~/Notes', 96, 'Markdown, plain text', 'Study', { scan: 64, last: '14:12' }), S('shots', '~/Pictures/Screenshots', 211, 'Screenshots, text in images', 'Creator', { ex: 1, last: '13:40' }), S('downloads', '~/Downloads', 3, 'Single files you approved', 'Development', { paused: true, files: true, last: 'Wed 18:02' }), S('documents', '~/Documents', 148, 'PDF, office documents', 'Study', { perm: false, indexed: false, last: 'Never' }), S('usb', '/media/ASSETS', 64, 'Images, video names', 'Creator', { gone: true, last: 'Sun 17:40' })]
  const colls = empty ? [] : [C('c1', 'DevPulse', 'Code, notes and links for the pulse API.', [f('pulse'), f('ptest'), f('apinotes'), { k: 'link', id: 'https://docs.example.org/api/versioning' }, { k: 'ws', id: 'Development' }]), C('c2', 'Thesis Research', 'Replication reading for chapter 3.', [f('raft'), f('outline'), f('dbrep'), { k: 'ws', id: 'Study' }]), C('c3', 'AI Projects', 'Experiments with local model routing.', [f('routing')]), C('c4', 'Product Design References', 'Screens worth looking at again.', [f('login3'), f('login2'), f('dash')]), C('c5', 'Interview Preparation', 'What to revise.', [f('interview'), f('dbrep')])]
  const act = empty ? [] : [A(9, '~/Notes', '~/Notes', 'Scan', '14:19', 'Scanning: checking 96 known files'), A(8, 'standup-2026-11-27.md', '~/Notes', 'Updated', '14:12', 'Text re-read'), A(7, 'database-replication.md', '~/Notes/study', 'New', 'Yesterday', 'Added to the index'), A(6, '.env', '~/Projects/devpulse', 'Skipped', '14:05', 'Default exclusion: never opened'), A(5, 'node_modules', '~/Projects/devpulse', 'Skipped', '14:05', 'Default exclusion: folder not entered'), A(4, 'review-board.sketch', '~/Projects/devpulse/design', 'Unsupported', '14:05', 'Name and date indexed; contents not read'), A(3, 'slides-week9.pdf', '~/Projects/thesis', 'Failed', '14:04', 'The file is damaged and its text could not be read', true), A(2, 'private-keys', '~/Projects/ops', 'Permission', '14:04', 'The system refused access. Nothing was read', false), A(1, 'ASSETS', '/media/ASSETS', 'Failed', 'Sun 17:40', 'Drive not connected', false)]
  const excl: Exclusion[] = empty ? [] : [{ id: 'e1', kind: 'File type', value: '*.log', n: 0, src: '' }]
  return { src, excl, colls, rel: { removed: {}, kind: {}, kept: {} }, act, deleted: false, indexing: true, rebuilding: false, demo: null, last: '14:12', seq: 20, nc: 5 }
}
