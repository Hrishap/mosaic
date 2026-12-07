import { create } from 'zustand'
import type { Scheduler } from '../../sim/scheduler'
import { appScheduler, useShell } from '../../store/shell'
import type { AppKey } from '../notify/engine'
import { useNotify } from '../notify/store'
import { useSession } from '../session/store'
import { clockAt, DEFAULT_QUICK, DEVICES, parseQuick, PRESETS, serializeQuick, type DeviceId, type Preset, type QuickState } from './engine'

const KEY = 'mosaic.quick.v1'
type Storage_ = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type QuickView = 'main' | 'wifi' | 'bt' | 'vpn' | 'sound' | 'display' | 'power' | 'focus'
type Attempt = { state: 'connecting' | 'error'; name: string; msg?: string } | null
export type Link = { wifi?: Attempt; vpn?: Attempt; btStarting?: boolean; bt?: Partial<Record<DeviceId, 'connecting' | 'error'>>; scan?: boolean }
export type QuickStore = QuickState & { view: QuickView; link: Link; clipSent: boolean; persist: boolean }
type Actions = {
  load(scene: string | null): void
  setView(view: QuickView): void
  toggle(k: 'wifi' | 'bt' | 'airplane' | 'vpn' | 'muted' | 'power' | 'focus'): void
  set(p: Partial<Pick<QuickState, 'volume' | 'output' | 'input'>>): void
  join(name: string): void
  disconnect(): void
  vpnJoin(name: string): void
  btOn(id: DeviceId): void
  btOff(id: DeviceId): void
  btAdd(): void
  dropHeadphones(): void
  sendClip(): void
  preset(k: Preset): void
  duration(min: number): void
  allow(app: AppKey, on: boolean): void
  startFocus(k: Preset): void
  endFocus(finished: boolean): void
  idle(): void
  visit(): void
  leave(): void
  useProfile(allow: Record<string, boolean>): void
  reset(): void
}

export const online = (s: Pick<QuickStore, 'wifi' | 'airplane' | 'network' | 'link'>) => s.wifi && !s.airplane && !!s.network && s.link.wifi?.state !== 'connecting'

const browserStorage = (): Storage_ | undefined => { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }

