// Source: design/source/LayerCommand.dc.html answer() and submit(). Sample content stands in for a local model.
import type { AppId } from '../../shell/types'
import type { TaskId } from './plans'

// only: set when the chip is off just because another window, named here, was sent to MOSAIC AI.
export type Chip = { app: AppId; name: string; sub: string; on: boolean; only?: string }
export type Answer = { text: string; from: string[]; warn?: boolean; offer?: TaskId }
export type Route = { type: 'plan'; task: TaskId } | { type: 'search' } | { type: 'answer' }

export function route(text: string): Route {
  const raw = text.trim()
  const low = raw.toLowerCase()
  const question = /\?$/.test(raw) || /^(what|why|how|when|who|where|which|is|are|can|could|does|do|should|summari[sz]e|explain|tell|describe|list)\b/.test(low)
  if (!question) {
    if (/\b(fix|repair)\b|make (the )?tests? pass|update the test/.test(low)) return { type: 'plan', task: 'fixtest' }
    if (/organi|download|tidy|sort/.test(low)) return { type: 'plan', task: 'organize' }
    if (/prepare|get .*ready|set ?up devpulse/.test(low)) return { type: 'plan', task: 'prepare' }
    if (/^(find|search|look for)\b/.test(low)) return { type: 'search' }
  }
  return { type: 'answer' }
}

export const sentOnly = (only: string) => `only ${only} was included when you sent it here`
export function hidden(names: string[], only?: string) {
  const it = names.length > 1 ? 'one of them' : 'it'
  if (only) return `I cannot see ${names.join(' or ')} because ${sentOnly(only)}. Include ${it} on the left and ask again.`
  return `I cannot see ${names.join(' or ')} right now because ${names.length > 1 ? 'they are' : 'it is'} hidden on the left. Include ${it} and ask again.`
}
export const missing = (text: string): Answer => ({ text, from: [], warn: true })

// Answers come only from included chips.
export function answer(text: string, chips: Chip[], fixed: boolean, ran = false): Answer {
  const low = text.toLowerCase()
  const on = (n: string) => chips.some((c) => c.name === n && c.on)
  const open = (n: string) => chips.some((c) => c.name === n)
  const included = chips.filter((c) => c.on).map((c) => c.name)
  // The send is blamed only if it alone explains every name.
  const unseen = (names: string[]) => {
    const why = names.map((n) => chips.find((c) => c.name === n)?.only)
    return missing(hidden(names, why.every(Boolean) ? why[0] : undefined))
  }
  if (/fail|test|broken|error|red\b|pass/.test(low)) {
    const src = ['Code', 'Terminal'].filter(on)
    if (!src.length) {
      const there = ['Code', 'Terminal'].filter(open)
      return there.length ? unseen(there) : missing('No editor or terminal is open in this space, so I have no test results to read.')
    }
    // Both answers below quote the code, so the editor itself must be included.
    if (!on('Code')) return open('Code') ? unseen(['Code']) : missing('No editor is open in this space, so I cannot read the code.')
    if (fixed)
      return { text: `Line 18 of pulse.test.ts now expects the /v2 path (changed at 14:20), ${ran ? 'and all 48 tests pass.' : 'so both failing tests should pass. Run npm test to confirm.'} The edit can still be undone from Action History.`, from: ['Code'] } // an AI run never shows in Terminal
    return {
      text: '2 tests fail in pulse.test.ts. Line 18 still expects /v1/repos/r1/pulse, but getPulse in pulse.ts has called /v2 since 19 Nov. Changing the expected path in the test should fix both.',
      from: src.map((n) => (n === 'Code' ? 'pulse.ts, pulse.test.ts' : 'Terminal: npm test')),
      offer: 'fixtest',
    }
  }
  if (/review|15:00|meeting|ananya|standup|today|agenda/.test(low)) {
    if (!open('Notes')) return missing('No note is open in this space, so I do not know your plans for today. Open Notes and ask again.')
    if (!on('Notes')) return unseen(['Notes'])
    return { text: 'Your API review with Ananya is at 15:00. Today’s standup note says the client is already on v2 and the test suite is behind.', from: ['Notes: standup-2026-11-27.md'] }
  }
  if (/pulse|v2|v1|api|endpoint|getpulse/.test(low)) {
    if (!on('Code')) return open('Code') ? unseen(['Code']) : missing('No editor is open in this space, so I cannot read the code.')
    return { text: 'getPulse in pulse.ts requests /v2/repos/{repoId}/pulse with a 7-day window unless you pass another one. The v1 route goes away on 15 December.', from: ['Code: src/api/pulse.ts'] }
  }
  if (/what.*(see|open|included)|context|which windows/.test(low)) {
    if (!included.length) return missing(chips.length ? 'Nothing. Every window is hidden on the left.' : 'Nothing. No windows are open in this space.')
    return { text: `I can see ${included.length}: ${included.join(', ')}. Anything hidden on the left stays out of my answers.`, from: included }
  }
  if (chips.length && !included.length) return unseen(chips.map((c) => c.name))
  return missing(`I did not find an answer in what is included${included.length ? ` (${included.join(', ')})` : ''}. I only answer from the windows and files on the left, so I will not guess.`)
}
