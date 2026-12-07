// Pure session logic: no storage, no timers. Sign-in here is a demonstration, never real security.
export type Phase = 'boot' | 'setup' | 'login' | 'lock' | 'recovery' | 'asleep' | 'off' | 'desktop'
export type Step = 'welcome' | 'profile' | 'look' | 'ai' | 'perms' | 'review'
export type Reason = 'startup' | 'session' | 'profile'
export type Profile = { name: string; username: string; userTouched: boolean; shape: 'cut' | 'step' | 'slant'; accent: string; method: 'password' | 'pin'; secretSet: boolean }
export type SceneSession = { phase: Phase; step?: Step; reason?: Reason; fresh?: true; hold?: true } // hold: boot stays on its third mark
export type SetupSaved = { done: boolean; step: Step; reached: number; profile: Profile; grant: string[]; provider: string | null; aiSkipped: boolean }

export const PAUSE_MS = 8000
export const STEPS: Step[] = ['profile', 'look', 'ai', 'perms', 'review']
export const BLANK: Profile = { name: '', username: '', userTouched: false, shape: 'cut', accent: '#9CC3D4', method: 'password', secretSet: false }
export const SAMPLE: Profile = { ...BLANK, name: 'Hrishap', username: 'hrishap', userTouched: true, secretSet: true }
export const PROTECTED = '~/.ssh'
const RESERVED = ['root', 'admin', 'guest', 'daemon', 'nobody', 'studio']
const SHAPES = ['cut', 'step', 'slant']

export const slugUser = (name: string) =>
  (name.trim().split(/\s+/)[0] ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '').replace(/^[^a-z]+/, '').slice(0, 32)

type Errors = { name: string; username: string; secret: string; repeat: string }

/** Empty string means fine. Messages are the source's. */
export function validateProfile(p: Profile, secret: string, repeat: string): Errors {
  const nm = p.name.trim()
  const u = p.username
  const pin = p.method === 'pin'
  const name = !nm ? 'Enter the name shown on this computer.' : nm.length < 2 ? 'Use at least 2 characters.' : nm.length > 40 ? 'Use 40 characters or fewer.' : ''
  const username = !u ? 'Choose a username.' : !/^[a-z]/.test(u) ? 'Start with a lowercase letter.' : !/^[a-z0-9_-]+$/.test(u) ? 'Use lowercase letters, numbers, - or _.'
    : u.length < 3 ? 'Use at least 3 characters.' : u.length > 32 ? 'Use 32 characters or fewer.' : RESERVED.includes(u) ? `“${u}” is reserved.` : ''
  const untouched = p.secretSet && !secret && !repeat
  const secretErr = untouched ? '' : pin
    ? !/^\d{6}$/.test(secret) ? 'A PIN is exactly 6 digits.' : /^(\d)\1{5}$/.test(secret) || secret === '123456' ? 'That PIN is too easy to guess.' : ''
    : secret.length < 8 ? 'Use at least 8 characters.' : /^(.)\1+$/.test(secret) || secret.toLowerCase() === 'password' ? 'That password is too easy to guess.' : ''
  const repeatErr = untouched ? '' : repeat !== secret || !repeat ? 'The two entries do not match.' : ''
  return { name, username, secret: secretErr, repeat: repeatErr }
}

export const canReach = (step: Step, reached: number) => STEPS.indexOf(step) <= reached

export type Attempt = { ok: true } | { ok: false; tries: number; paused: boolean; message: string }

/** `tries` is how many failures came before this one. `wrong` always fails. */
export function attempt(tries: number, secret: string, method: Profile['method']): Attempt {
  const pin = method === 'pin'
  if (!secret) return { ok: false, tries, paused: false, message: `Enter your ${pin ? 'PIN' : 'password'}.` }
  const short = pin ? !/^\d{6}$/.test(secret) : secret.length < 4
  if (!short && secret !== 'wrong') return { ok: true }
  const n = tries + 1
  if (n >= 3) return { ok: false, tries: 0, paused: true, message: `Too many attempts. Wait ${PAUSE_MS / 1000} seconds.` }
  const left = 3 - n
  return { ok: false, tries: n, paused: false, message: `That did not match. ${left} attempt${left === 1 ? '' : 's'} before a short pause.` }
}

const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d)

/** Stored data is untrusted. A secret is never read: only `secretSet`. */
export function parseSetup(raw: string | null): SetupSaved | null {
  if (raw === null) return null
  let d: unknown
  try { d = JSON.parse(raw) } catch { return null }
  if (typeof d !== 'object' || d === null) return null
  const o = d as Record<string, unknown>
  if (o.v !== 1 || typeof o.done !== 'boolean' || typeof o.user !== 'object' || o.user === null) return null
  const u = o.user as Record<string, unknown>
  const profile: Profile = {
    name: str(u.name, '').slice(0, 40), username: str(u.username, '').slice(0, 32), userTouched: u.userTouched === true,
    shape: SHAPES.includes(u.shape as string) ? (u.shape as Profile['shape']) : 'cut',
    accent: /^#[0-9A-Fa-f]{6}$/.test(str(u.accent, '')) ? (u.accent as string) : BLANK.accent,
    method: u.method === 'pin' ? 'pin' : 'password', secretSet: u.secretSet === true,
  }
  const step = (['welcome', ...STEPS] as string[]).includes(o.step as string) ? (o.step as Step) : 'welcome'
  const grant = Array.isArray(o.grant) ? o.grant.filter((g): g is string => typeof g === 'string' && g !== PROTECTED && g.startsWith('~/')) : []
  const reached = typeof o.reached === 'number' && o.reached >= 0 && o.reached <= 4 ? Math.floor(o.reached) : 0
  return { done: o.done, step, reached, profile, grant, provider: typeof o.provider === 'string' ? o.provider : null, aiSkipped: o.aiSkipped === true }
}

export const serializeSetup = (s: SetupSaved) =>
  JSON.stringify({ v: 1, done: s.done, step: s.step, reached: s.reached, user: s.profile, grant: s.grant, provider: s.provider, aiSkipped: s.aiSkipped })

const SCENES: Record<string, SceneSession> = {
  startup: { phase: 'boot', fresh: true }, boot: { phase: 'boot', hold: true },
  welcome: { phase: 'setup', step: 'welcome' }, profile: { phase: 'setup', step: 'profile' }, look: { phase: 'setup', step: 'look' },
  ai: { phase: 'setup', step: 'ai' }, perms: { phase: 'setup', step: 'perms' }, setupreview: { phase: 'setup', step: 'review' },
  login: { phase: 'login' }, lock: { phase: 'lock' }, locknotes: { phase: 'lock' }, recovery: { phase: 'recovery', reason: 'startup' },
}
export const sceneSession = (id: string): SceneSession | null => (Object.hasOwn(SCENES, id) ? SCENES[id] : null)
export const SESSION_SCENE_IDS = Object.keys(SCENES)
