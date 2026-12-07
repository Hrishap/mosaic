import { describe, expect, it } from 'vitest'
import { createManualScheduler } from '../../sim/scheduler'
import { createNotifyStore } from '../notify/store'
import { clockAt, DEFAULT_QUICK, parseQuick, serializeQuick } from './engine'
import { createQuickStore } from './store'

const make = () => {
  const clock = createManualScheduler()
  const notify = createNotifyStore(clock, undefined, () => 'desktop', () => false)
  const said: string[] = []
  const q = createQuickStore(clock, undefined, () => notify, (t, b) => said.push(`${t}: ${b}`), () => false)
  return { clock, notify, said, q, s: () => q.getState() }
}

describe('quick settings', () => {
  it('airplane turns the radios off and gives them back', () => {
    const { s, clock } = make()
    s().toggle('bt'); clock.step(700)
    s().toggle('airplane')
    expect(s()).toMatchObject({ airplane: true, wifi: false, bt: false, vpn: false, network: '' })
    s().toggle('wifi')
    expect(s().wifi).toBe(false)
    s().toggle('airplane'); clock.step(900)
    expect(s()).toMatchObject({ airplane: false, wifi: true, bt: true, network: 'Studio-5G' })
  })
  it('airplane with headphones as output falls back to the speakers and says so', () => {
    const { s, clock, notify } = make()
    s().toggle('bt'); clock.step(700); s().set({ output: 'Studio headphones' })
    s().toggle('airplane')
    expect(s().output).toBe('Built-in speakers')
    expect(notify.getState().list[0].title).toBe('Studio headphones disconnected')
  })
  it('joining Cafe Guest fails and leaves no network', () => {
    const { s, clock } = make()
    s().join('Cafe Guest'); clock.step(1000)
    expect(s().network).toBe('')
    expect(s().link.wifi).toMatchObject({ state: 'error' })
  })
  it('VPN needs a connection; Office fails, Studio connects', () => {
    const { s, clock } = make()
    s().disconnect(); s().vpnJoin('Studio VPN'); clock.step(1200)
    expect(s().vpn).toBe(false)
    s().join('Studio-5G'); clock.step(1000)
    s().vpnJoin('Office VPN'); clock.step(1200)
    expect(s().vpn).toBe(false)
    expect(s().link.vpn).toMatchObject({ state: 'error' })
    s().vpnJoin('Studio VPN'); clock.step(1200)
    expect(s().vpn).toBe(true)
  })
  it('the old keyboard fails, the mouse connects', () => {
    const { s, clock } = make()
    s().toggle('bt'); clock.step(700)
    s().btOn('kbd'); s().btOn('mouse'); clock.step(900)
    expect(s().link.bt).toEqual({ kbd: 'error' })
    expect(s().btConnected.mouse).toBe(true)
  })
  it('a pending join never lands after Wi-Fi is turned off', () => {
    const { s, clock } = make()
    s().join('Home-Fibre'); s().toggle('wifi'); clock.step(2000)
    expect(s()).toMatchObject({ wifi: false, network: '' })
  })
  it('ending Focus releases what was held and says how many', () => {
    const { s, notify, said } = make()
    s().startFocus('deep')
    expect(s()).toMatchObject({ focus: true, focusMin: 90, focusEnds: clockAt(90) })
    notify.getState().deliver({ app: 'terminal', title: 't', body: 'b' })
    expect(notify.getState().list[0].held).toBe(true)
    s().endFocus(false)
    expect(notify.getState().list[0].held).toBe(false)
    expect(said[0]).toContain('1 notification was held')
  })
  it('presets set the allow list and Custom keeps your own', () => {
    const { s, notify } = make()
    s().allow('terminal', true)
    s().preset('deep')
    expect(notify.getState().rules.allow).toEqual({})
    s().preset('custom')
    expect(notify.getState().rules.allow).toEqual({ calendar: true, terminal: true })
  })
  it('a volume change unmutes', () => {
    const { s } = make()
    s().toggle('muted'); s().set({ volume: 55 })
    expect(s()).toMatchObject({ muted: false, volume: 55 })
  })
  it('stored data is checked field by field and never keeps link states or extra keys', () => {
    expect(parseQuick('junk')).toBeNull()
    expect(parseQuick('{"v":2}')).toBeNull()
    const p = parseQuick('{"v":1,"volume":900,"wifi":"yes","password":"x","link":{},"btConnected":{"mouse":true,"evil":true}}')!
    expect(p).toEqual({ ...DEFAULT_QUICK, btConnected: { mouse: true } })
    expect(serializeQuick({ ...p, link: {}, password: 'x' } as never)).not.toMatch(/password|link/)
  })
})
