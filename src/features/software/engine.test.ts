import { describe, expect, it } from 'vitest'
import { cancel, defaultData, hasUpdate, parseSoftware, permRows, permSummary, serializeSoftware, start, tick, toggleLauncherPin, togglePerm, togglePin, toggleSource, uninstall, type SwData } from './engine'
import { SOFT_IDS, type SoftId } from './fixtures'

const run = (d: SwData, id: SoftId, online = true) => { for (let i = 0; i < 200 && d.jobs[id]; i++) { const r = tick(d, id, online); d = r.data; if (r.result) return { d, result: r.result } } return { d, result: undefined } }

describe('software rules', () => {
  it('starts with six installed, four updates, Firefox pinned in the launcher', () => {
    const d = defaultData()
    expect(Object.keys(d.apps)).toEqual(['firefox','libreoffice','vlc','gimp','git','kernel'])
    expect(SOFT_IDS.filter((id) => hasUpdate(d, id))).toEqual(['vlc','gimp','git','kernel'])
    expect(d.apps.firefox!.lpin).toBe(true)
  })
  it('sums up access in words: unsandboxed, blocked, broad, limited', () => {
    const d = defaultData()
    expect(permSummary('git', d.apps.git)).toBe('Not sandboxed')
    expect(permSummary('firefox', d.apps.firefox)).toBe('Broad access')
    expect(permSummary('firefox', togglePerm(d, 'firefox', 'network').apps.firefox)).toBe('1 blocked')
    expect(permSummary('anki')).toBe('Limited access')
  })
  it('installs through download then install', () => {
    const { d, result } = run(start(defaultData(), 'obsidian', 'install', true), 'obsidian')
    expect(result).toEqual({ ok: true, type: 'install' }); expect(d.apps.obsidian!.ver).toBe('1.10.3'); expect(d.jobs.obsidian).toBeUndefined()
  })
  it('fails offline at the start and mid-download, changing nothing', () => {
    expect(start(defaultData(), 'obsidian', 'install', false).fail.obsidian).toBe('No network connection. Turn Wi-Fi on and try again.')
    const { d, result } = run(start(defaultData(), 'obsidian', 'install', true), 'obsidian', false)
    expect(result?.ok).toBe(false); expect(d.apps.obsidian).toBeUndefined()
  })
  it('fails the first GIMP update on its checksum, then succeeds', () => {
    const first = run(start(defaultData(), 'gimp', 'update', true), 'gimp')
    expect(first.result).toMatchObject({ ok: false }); expect(first.d.apps.gimp!.ver).toBe('3.0.4')
    expect(run(start(first.d, 'gimp', 'update', true), 'gimp').d.apps.gimp!.ver).toBe('3.0.6')
  })
  it('a kernel update asks for a restart', () => { expect(run(start(defaultData(), 'kernel', 'update', true), 'kernel').d.restart).toBe(true) })
  it('a disabled source blocks its apps and cancels their jobs', () => {
    const d = toggleSource(start(defaultData(), 'obsidian', 'install', true), 'flathub')
    expect(d.jobs.obsidian).toBeUndefined(); expect(start(d, 'obsidian', 'install', true)).toBe(d)
  })
  it('holds four Spine pins', () => {
    let d = defaultData()
    for (const id of ['firefox','libreoffice','vlc','gimp'] as const) d = togglePin(d, id) as SwData
    expect(togglePin(run(start(d, 'obsidian', 'install', true), 'obsidian').d, 'obsidian')).toBe('full')
  })
  it('never removes the kernel', () => { const d = defaultData(); expect(uninstall(d, 'kernel')).toBe(d) })
  it('only sandboxed installed apps can toggle; background needs MOSAIC; unsandboxed says so', () => {
    const d = defaultData()
    expect(permRows('firefox', d.apps.firefox).filter((r) => r.canToggle).map((r) => r.key)).toEqual(['files','network','audio','camera'])
    expect(permRows('blender').every((r) => !r.canToggle)).toBe(true)
    expect(permRows('blender').find((r) => r.key === 'background')!.control).toBe('Needs MOSAIC')
    expect(permRows('git', d.apps.git).every((r) => r.control === 'Not sandboxed' && !r.canToggle)).toBe(true)
  })
  it('returns the same object when an action is not allowed', () => {
    const d = defaultData()
    expect(start(d, 'firefox', 'install', true)).toBe(d)
    expect(start(d, 'firefox', 'update', true)).toBe(d)
    expect(tick(d, 'firefox', true).data).toBe(d)
    expect(cancel(d, 'firefox')).toBe(d)
    expect(uninstall(d, 'blender')).toBe(d)
    expect(togglePerm(d, 'git', 'files')).toBe(d)
    expect(togglePerm(d, 'firefox', 'background')).toBe(d)
    expect(togglePerm(d, 'blender', 'files')).toBe(d)
    expect(togglePin(d, 'blender')).toBe(d)
    expect(toggleLauncherPin(d, 'blender')).toBe(d)
  })
  it('cancels, uninstalls, blocks a permission and unpins', () => {
    const d = defaultData()
    expect(cancel(start(d, 'vlc', 'update', true), 'vlc').jobs).toEqual({})
    expect(uninstall(start(d, 'vlc', 'update', true), 'vlc')).toMatchObject({ jobs: {}, apps: expect.not.objectContaining({ vlc: expect.anything() }) })
    const off = togglePerm(d, 'firefox', 'files')
    expect(permRows('firefox', off.apps.firefox)[0]).toMatchObject({ on: false, level: 'Only files you pick' })
    expect(toggleLauncherPin(d, 'firefox').apps.firefox!.lpin).toBe(false)
  })
})

describe('stored software data', () => {
  it('survives damaged storage', () => {
    for (const bad of [null, '', '{', '[]', '{"v":2}', '{"v":1,"apps":5}']) expect(parseSoftware(bad)).toBeNull()
    const pinned = Object.fromEntries(['firefox','libreoffice','vlc','gimp','blender','nope'].map((id) => [id, { ver: '1', pin: true }]))
    const d = parseSoftware(JSON.stringify({ v: 1, apps: pinned, src: { flathub: 'yes' } }))!
    expect(Object.keys(d.apps)).not.toContain('nope')
    expect(Object.values(d.apps).filter((a) => a!.pin)).toHaveLength(4)
    expect(d.src.flathub).toBe(true); expect(d.apps.firefox!.off).toEqual({})
  })
  it('keeps the kernel installed whatever storage says', () => { expect(parseSoftware('{"v":1,"apps":{}}')!.apps.kernel!.ver).toBe('6.17.4') })
  it('round-trips, without jobs', () => {
    const d = togglePerm(toggleSource(run(start(defaultData(), 'kernel', 'update', true), 'kernel').d, 'beta'), 'firefox', 'files')
    expect(parseSoftware(serializeSoftware(start(d, 'obsidian', 'install', true)))).toEqual({ ...d, fresh: {} })
  })
})
