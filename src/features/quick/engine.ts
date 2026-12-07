export type Preset = 'deep' | 'meeting' | 'study' | 'custom'
export type QuickState = {
  wifi: boolean; bt: boolean; airplane: boolean; before: { wifi: boolean; bt: boolean } | null
  network: string; lastNet: string; vpn: boolean; vpnProfile: string
  volume: number; muted: boolean; output: string; input: string
  btConnected: Partial<Record<DeviceId, boolean>>; btAdded: boolean; power: boolean
  focus: boolean; focusPreset: Preset; focusMin: number; focusEnds: string
  custom: { min: number; allow: Record<string, boolean> }
}
// Everything below is sample data: nothing is scanned or paired.
export const DEVICES = { headset: ['Studio headphones', 'Audio'], mouse: ['Travel mouse', 'Pointer'], kbd: ['Old keyboard', 'Keyboard · out of range in this demo'], speaker: ['Desk speaker', 'Audio · added just now'] } as const
export type DeviceId = keyof typeof DEVICES
export const NETWORKS = [['Studio-5G', 'Saved · secured · strong'], ['Home-Fibre', 'Saved · secured · medium'], ['Cafe Guest', 'Open network · sign-in page (this one fails in the demo)'], ['Lab-IoT', 'Secured · weak']] as const
export const VPNS = [['Studio VPN', 'Connects in this demo'], ['Office VPN', 'Fails in this demo so you can see the error']] as const
export const PRESET_NAME: Record<Preset, string> = { deep: 'Deep Work', meeting: 'Meeting', study: 'Study', custom: 'Custom' }
export const PRESETS: Record<Exclude<Preset, 'custom'>, { min: number; allow: Record<string, boolean> }> = { deep: { min: 90, allow: {} }, meeting: { min: 60, allow: { calendar: true } }, study: { min: 50, allow: { calendar: true } } }
export const DURATIONS = [25, 40, 60, 90, 0] as const

export const DEFAULT_QUICK: QuickState = {
  wifi: true, bt: false, airplane: false, before: null, network: 'Studio-5G', lastNet: 'Studio-5G', vpn: false, vpnProfile: 'Studio VPN',
  volume: 40, muted: false, output: 'Built-in speakers', input: 'Built-in microphone', btConnected: { headset: true }, btAdded: false, power: false,
  focus: false, focusPreset: 'custom', focusMin: 40, focusEnds: '', custom: { min: 40, allow: { calendar: true } },
}
/** The demo clock reads 14:20. */
export function clockAt(min: number): string {
  const t = (860 + min) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const flags = (v: unknown, keys?: object) => Object.fromEntries(Object.entries(rec(v)).filter(([k, x]) => x === true && (!keys || Object.hasOwn(keys, k)))) as Record<string, boolean>

/** Stored data is untrusted: wrong shape gives null; only known fields with a valid value are read back. */
export function parseQuick(raw: string | null): QuickState | null {
  let data: unknown
  try { data = JSON.parse(raw ?? 'null') } catch { return null }
  const o = rec(data), d = DEFAULT_QUICK
  if (o.v !== 1) return null
  const b = (k: 'wifi' | 'bt' | 'airplane' | 'vpn' | 'muted' | 'btAdded' | 'power' | 'focus') => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d[k])
  const str = (k: 'network' | 'lastNet' | 'vpnProfile' | 'output' | 'input' | 'focusEnds') => (typeof o[k] === 'string' ? (o[k] as string).slice(0, 40) : d[k])
  const num = (v: unknown, max: number, or: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as number) : or)
  const before = rec(o.before), custom = rec(o.custom)
  return {
    wifi: b('wifi'), bt: b('bt'), airplane: b('airplane'), vpn: b('vpn'), muted: b('muted'), btAdded: b('btAdded'), power: b('power'), focus: b('focus'),
    before: typeof before.wifi === 'boolean' && typeof before.bt === 'boolean' ? { wifi: before.wifi, bt: before.bt } : null,
    network: str('network'), lastNet: str('lastNet') || d.lastNet, vpnProfile: str('vpnProfile'), output: str('output'), input: str('input'), focusEnds: str('focusEnds'),
    volume: num(o.volume, 100, d.volume), focusMin: num(o.focusMin, 600, d.focusMin),
    focusPreset: ['deep', 'meeting', 'study', 'custom'].includes(o.focusPreset as string) ? (o.focusPreset as Preset) : d.focusPreset,
    btConnected: 'btConnected' in o ? flags(o.btConnected, DEVICES) : d.btConnected,
    custom: 'custom' in o ? { min: num(custom.min, 600, d.custom.min), allow: flags(custom.allow) } : d.custom,
  }
}
export const serializeQuick = (s: QuickState): string => JSON.stringify({ v: 1, ...Object.fromEntries((Object.keys(DEFAULT_QUICK) as (keyof QuickState)[]).map((k) => [k, s[k]])) })
