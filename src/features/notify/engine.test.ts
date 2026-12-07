import { describe, expect, it } from 'vitest'
import { add, clear, DEFAULT_RULES, held, parseNotify, quietNow, restore, sections, serializeNotify, type Note, lockRows } from './engine'
import { samples } from './fixtures'

const note = (o: Partial<Note>): Note => ({ id: 'x', order: 1, app: 'terminal', type: 'info', priority: 'normal', time: '14:20', read: false, title: 't', body: 'b', detail: '', action: '', dest: {}, canSnooze: true, ...o })

describe('held', () => {
  it('never holds an approval, an error or a critical note', () => {
    for (const o of [{ type: 'approval' }, { type: 'error' }, { priority: 'critical' }] as Partial<Note>[]) expect(held(note({ app: 'agent', ...o }), DEFAULT_RULES, true, false)).toBe(false)
  })
  it('holds normal notes from other apps in Focus and releases allowed apps', () => {
    expect(held(note({ app: 'terminal' }), DEFAULT_RULES, true, false)).toBe(true)
    expect(held(note({ app: 'calendar' }), DEFAULT_RULES, true, false)).toBe(false)
    expect(held(note({ app: 'terminal' }), DEFAULT_RULES, false, false)).toBe(false)
  })
  it('lets important system alerts through only while that rule is on', () => {
    const n = note({ app: 'system', type: 'system', priority: 'important' })
    expect(held(n, DEFAULT_RULES, true, false)).toBe(false)
    expect(held(n, { ...DEFAULT_RULES, important: false }, true, false)).toBe(true)
  })
})

describe('quietNow', () => {
  it('wraps midnight', () => {
    const r = { ...DEFAULT_RULES, quiet: { on: true, from: 22, to: 7 } }
    expect(quietNow(r, 14)).toBe(false)
    expect(quietNow(r, 23)).toBe(true)
    expect(quietNow(r, 3)).toBe(true)
    expect(quietNow({ ...r, quiet: { on: false, from: 22, to: 7 } }, 23)).toBe(false)
  })
})

describe('list', () => {
  it('clear keeps unanswered approvals and reports it', () => {
    const l = samples()
    const r = clear(l, l.map((n) => n.id))
    expect(r.kept).toBe(true)
    expect(r.list.every((n) => n.type === 'approval')).toBe(true)
    expect(r.list).toHaveLength(2)
    expect(r.trash.length + r.list.length).toBe(l.length)
  })
  it('an answered approval can be cleared', () => {
    const l = [note({ id: 'a', type: 'approval', resolved: 'Approved' })]
    expect(clear(l, ['a']).list).toHaveLength(0)
  })
  it('restore does not duplicate ids', () => {
    const l = samples()
    const r = clear(l, ['dl-invoice'])
    const once = restore(r.list, r.trash)
    expect(restore(once, r.trash)).toHaveLength(l.length)
  })
  it('add caps the list at 40, newest first', () => {
    let l: Note[] = []
    for (let i = 0; i < 45; i++) l = add(l, note({ id: 'n' + i, order: i }))
    expect(l).toHaveLength(40)
    expect(l[0].id).toBe('n44')
  })
})

describe('sections', () => {
  it('app grouping puts approvals and critical first under "Needs you"', () => {
    const s = sections(samples(), 'app')
    expect(s[0]).toMatchObject({ key: 'needs' })
    expect(s[0].items.every((n) => n.type === 'approval' || n.priority === 'critical')).toBe(true)
    expect(s.at(-1)?.key).toBe('bg')
  })
  it('skips snoozed notes in every grouping', () => {
    const l = samples().map((n) => (n.id === 'dl-invoice' ? { ...n, snooze: 'hour' as const } : n))
    for (const g of ['app', 'priority', 'time'] as const) expect(sections(l, g).flatMap((s) => s.items).some((n) => n.id === 'dl-invoice')).toBe(false)
  })
})

describe('storage', () => {
  const ok = (extra: object = {}) => JSON.stringify({ v: 1, list: samples(), seq: 210, rules: DEFAULT_RULES, ...extra })
  it('round-trips and never writes a password', () => {
    const r = parseNotify(ok({ password: 'x' }))
    expect(r?.list).toHaveLength(14)
    expect(serializeNotify(r!)).not.toMatch(/password/)
  })
  it('junk, a wrong version or a non-list gives null', () => {
    expect(parseNotify('{')).toBeNull()
    expect(parseNotify(null)).toBeNull()
    expect(parseNotify(JSON.stringify({ v: 2, list: [] }))).toBeNull()
    expect(parseNotify(JSON.stringify({ v: 1, list: 'x' }))).toBeNull()
  })
  it('drops duplicate ids and bad rows, and clears a "moment" snooze', () => {
    const l = samples()
    const raw = JSON.stringify({ v: 1, list: [l[0], l[0], { id: 'bad' }, null, { ...l[2], snooze: 'moment' }], seq: 1, rules: {} })
    const r = parseNotify(raw)!
    expect(r.list.map((n) => n.id)).toEqual(['cal-review', 'sys-disk'])
    expect(r.list[1].snooze).toBeUndefined()
    expect(r.seq).toBeGreaterThanOrEqual(110)
  })
  it('rules fall back field by field', () => {
    const r = parseNotify(JSON.stringify({ v: 1, list: [], rules: { on: 'yes', keep: 'until', quiet: { from: 99 } } }))!
    expect(r.rules.on).toBe(true)
    expect(r.rules.keep).toBe('until')
    expect(r.rules.quiet.from).toBe(22)
  })
})

describe('lock screen', () => {
  it('lists unread notes by app, approvals first, five rows at most', () => {
    const rows = lockRows(samples(), DEFAULT_RULES)
    expect(rows.length).toBeLessThanOrEqual(5)
    expect(rows[0].ask).toBe(true)
    expect(rows.reduce((m, r) => m + r.count, 0)).toBe(samples().filter((n) => !n.read && !n.snooze).length)
  })
  it('leaves out apps kept off the lock screen, and everything when notifications are off', () => {
    const rows = lockRows(samples(), { ...DEFAULT_RULES, apps: { ai: { lock: false } } })
    expect(rows.some((r) => r.apps.includes('ai'))).toBe(false)
    expect(lockRows(samples(), { ...DEFAULT_RULES, on: false })).toEqual([])
  })
})