/** `notify`, `say` and `visiting` are read at call time so tests can pass their own. */
export function createQuickStore(
  scheduler: Scheduler,
  storage?: Storage_,
  notify = () => useNotify,
  say: (title: string, body: string, tone: 'mint' | 'amb') => void = (t, b, tone) => useShell.getState().say(t, b, tone),
  visiting: () => boolean = () => !!useSession.getState().mode,
) {
  const timers = new Map<string, number>()
  const stop = (...keys: string[]) => keys.forEach((k) => { const t = timers.get(k); if (t !== undefined) scheduler.cancel(t); timers.delete(k) })
  const stopAll = () => stop(...timers.keys())
  const later = (k: string, ms: number, run: () => void) => { stop(k); timers.set(k, scheduler.after(ms, () => { timers.delete(k); run() })) }
  let own: QuickState | null = null // the person's own, while a guest or safe visit lasts
  const stored = () => { try { return parseQuick(storage?.getItem(KEY) ?? null) } catch { return null } }

  return create<QuickStore & Actions>()((set, get) => {
    const put = (p: Partial<QuickStore>) => {
      set(p)
      if (!get().persist || visiting()) return
      try { storage?.setItem(KEY, serializeQuick(get())) } catch { /* storage blocked: it still works for this session */ }
    }
    const link = (l: Link, p: Partial<QuickState> = {}) => put({ ...p, link: { ...get().link, ...l } })
    const dropped = (name: string) => {
      notify().getState().deliver({ app: 'system', type: 'warning', priority: 'important', title: `${name} disconnected`, body: 'Sample device. Reconnect it from Bluetooth.', action: 'Bluetooth', dest: { quick: 'bt' } })
    }
    // Headphones that were playing go away: say so and fall back to the speakers.
    const losingOutput = () => {
      if (get().output !== 'Studio headphones') return {}
      dropped('Studio headphones')
      return { output: 'Built-in speakers' }
    }
    const radio = (k: 'wifi' | 'bt', on: boolean) => {
      const s = get()
      if (s.airplane && on) return say('Airplane mode is on', `Turn it off to use ${k === 'wifi' ? 'Wi-Fi' : 'Bluetooth'}.`, 'amb')
      if (k === 'wifi') {
        stop('wifi', 'vpn')
        if (!on) return link({ wifi: null, vpn: null }, { wifi: false, network: '', vpn: false })
        link({ wifi: { state: 'connecting', name: s.lastNet } }, { wifi: true, network: '' })
        return later('wifi', 900, () => link({ wifi: null }, { network: get().lastNet }))
      }
      stop('bt', 'headset', 'mouse', 'kbd', 'speaker', 'scan')
      if (!on) return link({ btStarting: false, bt: {}, scan: false }, { bt: false, ...losingOutput() })
      link({ btStarting: true, bt: {} }, { bt: true })
      later('bt', 700, () => link({ btStarting: false }))
    }
    const presetPatch = (k: Preset) => {
      const s = get(), rules = notify().getState().rules
      const custom = s.focusPreset === 'custom' ? { min: s.focusMin, allow: { ...rules.allow } as Record<string, boolean> } : s.custom
      const d = k === 'custom' ? custom : PRESETS[k]
      notify().getState().setRule({ allow: { ...d.allow } })
      return { focusPreset: k, focusMin: d.min, custom }
    }

    return {
      ...(stored() ?? DEFAULT_QUICK), view: 'main', link: {}, clipSent: false, persist: true,
      load(scene) {
        stopAll()
        const saved = scene === null ? stored() : null
        set({ ...DEFAULT_QUICK, ...saved, view: 'main', link: {}, clipSent: false, persist: scene === null })
        if (scene === 'wifi' || scene === 'focus' || scene === 'sound' || scene === 'display') set({ view: scene })
        if (scene === 'bluetooth') set({ view: 'bt' })
        if (scene === 'bluetooth' || scene === 'sound' || scene === 'display') set({ bt: true })
        if (scene === 'focus') { set({ focus: true, focusPreset: 'deep', focusMin: 90, focusEnds: clockAt(90) }); notify().getState().setRule({ allow: {} }) }
        if (get().focus) notify().getState().setFocus(true)
      },
      setView: (view) => set({ view }),
      toggle(k) {
        const s = get()
        if (k === 'wifi' || k === 'bt') return radio(k, !s[k])
        if (k === 'airplane') {
          stopAll()
          if (!s.airplane) return link({ wifi: null, vpn: null, bt: {}, btStarting: false, scan: false }, { airplane: true, before: { wifi: s.wifi, bt: s.bt }, wifi: false, bt: false, vpn: false, network: '', ...losingOutput() })
          const b = s.before ?? { wifi: true, bt: false }
          put({ airplane: false, before: null, bt: b.bt })
          if (b.wifi) radio('wifi', true)
          return
        }
        if (k === 'vpn') {
          if (s.vpn || s.link.vpn?.state === 'connecting') { stop('vpn'); return link({ vpn: null }, { vpn: false }) }
          return get().vpnJoin(s.vpnProfile)
        }
        if (k === 'focus') return s.focus ? get().endFocus(false) : get().startFocus(s.focusPreset)
        put(k === 'muted' ? { muted: !s.muted } : { power: !s.power })
      },
      set: (p) => put({ ...p, ...(p.volume !== undefined ? { muted: false } : {}) }),
      join(name) {
        if (!get().wifi || get().airplane) return
        stop('vpn')
        link({ wifi: { state: 'connecting', name }, vpn: null }, { vpn: false })
        later('wifi', 1000, () => (name === 'Cafe Guest'
          ? link({ wifi: { state: 'error', name, msg: 'Could not join: the sign-in page did not load (simulated).' } }, { network: '' })
          : link({ wifi: null }, { network: name, lastNet: name })))
      },
      disconnect() { stop('wifi', 'vpn'); link({ wifi: null, vpn: null }, { network: '', vpn: false }) },
      vpnJoin(name) {
        if (!online(get())) return
        link({ vpn: { state: 'connecting', name } }, { vpn: false, vpnProfile: name })
        later('vpn', 1200, () => (name === 'Office VPN'
          ? link({ vpn: { state: 'error', name, msg: 'The server refused the sample credentials (simulated).' } }, { vpn: false })
          : link({ vpn: null }, { vpn: true })))
      },
      btOn(id) {
        link({ bt: { ...get().link.bt, [id]: 'connecting' } })
        later(id, 900, () => {
          const bt = { ...get().link.bt }
          if (id === 'kbd') return link({ bt: { ...bt, kbd: 'error' } })
          delete bt[id]
          link({ bt }, { btConnected: { ...get().btConnected, [id]: true } })
        })
      },
      btOff(id) {
        const btConnected = { ...get().btConnected }
        delete btConnected[id]
        if (id === 'headset' && get().output === 'Studio headphones') return put({ btConnected, ...losingOutput() })
        dropped(DEVICES[id][0])
        put({ btConnected })
      },
      btAdd() { link({ scan: true }); later('scan', 1500, () => link({ scan: false }, { btAdded: true })) },
      // The "Device disconnected" sample in notification settings.
      dropHeadphones() {
        if (get().btConnected.headset && get().bt) return get().btOff('headset')
        dropped('Studio headphones')
      },
      sendClip: () => set({ clipSent: true }),
      preset(k) {
        const p = presetPatch(k)
        put({ ...p, focusEnds: get().focus && p.focusMin ? clockAt(p.focusMin) : '' })
      },
      duration: (min) => put({ focusMin: min, focusPreset: 'custom', custom: { min, allow: { ...notify().getState().rules.allow } as Record<string, boolean> }, focusEnds: get().focus && min ? clockAt(min) : '' }),
      allow(app, on) {
        const n = notify().getState(), allow = { ...n.rules.allow, [app]: on }
        n.setRule({ allow })
        put({ focusPreset: 'custom', custom: { min: get().focusMin, allow: { ...allow } as Record<string, boolean> } })
      },
      startFocus(k) {
        const p = presetPatch(k)
        put({ ...p, focus: true, focusEnds: p.focusMin ? clockAt(p.focusMin) : '' })
        notify().getState().setFocus(true)
      },
      endFocus(finished) {
        put({ focus: false, focusEnds: '' })
        const n = notify().getState().setFocus(false)
        if (finished || n) say(finished ? 'Focus session finished' : 'Focus ended', n ? `${n} notification${n === 1 ? ' was' : 's were'} held. Open Notification Center to read them.` : 'Nothing was held.', 'mint')
      },
      // Sign out or a visit: nothing keeps connecting behind a session screen.
      idle() {
        stopAll()
        set({ view: 'main', link: {}, clipSent: false })
      },
      visit() {
        own ??= parseQuick(serializeQuick(get()))
        set({ ...DEFAULT_QUICK })
      },
      leave() {
        if (own) set(own)
        own = null
      },
      useProfile(allow) {
        notify().getState().setRule({ allow })
        put({ focusPreset: 'custom', custom: { min: get().focusMin, allow: { ...allow } } })
      },
      reset() {
        own = null
        stopAll()
        try { storage?.removeItem(KEY) } catch { /* blocked */ }
        set({ ...DEFAULT_QUICK, view: 'main', link: {}, clipSent: false })
      },
    }
  })
}
export const useQuick = createQuickStore(appScheduler, browserStorage())
// The next opening starts at the main view; a link into a flyout sets its view before opening.
useShell.subscribe((s, p) => { if (p.panel === "control" && s.panel !== "control") useQuick.setState({ view: "main" }) })
